package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func spTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:sp_%d?mode=memory&cache=shared", time.Now().UnixNano())),
		&gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	AutoMigrateSignalPerfModels(db)
	return db
}

func spF(v float64) *float64 { return &v }

func TestSignalPerfSaveValidatesAndDedups(t *testing.T) {
	db := spTestDB(t)
	base := SignalPerfRecord{Source: SignalPerfSourceOvernight, StrategyKey: "overnight_arbitrage", StrategyName: "隔夜套利",
		Code: "sh600519", Direction: "buy", TradeDate: "2026-12-01", TriggerPrice: 100, Reason: "first"}
	r1 := base
	if err := signalPerfSave(db, &r1); err != nil {
		t.Fatal(err)
	}
	if r1.Code != "600519" {
		t.Fatalf("code 未规范化: %s", r1.Code)
	}
	r2 := base
	r2.Reason = "second"
	r2.TriggerPrice = 120
	if err := signalPerfSave(db, &r2); err != nil {
		t.Fatal(err)
	}
	var all []SignalPerfRecord
	db.Find(&all)
	if len(all) != 1 || all[0].Reason != "first" || all[0].TriggerPrice != 100 {
		t.Fatalf("同日同策略同股应只保留首条: %+v", all)
	}
	bad := []SignalPerfRecord{
		{Source: "x", StrategyKey: "k", Code: "600000", Direction: "hold", TradeDate: "2026-12-01", TriggerPrice: 1},
		{Source: "x", StrategyKey: "k", Code: "600000", Direction: "buy", TradeDate: "2026-12-01", TriggerPrice: 0},
		{Source: "x", StrategyKey: "k", Code: "", Direction: "buy", TradeDate: "2026-12-01", TriggerPrice: 1},
	}
	for i := range bad {
		if err := signalPerfSave(db, &bad[i]); err == nil {
			t.Fatalf("case %d 应被拒绝", i)
		}
	}
}

func TestApplyBarsBuyAndSell(t *testing.T) {
	bars := []signalPerfBar{
		{"2026-11-30", 99, 100, 98}, {"2026-12-01", 100, 101, 99}, // 信号日
		{"2026-12-02", 102, 103, 97}, // T+1
		{"2026-12-03", 104, 105, 101},
		{"2026-12-04", 98, 106, 96}, // T+3
		{"2026-12-07", 101, 102, 100},
		{"2026-12-08", 110, 111, 105}, // T+5
		{"2026-12-09", 120, 121, 119},
	}
	buy := SignalPerfRecord{Direction: "buy", TradeDate: "2026-12-01", TriggerPrice: 100}
	if !spApplyBars(&buy, bars) {
		t.Fatal("应有更新")
	}
	if *buy.Ret1 != 2 || *buy.Ret3 != -2 || *buy.Ret5 != 10 || buy.Date5 != "2026-12-08" {
		t.Fatalf("buy 收益错误: %v %v %v %s", *buy.Ret1, *buy.Ret3, *buy.Ret5, buy.Date5)
	}
	if *buy.MaxDrawdown != -4 || buy.Status != SignalPerfStatusDone {
		t.Fatalf("buy 回撤/状态错误: %v %s", *buy.MaxDrawdown, buy.Status)
	}
	sell := SignalPerfRecord{Direction: "sell", TradeDate: "2026-12-01", TriggerPrice: 100}
	spApplyBars(&sell, bars)
	if *sell.Ret1 != -2 || *sell.Ret5 != -10 || *sell.MaxDrawdown != -11 {
		t.Fatalf("sell 方向应取反: %v %v %v", *sell.Ret1, *sell.Ret5, *sell.MaxDrawdown)
	}
}

func TestApplyBarsPartialStaysUnknown(t *testing.T) {
	r := SignalPerfRecord{Direction: "buy", TradeDate: "2026-12-01", TriggerPrice: 10}
	spApplyBars(&r, []signalPerfBar{{"2026-12-02", 11, 11, 9}, {"2026-12-03", 12, 12, 10}})
	if r.Ret1 == nil || r.Ret3 != nil || r.Ret5 != nil || r.MaxDrawdown != nil {
		t.Fatalf("只有两根K线时 T+3/T+5/回撤必须为空(未知): %+v", r)
	}
	if r.Status != SignalPerfStatusPartial {
		t.Fatalf("状态应为 partial: %s", r.Status)
	}
	// 没有任何后续K线：什么都不填
	r2 := SignalPerfRecord{Direction: "buy", TradeDate: "2026-12-01", TriggerPrice: 10, Status: SignalPerfStatusPending}
	if spApplyBars(&r2, nil) || r2.Status != SignalPerfStatusPending {
		t.Fatal("无行情不应改动记录")
	}
}

func TestCompletedBarsDropsTodayBeforeClose(t *testing.T) {
	bars := []signalPerfBar{{"2026-12-10", 1, 1, 1}, {"2026-12-11", 2, 2, 2}}
	at := func(h, m int) time.Time { return time.Date(2026, 12, 11, h, m, 0, 0, cstLoc) }
	if n := len(spCompletedBars(bars, at(14, 0))); n != 1 {
		t.Fatalf("盘中不应使用当日K线, got %d", n)
	}
	if n := len(spCompletedBars(bars, at(15, 10))); n != 2 {
		t.Fatalf("收盘后应使用当日K线, got %d", n)
	}
}

func TestRunBackfillWithStubFetcher(t *testing.T) {
	db := spTestDB(t)
	oldF, oldNow := signalPerfKlineFetcher, signalPerfNow
	defer func() { signalPerfKlineFetcher, signalPerfNow = oldF, oldNow }()
	signalPerfNow = func() time.Time { return time.Date(2026, 12, 10, 20, 0, 0, 0, cstLoc) }
	signalPerfKlineFetcher = func(code string, n int) ([]signalPerfBar, string, error) {
		if code == "000001" {
			return nil, "", fmt.Errorf("network down")
		}
		return []signalPerfBar{{"2026-12-02", 11, 11, 9.5}, {"2026-12-03", 11, 11, 10}, {"2026-12-04", 12, 12, 11},
			{"2026-12-07", 12, 12, 11}, {"2026-12-08", 13, 13, 12}}, "stub", nil
	}
	for _, c := range []string{"600000", "000001"} {
		if err := signalPerfSave(db, &SignalPerfRecord{Source: "s", StrategyKey: "k", Code: c, Direction: "buy", TradeDate: "2026-12-01", TriggerPrice: 10}); err != nil {
			t.Fatal(err)
		}
	}
	// 一条很老的、行情始终拿不到的信号 → 超期后标为 unknown
	_ = signalPerfSave(db, &SignalPerfRecord{Source: "s", StrategyKey: "k", Code: "000001", Direction: "buy", TradeDate: "2026-10-01", TriggerPrice: 10})

	total, updated := RunSignalPerfBackfill(db, 100)
	if total != 3 || updated != 1 {
		t.Fatalf("total=%d updated=%d", total, updated)
	}
	var ok, failed, old SignalPerfRecord
	db.Where("code = ?", "600000").First(&ok)
	db.Where("code = ? AND trade_date = ?", "000001", "2026-12-01").First(&failed)
	db.Where("code = ? AND trade_date = ?", "000001", "2026-10-01").First(&old)
	if ok.Status != SignalPerfStatusDone || ok.Ret5 == nil || *ok.Ret5 != 30 || ok.DataSource != "stub" {
		t.Fatalf("成功回填错误: %+v", ok)
	}
	if failed.Status != SignalPerfStatusPending || failed.Ret1 != nil || !strings.Contains(failed.BackfillNote, "network down") {
		t.Fatalf("失败时不应填数: %+v", failed)
	}
	if old.Status != SignalPerfStatusUnknown || old.Ret1 != nil {
		t.Fatalf("超期应为 unknown: %+v", old)
	}
}

func TestAggregate(t *testing.T) {
	recs := []SignalPerfRecord{
		{Source: "a", StrategyKey: "k1", StrategyName: "K1", Direction: "buy", TradeDate: "2026-12-01", Ret1: spF(2), Ret3: spF(-1), MaxDrawdown: spF(-3), Status: "done"},
		{Source: "a", StrategyKey: "k1", StrategyName: "K1", Direction: "sell", TradeDate: "2026-12-03", Ret1: spF(-4), MaxDrawdown: spF(-5), Status: "partial"},
		{Source: "a", StrategyKey: "k1", StrategyName: "K1", Direction: "buy", TradeDate: "2026-12-02", Status: "unknown"},
		{Source: "b", StrategyKey: "k2", StrategyName: "K2", Direction: "buy", TradeDate: "2026-12-05", Status: "pending"},
	}
	out := spAggregate(recs)
	if len(out) != 2 || out[0].StrategyKey != "k1" {
		t.Fatalf("%+v", out)
	}
	k1 := out[0]
	if k1.SignalCount != 3 || k1.BuyCount != 2 || k1.SellCount != 1 || k1.UnknownCount != 1 || k1.Evaluated1 != 2 {
		t.Fatalf("计数错误 %+v", k1)
	}
	if *k1.WinRate1 != 50 || *k1.AvgRet1 != -1 || *k1.WinRate3 != 0 || k1.WinRate5 != nil {
		t.Fatalf("胜率/均值错误 %+v", k1)
	}
	if *k1.MaxDrawdown != -5 || *k1.AvgDrawdown != -4 || k1.FirstDate != "2026-12-01" || k1.LastDate != "2026-12-03" {
		t.Fatalf("回撤/日期错误 %+v", k1)
	}
	if out[1].WinRate1 != nil || out[1].AvgRet1 != nil || out[1].MaxDrawdown != nil {
		t.Fatal("无样本时指标必须为 nil（未知）")
	}
}

func TestDecisionDirection(t *testing.T) {
	cases := map[string]string{"买入": "buy", "加仓": "buy", "卖出": "sell", "减仓": "sell", "观望": "", "": ""}
	for in, want := range cases {
		if got := spDecisionDirection(in); got != want {
			t.Fatalf("%q => %q, want %q", in, got, want)
		}
	}
}

func spServe(t *testing.T, db *gorm.DB, url string) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	old := signalPerfDB
	signalPerfDB = func() *gorm.DB { return db }
	defer func() { signalPerfDB = old }()
	h := &Handler{}
	r := gin.New()
	r.GET("/api/signal-perf/summary", h.GetSignalPerfSummary)
	r.GET("/api/signal-perf/signals", h.GetSignalPerfSignals)
	r.GET("/api/signal-perf/export", h.ExportSignalPerfCSV)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
	return w
}

func spSeed(t *testing.T, db *gorm.DB) {
	for i, d := range []string{"2026-11-20", "2026-12-01", "2026-12-02"} {
		r := SignalPerfRecord{Source: SignalPerfSourceCompass, StrategyKey: "compass_s01", StrategyName: "金策·MA均线突破",
			Code: fmt.Sprintf("60000%d", i), Name: "测试", Direction: "buy", TradeDate: d, TriggerPrice: 10, Reason: "=cmd|calc"}
		if err := signalPerfSave(db, &r); err != nil {
			t.Fatal(err)
		}
	}
	db.Model(&SignalPerfRecord{}).Where("trade_date = ?", "2026-12-01").Updates(map[string]interface{}{"ret1": 3.5, "status": "partial"})
}

func TestSignalPerfHandlers(t *testing.T) {
	db := spTestDB(t)
	spSeed(t, db)

	w := spServe(t, db, "/api/signal-perf/summary?start=2026-12-01&end=2026-12-31")
	if w.Code != 200 {
		t.Fatalf("summary %d %s", w.Code, w.Body.String())
	}
	var sum struct {
		Code int `json:"code"`
		Data struct {
			Strategies   []SignalPerfStat `json:"strategies"`
			TotalSignals int              `json:"total_signals"`
		} `json:"data"`
	}
	json.Unmarshal(w.Body.Bytes(), &sum)
	if sum.Data.TotalSignals != 2 || len(sum.Data.Strategies) != 1 || *sum.Data.Strategies[0].WinRate1 != 100 || sum.Data.Strategies[0].WinRate3 != nil {
		t.Fatalf("summary 错误: %s", w.Body.String())
	}

	if w := spServe(t, db, "/api/signal-perf/summary?start=2026-13-01"); w.Code != 400 {
		t.Fatalf("非法日期应 400, got %d", w.Code)
	}
	if w := spServe(t, db, "/api/signal-perf/summary?start=2026-12-05&end=2026-12-01"); w.Code != 400 {
		t.Fatalf("起止颠倒应 400, got %d", w.Code)
	}

	w = spServe(t, db, "/api/signal-perf/signals?page_size=2")
	var list struct {
		Data struct {
			Items []SignalPerfRecord `json:"items"`
			Total int64              `json:"total"`
		} `json:"data"`
	}
	json.Unmarshal(w.Body.Bytes(), &list)
	if w.Code != 200 || list.Data.Total != 3 || len(list.Data.Items) != 2 || list.Data.Items[0].TradeDate != "2026-12-02" {
		t.Fatalf("signals 错误: %s", w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `"ret_t3":null`) {
		t.Fatal("未回填字段应序列化为 null")
	}

	w = spServe(t, db, "/api/signal-perf/export?code=sh600001")
	body := w.Body.String()
	if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/csv") || !strings.HasPrefix(body, "\xEF\xBB\xBF信号日期") {
		t.Fatalf("export 错误: %d %q", w.Code, w.Header().Get("Content-Type"))
	}
	if strings.Count(body, "\n") != 2 || !strings.Contains(body, ",3.5,") || !strings.Contains(body, "未知") || !strings.Contains(body, "'=cmd|calc") {
		t.Fatalf("CSV 内容错误:\n%s", body)
	}
}
