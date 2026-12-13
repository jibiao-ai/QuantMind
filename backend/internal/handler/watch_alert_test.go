package handler

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"quantmind/internal/model"
	"quantmind/internal/repository"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// ---------- 测试夹具 ----------

func watchAlertTestDB(t *testing.T) {
	t.Helper()
	dsn := fmt.Sprintf("file:wa_%d?mode=memory&cache=shared", time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, _ := db.DB()
	sqlDB.SetMaxOpenConns(1)
	if err := db.AutoMigrate(&model.WatchlistItem{}, &model.AuditLog{}, &PushConfig{}); err != nil {
		t.Fatal(err)
	}
	AutoMigrateWatchAlertModels(db)
	old := repository.DB
	repository.DB = db
	t.Cleanup(func() { repository.DB = old; sqlDB.Close() })
}

func watchAlertTestRouter(uid uint) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("user_id", uid); c.Set("role", "user"); c.Next() })
	h := New()
	r.GET("/api/watch-alerts/meta", h.GetWatchAlertMeta)
	r.GET("/api/watch-alerts/rules", h.ListWatchAlertRules)
	r.POST("/api/watch-alerts/rules", h.CreateWatchAlertRule)
	r.PUT("/api/watch-alerts/rules/:id", h.UpdateWatchAlertRule)
	r.DELETE("/api/watch-alerts/rules/:id", h.DeleteWatchAlertRule)
	r.GET("/api/watch-alerts/notifications", h.ListWatchAlertNotifications)
	r.POST("/api/watch-alerts/notifications/read", h.ReadWatchAlertNotifications)
	return r
}

func doJSON(r *gin.Engine, method, path string, body interface{}) (int, map[string]interface{}) {
	var buf bytes.Buffer
	if body != nil {
		json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	out := map[string]interface{}{}
	json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func f64(v float64) *float64 { return &v }

// 固定在某交易日 10:00 CST，并替换行情/推送
func watchAlertStub(t *testing.T, quotes map[string]*watchAlertQuote) *int {
	t.Helper()
	oldNow, oldFetch, oldPush := watchAlertNow, watchAlertFetchQuotes, watchAlertPushFn
	watchAlertNow = func() time.Time { return time.Date(2026, 12, 11, 10, 0, 0, 0, cstLoc) }
	calls := 0
	watchAlertFetchQuotes = func(codes []string) map[string]*watchAlertQuote { calls++; return quotes }
	watchAlertPushFn = func(string) string { return "stub" }
	t.Cleanup(func() { watchAlertNow, watchAlertFetchQuotes, watchAlertPushFn = oldNow, oldFetch, oldPush })
	return &calls
}

// ---------- 纯函数 ----------

func TestWatchAlertEvaluate(t *testing.T) {
	q := &watchAlertQuote{Price: 10.5, PreClose: 10, ChangePct: 5, VolumeRatio: 2.5, LimitUp: 11, LimitDown: 9}
	cases := []struct {
		name    string
		typ     string
		th      float64
		q       *watchAlertQuote
		prev    float64
		hit     bool
		unknown bool
	}{
		{"上穿命中", WatchAlertPriceAbove, 10.2, q, 10.1, true, false},
		{"已在上方不算上穿", WatchAlertPriceAbove, 10.2, q, 10.3, false, false},
		{"下穿命中", WatchAlertPriceBelow, 10.6, q, 10.8, true, false},
		{"下穿未穿", WatchAlertPriceBelow, 10.0, q, 10.8, false, false},
		{"无参考价", WatchAlertPriceAbove, 10.2, q, 0, false, true},
		{"涨幅命中", WatchAlertChangeAbove, 5, q, 0, true, false},
		{"涨幅未到", WatchAlertChangeAbove, 6, q, 0, false, false},
		{"跌幅命中", WatchAlertChangeBelow, 3, &watchAlertQuote{Price: 9.6, ChangePct: -4}, 0, true, false},
		{"跌幅未到", WatchAlertChangeBelow, 5, &watchAlertQuote{Price: 9.6, ChangePct: -4}, 0, false, false},
		{"量比命中", WatchAlertVolRatioAbove, 2, q, 0, true, false},
		{"量比未知不触发", WatchAlertVolRatioAbove, 2, &watchAlertQuote{Price: 10}, 0, false, true},
		{"涨停命中", WatchAlertLimitUp, 0, &watchAlertQuote{Price: 11, LimitUp: 11}, 0, true, false},
		{"涨停价未知", WatchAlertLimitUp, 0, &watchAlertQuote{Price: 11}, 0, false, true},
		{"跌停命中", WatchAlertLimitDown, 0, &watchAlertQuote{Price: 9, LimitDown: 9}, 0, true, false},
		{"无行情", WatchAlertChangeAbove, 1, nil, 0, false, true},
	}
	for _, c := range cases {
		hit, _, unk := watchAlertEvaluate(c.typ, c.th, c.q, c.prev)
		if hit != c.hit || (unk != "") != c.unknown {
			t.Errorf("%s: hit=%v unknown=%q, want hit=%v unknown=%v", c.name, hit, unk, c.hit, c.unknown)
		}
	}
}

func TestWatchAlertDateFromTime(t *testing.T) {
	cases := map[string]string{
		"20261211150003":      "20261211",
		"2026/12/11 16:08:39": "20261211",
		"2026-12-11 15:00:03": "20261211",
		"":                    "",
		"15:00":               "",
	}
	for in, want := range cases {
		if got := watchAlertDateFromTime(in); got != want {
			t.Errorf("%q => %q want %q", in, got, want)
		}
	}
}

func TestWatchAlertValidate(t *testing.T) {
	if watchAlertValidate("bogus", f64(1)) == "" {
		t.Error("unknown type should fail")
	}
	if watchAlertValidate(WatchAlertPriceAbove, nil) == "" {
		t.Error("missing threshold should fail")
	}
	if watchAlertValidate(WatchAlertChangeAbove, f64(150)) == "" {
		t.Error("change pct > 100 should fail")
	}
	if watchAlertValidate(WatchAlertLimitUp, nil) != "" {
		t.Error("limit_up needs no threshold")
	}
	if watchAlertValidate(WatchAlertVolRatioAbove, f64(2)) != "" {
		t.Error("valid volume ratio rejected")
	}
}

func TestWatchAlertInSession(t *testing.T) {
	at := func(h, m int) time.Time { return time.Date(2026, 12, 11, h, m, 0, 0, cstLoc) }
	for _, c := range []struct {
		t  time.Time
		in bool
	}{{at(9, 29), false}, {at(9, 30), true}, {at(11, 31), false}, {at(13, 0), true}, {at(15, 0), true}, {at(15, 1), false}} {
		if watchAlertInSession(c.t) != c.in {
			t.Errorf("%v in=%v", c.t, !c.in)
		}
	}
}

// ---------- handler ----------

func TestWatchAlertRuleCRUD(t *testing.T) {
	watchAlertTestDB(t)
	repository.DB.Create(&model.WatchlistItem{UserID: 1, Code: "600519", Name: "贵州茅台"})
	r := watchAlertTestRouter(1)

	// 不在自选里的股票不能建规则
	if code, _ := doJSON(r, "POST", "/api/watch-alerts/rules", gin.H{"code": "000001", "rule_type": WatchAlertLimitUp}); code != 400 {
		t.Fatalf("non-watchlist stock: got %d want 400", code)
	}
	// 阈值缺失
	if code, _ := doJSON(r, "POST", "/api/watch-alerts/rules", gin.H{"code": "600519", "rule_type": WatchAlertPriceAbove}); code != 400 {
		t.Fatalf("missing threshold: got %d", code)
	}
	// 正常创建（sh 前缀会被规范化）
	code, body := doJSON(r, "POST", "/api/watch-alerts/rules", gin.H{"code": "sh600519", "rule_type": WatchAlertPriceAbove, "threshold": 1800, "push": false})
	if code != 200 {
		t.Fatalf("create: %d %v", code, body)
	}
	data := body["data"].(map[string]interface{})
	id := int(data["id"].(float64))
	if data["code"] != "600519" || data["enabled"] != true || data["push"] != false {
		t.Fatalf("unexpected rule: %v", data)
	}
	// 重复规则
	if code, _ := doJSON(r, "POST", "/api/watch-alerts/rules", gin.H{"code": "600519", "rule_type": WatchAlertPriceAbove, "threshold": 1800}); code != 400 {
		t.Fatalf("duplicate: got %d", code)
	}
	// 列表
	_, body = doJSON(r, "GET", "/api/watch-alerts/rules", nil)
	if n := len(body["data"].([]interface{})); n != 1 {
		t.Fatalf("list len=%d", n)
	}
	// 停用
	code, body = doJSON(r, "PUT", fmt.Sprintf("/api/watch-alerts/rules/%d", id), gin.H{"enabled": false})
	if code != 200 || body["data"].(map[string]interface{})["enabled"] != false {
		t.Fatalf("disable: %d %v", code, body)
	}
	// 其他用户看不到、改不了、删不了
	other := watchAlertTestRouter(2)
	_, body = doJSON(other, "GET", "/api/watch-alerts/rules", nil)
	if n := len(body["data"].([]interface{})); n != 0 {
		t.Fatalf("other user sees %d rules", n)
	}
	if code, _ := doJSON(other, "PUT", fmt.Sprintf("/api/watch-alerts/rules/%d", id), gin.H{"enabled": true}); code != 404 {
		t.Fatalf("other user update: %d", code)
	}
	if code, _ := doJSON(other, "DELETE", fmt.Sprintf("/api/watch-alerts/rules/%d", id), nil); code != 404 {
		t.Fatalf("other user delete: %d", code)
	}
	// 删除
	if code, _ := doJSON(r, "DELETE", fmt.Sprintf("/api/watch-alerts/rules/%d", id), nil); code != 200 {
		t.Fatalf("delete: %d", code)
	}
	_, body = doJSON(r, "GET", "/api/watch-alerts/rules", nil)
	if n := len(body["data"].([]interface{})); n != 0 {
		t.Fatalf("after delete len=%d", n)
	}
	// meta
	if code, body := doJSON(r, "GET", "/api/watch-alerts/meta", nil); code != 200 || len(body["data"].(map[string]interface{})["types"].([]interface{})) != 7 {
		t.Fatalf("meta: %d %v", code, body)
	}
}

// ---------- service：扫描 + 当日去重 + 站内通知 ----------

func TestWatchAlertScanDedupAndNotify(t *testing.T) {
	watchAlertTestDB(t)
	quotes := map[string]*watchAlertQuote{
		"600519": {Code: "600519", Name: "贵州茅台", Price: 1650, PreClose: 1500, ChangePct: 10, LimitUp: 1650, VolumeRatio: 3.1, QuoteDate: "20261211", Source: "tencent"},
	}
	calls := watchAlertStub(t, quotes)
	rules := []WatchAlertRule{
		{UserID: 1, Code: "600519", Name: "贵州茅台", RuleType: WatchAlertLimitUp, Enabled: true},
		{UserID: 1, Code: "600519", Name: "贵州茅台", RuleType: WatchAlertVolRatioAbove, Threshold: 5, Enabled: true}, // 不命中
		{UserID: 1, Code: "600519", Name: "贵州茅台", RuleType: WatchAlertPriceAbove, Threshold: 1600, Enabled: true}, // 昨收1500→1650 上穿
	}
	for i := range rules {
		repository.DB.Create(&rules[i])
	}
	// 停用的规则不扫描
	disabled := WatchAlertRule{UserID: 1, Code: "600519", RuleType: WatchAlertChangeAbove, Threshold: 1, Enabled: true}
	repository.DB.Create(&disabled)
	repository.DB.Model(&disabled).Update("enabled", false)

	hits, err := RunWatchAlertScan(true)
	if err != nil || hits != 2 {
		t.Fatalf("first scan hits=%d err=%v, want 2", hits, err)
	}
	// 同一交易日再扫：已命中的规则不再触发
	hits, _ = RunWatchAlertScan(true)
	if hits != 0 {
		t.Fatalf("second scan hits=%d, want 0 (dedup)", hits)
	}
	var evCnt, nCnt int64
	repository.DB.Model(&WatchAlertEvent{}).Count(&evCnt)
	repository.DB.Model(&WatchAlertNotification{}).Count(&nCnt)
	if evCnt != 2 || nCnt != 2 {
		t.Fatalf("events=%d notifications=%d, want 2/2", evCnt, nCnt)
	}
	if *calls != 2 {
		t.Fatalf("quote fetch calls=%d", *calls)
	}
	// 唯一索引兜底：直接重复写同一 rule+date 必须失败
	if err := repository.DB.Create(&WatchAlertEvent{RuleID: rules[0].ID, TradeDate: "20261211"}).Error; err == nil {
		t.Fatal("unique index on (rule_id, trade_date) missing")
	}

	// 通知接口
	r := watchAlertTestRouter(1)
	_, body := doJSON(r, "GET", "/api/watch-alerts/notifications", nil)
	d := body["data"].(map[string]interface{})
	if d["unread"].(float64) != 2 || len(d["items"].([]interface{})) != 2 {
		t.Fatalf("notifications: %v", d)
	}
	doJSON(r, "POST", "/api/watch-alerts/notifications/read", gin.H{})
	_, body = doJSON(r, "GET", "/api/watch-alerts/notifications?unread=1", nil)
	if body["data"].(map[string]interface{})["unread"].(float64) != 0 {
		t.Fatal("mark all read failed")
	}
	// 其他用户看不到
	_, body = doJSON(watchAlertTestRouter(2), "GET", "/api/watch-alerts/notifications", nil)
	if len(body["data"].(map[string]interface{})["items"].([]interface{})) != 0 {
		t.Fatal("notification leaked to other user")
	}
}

func TestWatchAlertScanSkipsStaleQuote(t *testing.T) {
	watchAlertTestDB(t)
	// 行情日期是前一天（停牌/休市）→ 不触发
	watchAlertStub(t, map[string]*watchAlertQuote{
		"000001": {Code: "000001", Price: 11, PreClose: 10, ChangePct: 10, LimitUp: 11, QuoteDate: "20261210"},
	})
	repository.DB.Create(&WatchAlertRule{UserID: 1, Code: "000001", RuleType: WatchAlertLimitUp, Enabled: true})
	hits, _ := RunWatchAlertScan(true)
	if hits != 0 {
		t.Fatalf("stale quote triggered %d hits", hits)
	}
	if s := watchAlertState.snapshot()["last_skipped"].(string); s == "" {
		t.Fatal("skip reason not recorded")
	}
}

func TestWatchAlertCrossUsesLastSeenPrice(t *testing.T) {
	watchAlertTestDB(t)
	q := &watchAlertQuote{Code: "000001", Price: 10.5, PreClose: 10, QuoteDate: "20261211"}
	watchAlertStub(t, map[string]*watchAlertQuote{"000001": q})
	// 上一次扫描时已是 10.6（同一天），现在 10.5 → 对 10.3 不是上穿
	repository.DB.Create(&WatchAlertRule{UserID: 1, Code: "000001", RuleType: WatchAlertPriceAbove, Threshold: 10.3, Enabled: true, LastPrice: 10.6, LastPriceDate: "20261211"})
	if hits, _ := RunWatchAlertScan(true); hits != 0 {
		t.Fatalf("should not fire when already above, hits=%d", hits)
	}
	// 跌回 10.2 再涨到 10.4 → 上穿
	q.Price = 10.2
	RunWatchAlertScan(true)
	q.Price = 10.4
	if hits, _ := RunWatchAlertScan(true); hits != 1 {
		t.Fatalf("cross up not detected, hits=%d", hits)
	}
}
