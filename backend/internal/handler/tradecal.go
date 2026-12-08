package handler

import (
	"sync"
	"time"
)

// ==================== 交易日历（含节假日） ====================
// 数据来自数据微服务 /trade_calendar（腾讯上证指数日K，天然包含法定节假日休市）。
// 微服务不可用时降级为“仅排除周末”，保持原有行为。

var (
	tradeCalMu      sync.RWMutex
	tradeCalSet     map[string]bool
	tradeCalLast    string // 日历内最后一个交易日 YYYYMMDD
	tradeCalLoaded  time.Time
	tradeCalLoading sync.Mutex
	cstLoc          = func() *time.Location {
		if l, err := time.LoadLocation("Asia/Shanghai"); err == nil {
			return l
		}
		return time.FixedZone("CST", 8*3600)
	}()
)

// refreshTradeCalendar 拉取日历。成功后缓存；今日尚未出现在日历里时缩短缓存时间。
func refreshTradeCalendar(force bool) {
	tradeCalMu.RLock()
	age := time.Since(tradeCalLoaded)
	last := tradeCalLast
	tradeCalMu.RUnlock()

	ttl := 30 * time.Minute
	if last != time.Now().In(cstLoc).Format("20060102") {
		ttl = 3 * time.Minute
	}
	if !force && !tradeCalLoaded.IsZero() && age < ttl {
		return
	}

	tradeCalLoading.Lock()
	defer tradeCalLoading.Unlock()
	tradeCalMu.RLock()
	age = time.Since(tradeCalLoaded)
	tradeCalMu.RUnlock()
	if !force && !tradeCalLoaded.IsZero() && age < ttl {
		return
	}

	data, err := fetchAkShareJSONTimeout("/trade_calendar", 8*time.Second)
	if err != nil {
		// 失败也记录时间，避免每次调用都白等
		tradeCalMu.Lock()
		if tradeCalLoaded.IsZero() || time.Since(tradeCalLoaded) > ttl {
			tradeCalLoaded = time.Now().Add(-ttl + 30*time.Second)
		}
		tradeCalMu.Unlock()
		return
	}
	arr, _ := data["dates"].([]interface{})
	if len(arr) == 0 {
		return
	}
	set := make(map[string]bool, len(arr))
	lastDate := ""
	for _, v := range arr {
		if s, ok := v.(string); ok && len(s) == 8 {
			set[s] = true
			if s > lastDate {
				lastDate = s
			}
		}
	}
	tradeCalMu.Lock()
	tradeCalSet = set
	tradeCalLast = lastDate
	tradeCalLoaded = time.Now()
	tradeCalMu.Unlock()
}

// isTradingDay 判断某天是否为 A 股交易日（考虑法定节假日）。
func isTradingDay(t time.Time) bool {
	wd := t.Weekday()
	if wd == time.Saturday || wd == time.Sunday {
		return false
	}
	refreshTradeCalendar(false)

	tradeCalMu.RLock()
	set, last := tradeCalSet, tradeCalLast
	tradeCalMu.RUnlock()
	if len(set) == 0 {
		return true // 无日历：仅按周末判断
	}

	ds := t.Format("20060102")
	if ds <= last {
		return set[ds]
	}
	// ds 晚于日历末尾
	now := time.Now().In(cstLoc)
	today := now.Format("20060102")
	if ds < today {
		return false // 日历末尾之后、今天之前仍无K线 → 休市
	}
	if ds == today {
		// 今天：开盘前（9:30前）日历还没有当天K线，按工作日算；开盘后仍不在日历 → 休市
		return now.Hour() < 9 || (now.Hour() == 9 && now.Minute() < 30)
	}
	return true // 未来日期：只能按工作日估计
}

// lastTradingDayOnOrBefore 返回 <= t 的最近一个交易日
func lastTradingDayOnOrBefore(t time.Time) time.Time {
	for i := 0; i < 30; i++ {
		d := t.AddDate(0, 0, -i)
		if isTradingDay(d) {
			return d
		}
	}
	return t
}

// currentTradeDayStr 返回“当前应展示数据的交易日”：
// 开盘前(9:15 前)取上一个交易日，其余取 <= 今天的最近交易日（自动跳过周末与法定节假日）。
func currentTradeDayStr() string {
	now := time.Now().In(cstLoc)
	if now.Hour() < 9 || (now.Hour() == 9 && now.Minute() < 15) {
		now = now.AddDate(0, 0, -1)
	}
	return lastTradingDayOnOrBefore(now).Format("20060102")
}

// prevTradingDayN 返回 tradeDate 之前第 n 个交易日
func prevTradingDayN(tradeDate string, n int) string {
	t, err := time.ParseInLocation("20060102", tradeDate, cstLoc)
	if err != nil {
		return ""
	}
	for count, guard := 0, 0; count < n && guard < 400; guard++ {
		t = t.AddDate(0, 0, -1)
		if isTradingDay(t) {
			count++
		}
	}
	return t.Format("20060102")
}
