package handler

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

// ==================== 数据服务代理 - Data Service Proxy ====================
// Proxies requests to the unified Python data service (mootdx + tencent + akshare + cninfo + eastmoney)

var dataServiceClient = &http.Client{Timeout: 30 * time.Second}

// proxyToDataService forwards request to the Python data service and returns JSON response
func proxyToDataService(c *gin.Context, path string, params map[string]string) {
	baseURL := getAkShareServiceURL()
	reqURL := fmt.Sprintf("%s%s", baseURL, path)

	req, err := http.NewRequest("GET", reqURL, nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "error": "创建请求失败"})
		return
	}

	q := req.URL.Query()
	for k, v := range params {
		if v != "" {
			q.Set(k, v)
		}
	}
	req.URL.RawQuery = q.Encode()

	resp, err := dataServiceClient.Do(req)
	if err != nil {
		log.Printf("[DataProxy] Request to %s failed: %v", reqURL, err)
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": -1, "error": "数据服务不可用"})
		return
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "error": "读取响应失败"})
		return
	}

	var result interface{}
	if err := json.Unmarshal(body, &result); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "error": "解析响应失败"})
		return
	}

	c.JSON(resp.StatusCode, result)
}

// GetDataQuote - 获取实时行情 (Tencent + mootdx)
func (h *Handler) GetDataQuote(c *gin.Context) {
	proxyToDataService(c, "/quote", map[string]string{
		"codes": c.Query("codes"),
	})
}

// GetDataKline - 获取K线数据 (mootdx)
// Frontend sends period: day/week/month, Python expects freq: daily/weekly/monthly
func (h *Handler) GetDataKline(c *gin.Context) {
	period := c.Query("period")
	count := c.Query("count")

	// Map frontend period names to Python service freq names
	freqMap := map[string]string{
		"day":   "daily",
		"week":  "weekly",
		"month": "monthly",
		"year":  "monthly", // no yearly in mootdx, use monthly with larger count
		// Also support direct freq names for backward compatibility
		"daily":   "daily",
		"weekly":  "weekly",
		"monthly": "monthly",
		// 分钟K（A/港/美均支持）
		"1min": "5min", "5min": "5min", "15min": "15min", "30min": "30min", "60min": "60min",
	}

	freq := freqMap[period]
	if freq == "" {
		freq = "daily" // default
	}

	// For year period, use monthly with larger count to cover ~5 years
	if period == "year" && (count == "" || count == "60") {
		count = "120" // 120 months = 10 years of monthly data
	}

	proxyToDataService(c, "/kline", map[string]string{
		"code":   c.Query("code"),
		"freq":   freq,
		"count":  count,
		"index":  c.Query("index"),
		"adjust": c.Query("adjust"),
	})
}

// GetDataMinute - 获取分时数据 (mootdx)
func (h *Handler) GetDataMinute(c *gin.Context) {
	proxyToDataService(c, "/minute", map[string]string{
		"code": c.Query("code"),
	})
}

// GetDataResearch - 获取研报数据 (eastmoney)
func (h *Handler) GetDataResearch(c *gin.Context) {
	proxyToDataService(c, "/research", map[string]string{
		"code":      c.Query("code"),
		"page_size": c.Query("page_size"),
		"page":      c.Query("page"),
	})
}

// GetDataNews - 获取新闻数据 (akshare)
func (h *Handler) GetDataNews(c *gin.Context) {
	proxyToDataService(c, "/news", map[string]string{
		"code": c.Query("code"),
	})
}

// GetDataGuba - 获取股吧讨论 (eastmoney)
func (h *Handler) GetDataGuba(c *gin.Context) {
	proxyToDataService(c, "/guba", map[string]string{
		"code":      c.Query("code"),
		"page":      c.Query("page"),
		"page_size": c.Query("page_size"),
	})
}

// GetDataF10 - 获取F10基础数据 (mootdx finance)
func (h *Handler) GetDataF10(c *gin.Context) {
	proxyToDataService(c, "/f10", map[string]string{
		"code": c.Query("code"),
	})
}

// GetDataAnnounce - 获取公告数据 (cninfo 巨潮资讯)
func (h *Handler) GetDataAnnounce(c *gin.Context) {
	proxyToDataService(c, "/announce", map[string]string{
		"code":      c.Query("code"),
		"page_size": c.Query("page_size"),
		"page":      c.Query("page"),
	})
}

// ValidateStockCode - 验证股票代码并返回真实名称
// 调用腾讯/通达信接口验证代码有效性
func (h *Handler) ValidateStockCode(c *gin.Context) {
	code := c.Query("code")
	if code == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": -1, "error": "股票代码不能为空"})
		return
	}

	log.Printf("[DataProxy] ValidateStockCode: code=%s", code)

	baseURL := getAkShareServiceURL()
	reqURL := fmt.Sprintf("%s/quote?codes=%s", baseURL, code)

	resp, err := dataServiceClient.Get(reqURL)
	if err != nil {
		log.Printf("[DataProxy] ValidateStock request failed: %v", err)
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": -1, "error": "数据服务不可用", "valid": false})
		return
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "error": "读取响应失败", "valid": false})
		return
	}

	var result map[string]interface{}
	if err := json.Unmarshal(body, &result); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": -1, "error": "解析响应失败", "valid": false})
		return
	}

	// Check if quote data contains valid name
	if data, ok := result["data"]; ok {
		if quotes, ok := data.([]interface{}); ok && len(quotes) > 0 {
			if q, ok := quotes[0].(map[string]interface{}); ok {
				name, _ := q["name"].(string)
				price, _ := q["price"].(float64)
				if name != "" && name != "---" && price > 0 {
					log.Printf("[DataProxy] ValidateStock success: code=%s, name=%s", code, name)
					c.JSON(http.StatusOK, gin.H{"code": 0, "valid": true, "name": name, "price": price})
					return
				}
			}
		}
		// Also handle single quote object
		if q, ok := data.(map[string]interface{}); ok {
			name, _ := q["name"].(string)
			price, _ := q["price"].(float64)
			if name != "" && name != "---" && price > 0 {
				log.Printf("[DataProxy] ValidateStock success: code=%s, name=%s", code, name)
				c.JSON(http.StatusOK, gin.H{"code": 0, "valid": true, "name": name, "price": price})
				return
			}
		}
	}

	log.Printf("[DataProxy] ValidateStock invalid: code=%s", code)
	c.JSON(http.StatusOK, gin.H{"code": 0, "valid": false, "error": "无效的股票代码"})
}

// GetDataSearch 股票搜索（A股/港股/美股；腾讯 smartbox → 东财 suggest 兜底）
func (h *Handler) GetDataSearch(c *gin.Context) {
	q := c.Query("q")
	if q == "" {
		q = c.Query("keyword")
	}
	proxyToDataService(c, "/search", map[string]string{"q": q})
}

// GetDataIndices 指数行情：market=cn|hk|us|all
func (h *Handler) GetDataIndices(c *gin.Context) {
	proxyToDataService(c, "/indices", map[string]string{"market": c.DefaultQuery("market", "cn")})
}

// GetDataFinancials 财务三表（A股/港股）
func (h *Handler) GetDataFinancials(c *gin.Context) {
	proxyToDataService(c, "/financial_statements", map[string]string{"code": c.Query("code")})
}

// GetDataDividend 分红送转（A股/港股）
func (h *Handler) GetDataDividend(c *gin.Context) {
	proxyToDataService(c, "/dividend", map[string]string{"code": c.Query("code")})
}

// GetDataMargin 融资融券：带 code 返回个股明细，不带返回全市场
func (h *Handler) GetDataMargin(c *gin.Context) {
	proxyToDataService(c, "/margin", map[string]string{"code": c.Query("code")})
}

// GetDataBlockTrade 大宗交易
func (h *Handler) GetDataBlockTrade(c *gin.Context) {
	proxyToDataService(c, "/block_trade", map[string]string{"code": c.Query("code")})
}

// GetDataLockup 限售解禁：带 code 为个股历史+未来；不带 code 为全市场未来N天日历
func (h *Handler) GetDataLockup(c *gin.Context) {
	if c.Query("code") == "" {
		proxyToDataService(c, "/lockup_upcoming", map[string]string{"days": c.DefaultQuery("days", "30")})
		return
	}
	proxyToDataService(c, "/lockup_expiry", map[string]string{"code": c.Query("code")})
}

// GetDataShareholders 股东户数
func (h *Handler) GetDataShareholders(c *gin.Context) {
	proxyToDataService(c, "/shareholder_count", map[string]string{"code": c.Query("code")})
}

// GetDataHealth 数据服务健康状态与各数据源成功/失败统计
func (h *Handler) GetDataHealth(c *gin.Context) {
	proxyToDataService(c, "/health", nil)
}
