package handler

import (
	"bufio"
	"bytes"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// ==================== MCP Client (Streamable HTTP) ====================
// 轻量级 MCP (Model Context Protocol) 客户端，实现 2025-03-26 规范的 Streamable HTTP 传输：
//   1. POST initialize          -> 获取 Mcp-Session-Id（无状态服务端可能不返回）
//   2. POST notifications/initialized
//   3. POST tools/list | tools/call
// 响应可能是 application/json，也可能是 text/event-stream(SSE)，两种都支持。

const (
	mcpProtocolVersion = "2025-03-26"
	mcpInitTimeout     = 20 * time.Second
	mcpCallTimeout     = 90 * time.Second
)

// mcpEndpoint 描述一次调用所需的最小连接信息
type mcpEndpoint struct {
	URL     string
	Headers map[string]string
}

func (e mcpEndpoint) cacheKey() string {
	h := sha1.New()
	h.Write([]byte(e.URL))
	for k, v := range e.Headers {
		h.Write([]byte("|" + k + "=" + v))
	}
	return hex.EncodeToString(h.Sum(nil))
}

type mcpSession struct {
	ID              string
	ProtocolVersion string
	ServerName      string
	ServerVersion   string
}

// mcpHTTPError 保留 HTTP 状态码，便于判断会话是否失效
type mcpHTTPError struct {
	Status int
	Body   string
}

func (e *mcpHTTPError) Error() string {
	b := strings.TrimSpace(e.Body)
	if len(b) > 300 {
		b = b[:300] + "..."
	}
	return fmt.Sprintf("HTTP %d: %s", e.Status, b)
}

var (
	mcpSessions   = map[string]*mcpSession{}
	mcpSessionsMu sync.Mutex
	mcpHTTP       = &http.Client{} // 超时由各请求的 context/Client 控制
	mcpIDCounter  int64
	mcpIDMu       sync.Mutex
)

func nextMCPID() int64 {
	mcpIDMu.Lock()
	defer mcpIDMu.Unlock()
	mcpIDCounter++
	return mcpIDCounter
}

type rpcRequest struct {
	JSONRPC string      `json:"jsonrpc"`
	ID      *int64      `json:"id,omitempty"`
	Method  string      `json:"method"`
	Params  interface{} `json:"params,omitempty"`
}

type rpcError struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  json.RawMessage `json:"result"`
	Error   *rpcError       `json:"error"`
}

// mcpPost 发送一个 JSON-RPC 请求，返回(响应头, 解析后的响应)。notification 时 wantID=nil。
func mcpPost(ep mcpEndpoint, sess *mcpSession, req rpcRequest, timeout time.Duration) (http.Header, *rpcResponse, error) {
	payload, err := json.Marshal(req)
	if err != nil {
		return nil, nil, err
	}
	httpReq, err := http.NewRequest("POST", ep.URL, bytes.NewReader(payload))
	if err != nil {
		return nil, nil, fmt.Errorf("无效的 MCP 地址: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "application/json, text/event-stream")
	for k, v := range ep.Headers {
		httpReq.Header.Set(k, v)
	}
	if sess != nil {
		if sess.ID != "" {
			httpReq.Header.Set("Mcp-Session-Id", sess.ID)
		}
		if sess.ProtocolVersion != "" {
			httpReq.Header.Set("MCP-Protocol-Version", sess.ProtocolVersion)
		}
	}

	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, nil, fmt.Errorf("连接 MCP 服务失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return resp.Header, nil, &mcpHTTPError{Status: resp.StatusCode, Body: string(b)}
	}
	// 通知类请求：202 Accepted，无响应体
	if req.ID == nil {
		io.Copy(io.Discard, resp.Body)
		return resp.Header, nil, nil
	}

	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	if strings.Contains(ct, "text/event-stream") {
		rr, err := readSSEResponse(resp.Body, *req.ID)
		return resp.Header, rr, err
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if err != nil {
		return resp.Header, nil, err
	}
	var rr rpcResponse
	if err := json.Unmarshal(body, &rr); err != nil {
		return resp.Header, nil, fmt.Errorf("解析 MCP 响应失败: %w", err)
	}
	return resp.Header, &rr, nil
}

// readSSEResponse 从 SSE 流中读取与 id 匹配的 JSON-RPC 响应
func readSSEResponse(r io.Reader, id int64) (*rpcResponse, error) {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64*1024), 32<<20)
	var data []string
	flush := func() (*rpcResponse, bool) {
		if len(data) == 0 {
			return nil, false
		}
		raw := strings.Join(data, "\n")
		data = data[:0]
		var rr rpcResponse
		if err := json.Unmarshal([]byte(raw), &rr); err != nil {
			return nil, false
		}
		if rr.Result == nil && rr.Error == nil {
			return nil, false // 服务端通知/请求，忽略
		}
		var gotID int64
		if json.Unmarshal(rr.ID, &gotID) == nil && gotID != id {
			return nil, false
		}
		return &rr, true
	}
	for sc.Scan() {
		line := strings.TrimRight(sc.Text(), "\r")
		if line == "" {
			if rr, ok := flush(); ok {
				return rr, nil
			}
			continue
		}
		if strings.HasPrefix(line, "data:") {
			data = append(data, strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " "))
		}
	}
	if rr, ok := flush(); ok {
		return rr, nil
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return nil, errors.New("MCP 响应流结束但未收到结果")
}

// mcpInitialize 完成握手并缓存会话
func mcpInitialize(ep mcpEndpoint) (*mcpSession, error) {
	id := nextMCPID()
	hdr, rr, err := mcpPost(ep, nil, rpcRequest{
		JSONRPC: "2.0", ID: &id, Method: "initialize",
		Params: map[string]interface{}{
			"protocolVersion": mcpProtocolVersion,
			"capabilities":    map[string]interface{}{},
			"clientInfo":      map[string]string{"name": "quantmind", "version": "2.0"},
		},
	}, mcpInitTimeout)
	if err != nil {
		return nil, err
	}
	if rr.Error != nil {
		return nil, fmt.Errorf("initialize 失败: %s", rr.Error.Message)
	}
	var res struct {
		ProtocolVersion string `json:"protocolVersion"`
		ServerInfo      struct {
			Name    string `json:"name"`
			Version string `json:"version"`
		} `json:"serverInfo"`
	}
	_ = json.Unmarshal(rr.Result, &res)

	sess := &mcpSession{
		ID:              hdr.Get("Mcp-Session-Id"),
		ProtocolVersion: res.ProtocolVersion,
		ServerName:      res.ServerInfo.Name,
		ServerVersion:   res.ServerInfo.Version,
	}
	if sess.ProtocolVersion == "" {
		sess.ProtocolVersion = mcpProtocolVersion
	}
	// initialized 通知（失败不致命，部分无状态服务不需要）
	_, _, _ = mcpPost(ep, sess, rpcRequest{JSONRPC: "2.0", Method: "notifications/initialized"}, mcpInitTimeout)

	mcpSessionsMu.Lock()
	mcpSessions[ep.cacheKey()] = sess
	mcpSessionsMu.Unlock()
	return sess, nil
}

func mcpGetSession(ep mcpEndpoint) (*mcpSession, error) {
	mcpSessionsMu.Lock()
	s := mcpSessions[ep.cacheKey()]
	mcpSessionsMu.Unlock()
	if s != nil {
		return s, nil
	}
	return mcpInitialize(ep)
}

func mcpDropSession(ep mcpEndpoint) {
	mcpSessionsMu.Lock()
	delete(mcpSessions, ep.cacheKey())
	mcpSessionsMu.Unlock()
}

// mcpRequest 发起一次 RPC；会话失效(404/400)时自动重新握手并重试一次
func mcpRequest(ep mcpEndpoint, method string, params interface{}, timeout time.Duration) (json.RawMessage, *mcpSession, error) {
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		sess, err := mcpGetSession(ep)
		if err != nil {
			return nil, nil, err
		}
		id := nextMCPID()
		_, rr, err := mcpPost(ep, sess, rpcRequest{JSONRPC: "2.0", ID: &id, Method: method, Params: params}, timeout)
		if err != nil {
			lastErr = err
			var he *mcpHTTPError
			if errors.As(err, &he) && (he.Status == 404 || he.Status == 400 || he.Status == 410) && attempt == 0 {
				mcpDropSession(ep)
				continue
			}
			return nil, sess, err
		}
		if rr.Error != nil {
			return nil, sess, fmt.Errorf("MCP 错误 %d: %s", rr.Error.Code, rr.Error.Message)
		}
		return rr.Result, sess, nil
	}
	return nil, nil, lastErr
}

// ==================== 高层封装 ====================

type MCPTool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	InputSchema json.RawMessage `json:"inputSchema"`
}

// mcpListTools 获取全部工具（自动翻页）
func mcpListTools(ep mcpEndpoint) ([]MCPTool, *mcpSession, error) {
	var all []MCPTool
	var sess *mcpSession
	cursor := ""
	for page := 0; page < 20; page++ {
		var params interface{}
		if cursor != "" {
			params = map[string]string{"cursor": cursor}
		}
		raw, s, err := mcpRequest(ep, "tools/list", params, mcpInitTimeout)
		if err != nil {
			return nil, s, err
		}
		sess = s
		var res struct {
			Tools      []MCPTool `json:"tools"`
			NextCursor string    `json:"nextCursor"`
		}
		if err := json.Unmarshal(raw, &res); err != nil {
			return nil, s, fmt.Errorf("解析工具列表失败: %w", err)
		}
		all = append(all, res.Tools...)
		if res.NextCursor == "" {
			break
		}
		cursor = res.NextCursor
	}
	return all, sess, nil
}

// MCPCallResult 是对 tools/call 结果的归一化
type MCPCallResult struct {
	IsError bool        `json:"is_error"`
	Text    string      `json:"text"`
	Data    interface{} `json:"data"` // 若文本为合法 JSON 则为解析后的对象
}

func mcpCallTool(ep mcpEndpoint, name string, args map[string]interface{}) (*MCPCallResult, error) {
	if args == nil {
		args = map[string]interface{}{}
	}
	raw, _, err := mcpRequest(ep, "tools/call", map[string]interface{}{"name": name, "arguments": args}, mcpCallTimeout)
	if err != nil {
		return nil, err
	}
	var res struct {
		IsError bool `json:"isError"`
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		StructuredContent json.RawMessage `json:"structuredContent"`
	}
	if err := json.Unmarshal(raw, &res); err != nil {
		return nil, fmt.Errorf("解析工具结果失败: %w", err)
	}
	var texts []string
	for _, c := range res.Content {
		if c.Type == "text" && c.Text != "" {
			texts = append(texts, c.Text)
		}
	}
	out := &MCPCallResult{IsError: res.IsError, Text: strings.Join(texts, "\n")}

	// 优先尝试把文本解析为 JSON；失败则用 structuredContent
	if out.Text != "" {
		var v interface{}
		if json.Unmarshal([]byte(out.Text), &v) == nil {
			out.Data = v
		}
	}
	if out.Data == nil && len(res.StructuredContent) > 0 {
		var v interface{}
		if json.Unmarshal(res.StructuredContent, &v) == nil {
			out.Data = v
		}
	}
	return out, nil
}
