package handler

import (
	"log"
	"time"
)

// ==================== 自选股盯盘提醒 v2.8：数据模型 ====================
// 三张新表，均以 watch_alert_ 为前缀，不改动任何已有表：
//   watch_alert_rules          用户在自选股上配置的提醒规则
//   watch_alert_events         命中记录（rule_id + trade_date 唯一 → 同一规则当日只触发一次）
//   watch_alert_notifications  站内通知（前端「提醒规则 → 站内通知」读取）

// 规则类型
const (
	WatchAlertPriceAbove    = "price_above"        // 价格上穿 threshold
	WatchAlertPriceBelow    = "price_below"        // 价格下穿 threshold
	WatchAlertChangeAbove   = "change_pct_above"   // 涨幅 >= threshold（%）
	WatchAlertChangeBelow   = "change_pct_below"   // 跌幅：涨跌幅 <= -threshold（%），threshold 填正数
	WatchAlertVolRatioAbove = "volume_ratio_above" // 量比 >= threshold
	WatchAlertLimitUp       = "limit_up"           // 触及涨停
	WatchAlertLimitDown     = "limit_down"         // 触及跌停
)

// watchAlertTypeLabels 规则类型 → 中文名（也是合法类型白名单）
var watchAlertTypeLabels = map[string]string{
	WatchAlertPriceAbove:    "价格上穿",
	WatchAlertPriceBelow:    "价格下穿",
	WatchAlertChangeAbove:   "涨幅达到",
	WatchAlertChangeBelow:   "跌幅达到",
	WatchAlertVolRatioAbove: "量比达到",
	WatchAlertLimitUp:       "涨停",
	WatchAlertLimitDown:     "跌停",
}

// watchAlertNeedsThreshold 是否需要阈值
func watchAlertNeedsThreshold(t string) bool {
	return t != WatchAlertLimitUp && t != WatchAlertLimitDown
}

// WatchAlertRule 提醒规则
type WatchAlertRule struct {
	ID        uint    `gorm:"primaryKey" json:"id"`
	UserID    uint    `gorm:"index" json:"user_id"`
	Code      string  `gorm:"size:20;index" json:"code"`
	Name      string  `gorm:"size:100" json:"name"`
	RuleType  string  `gorm:"size:30" json:"rule_type"`
	Threshold float64 `json:"threshold"`
	Enabled   bool    `json:"enabled"`
	Push      bool    `json:"push"` // 命中后是否同时推送到设置页已启用的渠道
	Note      string  `gorm:"size:200" json:"note"`
	// 扫描状态（仅用于上穿/下穿判断与前端展示，均来自真实行情）
	LastPrice     float64    `json:"last_price"`
	LastPriceDate string     `gorm:"size:8" json:"last_price_date"` // YYYYMMDD，跨日后上一价改用昨收
	LastCheckedAt *time.Time `json:"last_checked_at"`
	LastHitAt     *time.Time `json:"last_hit_at"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

func (WatchAlertRule) TableName() string { return "watch_alert_rules" }

// WatchAlertEvent 命中记录；uniqueIndex 保证同一规则同一交易日只落一条
type WatchAlertEvent struct {
	ID        uint      `gorm:"primaryKey" json:"id"`
	RuleID    uint      `gorm:"uniqueIndex:idx_wae_rule_date" json:"rule_id"`
	TradeDate string    `gorm:"size:8;uniqueIndex:idx_wae_rule_date" json:"trade_date"`
	UserID    uint      `gorm:"index" json:"user_id"`
	Code      string    `gorm:"size:20" json:"code"`
	Price     float64   `json:"price"`
	ChangePct float64   `json:"change_pct"`
	Value     float64   `json:"value"`                 // 触发时的指标值（价格/涨跌幅/量比）
	Source    string    `gorm:"size:30" json:"source"` // 行情来源（tencent/sina…）
	CreatedAt time.Time `json:"created_at"`
}

func (WatchAlertEvent) TableName() string { return "watch_alert_events" }

// WatchAlertNotification 站内通知
type WatchAlertNotification struct {
	ID         uint      `gorm:"primaryKey" json:"id"`
	UserID     uint      `gorm:"index" json:"user_id"`
	RuleID     uint      `gorm:"index" json:"rule_id"`
	EventID    uint      `json:"event_id"`
	Code       string    `gorm:"size:20" json:"code"`
	Name       string    `gorm:"size:100" json:"name"`
	Title      string    `gorm:"size:200" json:"title"`
	Content    string    `gorm:"type:text" json:"content"`
	IsRead     bool      `gorm:"default:false;index" json:"is_read"`
	PushResult string    `gorm:"size:300" json:"push_result"` // 外部推送结果（未启用/成功/失败原因）
	CreatedAt  time.Time `json:"created_at"`
}

func (WatchAlertNotification) TableName() string { return "watch_alert_notifications" }

// AutoMigrateWatchAlertModels 迁移提醒相关表
func AutoMigrateWatchAlertModels(db interface {
	AutoMigrate(dst ...interface{}) error
}) {
	if err := db.AutoMigrate(&WatchAlertRule{}, &WatchAlertEvent{}, &WatchAlertNotification{}); err != nil {
		log.Printf("[WatchAlert] migrate error: %v", err)
		return
	}
	log.Println("[WatchAlert] models migrated")
}
