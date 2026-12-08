package handler

import (
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// ==================== 数据微服务(腾讯)兜底：K线 / 分时 ====================
// 东财 push2his 在境外/香港机房经常断连，这里统一用数据微服务的腾讯接口兜底。

func toAnyList(v interface{}) []interface{} {
	arr, _ := v.([]interface{})
	return arr
}

// fetchAkShareJSONList 调用微服务并取 data 为数组的接口（/kline、/minute 返回的 data 是数组）
func fetchServiceDataArray(path string, timeout time.Duration) ([]interface{}, error) {
	data, err := fetchAkShareJSONRaw(path, timeout)
	if err != nil {
		return nil, err
	}
	return toAnyList(data), nil
}

// klineFromDataService 返回与东财版一致的结构：{code, period, pre_close, klines:[{date,open,close,high,low,volume,amount,change_pct,turnover}]}
func klineFromDataService(code, period string, limit int) gin.H {
	freq := "daily"
	switch period {
	case "week", "weekly", "102":
		freq = "weekly"
	case "month", "monthly", "103":
		freq = "monthly"
	case "1min", "minute", "1", "5min", "5":
		freq = "5min"
	case "15min", "15":
		freq = "15min"
	case "30min", "30":
		freq = "30min"
	case "60min", "60":
		freq = "60min"
	}
	path := fmt.Sprintf("/kline?code=%s&freq=%s&count=%d", url.QueryEscape(code), freq, limit)
	rows, err := fetchServiceDataArray(path, 15*time.Second)
	if err != nil || len(rows) == 0 {
		return nil
	}
	klines := make([]gin.H, 0, len(rows))
	prevClose := 0.0
	for _, r := range rows {
		m, ok := r.(map[string]interface{})
		if !ok {
			continue
		}
		closeP := safeFloat(m, "close")
		pct := 0.0
		if prevClose > 0 {
			pct = (closeP/prevClose - 1) * 100
		}
		klines = append(klines, gin.H{
			"date":       safeString(m, "date"),
			"open":       safeFloat(m, "open"),
			"close":      closeP,
			"high":       safeFloat(m, "high"),
			"low":        safeFloat(m, "low"),
			"volume":     safeFloat(m, "volume"),
			"amount":     safeFloat(m, "amount"),
			"change_pct": pct,
			"turnover":   0.0,
		})
		prevClose = closeP
	}
	if len(klines) == 0 {
		return nil
	}
	preClose := 0.0
	if len(klines) >= 2 {
		preClose, _ = klines[len(klines)-2]["close"].(float64)
	}
	return gin.H{"code": code, "name": "", "period": period, "pre_close": preClose, "klines": klines, "source": "tencent"}
}

// trendFromDataService 当日分时（腾讯），结构与 parseTrendData 一致
func trendFromDataService(code string) gin.H {
	rows, err := fetchServiceDataArray("/minute?code="+url.QueryEscape(code), 12*time.Second)
	if err != nil || len(rows) == 0 {
		return nil
	}
	// 昨收 + 名称
	preClose, name := 0.0, ""
	if q, err := fetchServiceDataArray("/quote?codes="+url.QueryEscape(code), 8*time.Second); err == nil && len(q) > 0 {
		if m, ok := q[0].(map[string]interface{}); ok {
			preClose = safeFloat(m, "pre_close")
			name = safeString(m, "name")
		}
	}
	// 分时所属交易日：开盘前/休市时为最近交易日
	d := currentTradeDayStr()
	dateStr := fmt.Sprintf("%s-%s-%s", d[:4], d[4:6], d[6:])

	trends := make([]gin.H, 0, len(rows))
	for _, r := range rows {
		m, ok := r.(map[string]interface{})
		if !ok {
			continue
		}
		price := safeFloat(m, "price")
		vol := safeFloat(m, "vol")
		trends = append(trends, gin.H{
			"time":   dateStr + " " + safeString(m, "time"),
			"price":  price,
			"avg":    safeFloat(m, "avg_price"),
			"volume": vol,
			"amount": vol * 100 * price,
		})
	}
	if len(trends) == 0 {
		return nil
	}
	return gin.H{"name": name, "code": strings.TrimSpace(code), "pre_close": preClose, "trends": trends, "source": "tencent"}
}
