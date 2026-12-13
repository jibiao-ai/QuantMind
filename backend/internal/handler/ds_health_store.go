package handler

// ==================== 数据源健康度：定时落库 + 查询接口（v2.8.0） ====================

import (
	"log"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"quantmind/internal/repository"
	"quantmind/pkg/response"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// DsHealthMinute 每个源每分钟一行
type DsHealthMinute struct {
	ID         uint       `gorm:"primaryKey" json:"id"`
	Source     string     `gorm:"size:32;uniqueIndex:uk_ds_health_src_min,priority:1" json:"source"`
	Minute     time.Time  `gorm:"uniqueIndex:uk_ds_health_src_min,priority:2;index" json:"minute"`
	OKCount    int64      `json:"ok_count"`
	FailCount  int64      `json:"fail_count"`
	Fallback   int64      `json:"fallback"`
	SumMs      int64      `json:"sum_ms"`
	MaxMs      int64      `json:"max_ms"`
	Hist       string     `gorm:"size:255" json:"hist"` // 逗号分隔的延迟直方图计数，桶见 dsLatencyBuckets
	LastFailAt *time.Time `json:"last_fail_at"`
	LastError  string     `gorm:"size:200" json:"last_error"`
	CreatedAt  time.Time  `json:"created_at"`
}

func (DsHealthMinute) TableName() string { return "ds_health_minutes" }

const (
	dsFlushInterval = time.Minute
	dsRetention     = 7 * 24 * time.Hour
)

var dsSchedulerOnce sync.Once

// AutoMigrateDsHealthModels 建表
func AutoMigrateDsHealthModels(db *gorm.DB) {
	if err := db.AutoMigrate(&DsHealthMinute{}); err != nil {
		log.Printf("[DsHealth] AutoMigrate failed: %v", err)
	}
}

// StartDsHealthScheduler 每分钟把已结束的分钟桶落库，每小时清理 7 天前的数据
func StartDsHealthScheduler() {
	dsSchedulerOnce.Do(func() {
		go func() {
			t := time.NewTicker(dsFlushInterval)
			defer t.Stop()
			lastPurge := time.Time{}
			for range t.C {
				dsHealthFlush(repository.DB, time.Now().Truncate(time.Minute))
				if time.Since(lastPurge) > time.Hour {
					dsHealthPurge(repository.DB, time.Now().Add(-dsRetention))
					lastPurge = time.Now()
				}
			}
		}()
		log.Println("[DsHealth] scheduler started (flush every 1m, retain 7d)")
	})
}

func dsHistString(h [dsHistLen]int64) string {
	parts := make([]string, len(h))
	for i, n := range h {
		parts[i] = strconv.FormatInt(n, 10)
	}
	return strings.Join(parts, ",")
}

func dsHistParse(s string) [dsHistLen]int64 {
	var h [dsHistLen]int64
	if s == "" {
		return h
	}
	for i, p := range strings.Split(s, ",") {
		if i >= dsHistLen {
			break
		}
		n, _ := strconv.ParseInt(strings.TrimSpace(p), 10, 64)
		h[i] = n
	}
	return h
}

// dsHealthFlush 把 before 之前的分钟桶写库（同一源同一分钟累加，多实例/重放安全）
func dsHealthFlush(db *gorm.DB, before time.Time) int {
	if db == nil {
		return 0
	}
	bs := dsHealth.takeClosed(before)
	if len(bs) == 0 {
		return 0
	}
	failed := []dsBucket{}
	for _, b := range bs {
		if err := dsUpsertBucket(db, b); err != nil {
			failed = append(failed, b)
		}
	}
	if len(failed) > 0 {
		log.Printf("[DsHealth] flush: %d/%d buckets failed, kept in memory", len(failed), len(bs))
		dsHealth.putBack(failed)
	}
	return len(bs) - len(failed)
}

func dsUpsertBucket(db *gorm.DB, b dsBucket) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var cur DsHealthMinute
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("source = ? AND minute = ?", b.Source, b.Minute).First(&cur).Error
		if err == gorm.ErrRecordNotFound {
			row := DsHealthMinute{
				Source: b.Source, Minute: b.Minute, OKCount: b.OK, FailCount: b.Fail, Fallback: b.Fallback,
				SumMs: b.SumMs, MaxMs: b.MaxMs, Hist: dsHistString(b.Hist), LastError: b.LastError,
			}
			if !b.LastFailAt.IsZero() {
				t := b.LastFailAt
				row.LastFailAt = &t
			}
			return tx.Create(&row).Error
		}
		if err != nil {
			return err
		}
		merged := dsBucket{OK: cur.OKCount, Fail: cur.FailCount, Fallback: cur.Fallback, SumMs: cur.SumMs, MaxMs: cur.MaxMs, Hist: dsHistParse(cur.Hist), LastError: cur.LastError}
		if cur.LastFailAt != nil {
			merged.LastFailAt = *cur.LastFailAt
		}
		dsMergeBucket(&merged, &b)
		upd := map[string]interface{}{
			"ok_count": merged.OK, "fail_count": merged.Fail, "fallback": merged.Fallback,
			"sum_ms": merged.SumMs, "max_ms": merged.MaxMs, "hist": dsHistString(merged.Hist), "last_error": merged.LastError,
		}
		if !merged.LastFailAt.IsZero() {
			upd["last_fail_at"] = merged.LastFailAt
		}
		return tx.Model(&DsHealthMinute{}).Where("id = ?", cur.ID).Updates(upd).Error
	})
}

func dsHealthPurge(db *gorm.DB, before time.Time) {
	if db == nil {
		return
	}
	if err := db.Where("minute < ?", before).Delete(&DsHealthMinute{}).Error; err != nil {
		log.Printf("[DsHealth] purge failed: %v", err)
	}
}

// ---------- 汇总 ----------

// dsSourceSummary 单个源的窗口汇总；指针字段为 nil 表示「未知」（窗口内无样本）
type dsSourceSummary struct {
	Key          string     `json:"key"`
	Label        string     `json:"label"`
	Note         string     `json:"note"`
	Instrumented bool       `json:"instrumented"` // 代码中是否存在该源的调用
	Calls        int64      `json:"calls"`
	OKCount      int64      `json:"ok_count"`
	FailCount    int64      `json:"fail_count"`
	Fallback     int64      `json:"fallback"`
	SuccessRate  *float64   `json:"success_rate"` // 0-100
	P95Ms        *int64     `json:"p95_ms"`       // -1 表示超过最大桶（>30000ms）
	AvgMs        *float64   `json:"avg_ms"`
	MaxMs        *int64     `json:"max_ms"`
	LastFailAt   *time.Time `json:"last_fail_at"`
	LastError    string     `json:"last_error"`
}

// dsSummarize 合并库内与内存中的分钟桶，生成各源汇总
func dsSummarize(rows []dsBucket) []dsSourceSummary {
	agg := map[string]*dsBucket{}
	for i := range rows {
		r := rows[i]
		a := agg[r.Source]
		if a == nil {
			a = &dsBucket{Source: r.Source}
			agg[r.Source] = a
		}
		dsMergeBucket(a, &r)
	}
	out := make([]dsSourceSummary, 0, len(dsHealthSources))
	for _, s := range dsHealthSources {
		sum := dsSourceSummary{Key: s.Key, Label: s.Label, Note: s.Note, Instrumented: s.Key != dsSrcBaoStock}
		if a := agg[s.Key]; a != nil {
			sum.OKCount, sum.FailCount, sum.Fallback = a.OK, a.Fail, a.Fallback
			sum.Calls = a.OK + a.Fail
			if sum.Calls > 0 {
				rate := float64(a.OK) * 100 / float64(sum.Calls)
				rate = float64(int64(rate*100+0.5)) / 100
				sum.SuccessRate = &rate
				avg := float64(a.SumMs) / float64(sum.Calls)
				avg = float64(int64(avg*10+0.5)) / 10
				sum.AvgMs = &avg
				mx := a.MaxMs
				sum.MaxMs = &mx
				if p, ok := dsP95(a.Hist[:]); ok {
					sum.P95Ms = &p
				}
			}
			if !a.LastFailAt.IsZero() {
				t := a.LastFailAt
				sum.LastFailAt = &t
				sum.LastError = a.LastError
			}
		}
		out = append(out, sum)
	}
	return out
}

// dsLastFailureEver 查库里该源最近一次失败（不限 24h 窗口，用于「最近失败时间」）
func dsLastFailureEver(db *gorm.DB, src string) (*time.Time, string) {
	var best *time.Time
	msg := ""
	if db != nil {
		var row DsHealthMinute
		if err := db.Where("source = ? AND last_fail_at IS NOT NULL", src).Order("last_fail_at desc").First(&row).Error; err == nil && row.LastFailAt != nil {
			t := *row.LastFailAt
			best, msg = &t, row.LastError
		}
	}
	if t, e := dsHealth.lastFailure(src); !t.IsZero() && (best == nil || t.After(*best)) {
		tt := t
		best, msg = &tt, e
	}
	return best, msg
}

// ---------- 回退顺序（取自代码中的真实调用顺序） ----------

type dsChain struct {
	Data  string   `json:"data"`
	Order []string `json:"order"` // 源 key
	Where string   `json:"where"`
}

var dsFallbackChains = []dsChain{
	{Data: "A股实时行情（单只）", Order: []string{dsSrcTushare, dsSrcAkShare, dsSrcSina}, Where: "GetStockQuote：Tushare → 数据微服务 → 直连（默认新浪，可由 source 参数指定新浪/腾讯/东财）"},
	{Data: "批量行情（自选/列表）", Order: []string{dsSrcTushare, dsSrcAkShare, dsSrcEastmoney}, Where: "fetchBatchQuotes：A股先 Tushare，缺失的交数据微服务，仍缺失的 A/港股回退东财"},
	{Data: "日/周/月 K 线", Order: []string{dsSrcTushare, dsSrcAkShare, dsSrcEastmoney}, Where: "GetKLineRealtime：A股 Tushare → 数据微服务 → 东财"},
	{Data: "分时走势", Order: []string{dsSrcAkShare, dsSrcEastmoney}, Where: "GetTrendChart：数据微服务（腾讯）→ 东财 push2his → push2"},
	{Data: "近 5 日收盘", Order: []string{dsSrcTushare, dsSrcAkShare, dsSrcEastmoney}, Where: "fetch5DayClose：Tushare → 数据微服务日K → 东财"},
}

// dsEastmoneyBreakers 东财按 host 的熔断状态（进程内真实状态）
func dsEastmoneyBreakers(now time.Time) []gin.H {
	emBreakerMu.Lock()
	defer emBreakerMu.Unlock()
	out := []gin.H{}
	for host, b := range emBreakers {
		if b == nil {
			continue
		}
		open := now.Before(b.openUntil)
		item := gin.H{"host": host, "open": open, "recent_fails": b.fails}
		if open {
			item["open_seconds_left"] = int(b.openUntil.Sub(now).Seconds())
		}
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool { return out[i]["host"].(string) < out[j]["host"].(string) })
	return out
}

// GetDsHealthSummary GET /api/ds-health/summary?hours=24
func (h *Handler) GetDsHealthSummary(c *gin.Context) {
	hours, _ := strconv.Atoi(c.DefaultQuery("hours", "24"))
	if hours <= 0 || hours > 168 {
		hours = 24
	}
	now := time.Now()
	since := now.Add(-time.Duration(hours) * time.Hour)

	rows := []dsBucket{}
	dbOK := repository.DB != nil
	if dbOK {
		var recs []DsHealthMinute
		if err := repository.DB.Where("minute >= ?", since.Truncate(time.Minute)).Find(&recs).Error; err != nil {
			dbOK = false
			log.Printf("[DsHealth] query failed: %v", err)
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
		if !b.Minute.Before(since.Truncate(time.Minute)) {
			rows = append(rows, b)
		}
	}
	sources := dsSummarize(rows)
	// 「最近失败时间」不限于窗口：取库内 + 进程内最近一次
	for i := range sources {
		if !sources[i].Instrumented {
			continue
		}
		if t, msg := dsLastFailureEver(repository.DB, sources[i].Key); t != nil {
			if sources[i].LastFailAt == nil || t.After(*sources[i].LastFailAt) {
				sources[i].LastFailAt = t
				sources[i].LastError = msg
			}
		}
	}

	response.Success(c, gin.H{
		"window_hours":       hours,
		"since":              since,
		"generated_at":       now,
		"sources":            sources,
		"fallback_chains":    dsFallbackChains,
		"eastmoney_breakers": dsEastmoneyBreakers(now),
		"latency_buckets_ms": dsLatencyBuckets,
		"dropped_events":     dsHealth.dropped.Load(),
		"db_ok":              dbOK,
		"note":               "统计来自后端进程对外请求的真实埋点（v2.8.0 起）；窗口内无调用的源显示为未知。P95 为直方图桶上界的保守估计。",
	})
}
