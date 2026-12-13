package handler

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	"quantmind/internal/repository"

	"github.com/gin-gonic/gin"
)

func TestDsBuildSeriesBucketsAndGaps(t *testing.T) {
	start := time.Date(2026, 12, 13, 0, 0, 0, 0, time.UTC)
	rows := []dsBucket{
		{Source: dsSrcSina, Minute: start.Add(1 * time.Minute), OK: 9, Fail: 1, Hist: [dsHistLen]int64{0, 0, 10}},
		{Source: dsSrcSina, Minute: start.Add(14 * time.Minute), OK: 10, Hist: [dsHistLen]int64{0, 0, 10}},
		{Source: dsSrcSina, Minute: start.Add(30 * time.Minute), OK: 1, Hist: [dsHistLen]int64{0, 0, 0, 0, 0, 0, 0, 0, 0, 1}},
		{Source: "unknown-src", Minute: start, OK: 5},
		{Source: dsSrcSina, Minute: start.Add(-time.Minute), OK: 100}, // 早于窗口，丢弃
	}
	ss := dsBuildSeries(rows, start, 15*time.Minute, 4)
	if len(ss) != 6 {
		t.Fatalf("series=%d", len(ss))
	}
	var sina dsSeries
	for _, s := range ss {
		if s.Key == dsSrcSina {
			sina = s
		}
		if len(s.Points) != 4 {
			t.Fatalf("%s points=%d", s.Key, len(s.Points))
		}
	}
	p0 := sina.Points[0]
	if p0.Calls != 20 || p0.Fail != 1 || p0.SuccessRate == nil || *p0.SuccessRate != 95 || p0.P95Ms == nil || *p0.P95Ms != 50 {
		t.Fatalf("p0 wrong: %+v", p0)
	}
	if sina.Points[1].Calls != 0 || sina.Points[1].SuccessRate != nil || sina.Points[1].P95Ms != nil {
		t.Fatalf("empty bucket must be nil: %+v", sina.Points[1])
	}
	if sina.Points[2].P95Ms == nil || *sina.Points[2].P95Ms != 1500 {
		t.Fatalf("p2 wrong: %+v", sina.Points[2])
	}
	if !sina.Points[3].T.Equal(start.Add(45 * time.Minute)) {
		t.Fatalf("bucket time wrong: %v", sina.Points[3].T)
	}
}

func TestDsRecentFailuresMergeAndOrder(t *testing.T) {
	m := time.Date(2026, 12, 13, 8, 0, 0, 0, time.UTC)
	rows := []dsBucket{
		{Source: dsSrcTushare, Minute: m, OK: 3, Fail: 1, LastFailAt: m.Add(10 * time.Second), LastError: "code=40203"},
		{Source: dsSrcTushare, Minute: m, Fail: 2, LastFailAt: m.Add(40 * time.Second), LastError: "HTTP 502"}, // 同一分钟（内存部分）
		{Source: dsSrcEastmoney, Minute: m.Add(5 * time.Minute), Fail: 1, LastFailAt: m.Add(5*time.Minute + time.Second), LastError: "timeout"},
		{Source: dsSrcSina, Minute: m.Add(9 * time.Minute), OK: 20}, // 没有失败
	}
	ev := dsRecentFailures(rows, 10)
	if len(ev) != 2 {
		t.Fatalf("events=%d %+v", len(ev), ev)
	}
	if ev[0].Source != dsSrcEastmoney || ev[0].Label != "东方财富" {
		t.Fatalf("order wrong: %+v", ev)
	}
	if ev[1].FailCount != 3 || ev[1].Calls != 6 || ev[1].Error != "HTTP 502" {
		t.Fatalf("merge wrong: %+v", ev[1])
	}
	if got := dsRecentFailures(rows, 1); len(got) != 1 {
		t.Fatalf("limit not applied")
	}
}

func TestDsTimeseriesAndEventsHandlers(t *testing.T) {
	dsReset()
	db := dsTestDB(t)
	m := time.Now().Add(-20 * time.Minute).Truncate(time.Minute)
	for i := 0; i < 9; i++ {
		dsHealth.apply(dsEvent{src: dsSrcTencent, ok: true, ms: 30, at: m.Add(time.Second)})
	}
	dsHealth.apply(dsEvent{src: dsSrcTencent, ok: false, ms: 800, at: m.Add(2 * time.Second), err: "HTTP 503"})
	dsHealthFlush(db, time.Now().Truncate(time.Minute))
	// 当前分钟仍在内存里
	dsHealth.apply(dsEvent{src: dsSrcTencent, ok: false, ms: 20, at: time.Now(), err: "EOF"})

	old := repository.DB
	repository.DB = db
	defer func() { repository.DB = old }()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	h := &Handler{}
	r.GET("/api/ds-health/timeseries", h.GetDsHealthTimeseries)
	r.GET("/api/ds-health/events", h.GetDsHealthEvents)

	for _, rg := range []struct {
		q string
		n int
	}{{"1h", 60}, {"24h", 96}, {"7d", 84}, {"bogus", 96}} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/api/ds-health/timeseries?range="+rg.q, nil))
		var out struct {
			Code int `json:"code"`
			Data struct {
				Series []dsSeries `json:"series"`
				DbOK   bool       `json:"db_ok"`
			} `json:"data"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || w.Code != 200 {
			t.Fatalf("%s: %d %v", rg.q, w.Code, err)
		}
		var calls int64
		for _, s := range out.Data.Series {
			if len(s.Points) != rg.n {
				t.Fatalf("%s %s points=%d want %d", rg.q, s.Key, len(s.Points), rg.n)
			}
			if s.Key == dsSrcTencent {
				for _, p := range s.Points {
					calls += p.Calls
				}
			}
		}
		if calls != 11 || !out.Data.DbOK {
			t.Fatalf("%s tencent calls=%d dbok=%v", rg.q, calls, out.Data.DbOK)
		}
	}

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/api/ds-health/events?limit=10", nil))
	var ev struct {
		Data struct {
			Items []dsFailEvent `json:"items"`
		} `json:"data"`
	}
	json.Unmarshal(w.Body.Bytes(), &ev)
	if len(ev.Data.Items) != 2 || ev.Data.Items[0].Error != "EOF" || ev.Data.Items[1].Error != "HTTP 503" {
		t.Fatalf("events wrong: %+v", ev.Data.Items)
	}
	dsReset()
}
