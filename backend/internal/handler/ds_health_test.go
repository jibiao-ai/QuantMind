package handler

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"quantmind/internal/repository"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// fakeRT 模拟上游，不发真实网络请求
type fakeRT struct {
	status int
	body   string
	err    error
	delay  time.Duration
}

func (f fakeRT) RoundTrip(r *http.Request) (*http.Response, error) {
	if f.delay > 0 {
		time.Sleep(f.delay)
	}
	if f.err != nil {
		return nil, f.err
	}
	return &http.Response{StatusCode: f.status, Body: io.NopCloser(strings.NewReader(f.body)), Header: http.Header{}, Request: r}, nil
}

func dsSum(src string) dsBucket {
	agg := dsBucket{Source: src}
	for _, b := range dsHealth.snapshot() {
		if b.Source == src {
			bb := b
			dsMergeBucket(&agg, &bb)
		}
	}
	return agg
}

// 等待异步聚合 goroutine 消费完
func dsWait(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("timeout waiting for async aggregation")
}

func dsReset() {
	dsHealth.mu.Lock()
	dsHealth.buckets = map[string]*dsBucket{}
	dsHealth.lastFail = map[string]time.Time{}
	dsHealth.lastErr = map[string]string{}
	dsHealth.mu.Unlock()
}

func TestDsClassifyHost(t *testing.T) {
	cases := map[string]string{
		"api.tushare.pro":              dsSrcTushare,
		"push2.eastmoney.com":          dsSrcEastmoney,
		"push2his.eastmoney.com":       dsSrcEastmoney,
		"datacenter-web.eastmoney.com": dsSrcEastmoney,
		"hq.sinajs.cn":                 dsSrcSina,
		"qt.gtimg.cn":                  dsSrcTencent,
		dsAkShareHost:                  dsSrcAkShare,
		"api.deepseek.com":             "",
		"fakeeastmoney.com.evil.io":    "",
		"":                             "",
	}
	for in, want := range cases {
		if got := dsClassifyHost(in); got != want {
			t.Errorf("dsClassifyHost(%q)=%q want %q", in, got, want)
		}
	}
}

func TestDsP95(t *testing.T) {
	var h [dsHistLen]int64
	if _, ok := dsP95(h[:]); ok {
		t.Fatal("empty histogram must be unknown")
	}
	h[dsBucketOf(40)] = 95  // ≤50ms
	h[dsBucketOf(2500)] = 5 // ≤3000ms
	if p, _ := dsP95(h[:]); p != 50 {
		t.Fatalf("p95=%d want 50", p)
	}
	h[dsBucketOf(2500)] = 6
	if p, _ := dsP95(h[:]); p != 3000 {
		t.Fatalf("p95=%d want 3000", p)
	}
	var big [dsHistLen]int64
	big[dsBucketOf(99999)] = 1
	if p, _ := dsP95(big[:]); p != -1 {
		t.Fatalf("p95 over max bucket=%d want -1", p)
	}
}

func TestDsBodyCode(t *testing.T) {
	if c, ok := dsBodyCode([]byte(`{"code":0,"data":[]}`)); !ok || c != 0 {
		t.Fatal("code 0")
	}
	if c, ok := dsBodyCode([]byte(`{"request_id":"x","code": 40203,"msg":"limit"}`)); !ok || c != 40203 {
		t.Fatal("code 40203")
	}
	if _, ok := dsBodyCode([]byte(`v_sh600519="1~贵州茅台"`)); ok {
		t.Fatal("non json")
	}
}

func TestDsTransportRecords(t *testing.T) {
	dsReset()
	cases := []struct {
		host string
		rt   fakeRT
		src  string
		ok   bool
	}{
		{"qt.gtimg.cn", fakeRT{status: 200, body: `v_sh600519="1~茅台"`}, dsSrcTencent, true},
		{"push2.eastmoney.com", fakeRT{err: errors.New("dial tcp: i/o timeout")}, dsSrcEastmoney, false},
		{"hq.sinajs.cn", fakeRT{status: 403, body: "Forbidden"}, dsSrcSina, false},
		{"api.tushare.pro", fakeRT{status: 200, body: `{"code":40203,"msg":"抱歉，您每分钟最多访问该接口"}`}, dsSrcTushare, false},
		{"api.tushare.pro", fakeRT{status: 200, body: `{"code":0,"data":{"fields":[],"items":[]}}`}, dsSrcTushare, true},
	}
	for _, tc := range cases {
		cli := &http.Client{Transport: dsWrapTransport(tc.rt)}
		resp, err := cli.Get("http://" + tc.host + "/x?token=SECRET")
		if err == nil {
			io.ReadAll(resp.Body)
			resp.Body.Close()
		} else if strings.Contains(err.Error(), "SECRET") {
			// 原始错误照常返回给调用方；落库的错误信息另行脱敏（下面检查）
		}
	}
	dsWait(t, func() bool {
		return dsSum(dsSrcTencent).OK == 1 && dsSum(dsSrcEastmoney).Fail == 1 && dsSum(dsSrcSina).Fail == 1 &&
			dsSum(dsSrcTushare).OK == 1 && dsSum(dsSrcTushare).Fail == 1
	})
	if e := dsSum(dsSrcEastmoney).LastError; strings.Contains(e, "SECRET") || e == "" {
		t.Fatalf("eastmoney last error must be set and scrubbed: %q", e)
	}
	if e := dsSum(dsSrcSina).LastError; e != "HTTP 403" {
		t.Fatalf("sina last error=%q", e)
	}
	// 非行情源不记录
	cli := &http.Client{Transport: dsWrapTransport(fakeRT{status: 200, body: "{}"})}
	resp, _ := cli.Get("http://api.deepseek.com/v1")
	resp.Body.Close()
	time.Sleep(20 * time.Millisecond)
	for _, b := range dsHealth.snapshot() {
		if b.Source == "" {
			t.Fatal("unclassified host must not be recorded")
		}
	}
}

func TestDsTransportNonBlockingWhenQueueFull(t *testing.T) {
	c := &dsCollector{ch: make(chan dsEvent), buckets: map[string]*dsBucket{}, lastFail: map[string]time.Time{}, lastErr: map[string]string{}}
	// 没有消费者，且 channel 无缓冲：emit 必须立即返回
	done := make(chan struct{})
	go func() {
		for i := 0; i < 1000; i++ {
			c.emit(dsEvent{src: dsSrcSina, ok: true, at: time.Now()})
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("emit blocked the caller")
	}
	if c.dropped.Load() != 1000 {
		t.Fatalf("dropped=%d want 1000", c.dropped.Load())
	}
}

func TestDsFallbackCounted(t *testing.T) {
	dsReset()
	dsHealthFallback(dsSrcAkShare)
	dsHealthFallback(dsSrcAkShare)
	dsHealthFallback(dsSrcEastmoney)
	dsWait(t, func() bool { return dsSum(dsSrcAkShare).Fallback == 2 && dsSum(dsSrcEastmoney).Fallback == 1 })
	if s := dsSum(dsSrcAkShare); s.OK+s.Fail != 0 {
		t.Fatal("fallback must not count as a call")
	}
}

func dsTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file::memory:?cache=private"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	sqlDB.SetMaxOpenConns(1)
	AutoMigrateDsHealthModels(db)
	return db
}

func TestDsFlushUpsertAndSummary(t *testing.T) {
	dsReset()
	db := dsTestDB(t)
	m := time.Now().Add(-10 * time.Minute).Truncate(time.Minute)
	for i := 0; i < 19; i++ {
		dsHealth.apply(dsEvent{src: dsSrcTencent, ok: true, ms: 40, at: m.Add(time.Second)})
	}
	dsHealth.apply(dsEvent{src: dsSrcTencent, ok: false, ms: 900, at: m.Add(2 * time.Second), err: "HTTP 502"})
	if n := dsHealthFlush(db, time.Now().Truncate(time.Minute)); n != 1 {
		t.Fatalf("flushed=%d want 1", n)
	}
	// 同一分钟再来一批，应累加到同一行
	dsHealth.apply(dsEvent{src: dsSrcTencent, ok: true, ms: 60, at: m.Add(3 * time.Second)})
	dsHealthFlush(db, time.Now().Truncate(time.Minute))

	var rows []DsHealthMinute
	db.Find(&rows)
	if len(rows) != 1 || rows[0].OKCount != 20 || rows[0].FailCount != 1 || rows[0].LastError != "HTTP 502" || rows[0].LastFailAt == nil {
		t.Fatalf("unexpected rows: %+v", rows)
	}

	// handler：经过真实路由取汇总
	old := repository.DB
	repository.DB = db
	defer func() { repository.DB = old }()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	h := &Handler{}
	r.GET("/api/ds-health/summary", h.GetDsHealthSummary)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/api/ds-health/summary?hours=24", nil))
	if w.Code != 200 {
		t.Fatalf("status %d", w.Code)
	}
	var out struct {
		Code int `json:"code"`
		Data struct {
			Sources []dsSourceSummary `json:"sources"`
			Chains  []dsChain         `json:"fallback_chains"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if len(out.Data.Sources) != 6 || len(out.Data.Chains) == 0 {
		t.Fatalf("sources=%d chains=%d", len(out.Data.Sources), len(out.Data.Chains))
	}
	for _, s := range out.Data.Sources {
		switch s.Key {
		case dsSrcTencent:
			if s.Calls != 21 || s.SuccessRate == nil || *s.SuccessRate < 95.23 || *s.SuccessRate > 95.24 {
				t.Fatalf("tencent summary wrong: %+v", s)
			}
			if s.P95Ms == nil || *s.P95Ms != 100 { // 19×≤50ms + 1×≤100ms + 1×≤1000ms → 第 20 个样本落在 ≤100ms 桶
				t.Fatalf("tencent p95 wrong: %v", *s.P95Ms)
			}
			if s.LastFailAt == nil {
				t.Fatal("tencent last fail missing")
			}
		case dsSrcBaoStock:
			if s.Instrumented || s.SuccessRate != nil || s.P95Ms != nil {
				t.Fatalf("baostock must be unknown: %+v", s)
			}
		case dsSrcSina:
			if s.SuccessRate != nil || s.P95Ms != nil {
				t.Fatalf("no samples must be unknown (nil), got %+v", s)
			}
		}
	}

	// 清理过期
	dsHealthPurge(db, time.Now())
	var cnt int64
	db.Model(&DsHealthMinute{}).Count(&cnt)
	if cnt != 0 {
		t.Fatalf("purge left %d rows", cnt)
	}
}

func TestDsHistRoundTrip(t *testing.T) {
	var h [dsHistLen]int64
	h[0], h[5], h[16] = 3, 7, 1
	if got := dsHistParse(dsHistString(h)); got != h {
		t.Fatalf("roundtrip %v != %v", got, h)
	}
}
