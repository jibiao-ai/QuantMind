package handler

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"quantmind/internal/model"
	"quantmind/internal/repository"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ==================== 信号落库（只在真实出信号处调用，异步、不阻塞主链路）====================

// signalPerfDB 便于单测替换为内存库
var signalPerfDB = func() *gorm.DB { return repository.DB }

// signalPerfSave 写入一条信号；同一 来源+策略+股票+交易日 只保留当日首次信号（避免事后改写）
func signalPerfSave(db *gorm.DB, rec *SignalPerfRecord) error {
	if db == nil || rec == nil {
		return fmt.Errorf("nil db or record")
	}
	rec.Code = canonicalStockCode(rec.Code)
	if rec.Code == "" || rec.TradeDate == "" || rec.StrategyKey == "" || rec.Source == "" {
		return fmt.Errorf("信号缺少必要字段")
	}
	if rec.Direction != "buy" && rec.Direction != "sell" {
		return fmt.Errorf("不支持的方向 %q", rec.Direction)
	}
	if rec.TriggerPrice <= 0 || math.IsNaN(rec.TriggerPrice) || math.IsInf(rec.TriggerPrice, 0) {
		return fmt.Errorf("触发价无效")
	}
	if rec.SignalAt.IsZero() {
		rec.SignalAt = time.Now()
	}
	rec.Status = SignalPerfStatusPending
	return db.Clauses(clause.OnConflict{DoNothing: true}).Create(rec).Error
}

// signalPerfAsync 在后台写库，主流程不等待；panic 也不会影响调用方
func signalPerfAsync(fn func()) {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[信号跟踪] 落库异常: %v", r)
			}
		}()
		fn()
	}()
}

// signalPerfFromAIStockBatch 隔夜套利：读取刚落库的批次结果，逐只记为买入信号（触发价=筛选时价格）
func signalPerfFromAIStockBatch(batchID string) {
	signalPerfAsync(func() {
		db := signalPerfDB()
		if db == nil {
			return
		}
		var picks []model.AIStockPick
		if err := db.Where("batch_id = ?", batchID).Find(&picks).Error; err != nil {
			log.Printf("[信号跟踪] 读取隔夜套利批次 %s 失败: %v", batchID, err)
			return
		}
		n := 0
		for _, p := range picks {
			rec := &SignalPerfRecord{
				Source:       SignalPerfSourceOvernight,
				StrategyKey:  "overnight_arbitrage",
				StrategyName: "隔夜套利",
				Code:         p.Code,
				Name:         p.Name,
				Direction:    "buy",
				TradeDate:    p.TradeDate,
				Score:        p.Score,
				TriggerPrice: p.ClosePrice,
				Reason:       p.Note,
				RefID:        p.BatchID,
				SignalAt:     p.CreatedAt,
			}
			if err := signalPerfSave(db, rec); err == nil && rec.ID > 0 {
				n++
			}
		}
		log.Printf("[信号跟踪] 隔夜套利批次 %s 新增信号 %d 条", batchID, n)
	})
}

// signalPerfFromCompass 金策罗盘：日线分析产生的 buy/sell 信号逐策略落库（触发价=最后一根日K收盘）
func signalPerfFromCompass(code, name, period string, klines []map[string]interface{}, zs *ZhongshuResult) {
	if zs == nil || len(klines) == 0 || (period != "" && period != "day") {
		return
	}
	last := klines[len(klines)-1]
	date := spNormDate(fmt.Sprint(last["date"]))
	price := spToFloat(last["close"])
	sigs := append([]StrategySignal(nil), zs.Signals...)
	signalPerfAsync(func() {
		db := signalPerfDB()
		if db == nil || date == "" || price <= 0 {
			return
		}
		for _, s := range sigs {
			if s.Signal != "buy" && s.Signal != "sell" {
				continue
			}
			_ = signalPerfSave(db, &SignalPerfRecord{
				Source:       SignalPerfSourceCompass,
				StrategyKey:  "compass_" + s.StrategyID,
				StrategyName: "金策·" + s.StrategyName,
				Code:         code,
				Name:         name,
				Direction:    s.Signal,
				TradeDate:    date,
				Score:        math.Round(s.Strength*1000) / 10,
				TriggerPrice: price,
				Reason:       s.Reason,
			})
		}
	})
}

// signalPerfFromDecision AI 买卖决策：买入/加仓 → buy，卖出/减仓 → sell，观望不记
func signalPerfFromDecision(d StockDecision) {
	dir := spDecisionDirection(d.Suggestion)
	if dir == "" || d.Price <= 0 {
		return
	}
	td := currentTradeDayStr()
	if len(td) == 8 {
		td = td[:4] + "-" + td[4:6] + "-" + td[6:]
	}
	signalPerfAsync(func() {
		db := signalPerfDB()
		if db == nil {
			return
		}
		_ = signalPerfSave(db, &SignalPerfRecord{
			Source:       SignalPerfSourceDecision,
			StrategyKey:  "ai_decision",
			StrategyName: "AI买卖决策",
			Code:         d.Code,
			Name:         d.Name,
			Direction:    dir,
			TradeDate:    td,
			Score:        float64(d.Sentiment),
			TriggerPrice: d.Price,
			Reason:       d.Reason,
			RefID:        fmt.Sprint(d.ID),
		})
	})
}

func spDecisionDirection(s string) string {
	s = strings.TrimSpace(s)
	switch {
	case strings.Contains(s, "买入"), strings.Contains(s, "加仓"):
		return "buy"
	case strings.Contains(s, "卖出"), strings.Contains(s, "减仓"):
		return "sell"
	}
	return ""
}

func spToFloat(v interface{}) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case float32:
		return float64(x)
	case int:
		return float64(x)
	case int64:
		return float64(x)
	case json.Number:
		f, _ := x.Float64()
		return f
	case string:
		var f float64
		fmt.Sscanf(x, "%f", &f)
		return f
	}
	return 0
}

// normalizeSignalDate 统一为 YYYY-MM-DD；无法识别返回空串
func spNormDate(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 10 && s[4] == '-' && s[7] == '-' {
		return s[:10]
	}
	if len(s) >= 8 && isAllDigits(s[:8]) {
		return s[:4] + "-" + s[4:6] + "-" + s[6:8]
	}
	return ""
}

// ==================== 收盘后回填 T+1/T+3/T+5 ====================

type signalPerfBar struct {
	Date  string
	Close float64
	High  float64
	Low   float64
}

// signalPerfKlineFetcher 取不复权日K（升序）。单测可替换。
var signalPerfKlineFetcher = fetchSignalPerfDailyBars

func fetchSignalPerfDailyBars(code string, count int) ([]signalPerfBar, string, error) {
	if count < 10 {
		count = 10
	}
	if count > 640 {
		count = 640
	}
	// 1) 数据微服务（腾讯→新浪→同花顺…多源兜底），不复权，与触发价同口径
	path := fmt.Sprintf("/kline?code=%s&freq=daily&count=%d&adjust=none", url.QueryEscape(code), count)
	rows, err := fetchServiceDataArray(path, 15*time.Second)
	if err == nil && len(rows) > 0 {
		bars := make([]signalPerfBar, 0, len(rows))
		for _, r := range rows {
			m, ok := r.(map[string]interface{})
			if !ok {
				continue
			}
			b := signalPerfBar{Date: spNormDate(fmt.Sprint(m["date"])), Close: spToFloat(m["close"]), High: spToFloat(m["high"]), Low: spToFloat(m["low"])}
			if b.Date != "" && b.Close > 0 {
				bars = append(bars, b)
			}
		}
		if len(bars) > 0 {
			return bars, "dataservice", nil
		}
	}
	// 2) 东方财富不复权日K（仅 A 股）
	if isCNCode(code) {
		bars, e2 := fetchSignalPerfEastmoney(code, count)
		if e2 == nil && len(bars) > 0 {
			return bars, "eastmoney", nil
		}
		if err == nil {
			err = e2
		}
	}
	if err == nil {
		err = fmt.Errorf("无日K数据")
	}
	return nil, "", err
}

func fetchSignalPerfEastmoney(code string, count int) ([]signalPerfBar, error) {
	c := canonicalStockCode(code)
	prefix := "1."
	if strings.HasPrefix(c, "0") || strings.HasPrefix(c, "3") || strings.HasPrefix(c, "8") || strings.HasPrefix(c, "4") {
		prefix = "0."
	}
	u := fmt.Sprintf("https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=%s%s&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55&klt=101&fqt=0&lmt=%d", prefix, c, count)
	client := &http.Client{Timeout: 12 * time.Second}
	resp, err := client.Get(u)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	var em struct {
		Data struct {
			Klines []string `json:"klines"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &em); err != nil {
		return nil, err
	}
	bars := make([]signalPerfBar, 0, len(em.Data.Klines))
	for _, line := range em.Data.Klines {
		p := strings.Split(line, ",")
		if len(p) < 5 {
			continue
		}
		b := signalPerfBar{Date: spNormDate(p[0]), Close: spToFloat(p[2]), High: spToFloat(p[3]), Low: spToFloat(p[4])}
		if b.Date != "" && b.Close > 0 {
			bars = append(bars, b)
		}
	}
	return bars, nil
}

// signalPerfNow 便于单测固定时间
var signalPerfNow = func() time.Time { return time.Now().In(cstLoc) }

// completedBars 只保留已收盘的日K：今天的K线要到 15:05 (北京时间) 之后才算收盘
func spCompletedBars(bars []signalPerfBar, now time.Time) []signalPerfBar {
	today := now.Format("2006-01-02")
	closed := now.Hour() > 15 || (now.Hour() == 15 && now.Minute() >= 5)
	out := make([]signalPerfBar, 0, len(bars))
	for _, b := range bars {
		if b.Date > today || (b.Date == today && !closed) {
			continue
		}
		out = append(out, b)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	return out
}

func spRoundPct(v float64) *float64 {
	r := math.Round(v*100) / 100
	return &r
}

func spRoundPrice(v float64) *float64 {
	r := math.Round(v*1000) / 1000
	return &r
}

// applySignalPerfBars 用信号日之后的已收盘日K填充一条记录（纯函数，便于测试）。
// 返回是否有字段更新。T+N = 信号日之后该股第 N 根日K（停牌日没有K线，自然顺延）。
func spApplyBars(rec *SignalPerfRecord, bars []signalPerfBar) bool {
	after := make([]signalPerfBar, 0, 5)
	for _, b := range bars {
		if b.Date > rec.TradeDate {
			after = append(after, b)
			if len(after) == 5 {
				break
			}
		}
	}
	sign := 1.0
	if rec.Direction == "sell" {
		sign = -1.0
	}
	ret := func(close float64) *float64 {
		return spRoundPct(sign * (close - rec.TriggerPrice) / rec.TriggerPrice * 100)
	}

	changed := false
	set := func(n int, cp **float64, rp **float64, dp *string) {
		if *cp != nil || len(after) < n {
			return
		}
		b := after[n-1]
		*cp = spRoundPrice(b.Close)
		*rp = ret(b.Close)
		*dp = b.Date
		changed = true
	}
	set(1, &rec.Close1, &rec.Ret1, &rec.Date1)
	set(3, &rec.Close3, &rec.Ret3, &rec.Date3)
	set(5, &rec.Close5, &rec.Ret5, &rec.Date5)

	// 最大回撤：T+1..T+5 完整窗口内按方向计算的最差浮亏；窗口不完整时不算（显示未知）
	if rec.MaxDrawdown == nil && len(after) >= 5 {
		worst := 0.0
		for _, b := range after[:5] {
			adverse := b.Low
			if rec.Direction == "sell" {
				adverse = b.High
			}
			if adverse <= 0 {
				adverse = b.Close
			}
			dd := sign * (adverse - rec.TriggerPrice) / rec.TriggerPrice * 100
			if dd < worst {
				worst = dd
			}
		}
		rec.MaxDrawdown = spRoundPct(worst)
		changed = true
	}

	switch {
	case rec.Close1 != nil && rec.Close3 != nil && rec.Close5 != nil && rec.MaxDrawdown != nil:
		rec.Status = SignalPerfStatusDone
	case rec.Close1 != nil:
		rec.Status = SignalPerfStatusPartial
	}
	return changed
}

// signalPerfUnknownAfterDays 信号日之后超过这么多自然日仍补不齐，就标记为「未知」并停止重试
const signalPerfUnknownAfterDays = 30

var signalPerfBackfillMu sync.Mutex

// RunSignalPerfBackfill 回填所有未完成的信号，返回 (处理条数, 有更新条数)
func RunSignalPerfBackfill(db *gorm.DB, limit int) (int, int) {
	if db == nil {
		return 0, 0
	}
	signalPerfBackfillMu.Lock()
	defer signalPerfBackfillMu.Unlock()
	if limit <= 0 {
		limit = 500
	}
	now := signalPerfNow()
	var recs []SignalPerfRecord
	db.Where("status IN ?", []string{SignalPerfStatusPending, SignalPerfStatusPartial}).
		Where("trade_date < ?", now.Format("2006-01-02")).
		Order("trade_date ASC").Limit(limit).Find(&recs)
	if len(recs) == 0 {
		return 0, 0
	}

	byCode := map[string][]int{}
	for i := range recs {
		byCode[recs[i].Code] = append(byCode[recs[i].Code], i)
	}
	updated := 0
	for code, idxs := range byCode {
		oldest := recs[idxs[0]].TradeDate
		for _, i := range idxs {
			if recs[i].TradeDate < oldest {
				oldest = recs[i].TradeDate
			}
		}
		count := 20
		if t, err := time.ParseInLocation("2006-01-02", oldest, cstLoc); err == nil {
			count = int(now.Sub(t).Hours()/24) + 15
		}
		bars, src, err := signalPerfKlineFetcher(code, count)
		bars = spCompletedBars(bars, now)
		for _, i := range idxs {
			rec := &recs[i]
			ts := now
			rec.LastBackfillAt = &ts
			rec.BackfillAttempts++
			changed := false
			if err != nil {
				rec.BackfillNote = spTruncate("行情获取失败: "+err.Error(), 250)
			} else {
				changed = spApplyBars(rec, bars)
				if changed {
					rec.DataSource = src
					rec.BackfillNote = ""
				}
			}
			if rec.Status != SignalPerfStatusDone {
				if t, e := time.ParseInLocation("2006-01-02", rec.TradeDate, cstLoc); e == nil &&
					now.Sub(t) > signalPerfUnknownAfterDays*24*time.Hour {
					rec.Status = SignalPerfStatusUnknown
					if rec.BackfillNote == "" {
						rec.BackfillNote = fmt.Sprintf("信号日后 %d 天仍无完整行情（可能长期停牌或数据源缺失）", signalPerfUnknownAfterDays)
					}
				}
			}
			if changed {
				updated++
			}
			db.Model(&SignalPerfRecord{}).Where("id = ?", rec.ID).Updates(map[string]interface{}{
				"close1": rec.Close1, "close3": rec.Close3, "close5": rec.Close5,
				"ret1": rec.Ret1, "ret3": rec.Ret3, "ret5": rec.Ret5,
				"date1": rec.Date1, "date3": rec.Date3, "date5": rec.Date5,
				"max_drawdown": rec.MaxDrawdown, "status": rec.Status,
				"data_source": rec.DataSource, "backfill_note": rec.BackfillNote,
				"backfill_attempts": rec.BackfillAttempts, "last_backfill_at": rec.LastBackfillAt,
			})
		}
	}
	log.Printf("[信号跟踪] 回填完成：处理 %d 条，更新 %d 条", len(recs), updated)
	return len(recs), updated
}

func spTruncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

// StartSignalPerfScheduler 每个交易日 15:40 / 18:00 / 21:00（北京时间）回填一次，启动后 2 分钟补跑一次
func StartSignalPerfScheduler() {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[信号跟踪] 调度器异常退出: %v", r)
			}
		}()
		time.Sleep(2 * time.Minute)
		RunSignalPerfBackfill(signalPerfDB(), 500)
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		lastRun := ""
		for range ticker.C {
			now := time.Now().In(cstLoc)
			hm := now.Format("15:04")
			if hm != "15:40" && hm != "18:00" && hm != "21:00" {
				continue
			}
			key := now.Format("2006-01-02 ") + hm
			if key == lastRun {
				continue
			}
			lastRun = key
			RunSignalPerfBackfill(signalPerfDB(), 500)
		}
	}()
	log.Println("[信号跟踪] 回填调度器已启动 - 每日 15:40/18:00/21:00 (北京时间)")
}

// ==================== 统计 ====================

// SignalPerfStat 单个策略的表现；指标为 nil 表示没有可用样本（前端显示「未知」）
type SignalPerfStat struct {
	Source       string   `json:"source"`
	StrategyKey  string   `json:"strategy_key"`
	StrategyName string   `json:"strategy_name"`
	SignalCount  int      `json:"signal_count"`
	BuyCount     int      `json:"buy_count"`
	SellCount    int      `json:"sell_count"`
	UnknownCount int      `json:"unknown_count"`
	Evaluated1   int      `json:"evaluated_t1"`
	Evaluated3   int      `json:"evaluated_t3"`
	Evaluated5   int      `json:"evaluated_t5"`
	WinRate1     *float64 `json:"win_rate_t1"`
	WinRate3     *float64 `json:"win_rate_t3"`
	WinRate5     *float64 `json:"win_rate_t5"`
	AvgRet1      *float64 `json:"avg_ret_t1"`
	AvgRet3      *float64 `json:"avg_ret_t3"`
	AvgRet5      *float64 `json:"avg_ret_t5"`
	MaxDrawdown  *float64 `json:"max_drawdown"` // 区间内单笔最差回撤
	AvgDrawdown  *float64 `json:"avg_drawdown"`
	FirstDate    string   `json:"first_date"`
	LastDate     string   `json:"last_date"`
}

type signalPerfAcc struct {
	n    int
	wins int
	sum  float64
}

func (a *signalPerfAcc) add(v *float64) {
	if v == nil {
		return
	}
	a.n++
	a.sum += *v
	if *v > 0 {
		a.wins++
	}
}

func (a *signalPerfAcc) winRate() *float64 {
	if a.n == 0 {
		return nil
	}
	return spRoundPct(float64(a.wins) / float64(a.n) * 100)
}

func (a *signalPerfAcc) avg() *float64 {
	if a.n == 0 {
		return nil
	}
	return spRoundPct(a.sum / float64(a.n))
}

// aggregateSignalPerf 按策略汇总（纯函数）
func spAggregate(recs []SignalPerfRecord) []SignalPerfStat {
	type bucket struct {
		st         SignalPerfStat
		a1, a3, a5 signalPerfAcc
		dd         signalPerfAcc
		worst      *float64
	}
	m := map[string]*bucket{}
	order := []string{}
	for i := range recs {
		r := &recs[i]
		k := r.Source + "|" + r.StrategyKey
		b, ok := m[k]
		if !ok {
			b = &bucket{st: SignalPerfStat{Source: r.Source, StrategyKey: r.StrategyKey, StrategyName: r.StrategyName, FirstDate: r.TradeDate, LastDate: r.TradeDate}}
			m[k] = b
			order = append(order, k)
		}
		b.st.SignalCount++
		if r.Direction == "sell" {
			b.st.SellCount++
		} else {
			b.st.BuyCount++
		}
		if r.Status == SignalPerfStatusUnknown {
			b.st.UnknownCount++
		}
		if r.TradeDate < b.st.FirstDate {
			b.st.FirstDate = r.TradeDate
		}
		if r.TradeDate > b.st.LastDate {
			b.st.LastDate = r.TradeDate
		}
		b.a1.add(r.Ret1)
		b.a3.add(r.Ret3)
		b.a5.add(r.Ret5)
		if r.MaxDrawdown != nil {
			b.dd.add(r.MaxDrawdown)
			if b.worst == nil || *r.MaxDrawdown < *b.worst {
				v := *r.MaxDrawdown
				b.worst = &v
			}
		}
	}
	out := make([]SignalPerfStat, 0, len(order))
	for _, k := range order {
		b := m[k]
		s := b.st
		s.Evaluated1, s.Evaluated3, s.Evaluated5 = b.a1.n, b.a3.n, b.a5.n
		s.WinRate1, s.WinRate3, s.WinRate5 = b.a1.winRate(), b.a3.winRate(), b.a5.winRate()
		s.AvgRet1, s.AvgRet3, s.AvgRet5 = b.a1.avg(), b.a3.avg(), b.a5.avg()
		s.MaxDrawdown = b.worst
		s.AvgDrawdown = b.dd.avg()
		out = append(out, s)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].SignalCount != out[j].SignalCount {
			return out[i].SignalCount > out[j].SignalCount
		}
		return out[i].StrategyKey < out[j].StrategyKey
	})
	return out
}
