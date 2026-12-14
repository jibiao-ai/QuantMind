package handler

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"quantmind/internal/repository"

	"gorm.io/gorm"
)

// ==================== 每日盘后复盘：生成 ====================

// 板块名（Missing 列表与 Sources 的键）
const (
	drSecBreadth = "涨跌家数"
	drSecIndices = "指数"
	drSecLimits  = "涨停炸板"
	drSecDragon  = "龙虎榜"
	drSecSignals = "策略信号"
	drSecScore   = "情绪温度"
	drSecAI      = "AI结论"
)

var drSectionOrder = []string{drSecScore, drSecBreadth, drSecIndices, drSecLimits, drSecDragon, drSecSignals, drSecAI}

// dailyReviewDeps 外部取数，单测里整体替换
type dailyReviewDeps struct {
	db           func() *gorm.DB
	breadth      func(td string) (*DailyReviewBreadth, string) // td = YYYYMMDD
	indices      func(td string) ([]DailyReviewIndex, string)
	ensureLimits func(td string)
	ensureDragon func(td string)
	ai           func(prompt string) (text, model string)
	now          func() time.Time
}

var dailyReviewEnv = dailyReviewDeps{
	db:           func() *gorm.DB { return repository.DB },
	breadth:      drFetchBreadth,
	indices:      drFetchIndices,
	ensureLimits: func(td string) { ensureLimitListData(td, td == time.Now().In(cstLoc).Format("20060102")) },
	ensureDragon: drEnsureDragon,
	ai:           drCallAI,
	now:          func() time.Time { return time.Now().In(cstLoc) },
}

var dailyReviewMu sync.Mutex

// ---------- 默认取数实现 ----------

// drFetchBreadth 涨跌家数与成交额：Tushare daily → 数据服务全市场快照（仅当快照就是当日）
func drFetchBreadth(td string) (*DailyReviewBreadth, string) {
	if s := fetchTushareMarketDaily(td); s != nil && (s.UpCount > 0 || s.DownCount > 0) {
		b := &DailyReviewBreadth{UpCount: drInt(s.UpCount), DownCount: drInt(s.DownCount), FlatCount: drInt(s.FlatCount)}
		if s.TotalAmountYi > 0 {
			b.AmountYi = drF(math.Round(s.TotalAmountYi*100) / 100)
		}
		return b, "Tushare daily"
	}
	if td == time.Now().In(cstLoc).Format("20060102") {
		if ov := fetchMarketOverviewFromService(); ov != nil {
			snap := strings.ReplaceAll(safeString(ov, "trade_date"), "-", "")
			up, down := int(safeFloat(ov, "up_count")), int(safeFloat(ov, "down_count"))
			if snap == td && (up > 0 || down > 0) {
				b := &DailyReviewBreadth{UpCount: drInt(up), DownCount: drInt(down), FlatCount: drInt(int(safeFloat(ov, "flat_count")))}
				if yi := safeFloat(ov, "total_amount_yi"); yi > 0 {
					b.AmountYi = drF(yi)
				}
				return b, "数据服务全市场快照"
			}
		}
	}
	return nil, ""
}

var drIndexCodes = map[string]bool{"000001": true, "399001": true, "399006": true, "000300": true, "000688": true}

// drFetchIndices 指数收盘（数据服务日K，只取当日那根）
func drFetchIndices(td string) ([]DailyReviewIndex, string) {
	rows := fetchMajorIndicesHistorical(td)
	out := make([]DailyReviewIndex, 0, 5)
	for _, r := range rows {
		if r == nil {
			continue
		}
		code, _ := r["code"].(string)
		if !drIndexCodes[code] {
			continue
		}
		name, _ := r["name"].(string)
		it := DailyReviewIndex{Code: code, Name: name}
		if p, ok := r["price"].(float64); ok && p > 0 {
			it.Close = drF(p)
			if pct, ok := r["change_pct"].(float64); ok {
				if pre, _ := r["pre_close"].(float64); pre > 0 {
					it.ChangePct = drF(pct)
				}
			}
		}
		if it.Close != nil {
			out = append(out, it)
		}
	}
	if len(out) == 0 {
		return nil, ""
	}
	return out, "数据服务指数日K"
}

// drEnsureDragon 当日龙虎榜未落库时拉一次（Tushare → AkShare）
func drEnsureDragon(td string) {
	db := repository.DB
	if db == nil {
		return
	}
	var n int64
	db.Model(&TsDragonTiger{}).Where("trade_date = ?", td).Count(&n)
	if n > 0 {
		return
	}
	if !fetchAndSaveDragonTiger(td) {
		fetchAndSaveDragonTigerFromAkShare(td)
	}
}

func drCallAI(prompt string) (string, string) {
	base, key, model := getDecisionAIConfig()
	if base == "" || key == "" {
		return "", ""
	}
	return strings.TrimSpace(callLLMForReview(base, key, model, prompt)), model
}

// ---------- 从库里汇总（纯 DB 读，便于单测） ----------

// drBuildLimits 当日涨停/跌停/炸板；当日一条记录都没有视为未知
func drBuildLimits(db *gorm.DB, td string) (*DailyReviewLimits, string) {
	var rows []TsLimitList
	if err := db.Where("trade_date = ?", td).Order("limit_times DESC, first_time ASC, id ASC").Find(&rows).Error; err != nil || len(rows) == 0 {
		return nil, ""
	}
	l := &DailyReviewLimits{Ladder: []DailyReviewLadder{}, BrokenList: []DailyReviewLimitStock{}, TopTags: []DailyReviewTag{}}
	seen := map[string]bool{}
	levels := map[int][]DailyReviewLimitStock{}
	tags := map[string]int{}
	srcs := map[string]bool{}
	for _, r := range rows {
		k := r.Limit + "|" + r.TsCode
		if seen[k] {
			continue
		}
		seen[k] = true
		if r.DataSource != "" {
			srcs[r.DataSource] = true
		}
		st := DailyReviewLimitStock{Code: tsCodeToCode(r.TsCode), Name: r.Name, LimitTimes: r.LimitTimes, Tag: drFirstTag(r.Tag), FirstTime: r.FirstTime, OpenTimes: r.OpenTimes}
		switch r.Limit {
		case "U":
			l.LimitUp++
			lv := r.LimitTimes
			if lv < 1 {
				lv = 1
			}
			st.LimitTimes = lv
			if lv > l.HighestBoard {
				l.HighestBoard = lv
			}
			levels[lv] = append(levels[lv], st)
			if st.Tag != "" {
				tags[st.Tag]++
			}
		case "D":
			l.LimitDown++
		case "Z":
			l.Broken++
			l.BrokenList = append(l.BrokenList, st)
		}
	}
	if l.LimitUp+l.Broken > 0 {
		l.BrokenRate = drF(math.Round(float64(l.Broken)/float64(l.LimitUp+l.Broken)*1000) / 10)
	}
	lvKeys := make([]int, 0, len(levels))
	for k := range levels {
		lvKeys = append(lvKeys, k)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(lvKeys)))
	for _, k := range lvKeys {
		l.Ladder = append(l.Ladder, DailyReviewLadder{Level: k, Stocks: levels[k]})
	}
	for name, n := range tags {
		l.TopTags = append(l.TopTags, DailyReviewTag{Name: name, Count: n})
	}
	sort.Slice(l.TopTags, func(i, j int) bool {
		if l.TopTags[i].Count != l.TopTags[j].Count {
			return l.TopTags[i].Count > l.TopTags[j].Count
		}
		return l.TopTags[i].Name < l.TopTags[j].Name
	})
	if len(l.TopTags) > 6 {
		l.TopTags = l.TopTags[:6]
	}
	if len(l.BrokenList) > 30 {
		l.BrokenList = l.BrokenList[:30]
	}
	return l, drLimitSourceLabel(srcs)
}

func drLimitSourceLabel(srcs map[string]bool) string {
	names := map[string]string{"push2ex": "东财涨跌停池", "ths": "同花顺涨跌停榜", "tushare": "Tushare limit_list_d"}
	out := []string{}
	for _, k := range []string{"push2ex", "ths", "tushare"} {
		if srcs[k] {
			out = append(out, names[k])
		}
	}
	if len(out) == 0 {
		return "涨跌停池"
	}
	return strings.Join(out, " / ")
}

// drFirstTag 题材标签可能是「A+B」「A,B」多段，取第一段做聚合
func drFirstTag(tag string) string {
	tag = strings.TrimSpace(tag)
	for _, sep := range []string{"+", "，", ",", "、", ";", "；", " "} {
		if i := strings.Index(tag, sep); i > 0 {
			tag = tag[:i]
		}
	}
	return strings.TrimSpace(tag)
}

// drBuildDragon 当日龙虎榜：上榜股净买入前后 5、机构净买入、游资净买入前 5
func drBuildDragon(db *gorm.DB, td string) (*DailyReviewDragon, string) {
	var rows []TsDragonTiger
	if err := db.Where("trade_date = ?", td).Order("id ASC").Find(&rows).Error; err != nil || len(rows) == 0 {
		return nil, ""
	}
	d := &DailyReviewDragon{TopBuy: []DailyReviewDragonStock{}, TopSell: []DailyReviewDragonStock{}, HotMoneyTop: []DailyReviewSeat{}}
	seen := map[string]bool{}
	stocks := make([]DailyReviewDragonStock, 0, len(rows))
	for _, r := range rows {
		if seen[r.TsCode] {
			continue
		}
		seen[r.TsCode] = true
		stocks = append(stocks, DailyReviewDragonStock{Code: tsCodeToCode(r.TsCode), Name: r.Name, PctChange: r.PctChange, NetAmount: r.NetAmount, Reason: r.Reason})
		d.NetAmount += r.NetAmount
	}
	d.StockCount = len(stocks)
	sort.SliceStable(stocks, func(i, j int) bool { return stocks[i].NetAmount > stocks[j].NetAmount })
	for _, s := range stocks {
		if s.NetAmount > 0 && len(d.TopBuy) < 5 {
			d.TopBuy = append(d.TopBuy, s)
		}
	}
	for i := len(stocks) - 1; i >= 0 && len(d.TopSell) < 5; i-- {
		if stocks[i].NetAmount < 0 {
			d.TopSell = append(d.TopSell, stocks[i])
		}
	}

	var insts []TsDragonTigerInst
	db.Where("trade_date = ?", td).Order("id ASC").Find(&insts)
	if len(insts) > 0 {
		type acc struct {
			net    float64
			stocks map[string]bool
		}
		hm := map[string]*acc{}
		instNet := 0.0
		seenSeat := map[string]bool{}
		for _, it := range insts {
			k := it.TsCode + "|" + it.Exalter
			if seenSeat[k] { // 同一席位同时出现在买、卖前五时会有两行，数值相同
				continue
			}
			seenSeat[k] = true
			if strings.HasPrefix(it.Exalter, "机构专用") {
				instNet += it.NetBuy
				continue
			}
			name := drMatchTrader(it.Exalter)
			if name == "" || name == "机构" || name == "沪股通" || name == "深股通" {
				continue
			}
			a := hm[name]
			if a == nil {
				a = &acc{stocks: map[string]bool{}}
				hm[name] = a
			}
			a.net += it.NetBuy
			a.stocks[it.TsCode] = true
		}
		d.InstNetBuy = drF(instNet)
		for name, a := range hm {
			if a.net > 0 {
				d.HotMoneyTop = append(d.HotMoneyTop, DailyReviewSeat{Name: name, NetBuy: a.net, Stocks: len(a.stocks)})
			}
		}
		sort.Slice(d.HotMoneyTop, func(i, j int) bool {
			if d.HotMoneyTop[i].NetBuy != d.HotMoneyTop[j].NetBuy {
				return d.HotMoneyTop[i].NetBuy > d.HotMoneyTop[j].NetBuy
			}
			return d.HotMoneyTop[i].Name < d.HotMoneyTop[j].Name
		})
		if len(d.HotMoneyTop) > 5 {
			d.HotMoneyTop = d.HotMoneyTop[:5]
		}
	}
	return d, "龙虎榜明细（Tushare / AkShare）"
}

// drMatchTrader 席位 → 游资名（单测可替换）
var drMatchTrader = func(exalter string) string { return matchHotMoneyTraderName(exalter) }

// drBuildSignals 当日新信号 + 当日结算 T+1 的命中情况（signal_perf_records）
func drBuildSignals(db *gorm.DB, day string) (*DailyReviewSignals, string) {
	if !db.Migrator().HasTable(&SignalPerfRecord{}) {
		return nil, ""
	}
	var newRecs, settled []SignalPerfRecord
	if err := db.Where("trade_date = ?", day).Find(&newRecs).Error; err != nil {
		return nil, ""
	}
	if err := db.Where("date1 = ? AND ret1 IS NOT NULL", day).Find(&settled).Error; err != nil {
		return nil, ""
	}
	type acc struct {
		st  DailyReviewStrategy
		sum float64
	}
	m := map[string]*acc{}
	order := []string{}
	get := func(r *SignalPerfRecord) *acc {
		k := r.Source + "|" + r.StrategyKey
		a := m[k]
		if a == nil {
			a = &acc{st: DailyReviewStrategy{Source: r.Source, StrategyKey: r.StrategyKey, StrategyName: r.StrategyName}}
			m[k] = a
			order = append(order, k)
		}
		return a
	}
	s := &DailyReviewSignals{Strategies: []DailyReviewStrategy{}}
	for i := range newRecs {
		get(&newRecs[i]).st.NewSignals++
		s.NewSignals++
	}
	for i := range settled {
		r := &settled[i]
		a := get(r)
		a.st.Settled++
		a.sum += *r.Ret1
		s.Settled++
		if *r.Ret1 > 0 {
			a.st.Hits++
			s.Hits++
		}
	}
	for _, k := range order {
		a := m[k]
		if a.st.Settled > 0 {
			a.st.HitRate = drF(math.Round(float64(a.st.Hits)/float64(a.st.Settled)*1000) / 10)
			a.st.AvgRet = drF(math.Round(a.sum/float64(a.st.Settled)*100) / 100)
		}
		s.Strategies = append(s.Strategies, a.st)
	}
	sort.SliceStable(s.Strategies, func(i, j int) bool {
		x, y := s.Strategies[i], s.Strategies[j]
		if x.Settled+x.NewSignals != y.Settled+y.NewSignals {
			return x.Settled+x.NewSignals > y.Settled+y.NewSignals
		}
		return x.StrategyKey < y.StrategyKey
	})
	if s.Settled > 0 {
		s.HitRate = drF(math.Round(float64(s.Hits)/float64(s.Settled)*1000) / 10)
	}
	return s, "策略表现（signal_perf_records）"
}

// ---------- 生成 ----------

// drNormDate 接受 YYYY-MM-DD / YYYYMMDD，返回 (YYYYMMDD, YYYY-MM-DD)
func drNormDate(s string) (string, string, error) {
	s = strings.TrimSpace(s)
	td := strings.ReplaceAll(s, "-", "")
	t, err := time.ParseInLocation("20060102", td, cstLoc)
	if err != nil || len(td) != 8 {
		return "", "", fmt.Errorf("日期格式应为 YYYY-MM-DD: %s", s)
	}
	return td, t.Format("2006-01-02"), nil
}

// GenerateDailyReview 生成并落库某交易日的复盘；已有记录时，本次没取到的板块沿用上次结果
func GenerateDailyReview(date string) (*DailyReviewDetail, error) {
	env := dailyReviewEnv
	td, day, err := drNormDate(date)
	if err != nil {
		return nil, err
	}
	db := env.db()
	if db == nil {
		return nil, fmt.Errorf("数据库未就绪")
	}
	dailyReviewMu.Lock()
	defer dailyReviewMu.Unlock()

	d := &DailyReviewDetail{TradeDate: day, Sources: map[string]string{}, Indices: []DailyReviewIndex{}}

	// 先把需要落库的源拉到库里，再统一从库汇总
	if env.ensureLimits != nil {
		env.ensureLimits(td)
	}
	if env.ensureDragon != nil {
		env.ensureDragon(td)
	}
	if b, src := env.breadth(td); b != nil {
		d.Breadth = b
		d.Sources[drSecBreadth] = src
	}
	if idx, src := env.indices(td); len(idx) > 0 {
		d.Indices = idx
		d.Sources[drSecIndices] = src
	}
	if l, src := drBuildLimits(db, td); l != nil {
		d.Limits = l
		d.Sources[drSecLimits] = src
	}
	if dr, src := drBuildDragon(db, td); dr != nil {
		d.Dragon = dr
		d.Sources[drSecDragon] = src
	}
	if s, src := drBuildSignals(db, day); s != nil {
		d.Signals = s
		d.Sources[drSecSignals] = src
	}

	// 沿用上次已取到的板块
	var existing DailyReviewReport
	hasOld := db.Where("trade_date = ?", day).First(&existing).Error == nil
	if hasOld {
		old := existing.decodeDetail()
		keep := func(sec string) {
			if s, ok := old.Sources[sec]; ok && s != "" {
				d.Sources[sec] = s
			}
		}
		if d.Breadth == nil && old.Breadth != nil {
			d.Breadth = old.Breadth
			keep(drSecBreadth)
		}
		if len(d.Indices) == 0 && len(old.Indices) > 0 {
			d.Indices = old.Indices
			keep(drSecIndices)
		}
		if d.Limits == nil && old.Limits != nil {
			d.Limits = old.Limits
			keep(drSecLimits)
		}
		if d.Dragon == nil && old.Dragon != nil {
			d.Dragon = old.Dragon
			keep(drSecDragon)
		}
	}

	drComputeScore(d)

	if text, model := env.ai(drBuildPrompt(d)); text != "" {
		d.AI = &DailyReviewAI{Text: drCleanAI(text), Model: model}
		d.Sources[drSecAI] = model
	} else if hasOld {
		if old := existing.decodeDetail(); old.AI != nil && old.AI.Text != "" {
			d.AI = old.AI
			d.Sources[drSecAI] = old.AI.Model
		}
	}

	d.Missing = drMissing(d)
	d.Status = DailyReviewStatusComplete
	if len(d.Missing) > 0 {
		d.Status = DailyReviewStatusPartial
	}
	d.GeneratedAt = env.now()

	raw, _ := json.Marshal(d)
	rep := DailyReviewReport{
		TradeDate: day, Status: d.Status, Score: d.Score, ScoreLabel: d.ScoreLabel,
		MissingCount: len(d.Missing), Detail: string(raw), GeneratedAt: d.GeneratedAt,
	}
	if d.Limits != nil {
		rep.LimitUp, rep.Broken, rep.HighestBoard = drInt(d.Limits.LimitUp), drInt(d.Limits.Broken), drInt(d.Limits.HighestBoard)
	}
	if d.Dragon != nil {
		rep.DragonCount = drInt(d.Dragon.StockCount)
	}
	if d.Signals != nil {
		rep.SignalCount = drInt(d.Signals.NewSignals)
	}
	if hasOld {
		err = db.Model(&DailyReviewReport{}).Where("id = ?", existing.ID).Updates(map[string]interface{}{
			"status": rep.Status, "score": rep.Score, "score_label": rep.ScoreLabel,
			"limit_up": rep.LimitUp, "broken": rep.Broken, "highest_board": rep.HighestBoard,
			"dragon_count": rep.DragonCount, "signal_count": rep.SignalCount,
			"missing_count": rep.MissingCount, "detail": rep.Detail, "generated_at": rep.GeneratedAt,
		}).Error
	} else {
		err = db.Create(&rep).Error
	}
	if err != nil {
		return nil, fmt.Errorf("保存失败: %v", err)
	}
	log.Printf("[每日复盘] %s 已生成（%s，未知 %d 项）", day, d.Status, len(d.Missing))
	return d, nil
}

// drComputeScore 情绪温度：与看板同一公式；涨跌家数与涨跌停都取到才算
func drComputeScore(d *DailyReviewDetail) {
	d.Score, d.ScoreLabel = nil, ""
	if d.Breadth == nil || d.Breadth.UpCount == nil || d.Breadth.DownCount == nil || d.Limits == nil {
		return
	}
	flat := 0
	if d.Breadth.FlatCount != nil {
		flat = *d.Breadth.FlatCount
	}
	amtWanYi := 0.0
	if d.Breadth.AmountYi != nil {
		amtWanYi = *d.Breadth.AmountYi / 10000
	}
	s := computeSentimentScore(*d.Breadth.UpCount, *d.Breadth.DownCount, flat,
		d.Limits.LimitUp, d.Limits.LimitDown, d.Limits.Broken, d.Limits.HighestBoard, amtWanYi)
	d.Score = drF(s)
	d.ScoreLabel = getSentimentLabel(s)
}

func drMissing(d *DailyReviewDetail) []string {
	out := []string{}
	for _, sec := range drSectionOrder {
		var miss bool
		switch sec {
		case drSecScore:
			miss = d.Score == nil
		case drSecBreadth:
			miss = d.Breadth == nil
		case drSecIndices:
			miss = len(d.Indices) == 0
		case drSecLimits:
			miss = d.Limits == nil
		case drSecDragon:
			miss = d.Dragon == nil
		case drSecSignals:
			miss = d.Signals == nil
		case drSecAI:
			miss = d.AI == nil || d.AI.Text == ""
		}
		if miss {
			out = append(out, sec)
		}
	}
	return out
}

// drBuildPrompt 只把取到的数据交给模型；取不到的明确写「未知」并要求不评论
func drBuildPrompt(d *DailyReviewDetail) string {
	var b strings.Builder
	fmt.Fprintf(&b, "以下是 A 股 %s 收盘后的真实数据。请写一段 150 字以内的盘后复盘结论，最后单独一行写「明日关注：」加一句话。\n", d.TradeDate)
	b.WriteString("要求：只依据下面给出的数字；标为「未知」的项不要推测、不要评论；不要编造任何未给出的数字、个股或板块。\n\n")
	if d.Score != nil {
		fmt.Fprintf(&b, "- 情绪温度：%.1f（%s）\n", *d.Score, d.ScoreLabel)
	} else {
		b.WriteString("- 情绪温度：未知\n")
	}
	if d.Breadth != nil {
		fmt.Fprintf(&b, "- 上涨 %s 家，下跌 %s 家，平盘 %s 家，成交额 %s 亿元\n",
			drIntStr(d.Breadth.UpCount), drIntStr(d.Breadth.DownCount), drIntStr(d.Breadth.FlatCount), drFloatStr(d.Breadth.AmountYi, 0))
	} else {
		b.WriteString("- 涨跌家数与成交额：未知\n")
	}
	if len(d.Indices) > 0 {
		parts := []string{}
		for _, ix := range d.Indices {
			parts = append(parts, fmt.Sprintf("%s %s（%s%%）", ix.Name, drFloatStr(ix.Close, 2), drSignedStr(ix.ChangePct)))
		}
		b.WriteString("- 指数：" + strings.Join(parts, "，") + "\n")
	} else {
		b.WriteString("- 指数：未知\n")
	}
	if l := d.Limits; l != nil {
		fmt.Fprintf(&b, "- 涨停 %d，跌停 %d，炸板 %d，炸板率 %s%%，最高 %d 连板\n", l.LimitUp, l.LimitDown, l.Broken, drFloatStr(l.BrokenRate, 1), l.HighestBoard)
		if len(l.TopTags) > 0 {
			parts := []string{}
			for _, t := range l.TopTags {
				parts = append(parts, fmt.Sprintf("%s %d 只", t.Name, t.Count))
			}
			b.WriteString("- 涨停题材：" + strings.Join(parts, "，") + "\n")
		}
		if len(l.Ladder) > 0 && l.Ladder[0].Level >= 2 {
			names := []string{}
			for _, s := range l.Ladder[0].Stocks {
				names = append(names, s.Name)
			}
			fmt.Fprintf(&b, "- 最高板（%d 板）：%s\n", l.Ladder[0].Level, strings.Join(names, "、"))
		}
	} else {
		b.WriteString("- 涨停炸板：未知\n")
	}
	if dr := d.Dragon; dr != nil {
		fmt.Fprintf(&b, "- 龙虎榜上榜 %d 只，上榜股净买入合计 %s 亿元，机构净买入 %s 亿元\n", dr.StockCount, drYi(dr.NetAmount), drYiPtr(dr.InstNetBuy))
		if len(dr.TopBuy) > 0 {
			parts := []string{}
			for _, s := range dr.TopBuy {
				parts = append(parts, fmt.Sprintf("%s %s 亿", s.Name, drYi(s.NetAmount)))
			}
			b.WriteString("- 龙虎榜净买入居前：" + strings.Join(parts, "，") + "\n")
		}
	} else {
		b.WriteString("- 龙虎榜：未知\n")
	}
	if s := d.Signals; s != nil {
		fmt.Fprintf(&b, "- 策略信号：今日新信号 %d 个；今日结算 T+1 %d 个，命中 %d 个，命中率 %s%%\n", s.NewSignals, s.Settled, s.Hits, drFloatStr(s.HitRate, 1))
	} else {
		b.WriteString("- 策略信号：未知\n")
	}
	return b.String()
}

// drCleanAI 去掉模型可能带的 markdown 围栏和多余空行
func drCleanAI(s string) string {
	s = strings.TrimSpace(s)
	s = strings.TrimPrefix(s, "```markdown")
	s = strings.TrimPrefix(s, "```")
	s = strings.TrimSuffix(s, "```")
	lines := []string{}
	for _, ln := range strings.Split(s, "\n") {
		ln = strings.TrimRight(ln, " \t\r")
		if ln == "" && (len(lines) == 0 || lines[len(lines)-1] == "") {
			continue
		}
		lines = append(lines, ln)
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

// ---------- 调度 ----------

// 收盘后三次：15:45 先出一版（涨跌停/指数/信号新增），18:15 补龙虎榜与 T+1 结算，21:15 终版
var dailyReviewRunTimes = map[string]bool{"15:45": true, "18:15": true, "21:15": true}

var dailyReviewSchedOnce sync.Once

// StartDailyReviewScheduler 交易日收盘后定时生成；启动 3 分钟后补生成最近一个已收盘交易日（若缺）
func StartDailyReviewScheduler() {
	dailyReviewSchedOnce.Do(func() {
		go func() {
			defer func() {
				if r := recover(); r != nil {
					log.Printf("[每日复盘] 调度器异常退出: %v", r)
				}
			}()
			time.Sleep(3 * time.Minute)
			drCatchUp()
			ticker := time.NewTicker(time.Minute)
			defer ticker.Stop()
			lastRun := ""
			for range ticker.C {
				now := time.Now().In(cstLoc)
				hm := now.Format("15:04")
				if !dailyReviewRunTimes[hm] {
					continue
				}
				key := now.Format("2006-01-02 ") + hm
				if key == lastRun {
					continue
				}
				lastRun = key
				if !isTradingDay(now) {
					continue
				}
				drSafeGenerate(now.Format("20060102"))
			}
		}()
		log.Println("[每日复盘] 调度器已启动 - 交易日 15:45/18:15/21:15 (北京时间)")
	})
}

// drCatchUp 最近一个已收盘交易日没有复盘时补一份
func drCatchUp() {
	now := time.Now().In(cstLoc)
	day := lastTradingDayOnOrBefore(now)
	if day.Format("20060102") == now.Format("20060102") && (now.Hour() < 15 || (now.Hour() == 15 && now.Minute() < 45)) {
		day = lastTradingDayOnOrBefore(now.AddDate(0, 0, -1))
	}
	db := dailyReviewEnv.db()
	if db == nil {
		return
	}
	var n int64
	db.Model(&DailyReviewReport{}).Where("trade_date = ?", day.Format("2006-01-02")).Count(&n)
	if n == 0 {
		drSafeGenerate(day.Format("20060102"))
	}
}

func drSafeGenerate(td string) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[每日复盘] %s 生成异常: %v", td, r)
		}
	}()
	if _, err := GenerateDailyReview(td); err != nil {
		log.Printf("[每日复盘] %s 生成失败: %v", td, err)
	}
}

// ---------- 小工具 ----------

func drF(v float64) *float64 { return &v }
func drInt(v int) *int       { return &v }

func drIntStr(v *int) string {
	if v == nil {
		return "未知"
	}
	return fmt.Sprintf("%d", *v)
}

func drFloatStr(v *float64, prec int) string {
	if v == nil {
		return "未知"
	}
	return fmt.Sprintf("%.*f", prec, *v)
}

func drSignedStr(v *float64) string {
	if v == nil {
		return "未知"
	}
	return fmt.Sprintf("%+.2f", *v)
}

// drYi 元 → 亿元（两位小数）
func drYi(yuan float64) string { return fmt.Sprintf("%.2f", yuan/1e8) }

func drYiPtr(v *float64) string {
	if v == nil {
		return "未知"
	}
	return drYi(*v)
}
