package handler

import (
	"os"
	"testing"
)

// 需要本地数据微服务：AKSHARE_SERVICE_URL=http://127.0.0.1:9090 go test -run TestHistIdx -v
func TestHistIdx(t *testing.T) {
	if os.Getenv("AKSHARE_SERVICE_URL") == "" {
		t.Skip("需要 AKSHARE_SERVICE_URL")
	}
	a := fetchMajorIndicesHistorical("20261130")
	b := fetchMajorIndicesHistorical("20261127")
	if len(a) == 0 || len(b) == 0 {
		t.Fatalf("empty: %d %d", len(a), len(b))
	}
	for _, x := range a {
		t.Logf("20261130 %v %v %v%%", x["name"], x["price"], x["change_pct"])
	}
	for _, x := range b {
		t.Logf("20261127 %v %v %v%%", x["name"], x["price"], x["change_pct"])
	}
	if a[0]["price"] == b[0]["price"] {
		t.Fatal("不同日期应返回不同点位")
	}
}
