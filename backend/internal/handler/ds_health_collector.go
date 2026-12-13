package handler

// ==================== 数据源健康度：异步埋点（v2.8.0） ====================
//
// 做法：在 HTTP 传输层（RoundTripper）按目标 host 识别行情源，不改各业务函数的调用代码。
//   - http.DefaultTransport 被包一层：所有未自带 Transport 的 http.Client（项目里绝大多数）自动经过它；
//   - 自带 Transport 的两个客户端（东财 emHTTP、数据微服务 akshareHTTPClient）在 init 里把 Transport 换成包装版。
// 记录：成功/失败、耗时（发起请求 → 响应体读完或关闭）、回退次数（由回退链上的 dsHealthFallback 追加记录）。
// 主链路开销：一次 host 匹配 + 一次非阻塞 channel 发送；队列满时直接丢弃并计数，绝不阻塞请求。
// 聚合：单个后台 goroutine 按「源 × 分钟」聚合到内存，ds_health_store.go 定时落库。

import (
	"bytes"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// 六个行情源的固定 key（前端按此顺序展示）
const (
	dsSrcTushare   = "tushare"
	dsSrcEastmoney = "eastmoney"
	dsSrcSina      = "sina"
	dsSrcTencent   = "tencent"
	dsSrcAkShare   = "akshare"
	dsSrcBaoStock  = "baostock"
)

var dsHealthSources = []struct {
	Key   string
	Label string
	Note  string
}{
	{dsSrcTushare, "Tushare", "api.tushare.pro；HTTP 200 但返回 code≠0（如限频、权限不足）记为失败"},
	{dsSrcEastmoney, "东方财富", "*.eastmoney.com 直连（push2/push2his/push2ex/datacenter 等）"},
	{dsSrcSina, "新浪财经", "hq.sinajs.cn / *.sina.com.cn 直连"},
	{dsSrcTencent, "腾讯财经", "qt.gtimg.cn / *.gtimg.cn 直连"},
	{dsSrcAkShare, "AkShare 数据微服务", "后端调用 Python 数据微服务（内部再走腾讯/新浪/同花顺/Yahoo 等）；返回 code≠0 记为失败"},
	{dsSrcBaoStock, "BaoStock", "当前代码中没有任何 BaoStock 调用，无法埋点"},
}

// 延迟直方图桶上界（毫秒），最后一个桶为 +Inf。P95 取所在桶的上界（保守估计）。
var dsLatencyBuckets = []int64{10, 25, 50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 8000, 15000, 30000}

const dsHistLen = 17 // len(dsLatencyBuckets) + 1

func dsBucketOf(ms int64) int {
	for i, ub := range dsLatencyBuckets {
		if ms <= ub {
			return i
		}
	}
	return len(dsLatencyBuckets)
}

// dsP95 返回直方图的 P95（毫秒）；ok=false 表示没有样本。落在 +Inf 桶时返回 -1 表示 ">30000"。
func dsP95(hist []int64) (int64, bool) {
	var total int64
	for _, n := range hist {
		total += n
	}
	if total == 0 {
		return 0, false
	}
	need := (total*95 + 99) / 100 // ceil(0.95 * total)
	var acc int64
	for i, n := range hist {
		acc += n
		if acc >= need {
			if i < len(dsLatencyBuckets) {
				return dsLatencyBuckets[i], true
			}
			return -1, true
		}
	}
	return -1, true
}

// ---------- host → source ----------

var dsAkShareHost = func() string {
	if u, err := url.Parse(getAkShareServiceURL()); err == nil {
		return strings.ToLower(u.Host)
	}
	return ""
}()

func dsClassifyHost(host string) string {
	h := strings.ToLower(host)
	if h == "" {
		return ""
	}
	if dsAkShareHost != "" && h == dsAkShareHost {
		return dsSrcAkShare
	}
	hn := h
	if i := strings.LastIndex(hn, ":"); i > 0 && !strings.Contains(hn[i:], "]") {
		hn = hn[:i]
	}
	switch {
	case hn == "api.tushare.pro" || strings.HasSuffix(hn, ".tushare.pro") || hn == "tushare.pro":
		return dsSrcTushare
	case hn == "eastmoney.com" || strings.HasSuffix(hn, ".eastmoney.com"):
		return dsSrcEastmoney
	case hn == "hq.sinajs.cn" || strings.HasSuffix(hn, ".sinajs.cn") || strings.HasSuffix(hn, ".sina.com.cn"):
		return dsSrcSina
	case hn == "qt.gtimg.cn" || strings.HasSuffix(hn, ".gtimg.cn"):
		return dsSrcTencent
	case strings.Contains(hn, "baostock"):
		return dsSrcBaoStock
	}
	return ""
}

// ---------- 事件与聚合 ----------

type dsEvent struct {
	src      string
	ok       bool
	fallback bool // 仅回退计数，不是一次调用
	ms       int64
	at       time.Time
	err      string
}

// dsBucket 某源某分钟的聚合值
type dsBucket struct {
	Source     string
	Minute     time.Time
	OK         int64
	Fail       int64
	Fallback   int64
	SumMs      int64
	MaxMs      int64
	Hist       [dsHistLen]int64
	LastFailAt time.Time
	LastError  string
}

type dsCollector struct {
	ch      chan dsEvent
	dropped atomic.Int64

	mu      sync.Mutex
	buckets map[string]*dsBucket // key = source|unixMinute
	// 进程启动以来的最近失败（即使对应分钟已落库并被清出内存也保留）
	lastFail map[string]time.Time
	lastErr  map[string]string
}

var dsHealth = newDsCollector(8192)

func newDsCollector(queue int) *dsCollector {
	c := &dsCollector{
		ch:       make(chan dsEvent, queue),
		buckets:  map[string]*dsBucket{},
		lastFail: map[string]time.Time{},
		lastErr:  map[string]string{},
	}
	go c.loop()
	return c
}

// emit 非阻塞投递；队列满则丢弃并计数
func (c *dsCollector) emit(e dsEvent) {
	select {
	case c.ch <- e:
	default:
		c.dropped.Add(1)
	}
}

func (c *dsCollector) loop() {
	for e := range c.ch {
		c.apply(e)
	}
}

func (c *dsCollector) apply(e dsEvent) {
	m := e.at.Truncate(time.Minute)
	key := e.src + "|" + strconv.FormatInt(m.Unix(), 10)
	c.mu.Lock()
	defer c.mu.Unlock()
	b := c.buckets[key]
	if b == nil {
		b = &dsBucket{Source: e.src, Minute: m}
		c.buckets[key] = b
	}
	if e.fallback {
		b.Fallback++
		return
	}
	if e.ok {
		b.OK++
	} else {
		b.Fail++
		if e.at.After(b.LastFailAt) {
			b.LastFailAt = e.at
			b.LastError = e.err
		}
		if e.at.After(c.lastFail[e.src]) {
			c.lastFail[e.src] = e.at
			c.lastErr[e.src] = e.err
		}
	}
	b.SumMs += e.ms
	if e.ms > b.MaxMs {
		b.MaxMs = e.ms
	}
	b.Hist[dsBucketOf(e.ms)]++
}

// takeClosed 取出并移除早于 before 的分钟桶（落库用）
func (c *dsCollector) takeClosed(before time.Time) []dsBucket {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := []dsBucket{}
	for k, b := range c.buckets {
		if b.Minute.Before(before) {
			out = append(out, *b)
			delete(c.buckets, k)
		}
	}
	return out
}

// putBack 落库失败时放回内存，下次再试
func (c *dsCollector) putBack(bs []dsBucket) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for i := range bs {
		b := bs[i]
		key := b.Source + "|" + strconv.FormatInt(b.Minute.Unix(), 10)
		if cur := c.buckets[key]; cur != nil {
			dsMergeBucket(cur, &b)
		} else {
			c.buckets[key] = &b
		}
	}
}

// snapshot 当前仍在内存中的桶（尚未落库）
func (c *dsCollector) snapshot() []dsBucket {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make([]dsBucket, 0, len(c.buckets))
	for _, b := range c.buckets {
		out = append(out, *b)
	}
	return out
}

func (c *dsCollector) lastFailure(src string) (time.Time, string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.lastFail[src], c.lastErr[src]
}

func dsMergeBucket(dst, src *dsBucket) {
	dst.OK += src.OK
	dst.Fail += src.Fail
	dst.Fallback += src.Fallback
	dst.SumMs += src.SumMs
	if src.MaxMs > dst.MaxMs {
		dst.MaxMs = src.MaxMs
	}
	for i := range dst.Hist {
		dst.Hist[i] += src.Hist[i]
	}
	if src.LastFailAt.After(dst.LastFailAt) {
		dst.LastFailAt = src.LastFailAt
		dst.LastError = src.LastError
	}
}

// dsHealthFallback 在回退链上调用：表示 src 因前一级失败/无数据而被启用。只计数，非阻塞。
func dsHealthFallback(src string) {
	dsHealth.emit(dsEvent{src: src, fallback: true, at: time.Now()})
}

// ---------- RoundTripper ----------

type dsTransport struct {
	base http.RoundTripper
}

func dsWrapTransport(rt http.RoundTripper) http.RoundTripper {
	if rt == nil {
		rt = http.DefaultTransport
	}
	if _, ok := rt.(*dsTransport); ok {
		return rt
	}
	return &dsTransport{base: rt}
}

func (t *dsTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	src := ""
	if req != nil && req.URL != nil {
		src = dsClassifyHost(req.URL.Host)
	}
	if src == "" {
		return t.base.RoundTrip(req)
	}
	start := time.Now()
	resp, err := t.base.RoundTrip(req)
	if err != nil {
		dsHealth.emit(dsEvent{src: src, ok: false, ms: time.Since(start).Milliseconds(), at: time.Now(), err: dsShortErr(err.Error())})
		return resp, err
	}
	if resp.StatusCode >= 400 {
		dsHealth.emit(dsEvent{src: src, ok: false, ms: time.Since(start).Milliseconds(), at: time.Now(), err: "HTTP " + strconv.Itoa(resp.StatusCode)})
		return resp, err
	}
	if resp.Body == nil || resp.Body == http.NoBody {
		dsHealth.emit(dsEvent{src: src, ok: true, ms: time.Since(start).Milliseconds(), at: time.Now()})
		return resp, err
	}
	resp.Body = &dsBody{rc: resp.Body, src: src, start: start, inspect: src == dsSrcTushare || src == dsSrcAkShare}
	return resp, err
}

// dsBody 在响应体读完（EOF）或关闭时记一次调用；Tushare / 数据微服务额外看前 512 字节里的 "code" 字段。
type dsBody struct {
	rc      io.ReadCloser
	src     string
	start   time.Time
	inspect bool
	head    []byte
	once    sync.Once
}

const dsHeadMax = 512

func (b *dsBody) Read(p []byte) (int, error) {
	n, err := b.rc.Read(p)
	if b.inspect && n > 0 && len(b.head) < dsHeadMax {
		need := dsHeadMax - len(b.head)
		if need > n {
			need = n
		}
		b.head = append(b.head, p[:need]...)
	}
	if err == io.EOF {
		b.finish(nil)
	} else if err != nil {
		b.finish(err)
	}
	return n, err
}

func (b *dsBody) Close() error {
	b.finish(nil)
	return b.rc.Close()
}

func (b *dsBody) finish(readErr error) {
	b.once.Do(func() {
		ev := dsEvent{src: b.src, ok: true, ms: time.Since(b.start).Milliseconds(), at: time.Now()}
		if readErr != nil {
			ev.ok = false
			ev.err = dsShortErr("读取响应失败: " + readErr.Error())
		} else if b.inspect {
			if code, found := dsBodyCode(b.head); found && code != 0 {
				ev.ok = false
				ev.err = "接口返回 code=" + strconv.Itoa(code)
			}
		}
		dsHealth.emit(ev)
	})
}

var dsCodeRe = regexp.MustCompile(`"code"\s*:\s*(-?\d+)`)

// dsBodyCode 从 JSON 开头找第一个 "code" 字段
func dsBodyCode(head []byte) (int, bool) {
	if len(head) == 0 || !bytes.Contains(head, []byte(`"code"`)) {
		return 0, false
	}
	m := dsCodeRe.FindSubmatch(head)
	if m == nil {
		return 0, false
	}
	n, err := strconv.Atoi(string(m[1]))
	if err != nil {
		return 0, false
	}
	return n, true
}

// dsShortErr 截断错误信息并去掉查询串（避免 token 等参数落库/展示）
var dsQueryRe = regexp.MustCompile(`\?[^\s"']*`)

func dsShortErr(s string) string {
	s = dsQueryRe.ReplaceAllString(s, "?…")
	r := []rune(s)
	if len(r) > 160 {
		s = string(r[:160]) + "…"
	}
	return s
}

func init() {
	// 包级变量已初始化完毕，这里只替换 Transport，不改变超时等其它设置
	http.DefaultTransport = dsWrapTransport(http.DefaultTransport)
	if emHTTP != nil {
		emHTTP.Transport = dsWrapTransport(emHTTP.Transport)
	}
	if akshareHTTPClient != nil {
		akshareHTTPClient.Transport = dsWrapTransport(akshareHTTPClient.Transport)
	}
}

// dsQuoteParamSource GetStockQuote 的 source 参数 → 直连源
func dsQuoteParamSource(source string) string {
	switch source {
	case "tencent":
		return dsSrcTencent
	case "eastmoney":
		return dsSrcEastmoney
	default:
		return dsSrcSina
	}
}

func dsAnyCN(codes []string) bool {
	for _, c := range codes {
		if isCNCode(c) {
			return true
		}
	}
	return false
}
