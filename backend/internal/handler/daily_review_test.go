package handler

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func drTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:dr_%d?mode=memory&cache=shared", time.Now().UnixNano())),
		&gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&DailyReviewReport{}, &TsLimitList{}, &TsDragonTiger{}, &TsDragonTigerInst{}, &SignalPerfRecord{}); err != nil {
		t.Fatal(err)
	}
	return db
}

// drUseEnv 替换外部取数；breadth/indices/ai 为 nil 表示「取不到」
func drUseEnv(t *testing.T, db *gorm.DB, breadth *DailyReviewBreadth, indices []DailyReviewIndex, ai string) *[]string {
	t.Helper()
	prompts := &[]string{}
	old := dailyReviewEnv
	oldMatch := drMatchTrader
	dailyReviewEnv = dailyReviewDeps{
		db: func() *gorm.DB { return db },
		breadth: func(string) (*DailyReviewBreadth, string) {
			if breadth == nil {
				return nil, ""
			}
			return breadth, "test"
		},
		indices: func(string) ([]DailyReviewIndex, string) {
			if len(indices) == 0 {
				return nil, ""
			}
			return indices, "test"
		},
		ai: func(p string) (string, string) {
			*prompts = append(*prompts, p)
			if ai == "" {
				return "", ""
			}
			return ai, "test-model"
		},
		now: func() time.Time { return time.Date(2026, 12, 11, 21, 15, 0, 0, cstLoc) },
	}
	drMatchTrader = func(ex string) string {
		if strings.Contains(ex, "拉萨") {
			return "东方财富拉萨"
		}
		if strings.Contains(ex, "宁波桑田") {
			return "宁波桑田路"
		}
		return ""
	}
	t.Cleanup(func() { dailyReviewEnv = old; drMatchTrader = oldMatch })
	return prompts
}

func drSeedMarket(t *testing.T, db *gorm.DB, td string) {
	t.Helper()
	ll := []TsLimitList{
		{TradeDate: td, TsCode: "600001.SH", Name: "甲", Limit: "U", LimitTimes: 4, Tag: "机器人+减速器", DataSource: "push2ex"},
		{TradeDate: td, TsCode: "000002.SZ", Name: "乙", Limit: "U", LimitTimes: 2, Tag: "机器人", DataSource: "push2ex"},
		{TradeDate: td, TsCode: "300003.SZ", Name: "丙", Limit: "U", LimitTimes: 1, Tag: "算力", DataSource: "push2ex"},
		{TradeDate: td, TsCode: "300003.SZ", Name: "丙", Limit: "U", LimitTimes: 1, Tag: "算力", DataSource: "push2ex"}, // 重复行
		{TradeDate: td, TsCode: "600004.SH", Name: "丁", Limit: "D", DataSource: "push2ex"},
		{TradeDate: td, TsCode: "002005.SZ", Name: "戊", Limit: "Z", DataSource: "push2ex"},
		{TradeDate: "20261210", TsCode: "600009.SH", Name: "前一日", Limit: "U", LimitTimes: 9, DataSource: "push2ex"},
	}
	if err := db.Create(&ll).Error; err != nil {
		t.Fatal(err)
	}
	dt := []TsDragonTiger{
		{TradeDate: td, TsCode: "600001.SH", Name: "甲", PctChange: 10, NetAmount: 3e8, Reason: "涨幅偏离"},
		{TradeDate: td, TsCode: "000002.SZ", Name: "乙", PctChange: 10, NetAmount: 1e8},
		{TradeDate: td, TsCode: "600004.SH", Name: "丁", PctChange: -10, NetAmount: -2e8},
	}
	db.Create(&dt)
	inst := []TsDragonTigerInst{
		{TradeDate: td, TsCode: "600001.SH", Exalter: "机构专用", NetBuy: 5e7},
		{TradeDate: td, TsCode: "600001.SH", Exalter: "东方财富证券拉萨团结路第二证券营业部", NetBuy: 8e7},
		{TradeDate: td, TsCode: "600001.SH", Exalter: "东方财富证券拉萨团结路第二证券营业部", NetBuy: 8e7}, // 买卖两侧重复
		{TradeDate: td, TsCode: "000002.SZ", Exalter: "东方财富证券拉萨东环路第一证券营业部", NetBuy: 2e7},
		{TradeDate: td, TsCode: "600004.SH", Exalter: "华鑫证券宁波桑田路证券营业部", NetBuy: -3e7},
		{TradeDate: td, TsCode: "600004.SH", Exalter: "机构专用", NetBuy: -1e7},
	}
	db.Create(&inst)
}

func TestDailyReviewBuildLimitsOnlyThatDay(t *testing.T) {
	db := drTestDB(t)
	drSeedMarket(t, db, "20261211")
	l, src := drBuildLimits(db, "20261211")
	if l == nil {
		t.Fatal("应取到涨停数据")
	}
	if l.LimitUp != 3 || l.LimitDown != 1 || l.Broken != 1 || l.HighestBoard != 4 {
		t.Fatalf("统计错误 %+v", l)
	}
	if l.BrokenRate == nil || *l.BrokenRate != 25 {
		t.Fatalf("炸板率应为 25%%, got %v", l.BrokenRate)
	}
	if len(l.Ladder) != 3 || l.Ladder[0].Level != 4 || l.Ladder[0].Stocks[0].Name != "甲" {
		t.Fatalf("连板梯队错误 %+v", l.Ladder)
	}
	if len(l.TopTags) == 0 || l.TopTags[0].Name != "机器人" || l.TopTags[0].Count != 2 {
		t.Fatalf("题材聚合错误 %+v", l.TopTags)
	}
	if src != "东财涨跌停池" {
		t.Fatalf("来源 %s", src)
	}
	if l2, _ := drBuildLimits(db, "20261209"); l2 != nil {
		t.Fatal("没有当日数据时应为 nil（不拿别的日子凑）")
	}
}

func TestDailyReviewBuildDragon(t *testing.T) {
	db := drTestDB(t)
	drUseEnv(t, db, nil, nil, "")
	drSeedMarket(t, db, "20261211")
	d, _ := drBuildDragon(db, "20261211")
	if d == nil || d.StockCount != 3 {
		t.Fatalf("上榜数错误 %+v", d)
	}
	if d.NetAmount != 2e8 {
		t.Fatalf("净买入合计 %v", d.NetAmount)
	}
	if len(d.TopBuy) != 2 || d.TopBuy[0].Name != "甲" || len(d.TopSell) != 1 || d.TopSell[0].Name != "丁" {
		t.Fatalf("净买/净卖排序错误 buy=%+v sell=%+v", d.TopBuy, d.TopSell)
	}
	if d.InstNetBuy == nil || *d.InstNetBuy != 4e7 {
		t.Fatalf("机构净买入 %v", d.InstNetBuy)
	}
	if len(d.HotMoneyTop) != 1 || d.HotMoneyTop[0].Name != "东方财富拉萨" || d.HotMoneyTop[0].NetBuy != 1e8 || d.HotMoneyTop[0].Stocks != 2 {
		t.Fatalf("游资汇总错误（重复席位只算一次、净卖出不入榜）%+v", d.HotMoneyTop)
	}
}

func TestDailyReviewBuildSignals(t *testing.T) {
	db := drTestDB(t)
	recs := []SignalPerfRecord{
		{Source: "ai_stock_pick", StrategyKey: "overnight", StrategyName: "隔夜套利", Code: "600001", TradeDate: "2026-12-11", TriggerPrice: 10, Status: "pending"},
		{Source: "ai_stock_pick", StrategyKey: "overnight", StrategyName: "隔夜套利", Code: "600002", TradeDate: "2026-12-10", TriggerPrice: 10, Date1: "2026-12-11", Ret1: spF(2.5)},
		{Source: "ai_stock_pick", StrategyKey: "overnight", StrategyName: "隔夜套利", Code: "600003", TradeDate: "2026-12-10", TriggerPrice: 10, Date1: "2026-12-11", Ret1: spF(-1.5)},
		{Source: "jince_compass", StrategyKey: "trend", StrategyName: "趋势", Code: "600004", TradeDate: "2026-12-10", TriggerPrice: 10, Date1: "2026-12-11", Ret1: spF(1)},
		{Source: "jince_compass", StrategyKey: "trend", StrategyName: "趋势", Code: "600005", TradeDate: "2026-12-09", TriggerPrice: 10, Date1: "2026-12-10", Ret1: spF(9)},
	}
	if err := db.Create(&recs).Error; err != nil {
		t.Fatal(err)
	}
	s, _ := drBuildSignals(db, "2026-12-11")
	if s == nil || s.NewSignals != 1 || s.Settled != 3 || s.Hits != 2 {
		t.Fatalf("信号统计错误 %+v", s)
	}
	if s.HitRate == nil || *s.HitRate != 66.7 {
		t.Fatalf("命中率 %v", s.HitRate)
	}
	var ov *DailyReviewStrategy
	for i := range s.Strategies {
		if s.Strategies[i].StrategyKey == "overnight" {
			ov = &s.Strategies[i]
		}
	}
	if ov == nil || ov.NewSignals != 1 || ov.Settled != 2 || *ov.HitRate != 50 || *ov.AvgRet != 0.5 {
		t.Fatalf("分策略错误 %+v", ov)
	}
}

func TestDailyReviewGenerateAllUnknownDoesNotInvent(t *testing.T) {
	db := drTestDB(t)
	db.Migrator().DropTable(&SignalPerfRecord{})
	prompts := drUseEnv(t, db, nil, nil, "")
	d, err := GenerateDailyReview("2026-12-11")
	if err != nil {
		t.Fatal(err)
	}
	if d.Score != nil || d.Breadth != nil || d.Limits != nil || d.Dragon != nil || d.Signals != nil || d.AI != nil || len(d.Indices) != 0 {
		t.Fatalf("没有数据时各项都应为空 %+v", d)
	}
	if d.Status != DailyReviewStatusPartial || len(d.Missing) != len(drSectionOrder) {
		t.Fatalf("missing=%v status=%s", d.Missing, d.Status)
	}
	if len(*prompts) != 1 || !strings.Contains((*prompts)[0], "情绪温度：未知") || !strings.Contains((*prompts)[0], "龙虎榜：未知") {
		t.Fatalf("提示词应把缺失项标为未知: %v", *prompts)
	}
	md := BuildDailyReviewMarkdown(d)
	for _, sec := range []string{"## 情绪温度\n\n未知", "## 涨停与炸板\n\n未知", "## 龙虎榜\n\n未知", "## 策略信号\n\n未知", "## AI 结论\n\n未知"} {
		if !strings.Contains(md, sec) {
			t.Fatalf("Markdown 缺少「%s」:\n%s", sec, md)
		}
	}
	var rep DailyReviewReport
	db.Where("trade_date = ?", "2026-12-11").First(&rep)
	if rep.ID == 0 || rep.Score != nil || rep.LimitUp != nil || rep.MissingCount != len(drSectionOrder) {
		t.Fatalf("落库错误 %+v", rep)
	}
}

func TestDailyReviewGenerateFullAndKeepsOldSections(t *testing.T) {
	db := drTestDB(t)
	drSeedMarket(t, db, "20261211")
	br := &DailyReviewBreadth{UpCount: drInt(3000), DownCount: drInt(2000), FlatCount: drInt(200), AmountYi: drF(12000)}
	idx := []DailyReviewIndex{{Code: "000001", Name: "上证指数", Close: drF(3400.12), ChangePct: drF(0.85)}}
	prompts := drUseEnv(t, db, br, idx, "```\n情绪回暖。\n\n\n明日关注：机器人\n```")
	d, err := GenerateDailyReview("20261211")
	if err != nil {
		t.Fatal(err)
	}
	if d.Score == nil || d.ScoreLabel == "" {
		t.Fatal("涨跌家数和涨停都有时应算出情绪温度")
	}
	want := computeSentimentScore(3000, 2000, 200, 3, 1, 1, 4, 1.2)
	if *d.Score != want {
		t.Fatalf("情绪温度应与看板同公式 %v != %v", *d.Score, want)
	}
	if d.AI == nil || d.AI.Text != "情绪回暖。\n\n明日关注：机器人" {
		t.Fatalf("AI 文本清洗错误 %q", d.AI)
	}
	if !strings.Contains((*prompts)[0], "涨停 3，跌停 1，炸板 1") || !strings.Contains((*prompts)[0], "上证指数 3400.12（+0.85%）") {
		t.Fatalf("提示词缺数据:\n%s", (*prompts)[0])
	}
	if d.Status != DailyReviewStatusComplete || len(d.Missing) != 0 {
		t.Fatalf("应为完整 %v", d.Missing)
	}

	// 第二次：外部源全部失败、库里涨停数据也没了 → 沿用上一次结果，不清空
	db.Where("1 = 1").Delete(&TsLimitList{})
	drUseEnv(t, db, nil, nil, "")
	d2, err := GenerateDailyReview("2026-12-11")
	if err != nil {
		t.Fatal(err)
	}
	if d2.Breadth == nil || d2.Limits == nil || len(d2.Indices) != 1 || d2.AI == nil || d2.Score == nil {
		t.Fatalf("重算失败时应沿用上次 %+v", d2)
	}
	var n int64
	db.Model(&DailyReviewReport{}).Count(&n)
	if n != 1 {
		t.Fatalf("同一天只应有一条, got %d", n)
	}
}

func TestDailyReviewAPIs(t *testing.T) {
	db := drTestDB(t)
	drUseEnv(t, db, nil, nil, "")
	for _, day := range []string{"2026-12-09", "2026-12-10", "2026-12-11"} {
		if _, err := GenerateDailyReview(day); err != nil {
			t.Fatal(err)
		}
	}
	h := New()
	r := qaRouter(1, "user")
	r.GET("/api/daily-review/list", h.GetDailyReviewList)
	r.GET("/api/daily-review/detail", h.GetDailyReviewDetail)
	r.GET("/api/daily-review/export", h.ExportDailyReviewMarkdown)

	res := qaDo(t, r, "GET", "/api/daily-review/list?page_size=2", nil)
	var lst struct {
		Items []DailyReviewReport `json:"items"`
		Total int                 `json:"total"`
	}
	qaJSON(t, res.Data, &lst)
	if lst.Total != 3 || len(lst.Items) != 2 || lst.Items[0].TradeDate != "2026-12-11" {
		t.Fatalf("列表应按日期倒序分页 %+v", lst)
	}
	res = qaDo(t, r, "GET", "/api/daily-review/list?start=2026-12-10&end=20261210", nil)
	qaJSON(t, res.Data, &lst)
	if lst.Total != 1 || lst.Items[0].TradeDate != "2026-12-10" {
		t.Fatalf("日期筛选错误 %+v", lst)
	}
	if res := qaDo(t, r, "GET", "/api/daily-review/list?start=bad", nil); res.Status != 400 {
		t.Fatalf("非法日期应 400, got %d", res.Status)
	}

	res = qaDo(t, r, "GET", "/api/daily-review/detail?date=2026-12-10", nil)
	var d DailyReviewDetail
	qaJSON(t, res.Data, &d)
	if res.Status != 200 || d.TradeDate != "2026-12-10" || d.Score != nil {
		t.Fatalf("详情错误 %d %+v", res.Status, d)
	}
	if res := qaDo(t, r, "GET", "/api/daily-review/detail?date=2026-12-01", nil); res.Status != 404 {
		t.Fatalf("无记录应 404, got %d", res.Status)
	}

	res = qaDo(t, r, "GET", "/api/daily-review/export?date=2026-12-11", nil)
	if res.Status != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/markdown") ||
		!strings.Contains(res.Header.Get("Content-Disposition"), "daily_review_20261211.md") ||
		!strings.HasPrefix(string(res.Raw), "# 2026-12-11 盘后复盘") {
		t.Fatalf("导出错误 %d %v\n%s", res.Status, res.Header, res.Raw)
	}
}

func TestDailyReviewMarkdownEscapesPipes(t *testing.T) {
	d := &DailyReviewDetail{TradeDate: "2026-12-11", Dragon: &DailyReviewDragon{StockCount: 1, NetAmount: 1e8,
		TopBuy: []DailyReviewDragonStock{{Code: "600001", Name: "甲", NetAmount: 1e8, Reason: "原因|含竖线\n换行"}}}}
	md := BuildDailyReviewMarkdown(d)
	if !strings.Contains(md, "原因\\|含竖线 换行") {
		t.Fatalf("表格内容未转义:\n%s", md)
	}
	if !strings.Contains(md, "| 1 | 1.00 | 未知 |") {
		t.Fatalf("机构净买入缺失应写未知:\n%s", md)
	}
}
