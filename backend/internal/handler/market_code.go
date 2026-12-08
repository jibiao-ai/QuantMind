package handler

import (
	"net/url"
	"strings"
)

// ==================== 市场/代码识别（A股 / 港股 / 美股）====================
// 规则与数据微服务 main.py 的 market_of() 保持一致：
//   港股：5 位数字、hk 前缀(hk00700)、.HK 后缀(0700.HK)、恒生指数(HSI 等)
//   美股：us 前缀(usAAPL)、.US 后缀、纯字母代码(AAPL / BRK.B / AAPL.OQ)
//   其余：A 股（沪深北，6 位数字，或 sh/sz/bj + 6 位）

var hkIndexNames = map[string]bool{"HSI": true, "HSCEI": true, "HSTECH": true, "HSCCI": true}

// marketOf 返回 "cn" / "hk" / "us"
func marketOf(code string) string {
	c := strings.TrimSpace(code)
	cl := strings.ToLower(c)
	if cl == "" {
		return "cn"
	}
	if strings.HasPrefix(cl, "hk") || strings.HasSuffix(cl, ".hk") {
		return "hk"
	}
	if hkIndexNames[strings.ToUpper(c)] {
		return "hk"
	}
	// h01164 / H1164：用户常见的港股简写（h + 数字）
	if len(cl) >= 2 && cl[0] == 'h' && isAllDigits(cl[1:]) && len(cl) <= 6 {
		return "hk"
	}
	d := strings.ReplaceAll(cl, ".", "")
	if len(d) == 5 && isAllDigits(d) {
		return "hk"
	}
	if strings.HasPrefix(cl, "us") && len(cl) > 2 && !isAllDigits(cl[2:]) {
		return "us"
	}
	if strings.HasSuffix(cl, ".us") {
		return "us"
	}
	base := strings.Split(c, ".")[0]
	if len(base) >= 1 && len(base) <= 5 && isAllLetters(base) &&
		!(len(cl) >= 2 && (cl[:2] == "sh" || cl[:2] == "sz" || cl[:2] == "bj")) {
		return "us"
	}
	return "cn"
}

func isCNCode(code string) bool { return marketOf(code) == "cn" }

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func isAllLetters(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')) {
			return false
		}
	}
	return true
}

// normalizeHKCode 00700 / hk00700 / 0700.HK / 700 → 00700
func normalizeHKCode(code string) string {
	c := strings.ToUpper(strings.TrimSpace(code))
	c = strings.TrimPrefix(c, "HK")
	c = strings.TrimSuffix(c, ".HK")
	if len(c) >= 2 && c[0] == 'H' && isAllDigits(c[1:]) { // h01164 简写
		c = c[1:]
	}
	if isAllDigits(c) {
		for len(c) < 5 {
			c = "0" + c
		}
	}
	return c
}

// normalizeUSCode usAAPL / AAPL.US → AAPL
func normalizeUSCode(code string) string {
	c := strings.TrimSpace(code)
	if strings.HasPrefix(strings.ToLower(c), "us") {
		c = c[2:]
	}
	c = strings.TrimSuffix(strings.TrimSuffix(c, ".US"), ".us")
	return strings.ToUpper(c)
}

// isValidStockInput 判断用户输入是否是可接受的股票代码格式（A股6位 / 港股5位 / 美股字母）
func isValidStockInput(code string) bool {
	c := strings.TrimSpace(code)
	if c == "" {
		return false
	}
	switch marketOf(c) {
	case "hk":
		return true
	case "us":
		return true
	}
	d := strings.ToLower(c)
	for _, p := range []string{"sh", "sz", "bj"} {
		d = strings.TrimPrefix(d, p)
	}
	d = strings.Split(d, ".")[0]
	return len(d) == 6 && isAllDigits(d)
}

func neturlQueryEscape(s string) string { return url.QueryEscape(s) }

// canonicalStockCode 把用户输入规范为存储/查询用的标准代码：
//   港股 → hk + 5 位数字（h01164 / 1164.HK / 01164 → hk01164；恒生指数 → hkHSI）
//   美股 → 大写字母代码（usAAPL → AAPL）
//   A股  → 6 位数字（sh600519 → 600519）
func canonicalStockCode(code string) string {
	c := strings.TrimSpace(code)
	if c == "" {
		return c
	}
	switch marketOf(c) {
	case "hk":
		return "hk" + normalizeHKCode(c)
	case "us":
		return normalizeUSCode(c)
	}
	cl := strings.ToLower(c)
	for _, p := range []string{"sh", "sz", "bj"} {
		if strings.HasPrefix(cl, p) && isAllDigits(strings.Split(cl[2:], ".")[0]) {
			cl = cl[2:]
			break
		}
	}
	return strings.Split(cl, ".")[0]
}
