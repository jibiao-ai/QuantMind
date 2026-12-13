package handler

// qa_watch_alert_test.go — ② 自选股盯盘提醒的验收单测（补充 watch_alert_test.go 未覆盖的边界）。
// 行情、时间与外部推送全部用桩替换，不访问任何网络。

import (
	"fmt"
	"sync"
	"testing"
	"time"

	"quantmind/internal/model"
	"quantmind/internal/repository"

	"github.com/gin-gonic/gin"
)

func qaWASetup(t *testing.T) {
	t.Helper()
	qaSetupDB(t, &PushConfig{}, &WatchAlertRule{}, &WatchAlertEvent{}, &WatchAlertNotification{})
}

// qaWAStub 固定时间并替换行情与推送；返回行情调用次数与推送调用次数。
func qaWAStub(t *testing.T, now time.Time, quotes map[string]*watchAlertQuote) (fetches, pushes *int) {
	t.Helper()
	oldNow, oldFetch, oldPush := watchAlertNow, watchAlertFetchQuotes, watchAlertPushFn
	f, p := 0, 0
	var mu sync.Mutex
	watchAlertNow = func() time.Time { return now }
	watchAlertFetchQuotes = func([]string) map[string]*watchAlertQuote { mu.Lock(); f++; mu.Unlock(); return quotes }
	watchAlertPushFn = func(string) string { mu.Lock(); p++; mu.Unlock(); return "stub-ok" }
	t.Cleanup(func() { watchAlertNow, watchAlertFetchQuotes, watchAlertPushFn = oldNow, oldFetch, oldPush })
	return &f, &p
}

func qaWAEngine(uid uint, role string) *gin.Engine {
	r := qaRouter(uid, role)
	h := New()
	r.GET("/api/watch-alerts/meta", h.GetWatchAlertMeta)
	r.GET("/api/watch-alerts/rules", h.ListWatchAlertRules)
	r.POST("/api/watch-alerts/rules", h.CreateWatchAlertRule)
	r.PUT("/api/watch-alerts/rules/:id", h.UpdateWatchAlertRule)
	r.DELETE("/api/watch-alerts/rules/:id", h.DeleteWatchAlertRule)
	r.GET("/api/watch-alerts/notifications", h.ListWatchAlertNotifications)
	r.POST("/api/watch-alerts/notifications/read", h.ReadWatchAlertNotifications)
	r.POST("/api/watch-alerts/scan", h.RunWatchAlertScanNow)
	return r
}

var qaTradingDay10 = time.Date(2026, 12, 11, 10, 0, 0, 0, cstLoc) // 周五 10:00 CST

func qaWARule(t *testing.T, uid uint, code, typ string, th float64, push bool) WatchAlertRule {
	t.Helper()
	r := WatchAlertRule{UserID: uid, Code: code, Name: code, RuleType: typ, Threshold: th, Enabled: true, Push: push}
	if err := repository.DB.Create(&r).Error; err != nil {
		t.Fatal(err)
	}
	return r
}

func TestQAWatchAlertCreateGuards(t *testing.T) {
	qaWASetup(t)
	uid := qaUser(t, "wa_a", "user")
	r := qaWAEngine(uid, "user")

	// 不在自选股里 → 400
	if res := qaDo(t, r, "POST", "/api/watch-alerts/rules", map[string]interface{}{"code": "600519", "rule_type": "limit_up"}); res.Status != 400 {
		t.Fatalf("非自选股建规则应 400，got %d %s", res.Status, res.Msg)
	}
	repository.DB.Create(&model.WatchlistItem{UserID: uid, Code: "600519", Name: "贵州茅台"})

	// 非法类型 / 缺阈值 / 越界阈值 → 400
	bad := []map[string]interface{}{
		{"code": "600519", "rule_type": "nope"},
		{"code": "600519", "rule_type": "price_above"},
		{"code": "600519", "rule_type": "price_above", "threshold": -1},
		{"code": "600519", "rule_type": "change_pct_above", "threshold": 150},
		{"code": "600519", "rule_type": "volume_ratio_above", "threshold": 0},
	}
	for _, b := range bad {
		if res := qaDo(t, r, "POST", "/api/watch-alerts/rules", b); res.Status != 400 {
			t.Errorf("%v 应 400，got %d", b, res.Status)
		}
	}

	// 用非规范写法 sh600519 也能命中自选股；重复规则 → 400
	ok := qaDo(t, r, "POST", "/api/watch-alerts/rules", map[string]interface{}{"code": "sh600519", "rule_type": "price_above", "threshold": 1800})
	if ok.Status != 200 || ok.Code != 0 {
		t.Fatalf("合法规则应 200，got %d %s", ok.Status, ok.Msg)
	}
	dup := qaDo(t, r, "POST", "/api/watch-alerts/rules", map[string]interface{}{"code": "600519", "rule_type": "price_above", "threshold": 1800})
	if dup.Status != 400 {
		t.Fatalf("重复规则应 400，got %d", dup.Status)
	}
	// 默认启用、默认推送
	var got WatchAlertRule
	repository.DB.First(&got)
	if !got.Enabled || !got.Push || got.Code != "600519" {
		t.Fatalf("默认值不对: %+v", got)
	}
}

func TestQAWatchAlertRuleLimit200(t *testing.T) {
	qaWASetup(t)
	uid := qaUser(t, "wa_lim", "user")
	repository.DB.Create(&model.WatchlistItem{UserID: uid, Code: "000001", Name: "平安银行"})
	for i := 0; i < 200; i++ {
		qaWARule(t, uid, "000001", WatchAlertPriceAbove, float64(i+1), false)
	}
	r := qaWAEngine(uid, "user")
	res := qaDo(t, r, "POST", "/api/watch-alerts/rules", map[string]interface{}{"code": "000001", "rule_type": "price_above", "threshold": 999})
	if res.Status != 400 {
		t.Fatalf("第 201 条应 400，got %d", res.Status)
	}
}

func TestQAWatchAlertNotificationIsolation(t *testing.T) {
	qaWASetup(t)
	a := qaUser(t, "wa_na", "user")
	b := qaUser(t, "wa_nb", "user")
	for i := 0; i < 3; i++ {
		repository.DB.Create(&WatchAlertNotification{UserID: a, Title: fmt.Sprintf("A%d", i)})
	}
	nb := WatchAlertNotification{UserID: b, Title: "B0"}
	repository.DB.Create(&nb)

	ra := qaWAEngine(a, "user")
	var list struct {
		Items  []WatchAlertNotification `json:"items"`
		Unread int64                    `json:"unread"`
	}
	qaJSON(t, qaDo(t, ra, "GET", "/api/watch-alerts/notifications", nil).Data, &list)
	if len(list.Items) != 3 || list.Unread != 3 {
		t.Fatalf("A 应看到自己的 3 条未读，got %d/%d", len(list.Items), list.Unread)
	}
	// A 试图把 B 的通知标已读 → 不生效
	var upd struct{ Updated int64 }
	qaJSON(t, qaDo(t, ra, "POST", "/api/watch-alerts/notifications/read", map[string]interface{}{"ids": []uint{nb.ID}}).Data, &upd)
	if upd.Updated != 0 {
		t.Fatalf("不应能标记他人通知，updated=%d", upd.Updated)
	}
	// 全部已读只影响 A
	qaJSON(t, qaDo(t, ra, "POST", "/api/watch-alerts/notifications/read", map[string]interface{}{}).Data, &upd)
	if upd.Updated != 3 {
		t.Fatalf("全部已读应更新 3 条，got %d", upd.Updated)
	}
	var bRead WatchAlertNotification
	repository.DB.First(&bRead, nb.ID)
	if bRead.IsRead {
		t.Fatal("B 的通知被 A 的全部已读误标")
	}
	// unread=1 过滤
	qaJSON(t, qaDo(t, ra, "GET", "/api/watch-alerts/notifications?unread=1", nil).Data, &list)
	if len(list.Items) != 0 || list.Unread != 0 {
		t.Fatalf("已读后未读应为 0，got %d/%d", len(list.Items), list.Unread)
	}
}

func TestQAWatchAlertScanUnknownNeverFires(t *testing.T) {
	qaWASetup(t)
	uid := qaUser(t, "wa_unk", "user")
	// 港股：无量比、无涨跌停价
	q := &watchAlertQuote{Code: "hk00700", Price: 400, PreClose: 380, ChangePct: 5.26, QuoteDate: "20261211", Source: "tencent"}
	qaWAStub(t, qaTradingDay10, map[string]*watchAlertQuote{"hk00700": q})
	qaWARule(t, uid, "hk00700", WatchAlertLimitUp, 0, false)
	qaWARule(t, uid, "hk00700", WatchAlertLimitDown, 0, false)
	qaWARule(t, uid, "hk00700", WatchAlertVolRatioAbove, 1, false)

	hits, err := RunWatchAlertScan(true)
	if err != nil || hits != 0 {
		t.Fatalf("未知指标不应命中: hits=%d err=%v", hits, err)
	}
	var n int64
	repository.DB.Model(&WatchAlertNotification{}).Count(&n)
	if n != 0 {
		t.Fatalf("不应产生通知，got %d", n)
	}
	snap := watchAlertState.snapshot()
	if s, _ := snap["last_skipped"].(string); s == "" {
		t.Fatalf("扫描状态应记录未知原因，got %v", snap)
	}
}

func TestQAWatchAlertScanPushAndDisabled(t *testing.T) {
	qaWASetup(t)
	uid := qaUser(t, "wa_push", "user")
	q := &watchAlertQuote{Code: "600000", Name: "浦发银行", Price: 11, PreClose: 10, ChangePct: 10, LimitUp: 11, LimitDown: 9, VolumeRatio: 3, QuoteDate: "20261211", Source: "tencent"}
	_, pushes := qaWAStub(t, qaTradingDay10, map[string]*watchAlertQuote{"600000": q})

	withPush := qaWARule(t, uid, "600000", WatchAlertLimitUp, 0, true)
	noPush := qaWARule(t, uid, "600000", WatchAlertChangeAbove, 5, false)
	disabled := qaWARule(t, uid, "600000", WatchAlertVolRatioAbove, 2, false)
	repository.DB.Model(&WatchAlertRule{}).Where("id = ?", disabled.ID).Update("enabled", false)

	hits, err := RunWatchAlertScan(true)
	if err != nil || hits != 2 {
		t.Fatalf("应命中 2 条（停用规则不扫描），hits=%d err=%v", hits, err)
	}
	// 推送是异步的，等一下
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		var n WatchAlertNotification
		repository.DB.Where("rule_id = ?", withPush.ID).First(&n)
		if n.PushResult == "stub-ok" {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if *pushes != 1 {
		t.Fatalf("只有开了推送的规则应推送 1 次，got %d", *pushes)
	}
	var nNo WatchAlertNotification
	repository.DB.Where("rule_id = ?", noPush.ID).First(&nNo)
	if nNo.PushResult != "未推送" {
		t.Fatalf("未开推送的通知 push_result 应为「未推送」，got %q", nNo.PushResult)
	}
	var ev int64
	repository.DB.Model(&WatchAlertEvent{}).Where("rule_id = ?", disabled.ID).Count(&ev)
	if ev != 0 {
		t.Fatal("停用规则不应产生命中记录")
	}
}

func TestQAWatchAlertNoDateQuoteOutsideSession(t *testing.T) {
	qaWASetup(t)
	uid := qaUser(t, "wa_nd", "user")
	// 东财兜底：无时间戳；交易日 12:00 午休
	q := &watchAlertQuote{Code: "600036", Price: 40, PreClose: 36, ChangePct: 11, Source: "eastmoney"}
	qaWAStub(t, time.Date(2026, 12, 11, 12, 0, 0, 0, cstLoc), map[string]*watchAlertQuote{"600036": q})
	qaWARule(t, uid, "600036", WatchAlertChangeAbove, 5, false)
	if hits, _ := RunWatchAlertScan(true); hits != 0 {
		t.Fatalf("非交易时段无时间戳行情不应采信，hits=%d", hits)
	}
	// 同一行情放到 10:00 盘中则采信
	watchAlertNow = func() time.Time { return qaTradingDay10 }
	if hits, _ := RunWatchAlertScan(true); hits != 1 {
		t.Fatalf("盘中无时间戳行情应采信，hits=%d", hits)
	}
}

func TestQAWatchAlertPriceAboveAlreadyAbove(t *testing.T) {
	qaWASetup(t)
	uid := qaUser(t, "wa_above", "user")
	// 昨收 12 已在阈值 11 之上，今天 12.5 —— 不是「上穿」
	q := &watchAlertQuote{Code: "601318", Price: 12.5, PreClose: 12, ChangePct: 4.17, QuoteDate: "20261211", Source: "tencent"}
	qaWAStub(t, qaTradingDay10, map[string]*watchAlertQuote{"601318": q})
	qaWARule(t, uid, "601318", WatchAlertPriceAbove, 11, false)
	if hits, _ := RunWatchAlertScan(true); hits != 0 {
		t.Fatalf("已在阈值上方不应报上穿，hits=%d", hits)
	}
}

func TestQAWatchAlertConcurrentScanGuard(t *testing.T) {
	qaWASetup(t)
	uid := qaUser(t, "wa_cc", "user")
	release := make(chan struct{})
	entered := make(chan struct{}, 1)
	oldNow, oldFetch := watchAlertNow, watchAlertFetchQuotes
	watchAlertNow = func() time.Time { return qaTradingDay10 }
	watchAlertFetchQuotes = func([]string) map[string]*watchAlertQuote {
		entered <- struct{}{}
		<-release
		return nil
	}
	t.Cleanup(func() { watchAlertNow, watchAlertFetchQuotes = oldNow, oldFetch })
	qaWARule(t, uid, "600519", WatchAlertLimitUp, 0, false)

	done := make(chan struct{})
	go func() { RunWatchAlertScan(true); close(done) }()
	<-entered
	if _, err := RunWatchAlertScan(true); err == nil {
		t.Fatal("上一轮未结束时第二轮应被拒绝")
	}
	// 接口层返回 409
	r := qaWAEngine(uid, "admin")
	if res := qaDo(t, r, "POST", "/api/watch-alerts/scan", nil); res.Status != 409 {
		t.Fatalf("并发手动扫描应 409，got %d", res.Status)
	}
	close(release)
	<-done
}

func TestQAWatchAlertMeta(t *testing.T) {
	qaWASetup(t)
	uid := qaUser(t, "wa_meta", "user")
	var meta struct {
		Types []struct {
			Value         string `json:"value"`
			NeedThreshold bool   `json:"need_threshold"`
		} `json:"types"`
		Interval int `json:"interval"`
	}
	qaJSON(t, qaDo(t, qaWAEngine(uid, "user"), "GET", "/api/watch-alerts/meta", nil).Data, &meta)
	if len(meta.Types) != 7 || meta.Interval < 15 {
		t.Fatalf("meta 不对: %+v", meta)
	}
}
