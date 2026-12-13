package handler

import (
	"fmt"
	"log"
	"math"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"quantmind/internal/repository"
)

// ==================== 自选股盯盘提醒 v2.8：扫描服务 ====================
// 数据真实性：
//   - 行情只取实时源（数据微服务 /quote：腾讯 → 新浪；缺失再用东财 push2），不读 Tushare 日线（盘中是昨日数据）。
//   - 行情时间戳不是今天（停牌/休市/源返回旧数据）时整条跳过，不触发。
//   - 量比、涨跌停价只有腾讯源给出；取不到（=0）时对应规则本轮判为「未知」，不触发。
// 去重：watch_alert_events(rule_id, trade_date) 唯一索引，同一规则同一交易日最多命中一次。

// watchAlertQuote 扫描所需的最小行情字段
type watchAlertQuote struct {
	Code        string
	Name        string
	Price       float64
	PreClose    float64
	ChangePct   float64
	VolumeRatio float64 // 0 = 未知
	LimitUp     float64 // 0 = 未知
	LimitDown   float64 // 0 = 未知
	QuoteDate   string  // YYYYMMDD；空 = 源未给时间
	Source      string
}

// watchAlertFetchQuotes 可在测试中替换
var watchAlertFetchQuotes = watchAlertFetchQuotesLive

// watchAlertNow 可在测试中替换
var watchAlertNow = func() time.Time { return time.Now().In(cstLoc) }

// watchAlertPushFn 外部推送，可在测试中替换；返回结果摘要
var watchAlertPushFn = watchAlertPushToChannels

func watchAlertFetchQuotesLive(codes []string) map[string]*watchAlertQuote {
	out := make(map[string]*watchAlertQuote, len(codes))
	if len(codes) == 0 {
		return out
	}
	list, err := fetchServiceDataArray("/quote?codes="+neturlQueryEscape(strings.Join(codes, ",")), 15*time.Second)
	if err != nil {
		log.Printf("[WatchAlert] data service quote error: %v", err)
	}
	for _, it := range list {
		d, ok := it.(map[string]interface{})
		if !ok || safeFloat(d, "price") <= 0 {
			continue
		}
		code := canonicalStockCode(safeString(d, "code"))
		q := &watchAlertQuote{
			Code:        code,
			Name:        safeString(d, "name"),
			Price:       safeFloat(d, "price"),
			PreClose:    safeFloat(d, "pre_close"),
			ChangePct:   safeFloat(d, "change_pct"),
			VolumeRatio: safeFloat(d, "volume_ratio"),
			LimitUp:     safeFloat(d, "limit_up"),
			LimitDown:   safeFloat(d, "limit_down"),
			QuoteDate:   watchAlertDateFromTime(safeString(d, "time")),
			Source:      safeString(d, "source"),
		}
		out[code] = q
	}
	// 缺失的再试东财实时（只有价格/涨跌幅，量比与涨跌停价未知）
	missing := []string{}
	for _, c := range codes {
		if _, ok := out[c]; !ok {
			missing = append(missing, c)
		}
	}
	if len(missing) > 0 {
		for k, v := range fetchBatchQuotesEastmoney(missing) {
			if v == nil || v.Price <= 0 {
				continue
			}
			out[k] = &watchAlertQuote{
				Code: k, Name: v.Name, Price: v.Price, PreClose: v.PreClose, ChangePct: v.ChangePct,
				// 东财 ulist 不带行情时间：仅在交易时段内扫描时视为当日
				QuoteDate: "", Source: "eastmoney",
			}
		}
	}
	return out
}

// watchAlertDateFromTime 从行情时间里取 YYYYMMDD：
// 腾讯A股 "20261211150003"、腾讯港股 "2026/12/11 16:08:39"、新浪 "2026-12-11 15:00:03" 均可。
func watchAlertDateFromTime(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
			if b.Len() == 8 {
				break
			}
		}
	}
	d := b.String()
	if len(d) == 8 && (strings.HasPrefix(d, "19") || strings.HasPrefix(d, "20")) {
		return d
	}
	return ""
}

// watchAlertEvaluate 纯函数：判断单条规则是否命中。
// prevPrice 为上一次观察到的价格（同日）或昨收；返回 (命中, 指标值, 未知原因)。
func watchAlertEvaluate(ruleType string, threshold float64, q *watchAlertQuote, prevPrice float64) (bool, float64, string) {
	if q == nil || q.Price <= 0 {
		return false, 0, "无行情"
	}
	const eps = 1e-6
	switch ruleType {
	case WatchAlertPriceAbove:
		if prevPrice <= 0 {
			return false, q.Price, "无参考价"
		}
		return prevPrice < threshold && q.Price >= threshold, q.Price, ""
	case WatchAlertPriceBelow:
		if prevPrice <= 0 {
			return false, q.Price, "无参考价"
		}
		return prevPrice > threshold && q.Price <= threshold, q.Price, ""
	case WatchAlertChangeAbove:
		return q.ChangePct >= threshold, q.ChangePct, ""
	case WatchAlertChangeBelow:
		return q.ChangePct <= -math.Abs(threshold), q.ChangePct, ""
	case WatchAlertVolRatioAbove:
		if q.VolumeRatio <= 0 {
			return false, 0, "量比未知"
		}
		return q.VolumeRatio >= threshold, q.VolumeRatio, ""
	case WatchAlertLimitUp:
		if q.LimitUp <= 0 {
			return false, q.Price, "涨停价未知"
		}
		return q.Price >= q.LimitUp-eps, q.Price, ""
	case WatchAlertLimitDown:
		if q.LimitDown <= 0 {
			return false, q.Price, "跌停价未知"
		}
		return q.Price <= q.LimitDown+eps, q.Price, ""
	}
	return false, 0, "未知规则类型"
}

// watchAlertInSession A 股连续竞价时段（含 15:00 收盘那一分钟）
func watchAlertInSession(t time.Time) bool {
	hm := t.Hour()*100 + t.Minute()
	return (hm >= 930 && hm <= 1130) || (hm >= 1300 && hm <= 1500)
}

// ---------------- 扫描器状态（只读接口用） ----------------

type watchAlertScanState struct {
	mu          sync.Mutex
	running     bool
	LastScanAt  *time.Time `json:"last_scan_at"`
	LastRules   int        `json:"last_rules"`
	LastQuotes  int        `json:"last_quotes"`
	LastHits    int        `json:"last_hits"`
	LastSkipped string     `json:"last_skipped"`
	LastError   string     `json:"last_error"`
}

var watchAlertState = &watchAlertScanState{}

func watchAlertInterval() time.Duration {
	if v, err := strconv.Atoi(os.Getenv("WATCH_ALERT_INTERVAL_SEC")); err == nil && v >= 15 {
		return time.Duration(v) * time.Second
	}
	return 60 * time.Second
}

// StartWatchAlertScheduler 交易日交易时段内定时扫描（默认 60 秒，可用 WATCH_ALERT_INTERVAL_SEC 调整，最小 15 秒）
func StartWatchAlertScheduler() {
	go func() {
		iv := watchAlertInterval()
		log.Printf("[WatchAlert] scheduler started, interval=%v", iv)
		ticker := time.NewTicker(iv)
		defer ticker.Stop()
		for range ticker.C {
			now := watchAlertNow()
			if !watchAlertInSession(now) || !isTradingDay(now) {
				continue
			}
			go RunWatchAlertScan(false)
		}
	}()
}

// RunWatchAlertScan 执行一轮扫描，返回命中数。force=true 时（管理员手动）跳过交易时段判断，
// 但仍要求行情日期是今天，避免拿旧数据触发。
func RunWatchAlertScan(force bool) (int, error) {
	st := watchAlertState
	st.mu.Lock()
	if st.running {
		st.mu.Unlock()
		return 0, fmt.Errorf("上一轮扫描尚未结束")
	}
	st.running = true
	st.mu.Unlock()
	defer func() {
		st.mu.Lock()
		st.running = false
		st.mu.Unlock()
	}()

	now := watchAlertNow()
	today := now.Format("20060102")
	inSession := watchAlertInSession(now)

	var rules []WatchAlertRule
	if err := repository.DB.Where("enabled = ?", true).Find(&rules).Error; err != nil {
		st.record(now, 0, 0, 0, "", err.Error())
		return 0, err
	}
	if len(rules) == 0 {
		st.record(now, 0, 0, 0, "", "")
		return 0, nil
	}

	// 当天已命中的规则不再请求/判断
	var doneIDs []uint
	repository.DB.Model(&WatchAlertEvent{}).Where("trade_date = ?", today).Pluck("rule_id", &doneIDs)
	done := make(map[uint]bool, len(doneIDs))
	for _, id := range doneIDs {
		done[id] = true
	}

	codeSet := map[string]bool{}
	for _, r := range rules {
		if !done[r.ID] {
			codeSet[r.Code] = true
		}
	}
	codes := make([]string, 0, len(codeSet))
	for c := range codeSet {
		codes = append(codes, c)
	}
	quotes := map[string]*watchAlertQuote{}
	if len(codes) > 0 {
		quotes = watchAlertFetchQuotes(codes)
	}

	hits := 0
	skipped := map[string]int{}
	for i := range rules {
		r := &rules[i]
		if done[r.ID] {
			continue
		}
		q := quotes[r.Code]
		if q == nil {
			skipped["无行情"]++
			continue
		}
		// 行情日期校验：有日期则必须是今天；无日期（东财兜底）则只在交易时段内采信
		if (q.QuoteDate != "" && q.QuoteDate != today) || (q.QuoteDate == "" && !inSession) {
			skipped["非当日行情"]++
			continue
		}
		prev := q.PreClose
		if r.LastPriceDate == today && r.LastPrice > 0 {
			prev = r.LastPrice
		}
		hit, val, unknown := watchAlertEvaluate(r.RuleType, r.Threshold, q, prev)
		if unknown != "" {
			skipped[unknown]++
		}
		checked := now
		updates := map[string]interface{}{"last_price": q.Price, "last_price_date": today, "last_checked_at": &checked}
		if hit {
			if ok := watchAlertFire(r, q, val, today, now); ok {
				hits++
				updates["last_hit_at"] = &checked
			}
		}
		repository.DB.Model(&WatchAlertRule{}).Where("id = ?", r.ID).Updates(updates)
	}

	parts := []string{}
	for k, v := range skipped {
		parts = append(parts, fmt.Sprintf("%s:%d", k, v))
	}
	st.record(now, len(rules), len(quotes), hits, strings.Join(parts, ","), "")
	return hits, nil
}

func (st *watchAlertScanState) record(t time.Time, rules, quotes, hits int, skipped, errMsg string) {
	st.mu.Lock()
	defer st.mu.Unlock()
	tt := t
	st.LastScanAt = &tt
	st.LastRules, st.LastQuotes, st.LastHits = rules, quotes, hits
	st.LastSkipped, st.LastError = skipped, errMsg
}

func (st *watchAlertScanState) snapshot() map[string]interface{} {
	st.mu.Lock()
	defer st.mu.Unlock()
	return map[string]interface{}{
		"running": st.running, "last_scan_at": st.LastScanAt, "last_rules": st.LastRules,
		"last_quotes": st.LastQuotes, "last_hits": st.LastHits, "last_skipped": st.LastSkipped,
		"last_error": st.LastError,
	}
}

// watchAlertFire 写命中记录（去重）+ 站内通知 + 可选外部推送。返回是否真正新写入。
func watchAlertFire(r *WatchAlertRule, q *watchAlertQuote, val float64, today string, now time.Time) bool {
	ev := WatchAlertEvent{
		RuleID: r.ID, TradeDate: today, UserID: r.UserID, Code: r.Code,
		Price: q.Price, ChangePct: q.ChangePct, Value: val, Source: q.Source,
	}
	if err := repository.DB.Create(&ev).Error; err != nil {
		// 唯一索引冲突 = 当日已命中（并发/重复扫描），视为去重成功
		return false
	}
	name := r.Name
	if name == "" || name == r.Code {
		name = q.Name
	}
	title := fmt.Sprintf("%s(%s) %s", name, r.Code, watchAlertDescribe(r.RuleType, r.Threshold))
	content := fmt.Sprintf("触发时间 %s，现价 %.2f，涨跌幅 %+.2f%%", now.Format("2006-01-02 15:04:05"), q.Price, q.ChangePct)
	if r.RuleType == WatchAlertVolRatioAbove {
		content += fmt.Sprintf("，量比 %.2f", q.VolumeRatio)
	}
	if q.Source != "" {
		content += "（行情来源：" + q.Source + "）"
	}
	if r.Note != "" {
		content += "\n备注：" + r.Note
	}
	n := WatchAlertNotification{
		UserID: r.UserID, RuleID: r.ID, EventID: ev.ID, Code: r.Code, Name: name,
		Title: title, Content: content, PushResult: "未推送",
	}
	repository.DB.Create(&n)
	if r.Push {
		nid := n.ID
		msg := "【QuantMind 盯盘提醒】" + title + "\n" + content
		go func() {
			res := watchAlertPushFn(msg)
			repository.DB.Model(&WatchAlertNotification{}).Where("id = ?", nid).Update("push_result", res)
		}()
	}
	return true
}

// watchAlertDescribe 规则的人类可读描述
func watchAlertDescribe(t string, th float64) string {
	label := watchAlertTypeLabels[t]
	switch t {
	case WatchAlertPriceAbove, WatchAlertPriceBelow:
		return fmt.Sprintf("%s %.2f", label, th)
	case WatchAlertChangeAbove:
		return fmt.Sprintf("%s +%.2f%%", label, math.Abs(th))
	case WatchAlertChangeBelow:
		return fmt.Sprintf("%s -%.2f%%", label, math.Abs(th))
	case WatchAlertVolRatioAbove:
		return fmt.Sprintf("%s %.2f", label, th)
	}
	return label
}

// watchAlertPushToChannels 复用设置页「推送通知」里已启用的渠道（企业微信/飞书/邮件）
func watchAlertPushToChannels(message string) string {
	var cfgs []PushConfig
	repository.DB.Where("enabled = ?", true).Find(&cfgs)
	if len(cfgs) == 0 {
		return "未启用外部推送渠道"
	}
	res := []string{}
	for _, c := range cfgs {
		var err error
		switch c.Channel {
		case "wechat_work":
			err = sendWeChatWorkMessage(c.WebhookURL, message)
		case "feishu":
			err = sendFeishuMessage(c.WebhookURL, message)
		case "email":
			// 现有 sendEmailMessage 尚未实现 SMTP，只记日志；如实标注
			err = sendEmailMessage(c, message)
			if err == nil {
				res = append(res, "email:未实际发送(SMTP未实现)")
				continue
			}
		default:
			continue
		}
		if err != nil {
			res = append(res, c.Channel+":失败("+truncateRunes(err.Error(), 60)+")")
		} else {
			res = append(res, c.Channel+":成功")
		}
	}
	return truncateRunes(strings.Join(res, "; "), 290)
}

func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
