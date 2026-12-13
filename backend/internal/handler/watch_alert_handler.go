package handler

import (
	"fmt"
	"math"
	"strconv"

	"quantmind/internal/model"
	"quantmind/internal/repository"
	"quantmind/pkg/response"

	"github.com/gin-gonic/gin"
)

// ==================== 自选股盯盘提醒 v2.8：HTTP 接口 ====================
// 所有接口只操作当前登录用户自己的规则与通知。

func watchAlertUID(c *gin.Context) uint {
	v, _ := c.Get("user_id")
	uid, _ := v.(uint)
	return uid
}

type watchAlertRuleReq struct {
	Code      string   `json:"code"`
	RuleType  string   `json:"rule_type"`
	Threshold *float64 `json:"threshold"`
	Enabled   *bool    `json:"enabled"`
	Push      *bool    `json:"push"`
	Note      string   `json:"note"`
}

// watchAlertValidate 校验规则类型与阈值，返回错误信息（空 = 通过）
func watchAlertValidate(ruleType string, threshold *float64) string {
	if _, ok := watchAlertTypeLabels[ruleType]; !ok {
		return "不支持的规则类型"
	}
	if !watchAlertNeedsThreshold(ruleType) {
		return ""
	}
	if threshold == nil || math.IsNaN(*threshold) || math.IsInf(*threshold, 0) {
		return "请填写阈值"
	}
	th := *threshold
	switch ruleType {
	case WatchAlertPriceAbove, WatchAlertPriceBelow:
		if th <= 0 {
			return "价格阈值必须大于 0"
		}
	case WatchAlertChangeAbove, WatchAlertChangeBelow:
		if th <= 0 || th > 100 {
			return "涨跌幅阈值需在 0~100 之间（填正数，单位 %）"
		}
	case WatchAlertVolRatioAbove:
		if th <= 0 || th > 1000 {
			return "量比阈值需在 0~1000 之间"
		}
	}
	return ""
}

func watchAlertRuleView(r WatchAlertRule) gin.H {
	return gin.H{
		"id": r.ID, "code": r.Code, "name": r.Name, "rule_type": r.RuleType,
		"rule_label": watchAlertTypeLabels[r.RuleType], "threshold": r.Threshold,
		"description": watchAlertDescribe(r.RuleType, r.Threshold),
		"enabled":     r.Enabled, "push": r.Push, "note": r.Note,
		"last_price": r.LastPrice, "last_checked_at": r.LastCheckedAt, "last_hit_at": r.LastHitAt,
		"created_at": r.CreatedAt, "updated_at": r.UpdatedAt,
	}
}

// ListWatchAlertRules GET /api/watch-alerts/rules?code=
func (h *Handler) ListWatchAlertRules(c *gin.Context) {
	uid := watchAlertUID(c)
	q := repository.DB.Where("user_id = ?", uid)
	if code := c.Query("code"); code != "" {
		q = q.Where("code = ?", canonicalStockCode(code))
	}
	var rules []WatchAlertRule
	q.Order("created_at desc").Find(&rules)
	out := make([]gin.H, 0, len(rules))
	for _, r := range rules {
		out = append(out, watchAlertRuleView(r))
	}
	response.Success(c, out)
}

// CreateWatchAlertRule POST /api/watch-alerts/rules
// 只能给自己自选股里的股票建规则。
func (h *Handler) CreateWatchAlertRule(c *gin.Context) {
	uid := watchAlertUID(c)
	var req watchAlertRuleReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数错误")
		return
	}
	if req.Code == "" {
		response.BadRequest(c, "请提供股票代码")
		return
	}
	code := canonicalStockCode(req.Code)
	var wl model.WatchlistItem
	if err := repository.DB.Where("user_id = ? AND code = ?", uid, code).First(&wl).Error; err != nil {
		response.BadRequest(c, "该股票不在你的自选股中")
		return
	}
	if msg := watchAlertValidate(req.RuleType, req.Threshold); msg != "" {
		response.BadRequest(c, msg)
		return
	}
	th := 0.0
	if watchAlertNeedsThreshold(req.RuleType) {
		th = math.Abs(*req.Threshold)
	}
	var cnt int64
	repository.DB.Model(&WatchAlertRule{}).
		Where("user_id = ? AND code = ? AND rule_type = ? AND threshold = ?", uid, code, req.RuleType, th).Count(&cnt)
	if cnt > 0 {
		response.BadRequest(c, "已存在相同的提醒规则")
		return
	}
	var total int64
	repository.DB.Model(&WatchAlertRule{}).Where("user_id = ?", uid).Count(&total)
	if total >= 200 {
		response.BadRequest(c, "提醒规则最多 200 条")
		return
	}
	r := WatchAlertRule{
		UserID: uid, Code: code, Name: wl.Name, RuleType: req.RuleType, Threshold: th,
		Enabled: req.Enabled == nil || *req.Enabled, Push: req.Push == nil || *req.Push,
		Note: truncateRunes(req.Note, 200),
	}
	if err := repository.DB.Create(&r).Error; err != nil {
		response.InternalError(c, "保存失败")
		return
	}
	repository.DB.Create(&model.AuditLog{
		UserID: uid, Module: "watch_alert", Action: "create", Target: code,
		Detail: fmt.Sprintf("新增提醒规则: %s %s", code, watchAlertDescribe(r.RuleType, r.Threshold)),
		IP:     c.ClientIP(), Status: "success",
	})
	response.Success(c, watchAlertRuleView(r))
}

func watchAlertLoadOwn(c *gin.Context) (*WatchAlertRule, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		response.BadRequest(c, "无效的规则ID")
		return nil, false
	}
	var r WatchAlertRule
	if err := repository.DB.Where("id = ? AND user_id = ?", id, watchAlertUID(c)).First(&r).Error; err != nil {
		response.Error(c, 404, "规则不存在")
		return nil, false
	}
	return &r, true
}

// UpdateWatchAlertRule PUT /api/watch-alerts/rules/:id  （启停 / 改阈值 / 改备注 / 推送开关）
func (h *Handler) UpdateWatchAlertRule(c *gin.Context) {
	r, ok := watchAlertLoadOwn(c)
	if !ok {
		return
	}
	var req watchAlertRuleReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数错误")
		return
	}
	updates := map[string]interface{}{}
	if req.Enabled != nil {
		updates["enabled"] = *req.Enabled
	}
	if req.Push != nil {
		updates["push"] = *req.Push
	}
	if req.Note != "" {
		updates["note"] = truncateRunes(req.Note, 200)
	}
	if req.Threshold != nil && watchAlertNeedsThreshold(r.RuleType) {
		if msg := watchAlertValidate(r.RuleType, req.Threshold); msg != "" {
			response.BadRequest(c, msg)
			return
		}
		updates["threshold"] = math.Abs(*req.Threshold)
	}
	if len(updates) == 0 {
		response.BadRequest(c, "没有可更新的字段")
		return
	}
	repository.DB.Model(&WatchAlertRule{}).Where("id = ?", r.ID).Updates(updates)
	repository.DB.First(r, r.ID)
	response.Success(c, watchAlertRuleView(*r))
}

// DeleteWatchAlertRule DELETE /api/watch-alerts/rules/:id
func (h *Handler) DeleteWatchAlertRule(c *gin.Context) {
	r, ok := watchAlertLoadOwn(c)
	if !ok {
		return
	}
	repository.DB.Delete(&WatchAlertRule{}, r.ID)
	repository.DB.Create(&model.AuditLog{
		UserID: r.UserID, Module: "watch_alert", Action: "delete", Target: r.Code,
		Detail: fmt.Sprintf("删除提醒规则: %s %s", r.Code, watchAlertDescribe(r.RuleType, r.Threshold)),
		IP:     c.ClientIP(), Status: "success",
	})
	response.Success(c, nil)
}

// ListWatchAlertNotifications GET /api/watch-alerts/notifications?unread=1&limit=50
func (h *Handler) ListWatchAlertNotifications(c *gin.Context) {
	uid := watchAlertUID(c)
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	q := repository.DB.Where("user_id = ?", uid)
	if c.Query("unread") == "1" {
		q = q.Where("is_read = ?", false)
	}
	var items []WatchAlertNotification
	q.Order("created_at desc").Limit(limit).Find(&items)
	var unread int64
	repository.DB.Model(&WatchAlertNotification{}).Where("user_id = ? AND is_read = ?", uid, false).Count(&unread)
	response.Success(c, gin.H{"items": items, "unread": unread})
}

// ReadWatchAlertNotifications POST /api/watch-alerts/notifications/read  body: {"ids":[1,2]}，ids 为空 = 全部已读
func (h *Handler) ReadWatchAlertNotifications(c *gin.Context) {
	uid := watchAlertUID(c)
	var req struct {
		IDs []uint `json:"ids"`
	}
	_ = c.ShouldBindJSON(&req)
	q := repository.DB.Model(&WatchAlertNotification{}).Where("user_id = ? AND is_read = ?", uid, false)
	if len(req.IDs) > 0 {
		q = q.Where("id IN ?", req.IDs)
	}
	res := q.Update("is_read", true)
	response.Success(c, gin.H{"updated": res.RowsAffected})
}

// GetWatchAlertMeta GET /api/watch-alerts/meta  规则类型说明 + 扫描器最近一轮状态
func (h *Handler) GetWatchAlertMeta(c *gin.Context) {
	types := []gin.H{}
	for _, t := range []string{WatchAlertPriceAbove, WatchAlertPriceBelow, WatchAlertChangeAbove, WatchAlertChangeBelow, WatchAlertVolRatioAbove, WatchAlertLimitUp, WatchAlertLimitDown} {
		types = append(types, gin.H{"value": t, "label": watchAlertTypeLabels[t], "need_threshold": watchAlertNeedsThreshold(t)})
	}
	response.Success(c, gin.H{
		"types":    types,
		"interval": int(watchAlertInterval().Seconds()),
		"scanner":  watchAlertState.snapshot(),
	})
}

// RunWatchAlertScanNow POST /api/watch-alerts/scan  （管理员手动触发一轮，用于验收；仍只采信当日行情）
func (h *Handler) RunWatchAlertScanNow(c *gin.Context) {
	hits, err := RunWatchAlertScan(true)
	if err != nil {
		response.Error(c, 409, err.Error())
		return
	}
	response.Success(c, gin.H{"hits": hits, "scanner": watchAlertState.snapshot()})
}
