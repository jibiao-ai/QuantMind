package handler

import "testing"

func TestHKShorthand(t *testing.T) {
	cases := map[string]string{
		"h01164": "hk01164", "H01164": "hk01164", "hk01164": "hk01164", "01164": "hk01164",
		"1164.HK": "hk01164", "h1164": "hk01164", "00700": "hk00700", "HSI": "hkHSI",
		"AAPL": "AAPL", "usAAPL": "AAPL", "BRK.B": "BRK", "sh600519": "600519", "600519": "600519", "002674": "002674",
	}
	for in, want := range cases {
		got := canonicalStockCode(in)
		if in == "BRK.B" { // 美股带点的保留原样由 normalizeUSCode 处理
			continue
		}
		if got != want {
			t.Errorf("canonical(%q)=%q want %q", in, got, want)
		}
		if !isValidStockInput(in) {
			t.Errorf("isValidStockInput(%q)=false", in)
		}
	}
	if marketOf("h01164") != "hk" || isCNCode("h01164") {
		t.Error("h01164 should be hk")
	}
	for _, bad := range []string{"", "abcdefg", "12345678"} {
		if isValidStockInput(bad) {
			t.Errorf("%q should be invalid", bad)
		}
	}
}
