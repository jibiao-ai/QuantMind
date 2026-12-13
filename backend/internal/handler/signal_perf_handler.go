package handler

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"quantmind/pkg/response"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ==================== 策略表现 API ====================
//   GET  /api/signal-perf/summary   按策略汇总胜率/平均收益/信号数（start,end,source,strategy）
//   GET  /api/signal-perf/signals   信号明细分页（start,end,source,strategy,code,status,page,page_size）
//   GET  /api/signal-perf/export    导出 CSV（同 signals 筛选，最多 20000 行）
//   POST /api/signal-perf/backfill  手动触发回填（管理员）

type signalPerfFilter struct {
	Start, End, Source, Strategy, Code, Status string
}

func parseSignalPerfFilter(c *gin.Context) (signalPerfFilter, error) {
	f := signalPerfFilter{
		Start:    strings.TrimSpace(c.Query("start")),
		End:      strings.TrimSpace(c.Query("end")),
		Source:   strings.TrimSpace(c.Query("source")),
		Strategy: strings.TrimSpace(c.Query("strategy")),
		Code:     strings.TrimSpace(c.Query("code")),
		Status:   strings.TrimSpace(c.Query("status")),
	}
	for _, d := range []string{f.Start, f.End} {
		if d == "" {
			continue
		}
		if _, err := time.Parse("2006-01-02", d); err != nil {
			return f, fmt.Errorf("日期格式应为 YYYY-MM-DD: %s", d)
		}
	}
	if f.Start != "" && f.End != "" && f.Start > f.End {
		return f, fmt.Errorf("开始日期不能晚于结束日期")
	}
	if f.Code != "" {
		f.Code = canonicalStockCode(f.Code)
	}
	return f, nil
}

func (f signalPerfFilter) apply(q *gorm.DB) *gorm.DB {
	if f.Start != "" {
		q = q.Where("trade_date >= ?", f.Start)
	}
	if f.End != "" {
		q = q.Where("trade_date <= ?", f.End)
	}
	if f.Source != "" {
		q = q.Where("source = ?", f.Source)
	}
	if f.Strategy != "" {
		q = q.Where("strategy_key = ?", f.Strategy)
	}
	if f.Code != "" {
		q = q.Where("code = ?", f.Code)
	}
	if f.Status != "" {
		q = q.Where("status = ?", f.Status)
	}
	return q
}

func signalPerfReady(c *gin.Context) *gorm.DB {
	db := signalPerfDB()
	if db == nil {
		response.Error(c, http.StatusServiceUnavailable, "数据库未就绪")
		return nil
	}
	return db
}

// GetSignalPerfSummary GET /api/signal-perf/summary
func (h *Handler) GetSignalPerfSummary(c *gin.Context) {
	f, err := parseSignalPerfFilter(c)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	db := signalPerfReady(c)
	if db == nil {
		return
	}
	var recs []SignalPerfRecord
	if err := f.apply(db.Model(&SignalPerfRecord{})).
		Select("source, strategy_key, strategy_name, direction, trade_date, status, ret1, ret3, ret5, max_drawdown").
		Find(&recs).Error; err != nil {
		response.Error(c, http.StatusInternalServerError, "查询失败: "+err.Error())
		return
	}
	stats := spAggregate(recs)
	pending := 0
	for _, r := range recs {
		if r.Status == SignalPerfStatusPending || r.Status == SignalPerfStatusPartial {
			pending++
		}
	}
	response.Success(c, gin.H{
		"strategies":    stats,
		"total_signals": len(recs),
		"pending":       pending,
		"start":         f.Start,
		"end":           f.End,
		"note":          "收益按触发价至 T+N 收盘价计算（不复权），卖出信号方向取反；未回填或取不到行情的指标为 null，显示「未知」。",
	})
}

// GetSignalPerfSignals GET /api/signal-perf/signals
func (h *Handler) GetSignalPerfSignals(c *gin.Context) {
	f, err := parseSignalPerfFilter(c)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	db := signalPerfReady(c)
	if db == nil {
		return
	}
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("page_size", "50"))
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 200 {
		size = 50
	}
	var total int64
	f.apply(db.Model(&SignalPerfRecord{})).Count(&total)
	var items []SignalPerfRecord
	if err := f.apply(db.Model(&SignalPerfRecord{})).Order("trade_date DESC, id DESC").
		Offset((page - 1) * size).Limit(size).Find(&items).Error; err != nil {
		response.Error(c, http.StatusInternalServerError, "查询失败: "+err.Error())
		return
	}
	response.Success(c, gin.H{"items": items, "total": total, "page": page, "page_size": size})
}

const signalPerfExportMax = 20000

func spCSVNum(v *float64) string {
	if v == nil {
		return "未知"
	}
	return strconv.FormatFloat(*v, 'f', -1, 64)
}

var spStatusLabel = map[string]string{
	SignalPerfStatusPending: "待回填", SignalPerfStatusPartial: "部分回填",
	SignalPerfStatusDone: "已完成", SignalPerfStatusUnknown: "未知",
}

// buildSignalPerfCSV 生成带 BOM 的 UTF-8 CSV（Excel 直接打开不乱码）
func buildSignalPerfCSV(items []SignalPerfRecord) []byte {
	var buf bytes.Buffer
	buf.WriteString("\xEF\xBB\xBF")
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{"信号日期", "策略", "来源", "股票代码", "股票名称", "方向", "评分", "触发价", "理由",
		"T+1日期", "T+1收盘", "T+1收益%", "T+3日期", "T+3收盘", "T+3收益%", "T+5日期", "T+5收盘", "T+5收益%",
		"最大回撤%", "状态", "行情来源"})
	for _, r := range items {
		dir := "买入"
		if r.Direction == "sell" {
			dir = "卖出"
		}
		_ = w.Write([]string{r.TradeDate, r.StrategyName, r.Source, r.Code, r.Name, dir,
			strconv.FormatFloat(r.Score, 'f', -1, 64), strconv.FormatFloat(r.TriggerPrice, 'f', -1, 64),
			spCSVSafe(r.Reason),
			r.Date1, spCSVNum(r.Close1), spCSVNum(r.Ret1), r.Date3, spCSVNum(r.Close3), spCSVNum(r.Ret3),
			r.Date5, spCSVNum(r.Close5), spCSVNum(r.Ret5), spCSVNum(r.MaxDrawdown),
			spStatusLabel[r.Status], r.DataSource})
	}
	w.Flush()
	return buf.Bytes()
}

// spCSVSafe 防 CSV 公式注入（以 = + - @ 开头的文本前加单引号）
func spCSVSafe(s string) string {
	s = strings.ReplaceAll(s, "\r", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	if s != "" && strings.ContainsRune("=+-@\t", rune(s[0])) {
		return "'" + s
	}
	return s
}

// ExportSignalPerfCSV GET /api/signal-perf/export
func (h *Handler) ExportSignalPerfCSV(c *gin.Context) {
	f, err := parseSignalPerfFilter(c)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	db := signalPerfReady(c)
	if db == nil {
		return
	}
	var items []SignalPerfRecord
	if err := f.apply(db.Model(&SignalPerfRecord{})).Order("trade_date DESC, id DESC").
		Limit(signalPerfExportMax).Find(&items).Error; err != nil {
		response.Error(c, http.StatusInternalServerError, "查询失败: "+err.Error())
		return
	}
	name := fmt.Sprintf("signal_perf_%s.csv", time.Now().In(cstLoc).Format("20060102_150405"))
	c.Header("Content-Disposition", "attachment; filename="+name)
	c.Data(http.StatusOK, "text/csv; charset=utf-8", buildSignalPerfCSV(items))
}

// RunSignalPerfBackfillAPI POST /api/signal-perf/backfill（管理员）
func (h *Handler) RunSignalPerfBackfillAPI(c *gin.Context) {
	db := signalPerfReady(c)
	if db == nil {
		return
	}
	go RunSignalPerfBackfill(db, 1000)
	response.Success(c, gin.H{"message": "回填任务已提交，稍后刷新查看"})
}
