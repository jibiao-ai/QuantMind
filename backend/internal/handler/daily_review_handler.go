package handler

import (
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"quantmind/pkg/response"

	"github.com/gin-gonic/gin"
)

// ==================== 每日盘后复盘 API ====================
//   GET  /api/daily-review/list            按日期倒序分页（start,end,page,page_size）
//   GET  /api/daily-review/detail?date=    某日复盘全文
//   GET  /api/daily-review/export?date=    导出 Markdown
//   POST /api/daily-review/generate        立即生成/重算（管理员；body {date} 缺省为最近一个交易日）

// GetDailyReviewList GET /api/daily-review/list
func (h *Handler) GetDailyReviewList(c *gin.Context) {
	db := dailyReviewEnv.db()
	if db == nil {
		response.Error(c, http.StatusServiceUnavailable, "数据库未就绪")
		return
	}
	q := db.Model(&DailyReviewReport{})
	for _, p := range []struct{ key, op string }{{"start", ">="}, {"end", "<="}} {
		if v := strings.TrimSpace(c.Query(p.key)); v != "" {
			_, day, err := drNormDate(v)
			if err != nil {
				response.BadRequest(c, err.Error())
				return
			}
			q = q.Where("trade_date "+p.op+" ?", day)
		}
	}
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("page_size", "30"))
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 200 {
		size = 30
	}
	var total int64
	q.Count(&total)
	var items []DailyReviewReport
	if err := q.Order("trade_date DESC").Offset((page - 1) * size).Limit(size).Find(&items).Error; err != nil {
		response.Error(c, http.StatusInternalServerError, "查询失败: "+err.Error())
		return
	}
	if items == nil {
		items = []DailyReviewReport{}
	}
	response.Success(c, gin.H{"items": items, "total": total, "page": page, "page_size": size})
}

func drLoad(c *gin.Context) *DailyReviewDetail {
	_, day, err := drNormDate(c.Query("date"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return nil
	}
	db := dailyReviewEnv.db()
	if db == nil {
		response.Error(c, http.StatusServiceUnavailable, "数据库未就绪")
		return nil
	}
	var rep DailyReviewReport
	if err := db.Where("trade_date = ?", day).First(&rep).Error; err != nil {
		response.Error(c, http.StatusNotFound, "该日暂无复盘")
		return nil
	}
	return rep.decodeDetail()
}

// GetDailyReviewDetail GET /api/daily-review/detail?date=YYYY-MM-DD
func (h *Handler) GetDailyReviewDetail(c *gin.Context) {
	if d := drLoad(c); d != nil {
		response.Success(c, d)
	}
}

// ExportDailyReviewMarkdown GET /api/daily-review/export?date=YYYY-MM-DD
func (h *Handler) ExportDailyReviewMarkdown(c *gin.Context) {
	d := drLoad(c)
	if d == nil {
		return
	}
	name := fmt.Sprintf("盘后复盘_%s.md", d.TradeDate)
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=\"daily_review_%s.md\"; filename*=UTF-8''%s",
		strings.ReplaceAll(d.TradeDate, "-", ""), url.PathEscape(name)))
	c.Data(http.StatusOK, "text/markdown; charset=utf-8", []byte(BuildDailyReviewMarkdown(d)))
}

// RunDailyReviewAPI POST /api/daily-review/generate（管理员）
func (h *Handler) RunDailyReviewAPI(c *gin.Context) {
	var body struct {
		Date string `json:"date"`
	}
	_ = c.ShouldBindJSON(&body)
	date := strings.TrimSpace(body.Date)
	if date == "" {
		date = strings.TrimSpace(c.Query("date"))
	}
	if date == "" {
		date = currentTradeDayStr()
	}
	td, _, err := drNormDate(date)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	t, _ := time.ParseInLocation("20060102", td, cstLoc)
	if t.After(time.Now().In(cstLoc)) {
		response.BadRequest(c, "不能生成未来日期的复盘")
		return
	}
	if !isTradingDay(t) {
		response.BadRequest(c, "该日不是交易日")
		return
	}
	d, err := GenerateDailyReview(td)
	if err != nil {
		response.Error(c, http.StatusInternalServerError, err.Error())
		return
	}
	response.Success(c, d)
}

// ---------- Markdown ----------

const drUnknown = "未知"

func drMdNum(v *int) string {
	if v == nil {
		return drUnknown
	}
	return strconv.Itoa(*v)
}

func drMdPct(v *float64, signed bool) string {
	if v == nil {
		return drUnknown
	}
	if signed {
		return fmt.Sprintf("%+.2f%%", *v)
	}
	return fmt.Sprintf("%.1f%%", *v)
}

func drMdEsc(s string) string {
	s = strings.ReplaceAll(s, "|", "\\|")
	s = strings.ReplaceAll(s, "\n", " ")
	return strings.TrimSpace(s)
}

// BuildDailyReviewMarkdown 复盘全文转 Markdown；没有数据的板块写「未知」
func BuildDailyReviewMarkdown(d *DailyReviewDetail) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s 盘后复盘\n\n", d.TradeDate)

	b.WriteString("## 情绪温度\n\n")
	if d.Score != nil {
		fmt.Fprintf(&b, "**%.1f** · %s\n\n", *d.Score, d.ScoreLabel)
	} else {
		b.WriteString(drUnknown + "\n\n")
	}
	b.WriteString("| 上涨 | 下跌 | 平盘 | 成交额（亿元） |\n|---:|---:|---:|---:|\n")
	if br := d.Breadth; br != nil {
		amt := drUnknown
		if br.AmountYi != nil {
			amt = fmt.Sprintf("%.0f", *br.AmountYi)
		}
		fmt.Fprintf(&b, "| %s | %s | %s | %s |\n\n", drMdNum(br.UpCount), drMdNum(br.DownCount), drMdNum(br.FlatCount), amt)
	} else {
		fmt.Fprintf(&b, "| %s | %s | %s | %s |\n\n", drUnknown, drUnknown, drUnknown, drUnknown)
	}

	b.WriteString("## 指数\n\n")
	if len(d.Indices) > 0 {
		b.WriteString("| 指数 | 收盘 | 涨跌幅 |\n|---|---:|---:|\n")
		for _, ix := range d.Indices {
			cl := drUnknown
			if ix.Close != nil {
				cl = fmt.Sprintf("%.2f", *ix.Close)
			}
			fmt.Fprintf(&b, "| %s | %s | %s |\n", ix.Name, cl, drMdPct(ix.ChangePct, true))
		}
		b.WriteString("\n")
	} else {
		b.WriteString(drUnknown + "\n\n")
	}

	b.WriteString("## 涨停与炸板\n\n")
	if l := d.Limits; l != nil {
		b.WriteString("| 涨停 | 跌停 | 炸板 | 炸板率 | 最高连板 |\n|---:|---:|---:|---:|---:|\n")
		fmt.Fprintf(&b, "| %d | %d | %d | %s | %d |\n\n", l.LimitUp, l.LimitDown, l.Broken, drMdPct(l.BrokenRate, false), l.HighestBoard)
		if len(l.TopTags) > 0 {
			parts := []string{}
			for _, t := range l.TopTags {
				parts = append(parts, fmt.Sprintf("%s %d", drMdEsc(t.Name), t.Count))
			}
			b.WriteString("题材：" + strings.Join(parts, " · ") + "\n\n")
		}
		if len(l.Ladder) > 0 {
			b.WriteString("| 连板 | 个股 |\n|---:|---|\n")
			for _, lv := range l.Ladder {
				names := []string{}
				for _, s := range lv.Stocks {
					names = append(names, fmt.Sprintf("%s(%s)", drMdEsc(s.Name), s.Code))
				}
				fmt.Fprintf(&b, "| %d | %s |\n", lv.Level, strings.Join(names, "、"))
			}
			b.WriteString("\n")
		}
		if len(l.BrokenList) > 0 {
			names := []string{}
			for _, s := range l.BrokenList {
				names = append(names, fmt.Sprintf("%s(%s)", drMdEsc(s.Name), s.Code))
			}
			b.WriteString("炸板：" + strings.Join(names, "、") + "\n\n")
		}
	} else {
		b.WriteString(drUnknown + "\n\n")
	}

	b.WriteString("## 龙虎榜\n\n")
	if dr := d.Dragon; dr != nil {
		fmt.Fprintf(&b, "| 上榜 | 净买入合计（亿元） | 机构净买入（亿元） |\n|---:|---:|---:|\n| %d | %s | %s |\n\n", dr.StockCount, drYi(dr.NetAmount), drYiPtr(dr.InstNetBuy))
		writeStocks := func(title string, list []DailyReviewDragonStock) {
			if len(list) == 0 {
				return
			}
			fmt.Fprintf(&b, "**%s**\n\n| 个股 | 涨跌幅 | 净额（亿元） | 上榜原因 |\n|---|---:|---:|---|\n", title)
			for _, s := range list {
				fmt.Fprintf(&b, "| %s(%s) | %+.2f%% | %s | %s |\n", drMdEsc(s.Name), s.Code, s.PctChange, drYi(s.NetAmount), drMdEsc(s.Reason))
			}
			b.WriteString("\n")
		}
		writeStocks("净买入", dr.TopBuy)
		writeStocks("净卖出", dr.TopSell)
		if len(dr.HotMoneyTop) > 0 {
			b.WriteString("**游资**\n\n| 游资 | 净买入（亿元） | 个股数 |\n|---|---:|---:|\n")
			for _, s := range dr.HotMoneyTop {
				fmt.Fprintf(&b, "| %s | %s | %d |\n", drMdEsc(s.Name), drYi(s.NetBuy), s.Stocks)
			}
			b.WriteString("\n")
		}
	} else {
		b.WriteString(drUnknown + "\n\n")
	}

	b.WriteString("## 策略信号\n\n")
	if s := d.Signals; s != nil {
		b.WriteString("| 新信号 | T+1 结算 | 命中 | 命中率 |\n|---:|---:|---:|---:|\n")
		fmt.Fprintf(&b, "| %d | %d | %d | %s |\n\n", s.NewSignals, s.Settled, s.Hits, drMdPct(s.HitRate, false))
		if len(s.Strategies) > 0 {
			b.WriteString("| 策略 | 新信号 | T+1 结算 | 命中率 | T+1 平均收益 |\n|---|---:|---:|---:|---:|\n")
			for _, st := range s.Strategies {
				fmt.Fprintf(&b, "| %s | %d | %d | %s | %s |\n", drMdEsc(st.StrategyName), st.NewSignals, st.Settled, drMdPct(st.HitRate, false), drMdPct(st.AvgRet, true))
			}
			b.WriteString("\n")
		}
	} else {
		b.WriteString(drUnknown + "\n\n")
	}

	b.WriteString("## AI 结论\n\n")
	if d.AI != nil && d.AI.Text != "" {
		b.WriteString(d.AI.Text + "\n\n")
	} else {
		b.WriteString(drUnknown + "\n\n")
	}

	if len(d.Sources) > 0 {
		b.WriteString("---\n\n")
		for _, sec := range drSectionOrder {
			if src, ok := d.Sources[sec]; ok && src != "" {
				fmt.Fprintf(&b, "- %s：%s\n", sec, src)
			}
		}
		if !d.GeneratedAt.IsZero() {
			fmt.Fprintf(&b, "- 生成：%s\n", d.GeneratedAt.In(cstLoc).Format("2006-01-02 15:04"))
		}
	}
	return b.String()
}
