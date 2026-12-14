package handler

import (
	"encoding/json"
	"log"
	"time"

	"gorm.io/gorm"
)

// ==================== 每日盘后复盘（v2.9）====================
// 收盘后自动生成当日复盘并落库，一个交易日一条，可重复生成（取不到的板块保留上一次的结果）。
//
// 取数口径（只读真实数据，不读 SeedDemoMarketData 写入的演示表 market_sentiments / limit_up_boards / dragon_tigers）：
//   - 涨跌家数 / 成交额：Tushare daily 全市场日线；当天收盘后可用数据服务全市场快照（快照时间必须是当天）
//   - 涨停 / 跌停 / 炸板 / 连板：ts_limit_lists（东财涨跌停池 → 同花顺 → Tushare limit_list_d），只取当日记录
//   - 指数：数据服务指数日 K
//   - 龙虎榜：ts_dragon_tigers / ts_dragon_tiger_insts（Tushare top_list/top_inst → AkShare）
//   - 策略信号：signal_perf_records（当日新信号 + 当日结算的 T+1 命中）
//   - 情绪温度：与看板同一公式 computeSentimentScore，涨跌家数和涨跌停数都取到才计算
//   - AI 结论：只把取到的数据交给模型，取不到的写「未知」；模型调用失败则结论为空（前端显示「未知」）
// 任何字段取不到一律为 null，前端显示「未知」。

const (
	DailyReviewStatusComplete = "complete" // 各板块都取到
	DailyReviewStatusPartial  = "partial"  // 部分板块未知
)

// DailyReviewReport 一个交易日的复盘（列表字段单独成列，完整内容在 Detail JSON）
type DailyReviewReport struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	TradeDate    string    `gorm:"size:10;uniqueIndex:uk_daily_review_date" json:"trade_date"` // YYYY-MM-DD
	Status       string    `gorm:"size:10;index" json:"status"`
	Score        *float64  `json:"score"`
	ScoreLabel   string    `gorm:"size:10" json:"score_label"`
	LimitUp      *int      `json:"limit_up"`
	Broken       *int      `json:"broken"`
	HighestBoard *int      `json:"highest_board"`
	DragonCount  *int      `json:"dragon_count"`
	SignalCount  *int      `json:"signal_count"`
	MissingCount int       `json:"missing_count"`
	Detail       string    `gorm:"type:longtext" json:"-"`
	GeneratedAt  time.Time `json:"generated_at"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

func (DailyReviewReport) TableName() string { return "daily_review_reports" }

// ---------- 详情结构 ----------

type DailyReviewBreadth struct {
	UpCount   *int     `json:"up_count"`
	DownCount *int     `json:"down_count"`
	FlatCount *int     `json:"flat_count"`
	AmountYi  *float64 `json:"amount_yi"` // 全市场成交额（亿元）
}

type DailyReviewIndex struct {
	Code      string   `json:"code"`
	Name      string   `json:"name"`
	Close     *float64 `json:"close"`
	ChangePct *float64 `json:"change_pct"`
}

type DailyReviewLimitStock struct {
	Code       string `json:"code"`
	Name       string `json:"name"`
	LimitTimes int    `json:"limit_times"`
	Tag        string `json:"tag"`
	FirstTime  string `json:"first_time"`
	OpenTimes  int    `json:"open_times"`
}

type DailyReviewLadder struct {
	Level  int                     `json:"level"`
	Stocks []DailyReviewLimitStock `json:"stocks"`
}

type DailyReviewLimits struct {
	LimitUp      int                     `json:"limit_up"`
	LimitDown    int                     `json:"limit_down"`
	Broken       int                     `json:"broken"`
	BrokenRate   *float64                `json:"broken_rate"` // 炸板 /(涨停+炸板) %
	HighestBoard int                     `json:"highest_board"`
	Ladder       []DailyReviewLadder     `json:"ladder"` // 按连板数从高到低
	BrokenList   []DailyReviewLimitStock `json:"broken_list"`
	TopTags      []DailyReviewTag        `json:"top_tags"` // 涨停题材前几
}

type DailyReviewTag struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type DailyReviewDragonStock struct {
	Code      string  `json:"code"`
	Name      string  `json:"name"`
	PctChange float64 `json:"pct_change"`
	NetAmount float64 `json:"net_amount"` // 元
	Reason    string  `json:"reason"`
}

type DailyReviewSeat struct {
	Name   string  `json:"name"`
	NetBuy float64 `json:"net_buy"` // 元
	Stocks int     `json:"stocks"`
}

type DailyReviewDragon struct {
	StockCount  int                      `json:"stock_count"`
	NetAmount   float64                  `json:"net_amount"`    // 上榜股龙虎榜净买入合计（元）
	InstNetBuy  *float64                 `json:"inst_net_buy"`  // 机构专用席位净买入（元），无机构明细为 null
	TopBuy      []DailyReviewDragonStock `json:"top_buy"`       // 净买入前 5
	TopSell     []DailyReviewDragonStock `json:"top_sell"`      // 净卖出前 5
	HotMoneyTop []DailyReviewSeat        `json:"hot_money_top"` // 游资净买入前 5（按游资名录匹配席位）
}

type DailyReviewStrategy struct {
	Source       string   `json:"source"`
	StrategyKey  string   `json:"strategy_key"`
	StrategyName string   `json:"strategy_name"`
	NewSignals   int      `json:"new_signals"` // 当日新出信号
	Settled      int      `json:"settled"`     // 当日结算 T+1 的信号数
	Hits         int      `json:"hits"`        // 其中方向收益 > 0
	HitRate      *float64 `json:"hit_rate"`    // %，Settled=0 时为 null
	AvgRet       *float64 `json:"avg_ret"`     // T+1 平均方向收益 %
}

type DailyReviewSignals struct {
	NewSignals int                   `json:"new_signals"`
	Settled    int                   `json:"settled"`
	Hits       int                   `json:"hits"`
	HitRate    *float64              `json:"hit_rate"`
	Strategies []DailyReviewStrategy `json:"strategies"`
}

type DailyReviewAI struct {
	Text  string `json:"text"`
	Model string `json:"model"`
}

// DailyReviewDetail 复盘全文（存 Detail 列，也是详情接口返回的 data）
type DailyReviewDetail struct {
	TradeDate   string              `json:"trade_date"`
	Status      string              `json:"status"`
	Score       *float64            `json:"score"`
	ScoreLabel  string              `json:"score_label"`
	Breadth     *DailyReviewBreadth `json:"breadth"`
	Indices     []DailyReviewIndex  `json:"indices"`
	Limits      *DailyReviewLimits  `json:"limits"`
	Dragon      *DailyReviewDragon  `json:"dragon"`
	Signals     *DailyReviewSignals `json:"signals"`
	AI          *DailyReviewAI      `json:"ai"`
	Sources     map[string]string   `json:"sources"` // 板块 → 数据来源
	Missing     []string            `json:"missing"` // 未取到的板块（中文名）
	GeneratedAt time.Time           `json:"generated_at"`
}

func (r *DailyReviewReport) decodeDetail() *DailyReviewDetail {
	d := &DailyReviewDetail{}
	if r.Detail != "" {
		if err := json.Unmarshal([]byte(r.Detail), d); err != nil {
			log.Printf("[每日复盘] %s 详情解析失败: %v", r.TradeDate, err)
		}
	}
	if d.TradeDate == "" {
		d.TradeDate = r.TradeDate
	}
	if d.Sources == nil {
		d.Sources = map[string]string{}
	}
	if d.Missing == nil {
		d.Missing = []string{}
	}
	if d.Indices == nil {
		d.Indices = []DailyReviewIndex{}
	}
	return d
}

// AutoMigrateDailyReviewModels 建表（main.go 启动时调用）
func AutoMigrateDailyReviewModels(db *gorm.DB) {
	if db == nil {
		return
	}
	if err := db.AutoMigrate(&DailyReviewReport{}); err != nil {
		log.Printf("[每日复盘] 建表失败: %v", err)
		return
	}
	log.Println("[每日复盘] daily_review_reports 已就绪")
}
