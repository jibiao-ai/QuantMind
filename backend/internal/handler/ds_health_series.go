package handler

// ==================== 数据源健康度：趋势与失败事件（v2.8.0 UI 重做） ====================
//
// 两个只读接口，都基于已有的「源 × 分钟」聚合（库内 ds_health_minutes + 进程内尚未落库的桶），不新增埋点：
//   GET /api/ds-health/timeseries?range=1h|24h|7d  各源按时间桶的调用量、成功率、P95
//   GET /api/ds-health/events?limit=50             最近有失败的分钟（每分钟一条：失败次数 + 该分钟最后一条错误）
// 没有样本的桶返回 null，前端画成断线，不做插值或填充。

import (
	"log"
	"sort"
	"strconv"
	"time"

	"quantmind/internal/repository"
	"quantmind/pkg/response"

	"github.com/gin-gonic/gin"
)

type dsRange struct {
	Key  string
	Span time.Duration
	Step time.Duration
}

var dsRanges = map[string]dsRange{
	"1h":  {"1h", time.Hour, time.Minute},            // 60 点
	"24h": {"24h", 24 * time.Hour, 15 * time.Minute}, // 96 点
	"7d":  {"7d", 7 * 24 * time.Hour, 2 * time.Hour}, // 84 点
}

// dsSeriesPoint 一个时间桶；指针为 nil 表示该桶没有调用（未知）
type dsSeriesPoint struct {
	T           time.Time `json:"t"`
	Calls       int64     `json:"calls"`
	Fail        int64     `json:"fail"`
	Fallback    int64     `json:"fallback"`
	SuccessRate *float64  `json:"success_rate"`
	P95Ms       *int64    `json:"p95_ms"`
}

type dsSeries struct {
	Key    string          `json:"key"`
	Label  string          `json:"label"`
	Points []dsSeriesPoint `json:"points"`
}

// dsLoadBuckets 取 since 之后的全部分钟桶（库内 + 内存）。dbOK=false 表示库查询失败，只剩内存数据。
func dsLoadBuckets(since time.Time) ([]dsBucket, bool) {
	rows := []dsBucket{}
	dbOK := repository.DB != nil
	if dbOK {
		var recs []DsHealthMinute
		if err := repository.DB.Where("minute >= ?", since).Find(&recs).Error; err != nil {
			dbOK = false
			log.Printf("[DsHealth] series query failed: %v", err)
		}
		for _, r := range recs {
			b := dsBucket{Source: r.Source, Minute: r.Minute, OK: r.OKCount, Fail: r.FailCount, Fallback: r.Fallback,
				SumMs: r.SumMs, MaxMs: r.MaxMs, Hist: dsHistParse(r.Hist), LastError: r.LastError}
			if r.LastFailAt != nil {
				b.LastFailAt = *r.LastFailAt
			}
			rows = append(rows, b)
		}
	}
	for _, b := range dsHealth.snapshot() {
		if !b.Minute.Before(since) {
			rows = append(rows, b)
		}
	}
	return rows, dbOK
}

// dsBuildSeries 把分钟桶按 step 归并成固定长度的序列（start 起，n 个桶），六个源顺序固定
func dsBuildSeries(rows []dsBucket, start time.Time, step time.Duration, n int) []dsSeries {
	idx := map[string]int{}
	out := make([]dsSeries, 0, len(dsHealthSources))
	acc := make([][]dsBucket, len(dsHealthSources))
	for i, s := range dsHealthSources {
		idx[s.Key] = i
		acc[i] = make([]dsBucket, n)
	}
	for i := range rows {
		r := rows[i]
		si, ok := idx[r.Source]
		if !ok || r.Minute.Before(start) {
			continue
		}
		bi := int(r.Minute.Sub(start) / step)
		if bi < 0 || bi >= n {
			continue
		}
		dsMergeBucket(&acc[si][bi], &r)
	}
	for i, s := range dsHealthSources {
		pts := make([]dsSeriesPoint, n)
		for j := 0; j < n; j++ {
			a := acc[i][j]
			p := dsSeriesPoint{T: start.Add(time.Duration(j) * step), Calls: a.OK + a.Fail, Fail: a.Fail, Fallback: a.Fallback}
			if p.Calls > 0 {
				rate := float64(a.OK) * 100 / float64(p.Calls)
				rate = float64(int64(rate*100+0.5)) / 100
				p.SuccessRate = &rate
				if v, ok := dsP95(a.Hist[:]); ok {
					p.P95Ms = &v
				}
			}
			pts[j] = p
		}
		out = append(out, dsSeries{Key: s.Key, Label: s.Label, Points: pts})
	}
	return out
}

// GetDsHealthTimeseries GET /api/ds-health/timeseries?range=24h
func (h *Handler) GetDsHealthTimeseries(c *gin.Context) {
	rg, ok := dsRanges[c.DefaultQuery("range", "24h")]
	if !ok {
		rg = dsRanges["24h"]
	}
	now := time.Now()
	n := int(rg.Span / rg.Step)
	// 最后一个桶包含当前时刻；桶边界按 step 对齐（time.Truncate 以 UTC 零点为基准，2h/15m/1m 均整除一天）
	end := now.Truncate(rg.Step).Add(rg.Step)
	start := end.Add(-time.Duration(n) * rg.Step)
	rows, dbOK := dsLoadBuckets(start)
	response.Success(c, gin.H{
		"range":        rg.Key,
		"step_seconds": int(rg.Step.Seconds()),
		"start":        start,
		"end":          end,
		"generated_at": now,
		"series":       dsBuildSeries(rows, start, rg.Step, n),
		"db_ok":        dbOK,
	})
}

type dsFailEvent struct {
	Source    string    `json:"source"`
	Label     string    `json:"label"`
	At        time.Time `json:"at"`     // 该分钟内最后一次失败的时间
	Minute    time.Time `json:"minute"` // 所在分钟
	FailCount int64     `json:"fail_count"`
	Calls     int64     `json:"calls"`
	Fallback  int64     `json:"fallback"`
	Error     string    `json:"error"`
}

// dsRecentFailures 从分钟桶里挑出有失败的，按最后失败时间倒序取前 limit 条
func dsRecentFailures(rows []dsBucket, limit int) []dsFailEvent {
	label := map[string]string{}
	for _, s := range dsHealthSources {
		label[s.Key] = s.Label
	}
	// 库内与内存可能有同一分钟（落库失败放回后又累加），先按 源|分钟 合并
	merged := map[string]*dsBucket{}
	for i := range rows {
		r := rows[i]
		if r.Fail == 0 {
			continue
		}
		k := r.Source + "|" + strconv.FormatInt(r.Minute.Unix(), 10)
		if m := merged[k]; m != nil {
			dsMergeBucket(m, &r)
		} else {
			cp := r
			merged[k] = &cp
		}
	}
	out := make([]dsFailEvent, 0, len(merged))
	for _, b := range merged {
		at := b.LastFailAt
		if at.IsZero() {
			at = b.Minute
		}
		out = append(out, dsFailEvent{Source: b.Source, Label: label[b.Source], At: at, Minute: b.Minute,
			FailCount: b.Fail, Calls: b.OK + b.Fail, Fallback: b.Fallback, Error: b.LastError})
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].At.Equal(out[j].At) {
			return out[i].At.After(out[j].At)
		}
		return out[i].Source < out[j].Source
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}

// GetDsHealthEvents GET /api/ds-health/events?limit=50（最近 7 天内）
func (h *Handler) GetDsHealthEvents(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	now := time.Now()
	since := now.Add(-dsRetention).Truncate(time.Minute)
	var rows []dsBucket
	dbOK := true
	if repository.DB != nil {
		var recs []DsHealthMinute
		// 只取有失败的行，避免把 7 天的全部分钟桶读出来
		if err := repository.DB.Where("minute >= ? AND fail_count > 0", since).
			Order("last_fail_at desc").Limit(limit * 2).Find(&recs).Error; err != nil {
			dbOK = false
			log.Printf("[DsHealth] events query failed: %v", err)
		}
		for _, r := range recs {
			b := dsBucket{Source: r.Source, Minute: r.Minute, OK: r.OKCount, Fail: r.FailCount, Fallback: r.Fallback, LastError: r.LastError}
			if r.LastFailAt != nil {
				b.LastFailAt = *r.LastFailAt
			}
			rows = append(rows, b)
		}
	} else {
		dbOK = false
	}
	for _, b := range dsHealth.snapshot() {
		if !b.Minute.Before(since) {
			rows = append(rows, b)
		}
	}
	response.Success(c, gin.H{
		"items":        dsRecentFailures(rows, limit),
		"generated_at": now,
		"db_ok":        dbOK,
		"note":         "按分钟聚合：一行代表某个源在该分钟内有失败，显示失败次数和该分钟最后一条错误。",
	})
}
