package handler

import (
	"log"
	"time"

	"gorm.io/gorm"
)

// ==================== 策略信号跟踪与胜率统计（v2.8）====================
// 只记录「真实出信号」的地方：隔夜套利八步筛选、金策罗盘策略信号、AI 买卖决策。
// 旧表 strategy_signals 每次启动都会被 SeedDemoMarketData 写入演示数据，这里不读它。
//
// 回填口径：
//   - T+N 收盘价 = 信号日之后该股票第 N 根日 K 的收盘价（不复权，和触发价同口径）
//   - 收益率 = (T+N 收盘 - 触发价) / 触发价；卖出信号方向取反（下跌算赚）
//   - 命中 = 方向收益 > 0
//   - 最大回撤 = T+1..T+5 区间内按方向计算的最差浮亏（买入看最低价，卖出看最高价），<=0
//   - 取不到行情 → 字段保持 NULL，前端显示「未知」；超过期限仍取不到则状态置为 unknown

const (
	SignalPerfStatusPending = "pending" // 等待回填（T+N 尚未到或尚未取到）
	SignalPerfStatusPartial = "partial" // 已回填部分周期
	SignalPerfStatusDone    = "done"    // T+1/T+3/T+5 全部回填
	SignalPerfStatusUnknown = "unknown" // 超期仍取不到行情

	SignalPerfSourceOvernight = "ai_stock_pick" // 隔夜套利八步筛选
	SignalPerfSourceCompass   = "jince_compass" // 金策罗盘
	SignalPerfSourceDecision  = "ai_decision"   // AI 买卖决策
)

// SignalPerfRecord 一条真实信号及其后续表现
type SignalPerfRecord struct {
	ID           uint    `gorm:"primaryKey" json:"id"`
	Source       string  `gorm:"size:30;uniqueIndex:uk_sp_signal,priority:1;index" json:"source"`
	StrategyKey  string  `gorm:"size:50;uniqueIndex:uk_sp_signal,priority:2;index" json:"strategy_key"`
	StrategyName string  `gorm:"size:100" json:"strategy_name"`
	Code         string  `gorm:"size:20;uniqueIndex:uk_sp_signal,priority:3;index" json:"code"`
	Name         string  `gorm:"size:100" json:"name"`
	Direction    string  `gorm:"size:10" json:"direction"` // buy / sell
	TradeDate    string  `gorm:"size:10;uniqueIndex:uk_sp_signal,priority:4;index" json:"trade_date"`
	Score        float64 `json:"score"`
	TriggerPrice float64 `json:"trigger_price"`
	Reason       string  `gorm:"type:text" json:"reason"`
	RefID        string  `gorm:"size:64" json:"ref_id"` // 来源记录（批次号等）

	Close1      *float64 `json:"close_t1"`
	Close3      *float64 `json:"close_t3"`
	Close5      *float64 `json:"close_t5"`
	Ret1        *float64 `json:"ret_t1"` // 方向收益 %
	Ret3        *float64 `json:"ret_t3"`
	Ret5        *float64 `json:"ret_t5"`
	MaxDrawdown *float64 `json:"max_drawdown"` // %，<=0
	Date1       string   `gorm:"size:10" json:"date_t1"`
	Date3       string   `gorm:"size:10" json:"date_t3"`
	Date5       string   `gorm:"size:10" json:"date_t5"`

	Status           string     `gorm:"size:10;index;default:pending" json:"status"`
	DataSource       string     `gorm:"size:30" json:"data_source"`
	BackfillNote     string     `gorm:"size:255" json:"backfill_note"`
	BackfillAttempts int        `json:"backfill_attempts"`
	LastBackfillAt   *time.Time `json:"last_backfill_at"`
	SignalAt         time.Time  `json:"signal_at"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
}

func (SignalPerfRecord) TableName() string { return "signal_perf_records" }

// AutoMigrateSignalPerfModels 建表（main.go 启动时调用）
func AutoMigrateSignalPerfModels(db *gorm.DB) {
	if db == nil {
		return
	}
	if err := db.AutoMigrate(&SignalPerfRecord{}); err != nil {
		log.Printf("[信号跟踪] 建表失败: %v", err)
		return
	}
	log.Println("[信号跟踪] signal_perf_records 已就绪")
}
