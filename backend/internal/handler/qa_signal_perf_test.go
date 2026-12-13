package handler

// qa_signal_perf_test.go — ① 策略信号跟踪与胜率统计的验收单测（补充 signal_perf_test.go 未覆盖的边界）。
// 行情、时间全部用桩替换，不访问网络。
// TestQASignalPerfMySQL 需要真实 MySQL：QA_MYSQL_DSN='quantmind:quantmind123@tcp(127.0.0.1:3306)/quantmind?charset=utf8mb4&parseTime=True&loc=Local'

import (
	"encoding/csv"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"quantmind/internal/model"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func qaSPSetup(t *testing.T) *gorm.DB {
	t.Helper()
	db := qaSetupDB(t, &SignalPerfRecord{}, &model.AIStockPick{}, &model.StrategySignal{})
	old := signalPerfDB
	signalPerfDB = func() *gorm.DB { return db }
	t.Cleanup(func() { signalPerfDB = old })
	return db
}

func qaSPStub(t *testing.T, now time.Time, fetch func(string, int) ([]signalPerfBar, string, error)) {
	t.Helper()
	oldNow, oldFetch := signalPerfNow, signalPerfKlineFetcher
	signalPerfNow = func() time.Time { return now }
	signalPerfKlineFetcher = fetch
	t.Cleanup(func() { signalPerfNow, signalPerfKlineFetcher = oldNow, oldFetch })
}

func qaSPRec(code, date, dir string, price float64) *SignalPerfRecord {
	return &SignalPerfRecord{Source: SignalPerfSourceCompass, StrategyKey: "compass_qa", StrategyName: "金策·QA",
		Code: code, Name: code, Direction: dir, TradeDate: date, TriggerPrice: price, Reason: "qa"}
}

func qaWaitCount(t *testing.T, db *gorm.DB, want int64) {
	t.Helper()
	var n int64
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		db.Model(&SignalPerfRecord{}).Count(&n)
		if n == want {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("signal_perf_records 期望 %d 条，实际 %d", want, n)
}

// 数据真实性：演示数据表 strategy_signals 里有再多记录，也不能进入策略表现
func TestQASignalPerfIgnoresDemoSignals(t *testing.T) {
	db := qaSPSetup(t)
	for i := 0; i < 20; i++ {
		db.Create(&model.StrategySignal{StrategyName: "dragon_board", Code: "600519", Signal: "buy", Score: 90, TradeDate: "2026-12-01"})
	}
	uid := qaUser(t, "sp_u", "user")
	r := qaRouter(uid, "user")
	r.GET("/api/signal-perf/summary", New().GetSignalPerfSummary)
	res := qaDo(t, r, "GET", "/api/signal-perf/summary", nil)
	var out struct {
		Strategies   []SignalPerfStat `json:"strategies"`
		TotalSignals int              `json:"total_signals"`
	}
	qaJSON(t, res.Data, &out)
	if res.Status != 200 || out.TotalSignals != 0 || len(out.Strategies) != 0 {
		t.Fatalf("演示信号不应进入统计：status=%d total=%d", res.Status, out.TotalSignals)
	}
}

func TestQASignalPerfSaveRejectsBadInput(t *testing.T) {
	db := qaSPSetup(t)
	bad := []*SignalPerfRecord{
		qaSPRec("", "2026-12-01", "buy", 10),
		qaSPRec("600000", "", "buy", 10),
		qaSPRec("600000", "2026-12-01", "hold", 10),
		qaSPRec("600000", "2026-12-01", "buy", 0),
		qaSPRec("600000", "2026-12-01", "buy", -3),
	}
	for i, r := range bad {
		if err := signalPerfSave(db, r); err == nil {
			t.Errorf("第 %d 条非法信号应被拒绝: %+v", i, r)
		}
	}
	// sh600000 与 600000 归一后视为同一只，同日只记首条，首条的触发价不被覆盖
	a := qaSPRec("sh600000", "2026-12-01", "buy", 10)
	b := qaSPRec("600000", "2026-12-01", "buy", 99)
	if err := signalPerfSave(db, a); err != nil {
		t.Fatal(err)
	}
	if err := signalPerfSave(db, b); err != nil {
		t.Fatalf("重复信号应静默忽略，不应报错: %v", err)
	}
	var rows []SignalPerfRecord
	db.Find(&rows)
	if len(rows) != 1 || rows[0].TriggerPrice != 10 || rows[0].Code != "600000" {
		t.Fatalf("去重/归一错误: %+v", rows)
	}
	// 同股同日但方向不同（不同策略）是两条
	c := qaSPRec("600000", "2026-12-01", "sell", 10)
	c.StrategyKey = "compass_other"
	signalPerfSave(db, c)
	qaWaitCount(t, db, 2)
}

func TestQASignalPerfHooksAsyncAndFiltered(t *testing.T) {
	db := qaSPSetup(t)
	// 隔夜套利批次 → 逐只买入信号
	db.Create(&model.AIStockPick{BatchID: "20261211_1430", Code: "600000", Name: "浦发银行", ClosePrice: 10.5, Score: 88, TradeDate: "2026-12-11"})
	db.Create(&model.AIStockPick{BatchID: "20261211_1430", Code: "000001", Name: "平安银行", ClosePrice: 12.3, Score: 80, TradeDate: "2026-12-11"})
	db.Create(&model.AIStockPick{BatchID: "other", Code: "600036", Name: "招商银行", ClosePrice: 40, TradeDate: "2026-12-11"})
	signalPerfFromAIStockBatch("20261211_1430")
	qaWaitCount(t, db, 2)
	// 再跑一次同一批次不会重复
	signalPerfFromAIStockBatch("20261211_1430")
	time.Sleep(100 * time.Millisecond)
	qaWaitCount(t, db, 2)

	// AI 决策：观望不记、价格为 0 不记、卖出记 sell
	signalPerfFromDecision(StockDecision{Code: "600519", Name: "贵州茅台", Suggestion: "观望", Price: 1500})
	signalPerfFromDecision(StockDecision{Code: "600519", Name: "贵州茅台", Suggestion: "买入", Price: 0})
	signalPerfFromDecision(StockDecision{Code: "600519", Name: "贵州茅台", Suggestion: "建议减仓", Price: 1500})
	qaWaitCount(t, db, 3)
	var dec SignalPerfRecord
	db.Where("source = ?", SignalPerfSourceDecision).First(&dec)
	if dec.Direction != "sell" || len(dec.TradeDate) != 10 || dec.TradeDate[4] != '-' {
		t.Fatalf("AI 决策信号字段不对: dir=%s date=%s", dec.Direction, dec.TradeDate)
	}

	// 金策罗盘：非日线不记；hold 不记；buy/sell 各记一条，触发价=最后一根收盘
	kl := []map[string]interface{}{{"date": "2026-12-10", "close": 9.0}, {"date": "20261211", "close": "10.20"}}
	zs := &ZhongshuResult{Signals: []StrategySignal{
		{StrategyID: "s01", StrategyName: "均线", Signal: "buy", Strength: 0.8},
		{StrategyID: "s02", StrategyName: "背离", Signal: "hold", Strength: 0.5},
		{StrategyID: "s03", StrategyName: "破位", Signal: "sell", Strength: 0.6},
	}}
	signalPerfFromCompass("600036", "招商银行", "week", kl, zs)
	signalPerfFromCompass("600036", "招商银行", "day", kl, zs)
	qaWaitCount(t, db, 5)
	var cs []SignalPerfRecord
	db.Where("source = ?", SignalPerfSourceCompass).Order("strategy_key").Find(&cs)
	if len(cs) != 2 || cs[0].TriggerPrice != 10.2 || cs[0].TradeDate != "2026-12-11" || cs[0].Score != 80 {
		t.Fatalf("金策信号不对: %+v", cs)
	}
}

func TestQASignalPerfBackfillFailureStaysUnknown(t *testing.T) {
	db := qaSPSetup(t)
	now := time.Date(2026, 12, 14, 16, 0, 0, 0, cstLoc)
	qaSPStub(t, now, func(string, int) ([]signalPerfBar, string, error) { return nil, "", errors.New("数据微服务不可达") })
	signalPerfSave(db, qaSPRec("600000", "2026-12-10", "buy", 10))
	signalPerfSave(db, qaSPRec("600001", "2026-10-01", "buy", 10)) // 超过 30 天
	signalPerfSave(db, qaSPRec("600002", "2026-12-14", "buy", 10)) // 当天信号不回填
	n, upd := RunSignalPerfBackfill(db, 0)
	if n != 2 || upd != 0 {
		t.Fatalf("应处理 2 条、更新 0 条，got %d/%d", n, upd)
	}
	var recent, old, today SignalPerfRecord
	db.Where("code = ?", "600000").First(&recent)
	db.Where("code = ?", "600001").First(&old)
	db.Where("code = ?", "600002").First(&today)
	if recent.Status != SignalPerfStatusPending || recent.Close1 != nil || recent.Ret1 != nil || !strings.Contains(recent.BackfillNote, "不可达") || recent.BackfillAttempts != 1 {
		t.Fatalf("取不到行情应保持待回填且不编数: %+v", recent)
	}
	if old.Status != SignalPerfStatusUnknown || old.Close1 != nil {
		t.Fatalf("超期应标「未知」: %+v", old)
	}
	if today.BackfillAttempts != 0 {
		t.Fatal("当天信号不应回填")
	}
}

func TestQASignalPerfBackfillSuspensionAndIntraday(t *testing.T) {
	db := qaSPSetup(t)
	// 12-11 信号；12-14 盘中（今天的 K 线未收盘不得使用）；12-12/13 周末无 K
	bars := []signalPerfBar{
		{Date: "2026-12-10", Close: 9.8, High: 10, Low: 9.7},
		{Date: "2026-12-11", Close: 10, High: 10.2, Low: 9.9},
		{Date: "2026-12-14", Close: 12, High: 12, Low: 11},
	}
	qaSPStub(t, time.Date(2026, 12, 14, 14, 0, 0, 0, cstLoc), func(string, int) ([]signalPerfBar, string, error) { return bars, "dataservice", nil })
	signalPerfSave(db, qaSPRec("600000", "2026-12-11", "buy", 10))
	RunSignalPerfBackfill(db, 0)
	var r SignalPerfRecord
	db.First(&r)
	if r.Close1 != nil || r.Status != SignalPerfStatusPending {
		t.Fatalf("盘中不应用今天未收盘的 K 线回填 T+1: %+v", r)
	}
	// 15:10 收盘后 → T+1 = 12-14
	signalPerfNow = func() time.Time { return time.Date(2026, 12, 14, 15, 10, 0, 0, cstLoc) }
	RunSignalPerfBackfill(db, 0)
	db.First(&r)
	if r.Close1 == nil || *r.Close1 != 12 || r.Date1 != "2026-12-14" || *r.Ret1 != 20 || r.Status != SignalPerfStatusPartial || r.MaxDrawdown != nil {
		t.Fatalf("收盘后 T+1 回填错误（周末顺延、回撤窗口未满应为未知）: %+v", r)
	}
	if r.DataSource != "dataservice" {
		t.Fatalf("应记录行情来源，got %q", r.DataSource)
	}
}

func TestQASignalPerfBackfillNoOverwrite(t *testing.T) {
	db := qaSPSetup(t)
	first := []signalPerfBar{{Date: "2026-12-02", Close: 11, High: 11, Low: 10}}
	calls := 0
	qaSPStub(t, time.Date(2026, 12, 20, 20, 0, 0, 0, cstLoc), func(string, int) ([]signalPerfBar, string, error) {
		calls++
		if calls == 1 {
			return first, "dataservice", nil
		}
		// 第二次数据源给出不同的 T+1 收盘（例如复权口径变了），已回填的值不应被改写
		return []signalPerfBar{
			{Date: "2026-12-02", Close: 99, High: 99, Low: 99}, {Date: "2026-12-03", Close: 12, High: 12, Low: 9},
			{Date: "2026-12-04", Close: 13, High: 13, Low: 12}, {Date: "2026-12-07", Close: 12, High: 12.5, Low: 11.5},
			{Date: "2026-12-08", Close: 14, High: 14, Low: 13},
		}, "eastmoney", nil
	})
	signalPerfSave(db, qaSPRec("600000", "2026-12-01", "buy", 10))
	RunSignalPerfBackfill(db, 0)
	RunSignalPerfBackfill(db, 0)
	var r SignalPerfRecord
	db.First(&r)
	if *r.Close1 != 11 || *r.Close3 != 13 || *r.Close5 != 14 || r.Status != SignalPerfStatusDone {
		t.Fatalf("已回填值不应被覆盖: %+v", r)
	}
	if r.MaxDrawdown == nil || *r.MaxDrawdown != -10 {
		t.Fatalf("最大回撤应为 -10%%（T+2 最低 9），got %v", r.MaxDrawdown)
	}
	// done 之后不再请求行情
	before := calls
	RunSignalPerfBackfill(db, 0)
	if calls != before {
		t.Fatal("已完成的信号不应再回填")
	}
}

func TestQASignalPerfBackfillConcurrentSafe(t *testing.T) {
	db := qaSPSetup(t)
	var mu sync.Mutex
	calls := 0
	qaSPStub(t, time.Date(2026, 12, 20, 20, 0, 0, 0, cstLoc), func(string, int) ([]signalPerfBar, string, error) {
		mu.Lock()
		calls++
		mu.Unlock()
		time.Sleep(20 * time.Millisecond)
		return []signalPerfBar{{Date: "2026-12-02", Close: 11, High: 11, Low: 10}}, "dataservice", nil
	})
	signalPerfSave(db, qaSPRec("600000", "2026-12-01", "buy", 10))
	var wg sync.WaitGroup
	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); RunSignalPerfBackfill(db, 0) }()
	}
	wg.Wait()
	var r SignalPerfRecord
	db.First(&r)
	if r.BackfillAttempts != calls {
		t.Fatalf("并发回填应串行：attempts=%d calls=%d", r.BackfillAttempts, calls)
	}
}

func TestQASignalPerfAggregateEdges(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	recs := []SignalPerfRecord{
		{Source: "s", StrategyKey: "a", Direction: "buy", TradeDate: "2026-12-01", Ret1: f(0)}, // 0 收益不算命中
		{Source: "s", StrategyKey: "a", Direction: "sell", TradeDate: "2026-12-03", Ret1: f(2), MaxDrawdown: f(-3)},
		{Source: "s", StrategyKey: "a", Direction: "buy", TradeDate: "2026-11-28", Status: SignalPerfStatusUnknown},
		{Source: "s", StrategyKey: "b", Direction: "buy", TradeDate: "2026-12-02"},
	}
	out := spAggregate(recs)
	if len(out) != 2 || out[0].StrategyKey != "a" {
		t.Fatalf("排序/分组错误: %+v", out)
	}
	a, b := out[0], out[1]
	if a.SignalCount != 3 || a.BuyCount != 2 || a.SellCount != 1 || a.UnknownCount != 1 || a.Evaluated1 != 2 {
		t.Fatalf("计数错误: %+v", a)
	}
	if *a.WinRate1 != 50 || *a.AvgRet1 != 1 || *a.MaxDrawdown != -3 || a.FirstDate != "2026-11-28" || a.LastDate != "2026-12-03" {
		t.Fatalf("指标错误: win=%v avg=%v dd=%v", *a.WinRate1, *a.AvgRet1, *a.MaxDrawdown)
	}
	if b.WinRate1 != nil || b.AvgRet1 != nil || b.MaxDrawdown != nil || b.AvgDrawdown != nil {
		t.Fatalf("无样本策略的指标必须为 null: %+v", b)
	}
}

func TestQASignalPerfAPIFiltersAndCSV(t *testing.T) {
	db := qaSPSetup(t)
	for i, d := range []string{"2026-12-01", "2026-12-02", "2026-12-03"} {
		r := qaSPRec(fmt.Sprintf("60000%d", i), d, "buy", 10)
		r.Reason = []string{"+1 突破", "@SUM(A1)", "-2 回踩\n换行"}[i]
		r.Name = "名称,含逗号\"引号"
		signalPerfSave(db, r)
	}
	db.Model(&SignalPerfRecord{}).Where("code = ?", "600000").Updates(map[string]interface{}{"status": "done", "ret1": 1.5})
	uid := qaUser(t, "sp_api", "user")
	r := qaRouter(uid, "user")
	h := New()
	r.GET("/api/signal-perf/signals", h.GetSignalPerfSignals)
	r.GET("/api/signal-perf/export", h.ExportSignalPerfCSV)
	r.POST("/api/signal-perf/backfill", h.RunSignalPerfBackfillAPI)

	var list struct {
		Items    []SignalPerfRecord `json:"items"`
		Total    int64              `json:"total"`
		PageSize int                `json:"page_size"`
		Page     int                `json:"page"`
	}
	qaJSON(t, qaDo(t, r, "GET", "/api/signal-perf/signals?status=done", nil).Data, &list)
	if list.Total != 1 || list.Items[0].Code != "600000" {
		t.Fatalf("status 过滤错误: %+v", list)
	}
	qaJSON(t, qaDo(t, r, "GET", "/api/signal-perf/signals?page=-1&page_size=9999", nil).Data, &list)
	if list.Page != 1 || list.PageSize != 50 || list.Total != 3 {
		t.Fatalf("分页参数越界应回落: page=%d size=%d", list.Page, list.PageSize)
	}
	qaJSON(t, qaDo(t, r, "GET", "/api/signal-perf/signals?page=9", nil).Data, &list)
	if len(list.Items) != 0 || list.Total != 3 {
		t.Fatalf("超页应为空列表: %+v", list)
	}
	if res := qaDo(t, r, "GET", "/api/signal-perf/export?end=2026/12/01", nil); res.Status != 400 {
		t.Fatalf("导出非法日期应 400，got %d", res.Status)
	}

	res := qaDo(t, r, "GET", "/api/signal-perf/export?start=2026-12-01&end=2026-12-03", nil)
	if res.Status != 200 || !strings.Contains(res.Header.Get("Content-Disposition"), "attachment") {
		t.Fatalf("导出失败 %d", res.Status)
	}
	rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(res.Raw), "\xEF\xBB\xBF"))).ReadAll()
	if err != nil {
		t.Fatalf("CSV 无法被标准解析器读取: %v", err)
	}
	if len(rows) != 4 || len(rows[0]) != 21 {
		t.Fatalf("CSV 行列数不对: %d 行, 表头 %d 列", len(rows), len(rows[0]))
	}
	for _, row := range rows[1:] {
		if row[4] != "名称,含逗号\"引号" {
			t.Errorf("逗号/引号未正确转义: %q", row[4])
		}
		reason := row[8]
		if strings.ContainsAny(reason[:1], "=+-@") {
			t.Errorf("理由列存在公式注入风险: %q", reason)
		}
		if strings.Contains(reason, "\n") {
			t.Errorf("理由列应去掉换行: %q", reason)
		}
		if row[2] == "" {
			t.Error("来源列为空")
		}
	}
	// 未回填的 T+1 收益显示「未知」，已回填的显示真实值
	got := map[string]string{}
	for _, row := range rows[1:] {
		got[row[3]] = row[11]
	}
	if got["600000"] != "1.5" || got["600001"] != "未知" {
		t.Fatalf("T+1 收益列错误: %v", got)
	}

	// 手动回填接口立即返回（不阻塞请求），由后台执行
	qaSPStub(t, time.Date(2026, 12, 20, 20, 0, 0, 0, cstLoc), func(string, int) ([]signalPerfBar, string, error) {
		time.Sleep(300 * time.Millisecond)
		return nil, "", errors.New("stub")
	})
	start := time.Now()
	if res := qaDo(t, r, "POST", "/api/signal-perf/backfill", nil); res.Status != 200 {
		t.Fatalf("backfill %d", res.Status)
	}
	if d := time.Since(start); d > 200*time.Millisecond {
		t.Fatalf("手动回填接口不应同步等待，耗时 %v", d)
	}
	// 等后台回填结束，避免影响后续测试：让它先拿到锁，再等它释放
	time.Sleep(50 * time.Millisecond)
	signalPerfBackfillMu.Lock()
	signalPerfBackfillMu.Unlock()
}

// 真实 MySQL：建表、唯一索引长度、重复信号只写一条（Spark 要求的验证项）
func TestQASignalPerfMySQL(t *testing.T) {
	dsn := os.Getenv("QA_MYSQL_DSN")
	if dsn == "" {
		t.Skip("需要 QA_MYSQL_DSN 指向测试用 MySQL")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatalf("连接 MySQL 失败: %v", err)
	}
	db.Exec("DROP TABLE IF EXISTS signal_perf_records")
	t.Cleanup(func() { db.Exec("DROP TABLE IF EXISTS signal_perf_records") })
	if err := db.AutoMigrate(&SignalPerfRecord{}); err != nil {
		t.Fatalf("AutoMigrate 失败: %v", err)
	}
	// 二次迁移（模拟重启）不应报错
	if err := db.AutoMigrate(&SignalPerfRecord{}); err != nil {
		t.Fatalf("二次 AutoMigrate 失败: %v", err)
	}
	var charset string
	db.Raw("SELECT CCSA.character_set_name FROM information_schema.TABLES T JOIN information_schema.COLLATION_CHARACTER_SET_APPLICABILITY CCSA ON CCSA.collation_name = T.table_collation WHERE T.table_schema = DATABASE() AND T.table_name = 'signal_perf_records'").Scan(&charset)
	t.Logf("表字符集: %s", charset)
	if charset != "utf8mb4" {
		t.Errorf("表字符集应为 utf8mb4，got %q", charset)
	}
	type idx struct {
		KeyName    string `gorm:"column:Key_name"`
		NonUnique  int    `gorm:"column:Non_unique"`
		ColumnName string `gorm:"column:Column_name"`
		SeqInIndex int    `gorm:"column:Seq_in_index"`
	}
	var idxs []idx
	db.Raw("SHOW INDEX FROM signal_perf_records WHERE Key_name = 'uk_sp_signal'").Scan(&idxs)
	cols := []string{}
	for _, i := range idxs {
		if i.NonUnique != 0 {
			t.Errorf("uk_sp_signal 不是唯一索引")
		}
		cols = append(cols, i.ColumnName)
	}
	if strings.Join(cols, ",") != "source,strategy_key,code,trade_date" {
		t.Fatalf("唯一索引列不对: %v", cols)
	}
	// (30+50+20+10)*4 = 440 字节，远低于 InnoDB 3072 字节上限
	var keyBytes int64
	db.Raw("SELECT SUM(CHARACTER_MAXIMUM_LENGTH * 4) FROM information_schema.COLUMNS WHERE table_schema = DATABASE() AND table_name = 'signal_perf_records' AND column_name IN ('source','strategy_key','code','trade_date')").Scan(&keyBytes)
	t.Logf("唯一索引最大长度 %d 字节（InnoDB 上限 3072）", keyBytes)
	if keyBytes <= 0 || keyBytes > 3072 {
		t.Fatalf("索引长度异常: %d", keyBytes)
	}

	r1 := qaSPRec("600000", "2026-12-01", "buy", 10)
	r1.StrategyName, r1.Reason = "金策·均线突破🚀", "中文理由 + emoji 🚀（验证 utf8mb4）"
	if err := signalPerfSave(db, r1); err != nil {
		t.Fatalf("写入失败: %v", err)
	}
	if err := signalPerfSave(db, qaSPRec("sh600000", "2026-12-01", "buy", 99)); err != nil {
		t.Fatalf("重复信号在 MySQL 上应静默忽略: %v", err)
	}
	// 并发写同一信号
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); signalPerfSave(db, qaSPRec("600000", "2026-12-01", "buy", 50)) }()
	}
	wg.Wait()
	var rows []SignalPerfRecord
	db.Find(&rows)
	if len(rows) != 1 || rows[0].TriggerPrice != 10 {
		t.Fatalf("重复信号写了 %d 条（应 1 条，触发价保持首条 10）", len(rows))
	}
	if rows[0].Reason != r1.Reason || rows[0].StrategyName != r1.StrategyName {
		t.Fatalf("utf8mb4 内容被截断或乱码: %q / %q", rows[0].StrategyName, rows[0].Reason)
	}
	// 不同交易日 / 不同策略各是独立信号
	signalPerfSave(db, qaSPRec("600000", "2026-12-02", "buy", 10))
	o := qaSPRec("600000", "2026-12-01", "buy", 10)
	o.StrategyKey = "compass_other"
	signalPerfSave(db, o)
	var n int64
	db.Model(&SignalPerfRecord{}).Count(&n)
	if n != 3 {
		t.Fatalf("应有 3 条独立信号，got %d", n)
	}
	// 回填更新在 MySQL 上可用（指针字段写 NULL / 数值）
	qaSPStub(t, time.Date(2026, 12, 20, 20, 0, 0, 0, cstLoc), func(string, int) ([]signalPerfBar, string, error) {
		return []signalPerfBar{{Date: "2026-12-02", Close: 11, High: 11, Low: 10}}, "dataservice", nil
	})
	RunSignalPerfBackfill(db, 0)
	var got SignalPerfRecord
	db.Where("trade_date = ? AND strategy_key = ?", "2026-12-01", "compass_qa").First(&got)
	if got.Close1 == nil || *got.Close1 != 11 || got.Close3 != nil || got.Status != SignalPerfStatusPartial {
		t.Fatalf("MySQL 回填结果不对: %+v", got)
	}
}
