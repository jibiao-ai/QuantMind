package handler

import (
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"quantmind/internal/repository"
	"quantmind/pkg/response"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ==================== MCP 数据源注册表 ====================
// 管理接入的开源社区 MCP 服务（akshare-one-mcp / china-stock-mcp / tushare / futu 等）。
// 传输方式：Streamable HTTP。stdio 类服务需通过 HTTP 网关/桥接后接入。

type MCPServer struct {
	ID            uint       `gorm:"primaryKey" json:"id"`
	Name          string     `gorm:"size:100;uniqueIndex" json:"name"`
	Description   string     `gorm:"size:500" json:"description"`
	Category      string     `gorm:"size:50" json:"category"` // market / trade / fundamental
	URL           string     `gorm:"size:500" json:"url"`
	Headers       string     `gorm:"type:text" json:"-"` // JSON: map[string]string，含鉴权 Token，不直接外发
	Homepage      string     `gorm:"size:300" json:"homepage"`
	Enabled       bool       `gorm:"default:true" json:"enabled"`
	Builtin       bool       `gorm:"default:false" json:"builtin"`
	Status        string     `gorm:"size:20" json:"status"` // online / offline / unknown
	LastError     string     `gorm:"size:500" json:"last_error"`
	ServerInfo    string     `gorm:"size:200" json:"server_info"`
	ToolCount     int        `json:"tool_count"`
	LastCheckedAt *time.Time `json:"last_checked_at"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

func AutoMigrateMCPModels(db *gorm.DB) {
	if err := db.AutoMigrate(&MCPServer{}); err != nil {
		log.Printf("[MCP] AutoMigrate failed: %v", err)
	}
}

const builtinAkshareMCPName = "akshare-one-mcp"

func defaultAkshareMCPURL() string {
	if u := os.Getenv("MCP_AKSHARE_URL"); u != "" {
		return u
	}
	return "http://127.0.0.1:8081/mcp"
}

// SeedMCPServers 写入/同步内置 MCP 服务。内置服务 URL 以环境变量为准，用户的启用开关保持不变。
func SeedMCPServers() {
	db := repository.DB
	var s MCPServer
	err := db.Where("name = ?", builtinAkshareMCPName).First(&s).Error
	if err == gorm.ErrRecordNotFound {
		db.Create(&MCPServer{
			Name:        builtinAkshareMCPName,
			Description: "AKShare 免费行情：历史K线、实时行情、新闻、财报、估值、30+技术指标（东财/新浪/同花顺，免 Token）",
			Category:    "market",
			URL:         defaultAkshareMCPURL(),
			Homepage:    "https://github.com/zwldarren/akshare-one-mcp",
			Enabled:     true,
			Builtin:     true,
			Status:      "unknown",
		})
		log.Printf("[MCP] 已内置 %s -> %s", builtinAkshareMCPName, defaultAkshareMCPURL())
		return
	}
	if err == nil && s.Builtin && s.URL != defaultAkshareMCPURL() {
		db.Model(&s).Update("url", defaultAkshareMCPURL())
	}
}

// MCP 社区目录：用户可在页面一键添加。仅收录已核实真实存在的项目。
type mcpCatalogItem struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Category    string `json:"category"`
	URL         string `json:"url"`
	Homepage    string `json:"homepage"`
	NeedsAuth   bool   `json:"needs_auth"`
	Note        string `json:"note"`
}

func mcpCatalog() []mcpCatalogItem {
	return []mcpCatalogItem{
		{
			Name: "akshare-one-mcp", Category: "market", URL: defaultAkshareMCPURL(),
			Description: "AKShare 免费行情（K线/实时/新闻/财报/估值/技术指标），免 Token。已随 docker-compose 内置。",
			Homepage:    "https://github.com/zwldarren/akshare-one-mcp",
			Note:        "uvx akshare-one-mcp --streamable-http --port 8081",
		},
		{
			Name: "china-stock-mcp", Category: "market", URL: "http://china-stock-mcp:8081/mcp",
			Description: "基于 akshare-one，A/B/H 股，内置缓存。docker-compose 通过 --profile extra 启用。",
			Homepage:    "https://github.com/xinkuang/china-stock-mcp",
			Note:        "docker compose --profile extra up -d china-stock-mcp",
		},
		{
			Name: "tushare-mcp-server", Category: "fundamental", URL: "http://tushare-mcp:8000/mcp",
			Description: "Tushare Pro：A股/指数/基金/期货/期权/可转债/北向/龙虎榜/财报，覆盖面最全。需 TUSHARE_TOKEN。",
			Homepage:    "https://github.com/erwanjun/tushare-mcp-server", NeedsAuth: true,
			Note: "该项目仅提供 stdio(npx) 模式，需用 mcp-proxy / supergateway 桥接为 Streamable HTTP 后填入地址。",
		},
		{
			Name: "futu-mcp-hosted", Category: "trade", URL: "https://mcp.futunn.com/mcp",
			Description: "富途官方托管 MCP（行情+账户+下单，港美股为主）。OAuth 授权，默认模拟盘，真实下单需显式 env=real。",
			Homepage:    "https://mcp.futunn.com/mcp", NeedsAuth: true,
			Note: "未授权访问返回 401，需在请求头里配置 Authorization: Bearer <token>。涉及下单，务必注意风控。",
		},
	}
}

// ==================== 序列化辅助 ====================

type mcpServerView struct {
	MCPServer
	HeaderKeys []string `json:"header_keys"`
}

func parseHeaders(raw string) map[string]string {
	m := map[string]string{}
	if strings.TrimSpace(raw) != "" {
		_ = json.Unmarshal([]byte(raw), &m)
	}
	return m
}

func toView(s MCPServer) mcpServerView {
	keys := []string{}
	for k := range parseHeaders(s.Headers) {
		keys = append(keys, k)
	}
	return mcpServerView{MCPServer: s, HeaderKeys: keys}
}

func endpointOf(s MCPServer) mcpEndpoint {
	return mcpEndpoint{URL: s.URL, Headers: parseHeaders(s.Headers)}
}

func validateMCPURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("MCP 地址必须是完整的 http(s):// URL")
	}
	return nil
}

func loadMCPServer(c *gin.Context) (*MCPServer, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		response.BadRequest(c, "无效的ID")
		return nil, false
	}
	var s MCPServer
	if err := repository.DB.First(&s, id).Error; err != nil {
		response.BadRequest(c, "MCP 服务不存在")
		return nil, false
	}
	return &s, true
}

// probeMCPServer 握手+拉取工具并回写状态
func probeMCPServer(s *MCPServer) ([]MCPTool, error) {
	mcpDropSession(endpointOf(*s)) // 强制重新握手，真实反映当前连通性
	tools, sess, err := mcpListTools(endpointOf(*s))
	now := time.Now()
	upd := map[string]interface{}{"last_checked_at": &now}
	if err != nil {
		msg := err.Error()
		if len(msg) > 480 {
			msg = msg[:480]
		}
		upd["status"], upd["last_error"], upd["tool_count"] = "offline", msg, 0
	} else {
		info := ""
		if sess != nil && sess.ServerName != "" {
			info = strings.TrimSpace(sess.ServerName + " " + sess.ServerVersion)
		}
		upd["status"], upd["last_error"], upd["tool_count"], upd["server_info"] = "online", "", len(tools), info
	}
	repository.DB.Model(s).Updates(upd)
	repository.DB.First(s, s.ID)
	return tools, err
}

// ==================== 管理 API ====================

// GET /api/mcp/servers
func (h *Handler) ListMCPServers(c *gin.Context) {
	var list []MCPServer
	repository.DB.Order("builtin DESC, id ASC").Find(&list)
	views := make([]mcpServerView, 0, len(list))
	for _, s := range list {
		views = append(views, toView(s))
	}
	response.Success(c, gin.H{"servers": views, "catalog": mcpCatalog()})
}

type mcpServerReq struct {
	Name        string            `json:"name"`
	Description string            `json:"description"`
	Category    string            `json:"category"`
	URL         string            `json:"url"`
	Homepage    string            `json:"homepage"`
	Headers     map[string]string `json:"headers"`
	Enabled     *bool             `json:"enabled"`
}

// POST /api/mcp/servers (admin)
func (h *Handler) CreateMCPServer(c *gin.Context) {
	var req mcpServerReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数错误")
		return
	}
	req.Name, req.URL = strings.TrimSpace(req.Name), strings.TrimSpace(req.URL)
	if req.Name == "" {
		response.BadRequest(c, "名称不能为空")
		return
	}
	if err := validateMCPURL(req.URL); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	var n int64
	repository.DB.Model(&MCPServer{}).Where("name = ?", req.Name).Count(&n)
	if n > 0 {
		response.BadRequest(c, "同名服务已存在")
		return
	}
	hb, _ := json.Marshal(req.Headers)
	s := MCPServer{
		Name: req.Name, Description: req.Description, Category: orDefault(req.Category, "market"),
		URL: req.URL, Homepage: req.Homepage, Headers: string(hb), Enabled: true, Status: "unknown",
	}
	if req.Enabled != nil {
		s.Enabled = *req.Enabled
	}
	if err := repository.DB.Create(&s).Error; err != nil {
		response.InternalError(c, "创建失败: "+err.Error())
		return
	}
	go probeMCPServer(&s)
	response.Success(c, toView(s))
}

// PUT /api/mcp/servers/:id (admin)。headers 未传则保持原值；传 {} 则清空。
func (h *Handler) UpdateMCPServer(c *gin.Context) {
	s, ok := loadMCPServer(c)
	if !ok {
		return
	}
	var req mcpServerReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数错误")
		return
	}
	upd := map[string]interface{}{}
	if req.Description != "" {
		upd["description"] = req.Description
	}
	if req.Category != "" {
		upd["category"] = req.Category
	}
	if req.Homepage != "" {
		upd["homepage"] = req.Homepage
	}
	if req.Enabled != nil {
		upd["enabled"] = *req.Enabled
	}
	if req.URL != "" {
		if err := validateMCPURL(req.URL); err != nil {
			response.BadRequest(c, err.Error())
			return
		}
		upd["url"] = strings.TrimSpace(req.URL)
	}
	if req.Name != "" && !s.Builtin {
		upd["name"] = strings.TrimSpace(req.Name)
	}
	if req.Headers != nil {
		hb, _ := json.Marshal(req.Headers)
		upd["headers"] = string(hb)
	}
	mcpDropSession(endpointOf(*s))
	if err := repository.DB.Model(s).Updates(upd).Error; err != nil {
		response.InternalError(c, "更新失败: "+err.Error())
		return
	}
	repository.DB.First(s, s.ID)
	response.Success(c, toView(*s))
}

// DELETE /api/mcp/servers/:id (admin)
func (h *Handler) DeleteMCPServer(c *gin.Context) {
	s, ok := loadMCPServer(c)
	if !ok {
		return
	}
	if s.Builtin {
		response.BadRequest(c, "内置服务不可删除，可在列表中停用")
		return
	}
	mcpDropSession(endpointOf(*s))
	repository.DB.Delete(s)
	response.Success(c, gin.H{"deleted": s.ID})
}

// POST /api/mcp/servers/:id/test —— 连通性检测并返回工具列表
func (h *Handler) TestMCPServer(c *gin.Context) {
	s, ok := loadMCPServer(c)
	if !ok {
		return
	}
	tools, err := probeMCPServer(s)
	if err != nil {
		response.Success(c, gin.H{"ok": false, "error": err.Error(), "server": toView(*s)})
		return
	}
	response.Success(c, gin.H{"ok": true, "tools": tools, "server": toView(*s)})
}

// GET /api/mcp/servers/:id/tools
func (h *Handler) ListMCPTools(c *gin.Context) {
	s, ok := loadMCPServer(c)
	if !ok {
		return
	}
	tools, _, err := mcpListTools(endpointOf(*s))
	if err != nil {
		response.Error(c, 502, "获取工具列表失败: "+err.Error())
		return
	}
	response.Success(c, gin.H{"tools": tools})
}

// POST /api/mcp/servers/:id/call (admin) —— 通用调试台
func (h *Handler) CallMCPTool(c *gin.Context) {
	s, ok := loadMCPServer(c)
	if !ok {
		return
	}
	var req struct {
		Tool      string                 `json:"tool"`
		Arguments map[string]interface{} `json:"arguments"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Tool == "" {
		response.BadRequest(c, "需要提供 tool 名称")
		return
	}
	start := time.Now()
	res, err := mcpCallTool(endpointOf(*s), req.Tool, req.Arguments)
	if err != nil {
		response.Error(c, 502, "调用失败: "+err.Error())
		return
	}
	response.Success(c, gin.H{"result": res, "elapsed_ms": time.Since(start).Milliseconds()})
}

// ==================== 行情便捷接口（走默认 akshare MCP） ====================

func orDefault(v, d string) string {
	if strings.TrimSpace(v) == "" {
		return d
	}
	return v
}

func pickMarketServer(c *gin.Context) (*MCPServer, bool) {
	var s MCPServer
	q := repository.DB.Where("enabled = ? AND category = ?", true, "market")
	if sid := c.Query("server_id"); sid != "" {
		// 便捷接口只允许选「行情类」服务，避免普通用户借 server_id 触达交易类 MCP
		q = repository.DB.Where("enabled = ? AND category = ? AND id = ?", true, "market", sid)
	}
	if err := q.Order("builtin DESC, id ASC").First(&s).Error; err != nil {
		response.Error(c, 503, "没有可用的行情 MCP 服务，请在「MCP数据源」中启用")
		return nil, false
	}
	return &s, true
}

func marketCall(c *gin.Context, tool string, args map[string]interface{}) {
	s, ok := pickMarketServer(c)
	if !ok {
		return
	}
	res, err := mcpCallTool(endpointOf(*s), tool, args)
	if err != nil {
		response.Error(c, 502, "MCP 调用失败: "+err.Error())
		return
	}
	if res.IsError {
		response.Error(c, 502, "MCP 工具返回错误: "+res.Text)
		return
	}
	data := res.Data
	if data == nil {
		data = res.Text
	}
	response.Success(c, gin.H{"server": s.Name, "tool": tool, "data": data})
}

func requireSymbol(c *gin.Context) (string, bool) {
	sym := strings.TrimSpace(c.Query("symbol"))
	if sym == "" {
		response.BadRequest(c, "缺少 symbol 参数")
		return "", false
	}
	return sym, true
}

func intQuery(c *gin.Context, key string, def int) int {
	if v, err := strconv.Atoi(c.Query(key)); err == nil && v > 0 {
		return v
	}
	return def
}

// GET /api/mcp/market/realtime?symbol=600519
func (h *Handler) MCPRealtime(c *gin.Context) {
	args := map[string]interface{}{}
	if sym := strings.TrimSpace(c.Query("symbol")); sym != "" {
		args["symbol"] = sym
	}
	marketCall(c, "get_realtime_data", args)
}

// GET /api/mcp/market/hist?symbol=&interval=day&adjust=qfq&recent_n=100&indicators=MACD,RSI
func (h *Handler) MCPHist(c *gin.Context) {
	sym, ok := requireSymbol(c)
	if !ok {
		return
	}
	args := map[string]interface{}{
		"symbol":   sym,
		"interval": orDefault(c.Query("interval"), "day"),
		"adjust":   orDefault(c.Query("adjust"), "qfq"),
		"recent_n": intQuery(c, "recent_n", 100),
	}
	if ind := strings.TrimSpace(c.Query("indicators")); ind != "" {
		args["indicators_list"] = strings.Split(ind, ",")
	}
	if v := c.Query("start_date"); v != "" {
		args["start_date"] = v
	}
	if v := c.Query("end_date"); v != "" {
		args["end_date"] = v
	}
	marketCall(c, "get_hist_data", args)
}

// GET /api/mcp/market/news?symbol=&recent_n=10
func (h *Handler) MCPNews(c *gin.Context) {
	sym, ok := requireSymbol(c)
	if !ok {
		return
	}
	marketCall(c, "get_news_data", map[string]interface{}{"symbol": sym, "recent_n": intQuery(c, "recent_n", 10)})
}

// GET /api/mcp/market/valuation?symbol=&recent_n=10
func (h *Handler) MCPValuation(c *gin.Context) {
	sym, ok := requireSymbol(c)
	if !ok {
		return
	}
	marketCall(c, "get_valuation", map[string]interface{}{"symbol": sym, "recent_n": intQuery(c, "recent_n", 10)})
}

// GET /api/mcp/market/financial?symbol=&type=metrics|balance|income|cashflow&recent_n=4
func (h *Handler) MCPFinancial(c *gin.Context) {
	sym, ok := requireSymbol(c)
	if !ok {
		return
	}
	tool := map[string]string{
		"metrics": "get_financial_metrics", "balance": "get_balance_sheet",
		"income": "get_income_statement", "cashflow": "get_cash_flow",
	}[orDefault(c.Query("type"), "metrics")]
	if tool == "" {
		response.BadRequest(c, "type 仅支持 metrics/balance/income/cashflow")
		return
	}
	marketCall(c, tool, map[string]interface{}{"symbol": sym, "recent_n": intQuery(c, "recent_n", 4)})
}
