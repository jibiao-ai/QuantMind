package handler

// qa_ds_health_test.go — ③ 数据源健康度面板的验收单测（补充 ds_health_test.go 未覆盖的边界）。
// 上游全部用假 RoundTripper，不访问网络。

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"quantmind/internal/repository"
)

type qaDsRT struct {
	status int
	body   string
	err    error
	calls  int
}

func (f *qaDsRT) RoundTrip(r *http.Request) (*http.Response, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	return &http.Response{StatusCode: f.status, Body: io.NopCloser(strings.NewReader(f.body)), Header: http.Header{}, Request: r}, nil
}

// errBody 读到一半出错
type qaErrBody struct{ n int }

func (b *qaErrBody) Read(p []byte) (int, error) {
	if b.n == 0 {
		b.n++
		copy(p, "{")
		return 1, nil
	}
	return 0, errors.New("connection reset")
}
func (b *qaErrBody) Close() error { return nil }

type qaErrBodyRT struct{}

func (qaErrBodyRT) RoundTrip(r *http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: 200, Body: &qaErrBody{}, Header: http.Header{}, Request: r}, nil
}

func qaDsGet(t *testing.T, rt http.RoundTripper, url string) {
	t.Helper()
	c := &http.Client{Transport: dsWrapTransport(rt)}
	resp, err := c.Get(url)
	if err != nil {
		return
	}
	io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
}

func qaDsSummaryResp(t *testing.T, path string) (int, struct {
	WindowHours int               `json:"window_hours"`
	Sources     []dsSourceSummary `json:"sources"`
	Chains      []dsChain         `json:"fallback_chains"`
	DBOK        bool              `json:"db_ok"`
}) {
	t.Helper()
	uid := qaUser(t, "ds_user", "user") // 普通用户即可访问
	r := qaRouter(uid, "user")
	r.GET("/api/ds-health/summary", New().GetDsHealthSummary)
	res := qaDo(t, r, "GET", path, nil)
	var out struct {
		WindowHours int               `json:"window_hours"`
		Sources     []dsSourceSummary `json:"sources"`
		Chains      []dsChain         `json:"fallback_chains"`
		DBOK        bool              `json:"db_ok"`
	}
	if res.Status == 200 {
		qaJSON(t, res.Data, &out)
	}
	return res.Status, out
}

func TestQADsHealthUnrelatedHostPassThrough(t *testing.T) {
	dsReset()
	rt := &qaDsRT{status: 200, body: "ok"}
	qaDsGet(t, rt, "http://example.com/x")
	qaDsGet(t, rt, "http://api.openai.com/v1/chat")
	time.Sleep(50 * time.Millisecond)
	if rt.calls != 2 {
		t.Fatalf("非行情源请求应原样透传，calls=%d", rt.calls)
	}
	if n := len(dsHealth.snapshot()); n != 0 {
		t.Fatalf("非行情源不应产生埋点，got %d 个桶", n)
	}
}

func TestQADsHealthOutcomes(t *testing.T) {
	dsReset()
	qaDsGet(t, &qaDsRT{status: 200, body: `{"code":40203,"msg":"抱歉，您每分钟最多访问该接口"}`}, "http://api.tushare.pro/")
	qaDsGet(t, &qaDsRT{status: 200, body: `{"request_id":"x","code":0,"data":{}}`}, "http://api.tushare.pro/")
	qaDsGet(t, &qaDsRT{status: 503, body: "busy"}, "https://push2.eastmoney.com/api/qt/stock/get")
	qaDsGet(t, &qaDsRT{err: errors.New("dial tcp: i/o timeout ?token=SECRET123")}, "http://hq.sinajs.cn/list=sh600000")
	qaDsGet(t, qaErrBodyRT{}, "http://qt.gtimg.cn/q=sh600000")
	// 东财业务 JSON 里 code≠0 不应判失败（只检查 Tushare / 数据微服务）
	qaDsGet(t, &qaDsRT{status: 200, body: `{"rc":0,"data":{"code":"600000"}, "code": 7}`}, "https://push2.eastmoney.com/api/qt/ulist")

	dsWait(t, func() bool {
		return dsSum(dsSrcTushare).OK+dsSum(dsSrcTushare).Fail == 2 &&
			dsSum(dsSrcEastmoney).OK+dsSum(dsSrcEastmoney).Fail == 2 &&
			dsSum(dsSrcSina).Fail == 1 && dsSum(dsSrcTencent).Fail == 1
	})
	if s := dsSum(dsSrcTushare); s.OK != 1 || s.Fail != 1 || !strings.Contains(s.LastError, "40203") {
		t.Fatalf("Tushare: code≠0 应记失败，got %+v", s)
	}
	if s := dsSum(dsSrcEastmoney); s.OK != 1 || s.Fail != 1 || s.LastError != "HTTP 503" {
		t.Fatalf("东财: 5xx 记失败、业务 code 不判，got ok=%d fail=%d err=%q", s.OK, s.Fail, s.LastError)
	}
	if s := dsSum(dsSrcSina); strings.Contains(s.LastError, "SECRET123") {
		t.Fatalf("错误信息里的查询参数必须去掉，got %q", s.LastError)
	}
	if s := dsSum(dsSrcTencent); !strings.Contains(s.LastError, "读取响应失败") {
		t.Fatalf("读响应体出错应记失败，got %q", s.LastError)
	}
}

func TestQADsHealthSummaryUnknownAndBaoStock(t *testing.T) {
	dsReset()
	qaSetupDB(t, &DsHealthMinute{})
	status, out := qaDsSummaryResp(t, "/api/ds-health/summary")
	if status != 200 || out.WindowHours != 24 || !out.DBOK {
		t.Fatalf("status=%d window=%d db_ok=%v", status, out.WindowHours, out.DBOK)
	}
	if len(out.Sources) != 6 {
		t.Fatalf("应固定返回 6 个源，got %d", len(out.Sources))
	}
	want := []string{"tushare", "eastmoney", "sina", "tencent", "akshare", "baostock"}
	for i, s := range out.Sources {
		if s.Key != want[i] {
			t.Errorf("源顺序 [%d]=%s want %s", i, s.Key, want[i])
		}
		// 无样本：成功率 / P95 / 平均 / 最大 都必须是 null（前端显示「未知」），不能是 0
		if s.SuccessRate != nil || s.P95Ms != nil || s.AvgMs != nil || s.MaxMs != nil || s.Calls != 0 {
			t.Errorf("%s 无样本时应全部为未知，got %+v", s.Key, s)
		}
	}
	if out.Sources[5].Instrumented {
		t.Error("BaoStock 当前无调用，instrumented 必须为 false")
	}
	if len(out.Chains) == 0 {
		t.Error("应返回回退顺序")
	}
}

func TestQADsHealthSummaryHoursClampAndMerge(t *testing.T) {
	dsReset()
	qaSetupDB(t, &DsHealthMinute{})
	now := time.Now()
	old := now.Add(-30 * time.Hour).Truncate(time.Minute)
	recent := now.Add(-2 * time.Hour).Truncate(time.Minute)
	// 30h 前：1 次失败（窗口外）；2h 前：库内 9 成 1 败
	oldFail := old.Add(time.Second)
	repository.DB.Create(&DsHealthMinute{Source: dsSrcTencent, Minute: old, FailCount: 1, Hist: "1", LastFailAt: &oldFail, LastError: "old"})
	h := [dsHistLen]int64{}
	h[dsBucketOf(40)] = 9
	h[dsBucketOf(900)] = 1
	rf := recent.Add(time.Second)
	repository.DB.Create(&DsHealthMinute{Source: dsSrcTencent, Minute: recent, OKCount: 9, FailCount: 1, SumMs: 1260, MaxMs: 900, Hist: dsHistString(h), LastFailAt: &rf, LastError: "HTTP 502"})
	// 内存里尚未落库的当前分钟：10 次成功
	for i := 0; i < 10; i++ {
		dsHealth.apply(dsEvent{src: dsSrcTencent, ok: true, ms: 30, at: now})
	}

	for _, q := range []string{"?hours=0", "?hours=-5", "?hours=abc", "?hours=9999"} {
		if _, out := qaDsSummaryResp(t, "/api/ds-health/summary"+q); out.WindowHours != 24 {
			t.Errorf("hours%s 应回落为 24，got %d", q, out.WindowHours)
		}
		repository.DB.Exec("DELETE FROM users") // 下一次 qaDsSummaryResp 会重建同名用户
	}

	_, out := qaDsSummaryResp(t, "/api/ds-health/summary?hours=24")
	var tc dsSourceSummary
	for _, s := range out.Sources {
		if s.Key == dsSrcTencent {
			tc = s
		}
	}
	if tc.Calls != 20 || tc.OKCount != 19 || tc.FailCount != 1 {
		t.Fatalf("应合并库内 + 内存且排除窗口外：got calls=%d ok=%d fail=%d", tc.Calls, tc.OKCount, tc.FailCount)
	}
	if tc.SuccessRate == nil || *tc.SuccessRate != 95 {
		t.Fatalf("成功率应为 95，got %v", tc.SuccessRate)
	}
	if tc.P95Ms == nil || *tc.P95Ms != 50 {
		t.Fatalf("P95 应落在 50ms 桶，got %v", tc.P95Ms)
	}
	if tc.LastFailAt == nil || tc.LastError != "HTTP 502" {
		t.Fatalf("最近失败应为 2h 前那次，got %v %q", tc.LastFailAt, tc.LastError)
	}

	// 窗口 1h：库内 2h 前那行不计入，但「最近失败时间」仍然要显示（不限窗口）
	repository.DB.Exec("DELETE FROM users")
	_, out = qaDsSummaryResp(t, "/api/ds-health/summary?hours=1")
	for _, s := range out.Sources {
		if s.Key == dsSrcTencent {
			if s.Calls != 10 || s.FailCount != 0 {
				t.Fatalf("1h 窗口只应有内存里的 10 次，got %d/%d", s.Calls, s.FailCount)
			}
			if s.LastFailAt == nil {
				t.Fatal("最近失败时间不应受窗口限制")
			}
		}
	}
}

func TestQADsHealthFlushFailureKeepsData(t *testing.T) {
	dsReset()
	db := qaSetupDB(t) // 故意不建 ds_health_minutes 表 → 写库失败
	m := time.Now().Add(-5 * time.Minute)
	dsHealth.apply(dsEvent{src: dsSrcSina, ok: true, ms: 20, at: m})
	if n := dsHealthFlush(db, time.Now().Truncate(time.Minute)); n != 0 {
		t.Fatalf("写库失败时 flushed 应为 0，got %d", n)
	}
	if s := dsSum(dsSrcSina); s.OK != 1 {
		t.Fatalf("写库失败的桶必须留在内存，got %+v", s)
	}
	// 建表后重试成功
	AutoMigrateDsHealthModels(db)
	if n := dsHealthFlush(db, time.Now().Truncate(time.Minute)); n != 1 {
		t.Fatalf("重试应落库 1 个桶，got %d", n)
	}
	// 未结束的当前分钟不落库
	dsHealth.apply(dsEvent{src: dsSrcSina, ok: true, ms: 20, at: time.Now()})
	if n := dsHealthFlush(db, time.Now().Truncate(time.Minute)); n != 0 {
		t.Fatalf("当前分钟不应落库，got %d", n)
	}
}

func TestQADsHealthPurge(t *testing.T) {
	dsReset()
	db := qaSetupDB(t, &DsHealthMinute{})
	now := time.Now().Truncate(time.Minute)
	db.Create(&DsHealthMinute{Source: dsSrcSina, Minute: now.Add(-8 * 24 * time.Hour), OKCount: 1})
	db.Create(&DsHealthMinute{Source: dsSrcSina, Minute: now.Add(-6 * 24 * time.Hour), OKCount: 1})
	dsHealthPurge(db, time.Now().Add(-dsRetention))
	var n int64
	db.Model(&DsHealthMinute{}).Count(&n)
	if n != 1 {
		t.Fatalf("应只清理 7 天前的 1 行，剩 %d", n)
	}
}

// 主链路开销：每次请求的埋点成本应在微秒级（对比秒级的行情请求可忽略）
func BenchmarkQADsTransportOverhead(b *testing.B) {
	rt := dsWrapTransport(&qaDsRT{status: 200, body: `{"code":0}`})
	req, _ := http.NewRequest("GET", "http://qt.gtimg.cn/q=sh600000", nil)
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		resp, _ := rt.RoundTrip(req)
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
	}
}

func TestQADsTransportOverheadBound(t *testing.T) {
	dsReset()
	res := testing.Benchmark(BenchmarkQADsTransportOverhead)
	per := time.Duration(res.NsPerOp())
	t.Logf("每次请求埋点开销约 %v（%d allocs）", per, res.AllocsPerOp())
	if per > 200*time.Microsecond {
		t.Fatalf("埋点开销 %v 超过 200µs 上限", per)
	}
}
