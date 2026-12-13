package handler

// qa_testutil_test.go — 2.8.0 测试公共件（只在 go test 时编译，不进生产二进制）。
// 用内存 SQLite 替换 repository.DB，构造带登录上下文的 gin 请求，供各功能单测复用。

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"quantmind/internal/model"
	"quantmind/internal/repository"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var qaDBSeq int64

// qaSetupDB 为当前测试建一个独立的内存库并迁移给定模型；测试结束后恢复原 repository.DB。
func qaSetupDB(t *testing.T, models ...interface{}) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)
	name := fmt.Sprintf("file:qa_%d?mode=memory&cache=shared", atomic.AddInt64(&qaDBSeq, 1))
	db, err := gorm.Open(sqlite.Open(name), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, _ := db.DB()
	sqlDB.SetMaxOpenConns(1)
	base := []interface{}{&model.User{}, &model.WatchlistItem{}, &model.AuditLog{}, &model.SystemConfig{}}
	if err := db.AutoMigrate(append(base, models...)...); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	old := repository.DB
	repository.DB = db
	t.Cleanup(func() {
		repository.DB = old
		sqlDB.Close()
	})
	return db
}

// qaUser 写入一个测试用户并返回其 ID。
func qaUser(t *testing.T, username, role string) uint {
	t.Helper()
	u := model.User{Username: username, Password: "x", Role: role, IsActive: true}
	if err := repository.DB.Create(&u).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	return u.ID
}

// qaRouter 返回一个模拟 AuthMiddleware 已通过的路由（注入 user_id / username / role）。
func qaRouter(userID uint, role string) *gin.Engine {
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("user_id", userID)
		c.Set("username", fmt.Sprintf("u%d", userID))
		c.Set("role", role)
		c.Next()
	})
	return r
}

type qaResp struct {
	Status int
	Code   int             `json:"code"`
	Msg    string          `json:"message"`
	Data   json.RawMessage `json:"data"`
	Raw    []byte
	Header http.Header
}

// qaDo 发起请求；body 为 nil 时不带请求体，否则按 JSON 编码。
func qaDo(t *testing.T, r http.Handler, method, path string, body interface{}) qaResp {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, rd)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	out := qaResp{Status: w.Code, Raw: w.Body.Bytes(), Header: w.Header()}
	_ = json.Unmarshal(out.Raw, &out)
	return out
}

// qaJSON 把 data 解到 v。
func qaJSON(t *testing.T, raw json.RawMessage, v interface{}) {
	t.Helper()
	if err := json.Unmarshal(raw, v); err != nil {
		t.Fatalf("decode %s: %v", string(raw), err)
	}
}

func TestQAHarnessSmoke(t *testing.T) {
	qaSetupDB(t)
	uid := qaUser(t, "qa_alice", "user")
	r := qaRouter(uid, "user")
	h := New()
	r.GET("/api/watchlist", h.GetWatchlist)
	repository.DB.Create(&model.WatchlistItem{UserID: uid, Code: "600519", Name: "贵州茅台"})
	repository.DB.Create(&model.WatchlistItem{UserID: uid + 99, Code: "000001", Name: "平安银行"})
	res := qaDo(t, r, "GET", "/api/watchlist", nil)
	if res.Status != 200 || res.Code != 0 {
		t.Fatalf("status=%d code=%d", res.Status, res.Code)
	}
	var items []model.WatchlistItem
	qaJSON(t, res.Data, &items)
	if len(items) != 1 || items[0].Code != "600519" {
		t.Fatalf("应只返回本人自选股，got %+v", items)
	}
}
