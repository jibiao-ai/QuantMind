"""
QuantMind Unified Data Service (v5.0)
======================================
v5.0 重构（针对境外/香港服务器东财 push2 被封、mootdx 选服阻塞的问题）：

  * 多线程 HTTP 服务（ThreadingHTTPServer）：任何一个慢请求都不会再拖死整个服务
  * 去掉 mootdx / akshare 依赖（mootdx 的“选择最快服务器”会阻塞，akshare 的
    东财函数在境外机房几乎全部 502）
  * 行情/K线/分时/全市场快照/指数  → 腾讯财经 (qt.gtimg.cn / ifzq.gtimg.cn)
  * 行业/概念板块热度            → 新浪财经板块接口
  * 涨停/跌停/炸板/连板天梯       → 东财 push2ex 涨停池（境外可用）
  * 交易日历                     → 腾讯上证指数日K（含节假日，不再只按周末判断）
  * 龙虎榜/解禁/两融/大宗/股东户数/分红/研报/新闻/公告 → 东财 datacenter/reportapi、巨潮 等（保留）
  * 东财 push2/push2his：带熔断（连续失败后一段时间内直接跳过，避免每次白等超时）

响应契约不变：{"code": 0, "data": ...}
"""
import json
import re
import time
import random
import traceback
import threading
from datetime import datetime, timedelta
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, urlencode
import urllib.request
import urllib.parse
import sys
import os

try:
    import requests as req_lib
    REQUESTS_AVAILABLE = True
except ImportError:  # pragma: no cover
    req_lib = None
    REQUESTS_AVAILABLE = False
    print("[DataService] WARNING: requests not installed, using urllib")

# ===================== Constants =====================
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
VERSION = "5.1"
TX_HEADERS = {'User-Agent': UA, 'Referer': 'http://finance.qq.com'}
SINA_HEADERS = {'User-Agent': UA, 'Referer': 'https://finance.sina.com.cn'}
EM_HEADERS = {'User-Agent': UA, 'Referer': 'https://quote.eastmoney.com/'}
PUSH2EX_UT = '7eea3edcaed734bea9cbfc24409ed989'

# ===================== Cache System =====================
_cache = {}
CACHE_TTL = {
    'realtime': 20,      # 实时行情 20秒
    'kline': 300,        # K线 5分钟
    'news': 600,
    'research': 1800,
    'f10': 3600,
    'announce': 1800,
    'fund_flow': 60,
    'northbound': 60,
    'datacenter': 300,
    'calendar': 600,
    'kline_min': 60,
    'default': 120,
}


def cache_get(key, category='default'):
    item = _cache.get(key)
    if item:
        data, ts = item
        if time.time() - ts < CACHE_TTL.get(category, CACHE_TTL['default']):
            return data
    return None


def cache_get_stale(key, max_age=6 * 3600):
    """忽略 TTL 取旧数据（上游挂掉时兜底）"""
    item = _cache.get(key)
    if item and time.time() - item[1] < max_age:
        return item[0]
    return None


def cache_set(key, data):
    _cache[key] = (data, time.time())


# ===================== HTTP helpers =====================

def http_get(url, headers=None, timeout=8, params=None):
    """通用 GET，返回 bytes。统一超时，失败抛异常。"""
    if params:
        url = f"{url}{'&' if '?' in url else '?'}{urlencode(params)}"
    if REQUESTS_AVAILABLE:
        r = req_lib.get(url, headers=headers or {'User-Agent': UA}, timeout=timeout)
        if r.status_code >= 400:
            raise RuntimeError(f"HTTP {r.status_code} {url[:80]}")
        return r.content
    req = urllib.request.Request(url, headers=headers or {'User-Agent': UA})
    return urllib.request.urlopen(req, timeout=timeout).read()


def http_json(url, headers=None, timeout=8, params=None):
    return json.loads(http_get(url, headers, timeout, params).decode('utf-8'))


# ===================== 东财防封 + 熔断 em_get() =====================
# 东财系接口有风控；并且香港/海外机房的 push2/push2his 长期 502。
#   1. 全局最小间隔（只在“预约时间片”时加锁，不再把整个请求串行化）
#   2. 按 host 熔断：连续失败 3 次 -> 60 秒内直接失败，不再白等超时

_em_lock = threading.Lock()
_em_next_slot = [0.0]
EM_MIN_INTERVAL = float(os.environ.get('EM_MIN_INTERVAL', '0.3'))

_breaker = {}  # host -> [fail_count, open_until]
_breaker_lock = threading.Lock()
BREAKER_THRESHOLD = 3
BREAKER_OPEN_SECONDS = 60


def _breaker_check(host):
    with _breaker_lock:
        st = _breaker.get(host)
        if st and st[1] > time.time():
            raise RuntimeError(f"circuit open for {host}")


def _breaker_report(host, ok):
    with _breaker_lock:
        st = _breaker.setdefault(host, [0, 0.0])
        if ok:
            st[0] = 0
            st[1] = 0.0
        else:
            st[0] += 1
            if st[0] >= BREAKER_THRESHOLD:
                st[1] = time.time() + BREAKER_OPEN_SECONDS
                st[0] = 0


class _FakeResp:
    def __init__(self, data, status):
        self.content = data
        self.status_code = status
        self.text = data.decode('utf-8', 'ignore')

    def json(self):
        return json.loads(self.content)


def em_get(url, params=None, headers=None, timeout=8, **kwargs):
    """东财统一请求入口：节流 + 熔断 + 默认 UA/Referer。"""
    host = urlparse(url).netloc
    _breaker_check(host)

    with _em_lock:
        now = time.time()
        slot = max(now, _em_next_slot[0])
        _em_next_slot[0] = slot + EM_MIN_INTERVAL
    wait = slot - time.time()
    if wait > 0:
        time.sleep(wait + random.uniform(0, 0.1))

    hdrs = {'User-Agent': UA, 'Accept': 'application/json, text/plain, */*',
            'Referer': 'https://data.eastmoney.com/'}
    hdrs.update(headers or {})
    try:
        if REQUESTS_AVAILABLE:
            resp = req_lib.get(url, params=params, headers=hdrs, timeout=timeout, **kwargs)
        else:
            full = url + (('?' + urlencode(params)) if params else '')
            r = urllib.request.urlopen(urllib.request.Request(full, headers=hdrs), timeout=timeout)
            resp = _FakeResp(r.read(), r.status)
        _breaker_report(host, resp.status_code < 500)
        return resp
    except Exception:
        _breaker_report(host, False)
        raise



# ===================== Helper: 市场识别 / 代码规范（A股 + 港股 + 美股）=====================

_HK_INDEX_NAMES = {'HSI', 'HSCEI', 'HSTECH', 'HSCCI'}


def market_of(code):
    """识别代码所属市场：cn / hk / us。
    港股：5位数字、hk前缀(hk00700)、.HK后缀(0700.HK)、恒生指数(HSI/hkHSI)
    美股：us前缀(usAAPL)、.US后缀、纯字母代码(AAPL / BRK.B / AAPL.OQ)"""
    c = (code or '').strip()
    cl = c.lower()
    if not cl:
        return 'cn'
    if cl.startswith('hk') or cl.endswith('.hk'):
        return 'hk'
    if c.upper() in _HK_INDEX_NAMES:
        return 'hk'
    if len(cl) >= 2 and cl[0] == 'h' and cl[1:].isdigit() and len(cl) <= 6:
        return 'hk'  # h01164 港股简写
    d = cl.replace('.', '')
    if d.isdigit() and len(d) == 5:
        return 'hk'
    if cl.startswith('us') and len(cl) > 2 and not cl[2:].isdigit():
        return 'us'
    if cl.endswith('.us'):
        return 'us'
    base = c.split('.')[0]
    if base.isalpha() and 1 <= len(base) <= 5 and cl[:2] not in ('sh', 'sz', 'bj'):
        return 'us'
    return 'cn'


def hk_code(code):
    """→ 5位港股代码（00700）或指数名（HSI）"""
    c = (code or '').strip().upper()
    if c.startswith('HK'):
        c = c[2:]
    if c.endswith('.HK'):
        c = c[:-3]
    if len(c) >= 2 and c[0] == 'H' and c[1:].isdigit():
        c = c[1:]  # h01164 简写
    return c.zfill(5) if c.isdigit() else c


def us_code(code):
    c = (code or '').strip()
    if c.lower().startswith('us'):
        c = c[2:]
    if c.lower().endswith('.us'):
        c = c[:-3]
    return c.upper()


def get_prefix(code):
    """6位代码 → 市场前缀 sh/sz/bj"""
    code = code.strip()
    if code.startswith('920') or code.startswith(('4', '8')):
        return "bj"
    if code.startswith(("6", "9", "5")):
        return "sh"
    return "sz"


def get_market_id(code):
    """6位代码 → 东财 secid 前缀 (0=深圳/北京, 1=上海)"""
    return "1" if get_prefix(code) == "sh" else "0"


def normalize_code(code):
    """归一化股票代码：A股 → 6位纯数字；港股 → 5位；美股 → 大写代码"""
    mk = market_of(code)
    if mk == 'hk':
        return hk_code(code)
    if mk == 'us':
        return us_code(code)
    code = code.strip().upper()
    for prefix in ['SH', 'SZ', 'BJ']:
        if code.startswith(prefix):
            code = code[2:]
            break
    if '.' in code:
        code = code.split('.')[0]
    return code


def tc_symbol(code, is_index=False):
    """转腾讯代码：sh600519 / hk00700 / usAAPL。已带 sh/sz/bj 前缀的原样保留（便于传指数 sh000001）"""
    c = code.strip()
    mk = market_of(c)
    if mk == 'hk':
        return 'hk' + hk_code(c)
    if mk == 'us':
        return 'us' + us_code(c)
    c = c.lower()
    if len(c) == 8 and c[:2] in ('sh', 'sz', 'bj') and c[2:].isdigit():
        return c
    c = normalize_code(c)
    if is_index:
        return ('sz' if c.startswith('399') else 'sh') + c
    return f"{get_prefix(c)}{c}"


def secucode_of(code):
    """东财 SECUCODE：600519.SH / 00700.HK"""
    if market_of(code) == 'hk':
        return f"{hk_code(code)}.HK"
    c = normalize_code(code)
    return f"{c}.{get_prefix(c).upper()}"


def _num(parts, i, default=0.0):
    try:
        v = parts[i]
        return float(v) if v not in ('', None) else default
    except (ValueError, IndexError):
        return default


def _f(v, default=0.0):
    try:
        if v in (None, '', '-', '--'):
            return default
        return float(v)
    except (ValueError, TypeError):
        return default


# ===================== 多源兜底框架 =====================
# 每类数据都登记一个“源链”：依次尝试，第一个返回有效数据的源胜出；
# 全部失败 → 返回过期缓存（stale）。源连续失败 3 次 → 暂时跳过 30 秒（全部都被跳过时仍会尝试）。

_src_stats = {}
_src_skip = {}
_src_fail = {}
_src_lock = threading.Lock()
SRC_FAIL_THRESHOLD = 3
SRC_SKIP_SECONDS = 30


def _src_mark(name, ok, err=''):
    with _src_lock:
        st = _src_stats.setdefault(name, {'ok': 0, 'fail': 0, 'last_err': '', 'last_ok': 0})
        if ok:
            st['ok'] += 1
            st['last_ok'] = int(time.time())
            _src_fail[name] = 0
            _src_skip.pop(name, None)
        else:
            st['fail'] += 1
            st['last_err'] = str(err)[:120]
            _src_fail[name] = _src_fail.get(name, 0) + 1
            if _src_fail[name] >= SRC_FAIL_THRESHOLD:
                _src_skip[name] = time.time() + SRC_SKIP_SECONDS
                _src_fail[name] = 0


def run_sources(key, category, sources, validate=None, stale_age=12 * 3600):
    """sources: [(name, callable)]；返回 (data, source_name)。命中缓存时 source 为首次获取时的来源。"""
    cached = cache_get(key, category)
    if cached is not None:
        return cached
    validate = validate or (lambda r: bool(r))
    now = time.time()
    active = [s for s in sources if _src_skip.get(s[0], 0) <= now]
    skipped = [s for s in sources if _src_skip.get(s[0], 0) > now]
    for name, fn in active + skipped:
        try:
            r = fn()
            if validate(r):
                _src_mark(name, True)
                cache_set(key, (r, name))
                return (r, name)
            _src_mark(name, False, 'empty')
        except Exception as e:
            _src_mark(name, False, e)
    stale = cache_get_stale(key, stale_age)
    if stale is not None:
        return (stale[0], stale[1] + '(stale)')
    return (None, 'none')


def _strip_tags(s):
    return re.sub(r'<[^>]+>', '', s or '').strip()


def _jsonp(text):
    """去掉 JSONP 包装，返回 JSON 对象"""
    i = text.find('(')
    j = text.rfind(')')
    if i >= 0 and j > i:
        return json.loads(text[i + 1:j])
    return json.loads(text)


def _json_array(text):
    i = text.find('[')
    j = text.rfind(']')
    return json.loads(text[i:j + 1])


# ===================== Layer 1: 腾讯行情（A股/港股/美股）=====================

def _tx_sym_from_line(line):
    m = re.match(r'\s*v_([^=]+)="', line)
    return m.group(1) if m else ''


def _parse_tencent_cn(parts):
    """A股/指数。字段索引已用真实数据校准：
    44=流通市值(亿) 45=总市值(亿) 43=振幅% 46=PB 47/48=涨跌停价 49=量比"""
    if len(parts) < 50:
        return None
    price = _num(parts, 3)
    if price <= 0:
        return None
    pre_close = _num(parts, 4)
    stock = {
        'code': parts[2], 'name': parts[1], 'price': price, 'pre_close': pre_close,
        'open': _num(parts, 5),
        'volume': int(_num(parts, 6)),          # 手
        'buy_volume': int(_num(parts, 7)), 'sell_volume': int(_num(parts, 8)),
        'bid1_price': _num(parts, 9), 'bid1_vol': int(_num(parts, 10)),
        'ask1_price': _num(parts, 19), 'ask1_vol': int(_num(parts, 20)),
        'time': parts[30] if len(parts) > 30 else '',
        'change_amt': _num(parts, 31), 'change_pct': _num(parts, 32),
        'high': _num(parts, 33), 'low': _num(parts, 34),
        'amount': _num(parts, 37),              # 万元
        'turnover_rate': _num(parts, 38), 'pe_ttm': _num(parts, 39),
        'amplitude_pct': _num(parts, 43),
        'float_mcap_yi': _num(parts, 44), 'mcap_yi': _num(parts, 45),
        'pb': _num(parts, 46), 'limit_up': _num(parts, 47), 'limit_down': _num(parts, 48),
        'volume_ratio': _num(parts, 49), 'pe_static': _num(parts, 52),
        'source': 'tencent', 'market': 'cn', 'currency': 'CNY',
    }
    stock['change'] = round(price - pre_close, 3) if pre_close > 0 else stock['change_amt']
    return stock


def _parse_tencent_hk(parts):
    """港股/港股指数：3现价 4昨收 5开盘 6成交量(股) 30时间 31涨跌 32涨幅% 33高 34低 37成交额(港元)
    39市盈率 43振幅 44/45 市值(亿港元) 46英文名 48/49 52周高/低"""
    if len(parts) < 35:
        return None
    price = _num(parts, 3)
    if price <= 0:
        return None
    pre_close = _num(parts, 4)
    return {
        'code': parts[2], 'name': parts[1], 'en_name': parts[46] if len(parts) > 46 else '',
        'price': price, 'pre_close': pre_close, 'open': _num(parts, 5),
        'volume': int(_num(parts, 6)),          # 股
        'time': parts[30], 'change_amt': _num(parts, 31), 'change_pct': _num(parts, 32),
        'high': _num(parts, 33), 'low': _num(parts, 34),
        'amount': _num(parts, 37) / 10000.0,    # 统一为“万”（港元）
        'turnover_rate': _num(parts, 38), 'pe_ttm': _num(parts, 39), 'pb': 0.0,
        'amplitude_pct': _num(parts, 43),
        'float_mcap_yi': _num(parts, 44), 'mcap_yi': _num(parts, 45),
        'high_52w': _num(parts, 48), 'low_52w': _num(parts, 49),
        'limit_up': 0.0, 'limit_down': 0.0, 'volume_ratio': 0.0, 'pe_static': 0.0,
        'bid1_price': 0.0, 'bid1_vol': 0, 'ask1_price': 0.0, 'ask1_vol': 0,
        'change': round(price - pre_close, 3) if pre_close > 0 else _num(parts, 31),
        'source': 'tencent', 'market': 'hk', 'currency': 'HKD', 'volume_unit': '股',
    }


def _parse_tencent_us(parts):
    """美股：字段布局与港股前34位一致；37成交额(美元) 38换手 39市盈率 44/45市值(亿美元)"""
    if len(parts) < 35:
        return None
    price = _num(parts, 3)
    if price <= 0:
        return None
    pre_close = _num(parts, 4)
    return {
        'code': parts[2], 'name': parts[1], 'en_name': parts[46] if len(parts) > 46 else '',
        'price': price, 'pre_close': pre_close, 'open': _num(parts, 5),
        'volume': int(_num(parts, 6)), 'time': parts[30],
        'change_amt': _num(parts, 31), 'change_pct': _num(parts, 32),
        'high': _num(parts, 33), 'low': _num(parts, 34),
        'amount': _num(parts, 37) / 10000.0,
        'turnover_rate': _num(parts, 38), 'pe_ttm': _num(parts, 39), 'pb': 0.0,
        'amplitude_pct': _num(parts, 43),
        'float_mcap_yi': _num(parts, 44), 'mcap_yi': _num(parts, 45),
        'limit_up': 0.0, 'limit_down': 0.0, 'volume_ratio': 0.0, 'pe_static': 0.0,
        'bid1_price': 0.0, 'bid1_vol': 0, 'ask1_price': 0.0, 'ask1_vol': 0,
        'change': round(price - pre_close, 3) if pre_close > 0 else _num(parts, 31),
        'source': 'tencent', 'market': 'us', 'currency': 'USD', 'volume_unit': '股',
    }


def parse_tencent_line(line):
    if '~' not in line:
        return None
    parts = line.split('~')
    sym = _tx_sym_from_line(line).lower()
    if sym.startswith('hk'):
        d = _parse_tencent_hk(parts)
    elif sym.startswith('us'):
        d = _parse_tencent_us(parts)
    else:
        d = _parse_tencent_cn(parts)
    if d is not None:
        d['pe'] = d['pe_ttm']
        d['circ_mv'] = d['float_mcap_yi']
        d['total_mv'] = d['mcap_yi']
        d['symbol'] = sym
    return d


def _tencent_batch(symbols, timeout=10):
    last = None
    for host in ("https://qt.gtimg.cn/q=", "https://sqt.gtimg.cn/q="):
        try:
            content = http_get(host + ",".join(symbols), TX_HEADERS, timeout).decode('gbk', 'ignore')
            out = []
            for line in content.split(';'):
                s = parse_tencent_line(line.strip())
                if s:
                    out.append(s)
            return out
        except Exception as e:
            last = e
    raise last


# ===================== Layer 1b: 新浪行情（实时行情兜底）=====================

def _sina_list_symbol(sym):
    if sym.startswith('hk'):
        return 'rt_' + sym
    if sym.startswith('us'):
        return 'gb_' + sym[2:].split('.')[0].lower()
    return sym


def _parse_sina_quote(sym, body):
    p = body.split(',')
    try:
        if sym.startswith('hk'):
            if len(p) < 19:
                return None
            price = _f(p[6])
            if price <= 0:
                return None
            pre = _f(p[3])
            return {
                'code': sym[2:], 'name': p[1] or p[0], 'en_name': p[0], 'price': price, 'pre_close': pre,
                'open': _f(p[2]), 'high': _f(p[4]), 'low': _f(p[5]),
                'change_amt': _f(p[7]), 'change_pct': _f(p[8]),
                'amount': _f(p[11]) / 10000.0, 'volume': int(_f(p[12])),
                'pe_ttm': _f(p[13]), 'high_52w': _f(p[15]), 'low_52w': _f(p[16]),
                'time': (p[17] + ' ' + p[18]).strip(), 'market': 'hk', 'currency': 'HKD', 'volume_unit': '股',
            }
        if sym.startswith('us'):
            if len(p) < 27:
                return None
            price = _f(p[1])
            if price <= 0:
                return None
            return {
                'code': sym[2:].upper(), 'name': p[0], 'price': price, 'pre_close': _f(p[26]),
                'open': _f(p[5]), 'high': _f(p[6]), 'low': _f(p[7]),
                'change_amt': _f(p[4]), 'change_pct': _f(p[2]), 'volume': int(_f(p[10])),
                'amount': 0.0, 'pe_ttm': _f(p[14]), 'time': p[3],
                'market': 'us', 'currency': 'USD', 'volume_unit': '股',
            }
        if len(p) < 32:
            return None
        price = _f(p[3])
        if price <= 0:
            return None
        pre = _f(p[2])
        return {
            'code': sym[2:], 'name': p[0], 'price': price, 'pre_close': pre, 'open': _f(p[1]),
            'high': _f(p[4]), 'low': _f(p[5]), 'volume': int(_f(p[8]) / 100),
            'amount': _f(p[9]) / 10000.0,
            'change_amt': round(price - pre, 3) if pre else 0.0,
            'change_pct': round((price / pre - 1) * 100, 2) if pre else 0.0,
            'time': p[30].replace('-', '') + p[31].replace(':', ''),
            'market': 'cn', 'currency': 'CNY',
        }
    except Exception:
        return None


def _quote_sina(symbols):
    url = "https://hq.sinajs.cn/list=" + ",".join(_sina_list_symbol(s) for s in symbols)
    text = http_get(url, SINA_HEADERS, 8).decode('gbk', 'ignore')
    rev = {_sina_list_symbol(s): s for s in symbols}
    out = []
    for m in re.finditer(r'var hq_str_([^=]+)="([^"]*)";', text):
        sym = rev.get(m.group(1))
        if not sym or not m.group(2):
            continue
        d = _parse_sina_quote(sym, m.group(2))
        if d:
            d.update({'turnover_rate': 0.0, 'pb': 0.0, 'float_mcap_yi': d.get('float_mcap_yi', 0.0),
                      'mcap_yi': d.get('mcap_yi', 0.0), 'limit_up': 0.0, 'limit_down': 0.0,
                      'volume_ratio': 0.0, 'pe_static': 0.0, 'amplitude_pct': 0.0,
                      'bid1_price': 0.0, 'bid1_vol': 0, 'ask1_price': 0.0, 'ask1_vol': 0,
                      'source': 'sina', 'symbol': sym})
            d['change'] = d['change_amt']
            d['pe'] = d.get('pe_ttm', 0.0)
            d['circ_mv'] = d['float_mcap_yi']
            d['total_mv'] = d['mcap_yi']
            out.append(d)
    return out


def _quote_yahoo(symbols):
    """Yahoo 兜底（港股/美股/A股，较慢，仅在腾讯+新浪都失败时使用）"""
    out = []
    for s in symbols[:5]:
        ys = _yahoo_symbol(s)
        d = _yahoo_chart(ys, '1d', '5d')
        meta = (d.get('meta') or {})
        price = _f(meta.get('regularMarketPrice'))
        pre = _f(meta.get('chartPreviousClose') or meta.get('previousClose'))
        if price <= 0:
            continue
        mk = market_of(s)
        out.append({
            'code': s[2:] if mk != 'us' else s[2:].upper(), 'name': meta.get('longName') or meta.get('symbol', ''),
            'price': price, 'pre_close': pre, 'open': 0.0, 'high': _f(meta.get('regularMarketDayHigh')),
            'low': _f(meta.get('regularMarketDayLow')), 'volume': int(_f(meta.get('regularMarketVolume'))),
            'amount': 0.0, 'change_amt': round(price - pre, 3) if pre else 0.0,
            'change_pct': round((price / pre - 1) * 100, 2) if pre else 0.0, 'change': round(price - pre, 3) if pre else 0.0,
            'time': '', 'turnover_rate': 0.0, 'pe_ttm': 0.0, 'pb': 0.0, 'mcap_yi': 0.0, 'float_mcap_yi': 0.0,
            'limit_up': 0.0, 'limit_down': 0.0, 'volume_ratio': 0.0, 'pe_static': 0.0, 'amplitude_pct': 0.0,
            'source': 'yahoo', 'market': mk, 'symbol': s, 'currency': meta.get('currency', ''),
        })
    return out


def fetch_quote(codes, is_index=False):
    """实时行情：腾讯 → 新浪 → Yahoo（缺失的代码由后续源补齐）"""
    symbols = []
    for c in codes:
        if c.strip():
            s = tc_symbol(c, is_index)
            if s not in symbols:
                symbols.append(s)
    if not symbols:
        return []
    cache_key = f"quote_{','.join(sorted(symbols))}"
    cached = cache_get(cache_key, 'realtime')
    if cached:
        return cached
    got = {}
    order = {s: i for i, s in enumerate(symbols)}

    def _merge(rows, src_name):
        for r in rows:
            sym = r.get('symbol') or ''
            if not sym:
                continue
            if sym not in got:
                got[sym] = r

    # 1) 腾讯
    try:
        for i in range(0, len(symbols), 400):
            _merge(_tencent_batch(symbols[i:i + 400]), 'tencent')
        _src_mark('tencent_quote', True)
    except Exception as e:
        _src_mark('tencent_quote', False, e)
        print(f"[DataService] tencent quote error: {e}")
    # 2) 新浪
    missing = [s for s in symbols if s not in got]
    if missing:
        try:
            for i in range(0, len(missing), 200):
                _merge(_quote_sina(missing[i:i + 200]), 'sina')
            _src_mark('sina_quote', True)
        except Exception as e:
            _src_mark('sina_quote', False, e)
    # 3) Yahoo（仅少量代码，且前两源都没有时）
    missing = [s for s in symbols if s not in got]
    if missing and len(missing) <= 5:
        try:
            _merge(_quote_yahoo(missing), 'yahoo')
        except Exception as e:
            _src_mark('yahoo_quote', False, e)
    results = sorted(got.values(), key=lambda r: order.get(r.get('symbol'), 999))
    if results:
        cache_set(cache_key, results)
        return results
    return cache_get_stale(cache_key, 600) or []


fetch_quote_tencent = fetch_quote  # 向后兼容


# ===================== Yahoo（港股/美股 K线、分时兜底）=====================

_yahoo_lock = threading.Lock()
_yahoo_next = [0.0]


def _yahoo_symbol(sym):
    mk = market_of(sym)
    if mk == 'hk':
        c = hk_code(sym)
        if c.isdigit():
            return f"{int(c):04d}.HK"
        return {'HSI': '^HSI', 'HSCEI': '^HSCE', 'HSTECH': '^HSTECH'}.get(c, c)
    if mk == 'us':
        c = us_code(sym).split('.')[0]
        return {'DJI': '^DJI', 'IXIC': '^IXIC', 'INX': '^GSPC'}.get(c, c)
    c = sym[2:] if sym[:2] in ('sh', 'sz', 'bj') else sym
    if sym.startswith('sh'):
        return f"{c}.SS"
    if sym.startswith('sz'):
        return f"{c}.SZ"
    return c


def _yahoo_chart(ysym, interval, rng):
    with _yahoo_lock:  # Yahoo 对频率敏感，串行 + 最小间隔
        wait = _yahoo_next[0] - time.time()
        if wait > 0:
            time.sleep(wait)
        _yahoo_next[0] = time.time() + 1.0
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{ysym}?range={rng}&interval={interval}"
    d = http_json(url, {'User-Agent': UA}, 10)
    res = ((d.get('chart') or {}).get('result') or [None])[0]
    if not res:
        raise RuntimeError('yahoo empty')
    return res


# ===================== K线（多源：腾讯 → 新浪 → 同花顺 → 搜狐 → Yahoo）=====================

_KLINE_PERIOD = {'daily': 'day', 'day': 'day', 'weekly': 'week', 'week': 'week',
                 'monthly': 'month', 'month': 'month'}
_MINUTE_PERIOD = {'5min': 'm5', '15min': 'm15', '30min': 'm30', '60min': 'm60'}
_SINA_SCALE = {'daily': 240, 'day': 240, 'weekly': 1200, 'week': 1200, 'monthly': 7200, 'month': 7200,
               '5min': 5, '15min': 15, '30min': 30, '60min': 60}
_THS_INDEX = {'sh000001': '1A0001', 'sh000016': '1B0016', 'sh000300': '1B0300', 'sh000905': '1B0905',
              'sh000688': '1B0688', 'sz399001': '399001', 'sz399006': '399006', 'sz399005': '399005'}


def _is_index_sym(sym):
    return sym in _THS_INDEX or sym.startswith(('sh000', 'sz399', 'bj899'))


def _norm_freq(freq):
    return {'day': 'daily', 'week': 'weekly', 'month': 'monthly'}.get(freq, freq)


def _kl_tx(sym, freq, count, adjust):
    """腾讯日/周/月K。web.ifzq 在部分机房被 WAF(501) 拦截，优先 ifzq / proxy.finance.qq.com / newfqkline"""
    mk = market_of(sym)
    p = _KLINE_PERIOD.get(freq, 'day')
    fq = adjust if adjust in ('qfq', 'hfq') else ''
    if mk == 'us' and '.' not in sym:
        sym = _us_full_symbol(sym)
    path = {'cn': 'fqkline', 'hk': 'hkfqkline', 'us': 'usfqkline'}[mk]
    bases = [f"https://ifzq.gtimg.cn/appstock/app/{path}/get",
             f"https://proxy.finance.qq.com/ifzqgtimg/appstock/app/{path}/get",
             f"https://web.ifzq.gtimg.cn/appstock/app/{path}/get"]
    if mk == 'cn':
        bases += ["https://web.ifzq.gtimg.cn/appstock/app/newfqkline/get",
                  "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get"]
    param = f"{sym},{p},,,{count},{fq}"
    last = None
    for base in bases:
        try:
            d = http_json(f"{base}?param={param}", TX_HEADERS, 8)
            data = d.get('data')
            node = data.get(sym) if isinstance(data, dict) else None
            if not isinstance(node, dict):
                continue
            rows = node.get(f"{fq}{p}") or node.get(p) or node.get(f"qfq{p}") or node.get(f"hfq{p}") or []
            out = []
            for r in rows:
                row = {'date': str(r[0]), 'open': float(r[1]), 'close': float(r[2]),
                       'high': float(r[3]), 'low': float(r[4]), 'volume': float(r[5]), 'amount': 0}
                if len(r) > 8 and isinstance(r[6], dict):
                    try:
                        row['amount'] = float(r[8]) * 10000.0
                        row['turnover_rate'] = float(r[7])
                    except (ValueError, TypeError):
                        pass
                out.append(row)
            if out:
                return out
        except Exception as e:
            last = e
    raise last or RuntimeError('tencent kline empty')


def _kl_tx_mkline(sym, freq, count):
    p = _MINUTE_PERIOD[freq]
    d = http_json(f"https://ifzq.gtimg.cn/appstock/app/kline/mkline?param={sym},{p},,{min(count, 320)}", TX_HEADERS, 8)
    data = d.get('data')
    rows = ((data.get(sym) if isinstance(data, dict) else None) or {}).get(p) or []
    out = []
    for r in rows:
        t = str(r[0])
        out.append({'date': f"{t[0:4]}-{t[4:6]}-{t[6:8]} {t[8:10]}:{t[10:12]}",
                    'open': float(r[1]), 'close': float(r[2]), 'high': float(r[3]),
                    'low': float(r[4]), 'volume': float(r[5]), 'amount': 0})
    return out


def _kl_sina(sym, freq, count):
    scale = _SINA_SCALE[freq]
    url = ("https://quotes.sina.cn/cn/api/jsonp_v2.php/var%20_x=/CN_MarketData.getKLineData"
           f"?symbol={sym}&scale={scale}&ratio=0&datalen={min(count, 1023)}")
    rows = _json_array(http_get(url, SINA_HEADERS, 10).decode('utf-8', 'ignore'))
    out = []
    for r in rows:
        day = r.get('day', '')
        out.append({'date': day[:16] if scale < 240 else day[:10],
                    'open': float(r['open']), 'close': float(r['close']), 'high': float(r['high']),
                    'low': float(r['low']), 'volume': float(r['volume']) / 100.0,  # 股→手
                    'amount': float(r.get('amount') or 0)})
    return out


def _ths_symbol(sym):
    mk = market_of(sym)
    if mk == 'hk':
        c = hk_code(sym)
        return f"hk_HK{c[-4:]}" if c.isdigit() else None
    if mk == 'us':
        u = us_code(sym).split('.')[0]
        return f"usa_{u}" if u.isalpha() else None
    if sym in _THS_INDEX:
        return f"zs_{_THS_INDEX[sym]}"
    if _is_index_sym(sym):
        return None
    return f"hs_{sym[2:]}"


def _agg_minutes(rows, step):
    """把 5 分钟K线聚合为 step 分钟（按交易日内连续 step/5 根合并，不跨日）"""
    n = max(1, step // 5)
    out, cur, day = [], [], None
    for r in rows:
        d = r['date'][:10]
        if d != day and cur:
            day = d
            out.append(cur)
            cur = []
        day = d
        cur.append(r)
        if len(cur) == n:
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    res = []
    for g in out:
        res.append({'date': g[-1]['date'], 'open': g[0]['open'], 'high': max(x['high'] for x in g),
                    'low': min(x['low'] for x in g), 'close': g[-1]['close'],
                    'volume': sum(x['volume'] for x in g), 'amount': sum(x.get('amount', 0) for x in g)})
    return res


def _kl_ths(sym, freq, count, adjust):
    ts = _ths_symbol(sym)
    if not ts:
        raise RuntimeError('ths unsupported')
    minute_step = {'5min': 5, '15min': 15, '30min': 30, '60min': 60}.get(freq)
    typ = '30' if minute_step else {'daily': '01' if adjust else '00', 'weekly': '11', 'monthly': '21'}.get(freq)
    if not typ:
        raise RuntimeError('ths freq unsupported')
    t = http_get(f"https://d.10jqka.com.cn/v6/line/{ts}/{typ}/last.js",
                 {'User-Agent': UA, 'Referer': 'https://stockpage.10jqka.com.cn/'}, 12).decode('utf-8', 'ignore')
    data = _jsonp(t).get('data') or ''
    is_hk = ts.startswith('hk_')
    is_cn_stock = not (is_hk or ts.startswith('zs_') or ts.startswith('usa_'))
    out = []
    for item in data.split(';'):
        p = item.split(',')
        if len(p) < 6:
            continue
        d = p[0]
        date = f"{d[:4]}-{d[4:6]}-{d[6:8]}" + (f" {d[8:10]}:{d[10:12]}" if len(d) >= 12 else '')
        vol = float(p[5])
        out.append({'date': date, 'open': float(p[1]), 'high': float(p[2]), 'low': float(p[3]),
                    'close': float(p[4]), 'volume': vol / 100.0 if is_cn_stock else vol,
                    'amount': _f(p[6]) if len(p) > 6 else 0})
    if minute_step and minute_step > 5:
        out = _agg_minutes(out, minute_step)
    return out[-count:]


def _kl_sohu(sym, freq, count):
    period = {'daily': 'd', 'weekly': 'w', 'monthly': 'm'}[freq]
    days = {'d': 1.6, 'w': 7.5, 'm': 32}[period] * count + 15
    now = datetime.now()
    start = (now - timedelta(days=days)).strftime('%Y%m%d')
    c6 = sym[2:]
    code = f"zs_{c6}" if _is_index_sym(sym) else f"cn_{c6}"
    url = (f"https://q.stock.sohu.com/hisHq?code={code}&start={start}&end={now.strftime('%Y%m%d')}"
           f"&stat=1&order=A&period={period}&rt=json")
    d = http_json(url, {'User-Agent': UA}, 10)
    hq = (d[0] if isinstance(d, list) and d else d).get('hq') or []
    out = []
    for r in hq:
        out.append({'date': r[0], 'open': float(r[1]), 'close': float(r[2]), 'low': float(r[5]),
                    'high': float(r[6]), 'volume': float(r[7]), 'amount': _f(r[8]) * 10000.0})
    return out


def _kl_yahoo(sym, freq, count):
    interval = {'daily': '1d', 'weekly': '1wk', 'monthly': '1mo', '5min': '5m', '15min': '15m',
                '30min': '30m', '60min': '60m'}[freq]
    rng = {'1d': '5y' if count > 250 else '1y', '1wk': '5y' if count > 100 else '2y', '1mo': '10y',
           '5m': '1mo', '15m': '1mo', '30m': '1mo', '60m': '3mo'}[interval]
    res = _yahoo_chart(_yahoo_symbol(sym), interval, rng)
    off = (res.get('meta') or {}).get('gmtoffset', 0)
    q = ((res.get('indicators') or {}).get('quote') or [{}])[0]
    mk = market_of(sym)
    out = []
    for i, t in enumerate(res.get('timestamp') or []):
        o, h, l, c, v = (q.get(k, [None] * (i + 1))[i] for k in ('open', 'high', 'low', 'close', 'volume'))
        if None in (o, h, l, c):
            continue
        dt = datetime.utcfromtimestamp(t + off)
        out.append({'date': dt.strftime('%Y-%m-%d %H:%M') if 'm' in interval and interval != '1mo' else dt.strftime('%Y-%m-%d'),
                    'open': round(o, 4), 'high': round(h, 4), 'low': round(l, 4), 'close': round(c, 4),
                    'volume': (v or 0) / (100.0 if mk == 'cn' else 1.0), 'amount': 0})
    return out


def _us_full_symbol(sym):
    """usAAPL → usAAPL.OQ（K线接口需要带交易所后缀）"""
    key = f"us_full_{sym}"
    c = cache_get_stale(key, 7 * 86400)
    if c:
        return c
    rows = _tencent_batch([sym])
    full = ('us' + rows[0]['code']) if rows else sym
    cache_set(key, full)
    return full


def _finish_rows(rows, count):
    seen = {}
    for r in rows:
        seen[r['date']] = r
    out = [seen[k] for k in sorted(seen)]
    return out[-count:]


def fetch_kline_ex(code, freq='daily', count=60, is_index=False, adjust='qfq'):
    """K线（多源兜底）→ (rows, source)。rows: [{date,open,close,high,low,volume,amount}]"""
    freq = _norm_freq(freq)
    sym = tc_symbol(code, is_index)
    mk = market_of(sym)
    count = max(1, min(int(count or 60), 640))
    minute = freq in _MINUTE_PERIOD
    key = f"kline2_{sym}_{freq}_{count}_{adjust}"
    srcs = []
    if mk == 'cn':
        if minute:
            srcs = [('tencent_mkline', lambda: _kl_tx_mkline(sym, freq, count)),
                    ('sina_kline', lambda: _kl_sina(sym, freq, count)),
                    ('ths_kline', lambda: _kl_ths(sym, freq, count, adjust)),
                    ('yahoo_kline', lambda: _kl_yahoo(sym, freq, count))]
        else:
            srcs = [('tencent_kline', lambda: _kl_tx(sym, freq, count, adjust)),
                    ('sina_kline', lambda: _kl_sina(sym, freq, count)),
                    ('ths_kline', lambda: _kl_ths(sym, freq, count, adjust)),
                    ('sohu_kline', lambda: _kl_sohu(sym, freq, count)),
                    ('yahoo_kline', lambda: _kl_yahoo(sym, freq, count))]
    elif mk == 'hk':
        if minute:
            srcs = [('ths_kline', lambda: _kl_ths(sym, freq, count, adjust)),
                    ('yahoo_kline', lambda: _kl_yahoo(sym, freq, count))]
        else:
            srcs = [('tencent_kline', lambda: _kl_tx(sym, freq, count, adjust)),
                    ('ths_kline', lambda: _kl_ths(sym, freq, count, adjust)),
                    ('yahoo_kline', lambda: _kl_yahoo(sym, freq, count))]
    else:
        srcs = ([] if minute else [('tencent_kline', lambda: _kl_tx(sym, freq, count, adjust))]) + \
               [('ths_kline', lambda: _kl_ths(sym, freq, count, adjust)),
                ('yahoo_kline', lambda: _kl_yahoo(sym, freq, count))]
    cat = 'kline_min' if minute else 'kline'
    (data, src) = run_sources(key, cat, srcs, stale_age=24 * 3600)
    if not data:
        return [], 'none'
    return _finish_rows(data, count), src


def fetch_kline(code, freq='daily', count=60, is_index=False, adjust='qfq'):
    return fetch_kline_ex(code, freq, count, is_index, adjust)[0]


fetch_kline_tencent = fetch_kline  # 向后兼容


# ===================== 分时（多源：腾讯 → 同花顺 → Yahoo）=====================

def _min_tx(sym):
    mk = market_of(sym)
    path = 'hkMinute' if mk == 'hk' else ('UsMinute' if mk == 'us' else 'minute')
    unit = 100 if mk == 'cn' else 1
    if mk == 'us' and '.' not in sym:
        sym = _us_full_symbol(sym)
    last = None
    for base in ("https://ifzq.gtimg.cn/appstock/app", "https://web.ifzq.gtimg.cn/appstock/app",
                 "https://proxy.finance.qq.com/ifzqgtimg/appstock/app"):
        try:
            d = http_json(f"{base}/{path}/query?code={sym}", TX_HEADERS, 8)
            data = d.get('data')
            node = data.get(sym) if isinstance(data, dict) else None
            rows = (((node or {}).get('data') or {}).get('data')) or []
            out, prev_cum = [], 0
            for line in rows:
                p = line.split(' ')
                if len(p) < 3:
                    continue
                cum = int(float(p[2]))
                amt = float(p[3]) if len(p) > 3 else 0.0
                out.append({'time': f"{p[0][:2]}:{p[0][2:]}", 'price': float(p[1]),
                            'vol': max(cum - prev_cum, 0), 'volume': cum,
                            'avg_price': round(amt / (cum * unit), 3) if cum > 0 and amt > 0 else float(p[1])})
                prev_cum = cum
            if out:
                return out
        except Exception as e:
            last = e
    raise last or RuntimeError('tencent minute empty')


def _min_ths(sym):
    ts = _ths_symbol(sym)
    if not ts:
        raise RuntimeError('ths unsupported')
    t = http_get(f"https://d.10jqka.com.cn/v6/time/{ts}/last.js",
                 {'User-Agent': UA, 'Referer': 'https://stockpage.10jqka.com.cn/'}, 10).decode('utf-8', 'ignore')
    node = _jsonp(t).get(ts) or {}
    unit = 100 if ts.startswith(('hs_', 'zs_')) else 1
    out, cum = [], 0
    for item in (node.get('data') or '').split(';'):
        p = item.split(',')
        if len(p) < 5 or len(p[0]) != 4:
            continue
        vol = int(float(p[4]) / unit)
        cum += vol
        out.append({'time': f"{p[0][:2]}:{p[0][2:]}", 'price': float(p[1]), 'vol': vol, 'volume': cum,
                    'avg_price': float(p[3]) if float(p[3]) > 0 else float(p[1])})
    return out


def _min_yahoo(sym):
    res = _yahoo_chart(_yahoo_symbol(sym), '1m', '1d')
    off = (res.get('meta') or {}).get('gmtoffset', 0)
    q = ((res.get('indicators') or {}).get('quote') or [{}])[0]
    unit = 100.0 if market_of(sym) == 'cn' else 1.0
    out, cum = [], 0
    for i, t in enumerate(res.get('timestamp') or []):
        c, v = q['close'][i], q['volume'][i]
        if c is None:
            continue
        vol = int((v or 0) / unit)
        cum += vol
        out.append({'time': datetime.utcfromtimestamp(t + off).strftime('%H:%M'), 'price': round(c, 4),
                    'vol': vol, 'volume': cum, 'avg_price': round(c, 4)})
    return out


def fetch_minute_ex(code, is_index=False):
    sym = tc_symbol(code, is_index)
    mk = market_of(sym)
    srcs = [('tencent_minute', lambda: _min_tx(sym))]
    if mk in ('cn', 'hk'):
        srcs.append(('ths_minute', lambda: _min_ths(sym)))
    srcs.append(('yahoo_minute', lambda: _min_yahoo(sym)))
    data, src = run_sources(f"minute2_{sym}", 'realtime', srcs, stale_age=3600)
    return (data or []), src


def fetch_minute(code, is_index=False):
    return fetch_minute_ex(code, is_index)[0]


fetch_minute_tencent = fetch_minute  # 向后兼容




# ===================== 交易日历 =====================

def get_trade_calendar():
    """近 ~1 年交易日列表（升序 YYYYMMDD）。来源：腾讯上证指数日K，自带节假日。"""
    key = "trade_calendar"
    cached = cache_get(key, 'calendar')
    if cached:
        return cached
    try:
        rows = fetch_kline_tencent('sh000001', 'daily', 320, adjust='')
        cal = [r['date'].replace('-', '') for r in rows]
        if cal:
            cache_set(key, cal)
            return cal
    except Exception as e:
        print(f"[DataService] calendar error: {e}")
    stale = cache_get_stale(key, 30 * 86400)
    if stale:
        return stale
    # 兜底：仅按周末
    out, now = [], datetime.now()
    for i in range(30, -1, -1):
        d = now - timedelta(days=i)
        if d.weekday() < 5:
            out.append(d.strftime('%Y%m%d'))
    return out


def get_last_trade_date():
    cal = get_trade_calendar()
    return cal[-1] if cal else datetime.now().strftime('%Y%m%d')


def _norm_date(s):
    s = (s or '').strip().replace('-', '')
    return s if len(s) == 8 and s.isdigit() else None


def get_trade_date(date_str=None):
    """入参日期标准化；为空则取最近交易日。"""
    return _norm_date(date_str) or get_last_trade_date()


def prev_trade_dates(date_str, n=5):
    """date_str 之前（含当日之前，不含当日）最近 n 个交易日，降序"""
    cal = [d for d in get_trade_calendar() if d < date_str]
    return list(reversed(cal[-n:]))


# ===================== 百度K线（带均线）=====================

def fetch_kline_baidu(code):
    """百度股市通K线 — 独有能力: 返回时自带 ma5/ma10/ma20 均价（不封IP）"""
    cache_key = f"baidu_kline_{code}"
    cached = cache_get(cache_key, 'kline')
    if cached:
        return cached

    url = "https://finance.pae.baidu.com/selfselect/getstockquotation"
    params = {
        "all": "1", "isIndex": "false", "isBk": "false", "isBlock": "false",
        "isFutures": "false", "isStock": "true", "newFormat": "1",
        "group": "quotation_kline_ab", "finClientType": "pc",
        "code": code, "start_time": "", "ktype": "1",
    }
    headers = {
        "User-Agent": UA,
        "Accept": "application/vnd.finance-web.v1+json",
        "Origin": "https://gushitong.baidu.com",
        "Referer": "https://gushitong.baidu.com/",
    }

    try:
        from urllib.parse import urlencode
        req = urllib.request.Request(
            f"{url}?{urlencode(params)}",
            headers=headers
        )
        resp = urllib.request.urlopen(req, timeout=10)
        d = json.loads(resp.read().decode('utf-8'))
        result_data = d.get("Result", {})
        if isinstance(result_data, list) and result_data:
            result_data = result_data[0] if isinstance(result_data[0], dict) else {}
        if not isinstance(result_data, dict):
            result_data = {}
        md = result_data.get("newMarketData", {})
        if isinstance(md, list) and md:
            md = md[0] if isinstance(md[0], dict) else {}
        if not isinstance(md, dict):
            md = {}
        keys = md.get("keys", []) if isinstance(md.get("keys"), list) else []
        rows_str = md.get("marketData", "") if isinstance(md.get("marketData"), str) else ""
        
        if not rows_str:
            return {"keys": [], "data": []}

        rows = rows_str.split(";")
        data = []
        for row in rows:
            if not row.strip():
                continue
            vals = row.split(",")
            item = {}
            for i, k in enumerate(keys):
                if i < len(vals):
                    item[k] = vals[i]
            data.append(item)

        result = {"keys": keys, "data": data}
        if data:
            cache_set(cache_key, result)
        return result
    except Exception as e:
        print(f"[DataService] baidu kline error for {code}: {e}")
        return {"keys": [], "data": []}


# ===================== Layer 2: 研报层 (东财 reportapi) =====================

def fetch_research_stock(code):
    """个股研报 - 东方财富 reportapi（走 em_get 限流）"""
    cache_key = f"research_{code}"
    cached = cache_get(cache_key, 'research')
    if cached:
        return cached

    results = []
    try:
        url = "https://reportapi.eastmoney.com/report/list"
        params = {
            "industryCode": "*", "pageSize": "20", "industry": "*",
            "rating": "*", "ratingChange": "*",
            "beginTime": "2000-01-01", "endTime": "2030-01-01",
            "pageNo": "1", "fields": "", "qType": "0",
            "orgCode": "", "code": code, "rcode": "",
        }
        r = em_get(url, params=params, headers={"Referer": "https://data.eastmoney.com/"})
        data = r.json()
        if data and 'data' in data and data['data']:
            for item in data['data'][:20]:
                results.append({
                    'title': item.get('title', ''),
                    'org_name': item.get('orgSName', '') or item.get('orgName', ''),
                    'author': item.get('researcher', ''),
                    'rating': item.get('emRatingName', ''),
                    'date': item.get('publishDate', '')[:10] if item.get('publishDate') else '',
                    'industry': item.get('industryName', '') or item.get('indvInduName', ''),
                    'eps_this_year': item.get('predictThisYearEps', ''),
                    'eps_next_year': item.get('predictNextYearEps', ''),
                    'eps_next2_year': item.get('predictNextTwoYearEps', ''),
                    'info_code': item.get('infoCode', ''),
                    'source': 'eastmoney_reportapi',
                })
    except Exception as e:
        print(f"[DataService] eastmoney research error: {e}")

    if results:
        cache_set(cache_key, results)
    return results


def fetch_research_market():
    """市场最新研报"""
    cache_key = "research_market"
    cached = cache_get(cache_key, 'research')
    if cached:
        return cached

    results = []
    try:
        url = "https://reportapi.eastmoney.com/report/list"
        params = {
            "industryCode": "*", "pageSize": "30", "industry": "*",
            "rating": "*", "ratingChange": "*",
            "beginTime": "", "endTime": "",
            "pageNo": "1", "fields": "", "qType": "0",
            "orgCode": "", "code": "", "rcode": "",
        }
        r = em_get(url, params=params, headers={"Referer": "https://data.eastmoney.com/"})
        data = r.json()
        if data and 'data' in data and data['data']:
            for item in data['data']:
                results.append({
                    'title': item.get('title', ''),
                    'stock_code': item.get('stockCode', ''),
                    'stock_name': item.get('stockName', ''),
                    'org_name': item.get('orgSName', '') or item.get('orgName', ''),
                    'author': item.get('researcher', ''),
                    'rating': item.get('emRatingName', ''),
                    'date': item.get('publishDate', '')[:10] if item.get('publishDate') else '',
                    'industry': item.get('industryName', ''),
                    'source': 'eastmoney_reportapi',
                })
    except Exception as e:
        print(f"[DataService] market research error: {e}")

    if results:
        cache_set(cache_key, results)
    return results



# ===================== 通用 HTTP POST =====================

def http_post(url, data=None, json_body=None, headers=None, timeout=10):
    hdrs = {'User-Agent': UA}
    hdrs.update(headers or {})
    if REQUESTS_AVAILABLE:
        r = req_lib.post(url, data=data, json=json_body, headers=hdrs, timeout=timeout)
        if r.status_code >= 400:
            raise RuntimeError(f"HTTP {r.status_code} {url[:80]}")
        return r.content
    if json_body is not None:
        body = json.dumps(json_body).encode('utf-8')
        hdrs['Content-Type'] = 'application/json'
    else:
        body = urlencode(data or {}).encode('utf-8')
        hdrs.setdefault('Content-Type', 'application/x-www-form-urlencoded')
    return urllib.request.urlopen(urllib.request.Request(url, data=body, headers=hdrs), timeout=timeout).read()


# ===================== 东财 datacenter 统一查询（双域名兜底）=====================

DC_HOSTS = ["https://datacenter-web.eastmoney.com/api/data/v1/get",
            "https://datacenter.eastmoney.com/securities/api/data/v1/get"]


def dc_query(report, flt='', sort='', stype='-1', size=50, page=1, source='WEB', client='WEB', columns='ALL'):
    """查询东财数据中心。返回行列表（无数据→[]），网络/风控错误→抛异常"""
    params = {"reportName": report, "columns": columns, "filter": flt, "pageNumber": str(page),
              "pageSize": str(size), "sortColumns": sort, "sortTypes": stype, "source": source, "client": client}
    hosts = DC_HOSTS if source == 'WEB' else list(reversed(DC_HOSTS))
    last, answered = None, False
    for url in hosts:
        try:
            r = em_get(url, params=params, timeout=12, headers={'Referer': 'https://data.eastmoney.com/'})
            if r.status_code != 200:
                raise RuntimeError(f"HTTP {r.status_code}")
            d = r.json()
            res = d.get('result')
            if res and res.get('data'):
                return res['data']
            answered = True
        except Exception as e:
            last = e
    if answered:
        return []
    raise last or RuntimeError('datacenter unavailable')


def eastmoney_datacenter(report_name, columns="ALL", filter_str="", page_size=50,
                         sort_columns="", sort_types="-1", page_number=1):
    """兼容旧调用：失败返回 []"""
    try:
        return dc_query(report_name, filter_str, sort_columns, sort_types, page_size, page_number, columns=columns)
    except Exception as e:
        print(f"[DataService] datacenter error for {report_name}: {e}")
        return []


def _d10(v):
    return str(v)[:10] if v else ''


def _rs(key, category, sources, validate=None, stale_age=12 * 3600):
    """run_sources 的简化版，只返回数据（失败 → None）"""
    return run_sources(key, category, sources, validate, stale_age)[0]


# ===================== 北向资金（同花顺分时 + 东财日度成交）=====================

def _north_ths():
    d = http_json("https://data.hexin.cn/market/hsgtApi/method/dayChart/",
                  {'User-Agent': UA, 'Referer': 'https://data.10jqka.com.cn/'}, 10)
    times, hgt, sgt = d.get('time') or [], d.get('hgt') or [], d.get('sgt') or []
    if not hgt and not sgt:
        raise RuntimeError('ths north empty')
    return {"hgt": [{"time": times[i], "net": hgt[i]} for i in range(min(len(times), len(hgt)))],
            "sgt": [{"time": times[i], "net": sgt[i]} for i in range(min(len(times), len(sgt)))],
            "unit": "亿元"}


def _north_history():
    out = []
    for typ, name in (("001", "沪股通"), ("003", "深股通")):
        rows = dc_query("RPT_MUTUAL_DEAL_HISTORY", f'(MUTUAL_TYPE="{typ}")', "TRADE_DATE", "-1", 15)
        for r in rows:
            out.append({"date": _d10(r.get("TRADE_DATE")), "type": name,
                        "net_deal_amt": r.get("NET_DEAL_AMT"), "fund_inflow": r.get("FUND_INFLOW"),
                        "deal_amt": r.get("DEAL_AMT"), "buy_amt": r.get("BUY_AMT"), "sell_amt": r.get("SELL_AMT"),
                        "lead_stock": r.get("LEAD_STOCKS_NAME"), "index_close": r.get("INDEX_CLOSE_PRICE"),
                        "index_pct": r.get("INDEX_CHANGE_RATE")})
    out.sort(key=lambda x: x["date"], reverse=True)
    return out


def fetch_northbound():
    """北向资金：同花顺分时净流入 + 东财近15日成交/净买入（单位：百万元）"""
    key = "northbound2"
    cached = cache_get(key, 'northbound')
    if cached:
        return cached
    result = {"hgt": [], "sgt": [], "total_net": 0, "history": [], "sources": [],
              "note": "2024-08起交易所不再披露北向实时净流入，历史行 net_deal_amt 为空时请看 deal_amt(成交额)"}
    try:
        result.update(_north_ths())
        result["sources"].append("ths")
        result["total_net"] = round((result["hgt"][-1]["net"] if result["hgt"] else 0) +
                                    (result["sgt"][-1]["net"] if result["sgt"] else 0), 2)
        _src_mark('ths_north', True)
    except Exception as e:
        _src_mark('ths_north', False, e)
    try:
        result["history"] = _north_history()
        result["sources"].append("eastmoney_datacenter")
        _src_mark('em_north_hist', True)
    except Exception as e:
        _src_mark('em_north_hist', False, e)
    if result["hgt"] or result["sgt"] or result["history"]:
        cache_set(key, result)
        return result
    return cache_get_stale(key, 6 * 3600) or result


# ===================== 热门股（同花顺热榜 → 东财人气榜 → 腾讯涨幅榜）=====================

def _hot_ths():
    d = http_json("https://dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock?stock_type=a&type=hour&list_type=normal",
                  {'User-Agent': UA, 'Referer': 'https://eq.10jqka.com.cn/'}, 10)
    out = []
    for it in (d.get('data') or {}).get('stock_list') or []:
        tag = it.get('tag') or {}
        concepts = tag.get('concept_tag') or []
        out.append({"code": it.get('code', ''), "name": it.get('name', ''),
                    "change_pct": it.get('rise_and_fall', 0), "reason": ",".join(concepts),
                    "tag": tag.get('popularity_tag') or "", "order": it.get('order', 0),
                    "hot_value": _f(it.get('rate')), "source": "ths"})
    return out


def _hot_em():
    body = {"appId": "appId01", "globalId": "786e4c21-70dc-435a-93bb-38", "marketType": "",
            "pageNo": 1, "pageSize": 100}
    d = json.loads(http_post("https://emappdata.eastmoney.com/stockrank/getAllCurrentList",
                             json_body=body, headers={'Referer': 'https://guba.eastmoney.com/'}).decode('utf-8'))
    items = d.get('data') or []
    codes = [x['sc'][2:] for x in items if x.get('sc')]
    quotes = {q['code']: q for q in fetch_quote(codes)} if codes else {}
    out = []
    for x in items:
        c = x.get('sc', '')[2:]
        q = quotes.get(c, {})
        out.append({"code": c, "name": q.get('name', ''), "change_pct": q.get('change_pct', 0),
                    "reason": "", "tag": "", "order": x.get('rk', 0), "hot_value": 0, "source": "eastmoney_rank"})
    return out


def _hot_tx_rank():
    """最终兜底：腾讯沪深A股涨幅榜"""
    rows = sorted(fetch_snapshot(), key=lambda r: r['amount'], reverse=True)[:50]
    return [{"code": r['code'], "name": r['name'], "change_pct": r['change_pct'], "reason": "成交额榜",
             "tag": "", "order": i + 1, "hot_value": r['amount'], "source": "tencent_amount_rank"}
            for i, r in enumerate(rows)]


def fetch_hot_stocks():
    return _rs("hot_stocks2", 'realtime', [("ths_hot", _hot_ths), ("em_hot", _hot_em), ("tx_amount_rank", _hot_tx_rank)]) or []


# ===================== 板块榜（新浪 → 腾讯板块排行）=====================

def _tx_board_rank(board_type):
    out, offset = [], 0
    while offset < 800:
        d = http_json(f"https://proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank?board_type={board_type}"
                      f"&sort_type=priceRatio&direct=down&offset={offset}&count=100", TX_HEADERS, 10)
        data = d.get('data') or {}
        lst = data.get('rank_list') or []
        out += lst
        offset += 100
        if not lst or offset >= int(data.get('total') or 0):
            break
    return out


def _board_from_tx(board_type, kind):
    items = []
    for it in _tx_board_rank(board_type):
        lz = it.get('lzg') or {}
        zgb = str(it.get('zgb', '0/0')).split('/')
        items.append({'code': it.get('code', ''), 'name': it.get('name', ''),
                      'stock_count': int(zgb[1]) if len(zgb) > 1 and zgb[1].isdigit() else 0,
                      'avg_price': _f(it.get('zxj')), 'change_pct': _f(it.get('zdf')),
                      'volume': _f(it.get('volume')), 'amount': _f(it.get('turnover')) * 10000.0,
                      'lead_code': lz.get('code', ''), 'lead_pct': _f(lz.get('zdf')),
                      'lead_stock': lz.get('name', ''), 'turnover_rate': _f(it.get('hsl')),
                      'main_net_inflow': _f(it.get('zljlr')) * 10000.0, 'kind': kind})
    items.sort(key=lambda x: x['change_pct'], reverse=True)
    return items


def _parse_sina_board(url, kind):
    raw = http_get(url, SINA_HEADERS, 10).decode('gbk', 'ignore')
    obj = json.loads(raw[raw.index('{'):raw.rindex('}') + 1])
    items = []
    for key, val in obj.items():
        p = val.split(',')
        if len(p) < 13:
            continue
        try:
            items.append({'code': p[0], 'name': p[1], 'stock_count': int(float(p[2])),
                          'avg_price': float(p[3]), 'change_pct': round(float(p[5]), 3),
                          'volume': float(p[6]), 'amount': float(p[7]),
                          'lead_code': p[8], 'lead_pct': float(p[9]), 'lead_stock': p[12], 'kind': kind})
        except ValueError:
            continue
    items.sort(key=lambda x: x['change_pct'], reverse=True)
    return items


def fetch_concept_heat():
    return _rs("concept_heat2", 'realtime', [
        ("sina_concept", lambda: _parse_sina_board("https://money.finance.sina.com.cn/q/view/newFLJK.php?param=class", 'concept')),
        ("tx_concept", lambda: _board_from_tx('gn', 'concept'))], stale_age=3600) or []


def fetch_industry_heat():
    return _rs("industry_heat2", 'realtime', [
        ("sina_industry", lambda: _parse_sina_board("https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php", 'industry')),
        ("tx_industry", lambda: _board_from_tx('hy2', 'industry'))], stale_age=3600) or []


def fetch_industry_rank():
    """行业板块排名（字段兼容旧 push2 版本）"""
    out = []
    for it in fetch_industry_heat():
        out.append({"code": it['code'], "name": it['name'], "change_pct": it['change_pct'],
                    "turnover_rate": it.get('turnover_rate', 0), "up_count": 0, "down_count": 0,
                    "lead_stock": it['lead_stock'], "lead_change": it['lead_pct'],
                    "stock_count": it['stock_count'], "amount": it['amount']})
    return out


def _board_pct_map():
    m = {}
    for lst in (fetch_concept_heat(), fetch_industry_heat()):
        for it in lst:
            m.setdefault(it['name'], it)
    return m


def fetch_concept_blocks(code):
    """个股所属概念/行业板块：东财 F10 核心题材 → 同花顺概念页；HK：东财港股资料行业"""
    code = normalize_code(code)
    if market_of(code) == 'hk':
        def hk():
            rows = dc_query("RPT_HKF10_INFO_ORGPROFILE", f'(SECUCODE="{hk_code(code)}.HK")', source='F10', client='PC', size=1)
            return [{"code": "", "name": r.get("BELONG_INDUSTRY", ""), "change_pct": 0, "lead_stock": "", "reason": "所属行业"}
                    for r in rows if r.get("BELONG_INDUSTRY")]
        return _rs(f"blocks_{code}", 'datacenter', [("em_hk_profile", hk)]) or []

    def em():
        rows = dc_query("RPT_F10_CORETHEME_BOARDTYPE", f'(SECUCODE="{secucode_of(code)}")', "BOARD_RANK", "1", 60,
                        source='HSF10', client='PC')
        pm = _board_pct_map()
        out = []
        for r in rows:
            name = r.get("BOARD_NAME", "")
            hit = pm.get(name) or {}
            out.append({"code": r.get("NEW_BOARD_CODE") or r.get("BOARD_CODE", ""), "name": name,
                        "change_pct": hit.get('change_pct', 0), "lead_stock": hit.get('lead_stock', ''),
                        "reason": r.get("SELECTED_BOARD_REASON") or ""})
        return out

    def ths():
        html = http_get(f"https://basic.10jqka.com.cn/{code}/concept.html",
                        {'User-Agent': UA, 'Referer': 'https://basic.10jqka.com.cn/'}, 10).decode('gbk', 'ignore')
        names = re.findall(r'class="gnName"[^>]*>\s*([^<\s][^<]*?)\s*<', html) or \
            re.findall(r'<td class="gnName"[^>]*>([^<]+)</td>', html)
        pm = _board_pct_map()
        return [{"code": "", "name": n.strip(), "change_pct": (pm.get(n.strip()) or {}).get('change_pct', 0),
                 "lead_stock": (pm.get(n.strip()) or {}).get('lead_stock', ''), "reason": ""} for n in names if n.strip()]
    return _rs(f"blocks_{code}", 'datacenter', [("em_core_theme", em), ("ths_concept_page", ths)]) or []


# ===================== 资金流向（东财 → 新浪）=====================

def _ff_sina_rows(code, num):
    sym = tc_symbol(code)
    if market_of(sym) != 'cn':
        raise RuntimeError('sina money flow: A股only')
    url = ("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_zjlrqs"
           f"?page=1&num={num}&sort=opendate&asc=0&daima={sym}")
    rows = json.loads(http_get(url, SINA_HEADERS, 10).decode('utf-8', 'ignore'))
    if not isinstance(rows, list) or not rows:
        raise RuntimeError('sina flow empty')
    out = []
    for r in reversed(rows):
        out.append({"date": r.get("opendate", ""), "main_net": _f(r.get("netamount")),
                    "super_big": _f(r.get("r0_net")), "big": _f(r.get("r1_net")),
                    "mid": _f(r.get("r2_net")), "small": _f(r.get("r3_net")),
                    "close": _f(r.get("trade")), "change_pct": round(_f(r.get("changeratio")) * 100, 2)})
    return out


def _ff_em(code, klt, lmt, host):
    secid = f"{get_market_id(code)}.{code}"
    if klt == '1':
        url = "https://push2.eastmoney.com/api/qt/stock/fflow/kline/get"
        params = {"secid": secid, "fields1": "f1,f2,f3,f7", "klt": "1", "lmt": "0",
                  "fields2": "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65"}
    else:
        url = "https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get"
        params = {"secid": secid, "fields1": "f1,f2,f3,f7", "lmt": str(lmt),
                  "fields2": "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"}
    r = em_get(url, params=params, timeout=8)
    lines = ((r.json().get("data") or {}).get("klines")) or []
    out = []
    for line in lines:
        p = line.split(",")
        if len(p) >= 6:
            out.append({("time" if klt == '1' else "date"): p[0], "main_net": _f(p[1]), "super_big": _f(p[4]) if len(p) > 4 else 0,
                        "big": _f(p[3]), "mid": _f(p[2]), "small": _f(p[5])})
    if not out:
        raise RuntimeError('em flow empty')
    return out


def fetch_fund_flow_120d(code):
    code = normalize_code(code)
    data, src = run_sources(f"ff120_{code}", 'datacenter', [
        ("em_flow_daily", lambda: _ff_em(code, 'd', 120, '')),
        ("sina_flow_daily", lambda: _ff_sina_rows(code, 120))])
    return {"code": code, "data": data or [], "source": src}


def fetch_fund_flow_minute(code):
    """分钟级资金流仅东财提供；其不可用时退化为新浪日度当日净流入（单点）"""
    code = normalize_code(code)

    def sina_today():
        rows = _ff_sina_rows(code, 1)
        for r in rows:
            r["time"] = r.pop("date")
        return rows
    data, src = run_sources(f"ffmin_{code}", 'fund_flow', [
        ("em_flow_minute", lambda: _ff_em(code, '1', 0, '')),
        ("sina_flow_today", sina_today)])
    return {"code": code, "data": data or [], "source": src,
            "note": "sina_flow_today 为当日汇总单点" if str(src).startswith("sina") else ""}


def fetch_sector_fund_flow(kind='industry'):
    """板块资金流（新浪）：industry=行业(申万) concept=概念"""
    fenlei = '0' if kind == 'industry' else '1'

    def sina():
        url = ("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_bk"
               f"?page=1&num=200&sort=netamount&asc=0&fenlei={fenlei}")
        rows = json.loads(http_get(url, SINA_HEADERS, 10).decode('utf-8', 'ignore'))
        out = []
        for r in rows:
            out.append({"name": r.get("name", ""), "net_amount": _f(r.get("netamount")),
                        "inflow": _f(r.get("inamount")), "outflow": _f(r.get("outamount")),
                        "change_pct": round(_f(r.get("avg_changeratio")) * 100, 2),
                        "turnover_rate": _f(r.get("turnover")), "net_ratio": round(_f(r.get("ratioamount")) * 100, 2),
                        "lead_stock": r.get("ts_name", ""), "lead_code": r.get("ts_symbol", ""),
                        "lead_pct": round(_f(r.get("ts_changeratio")) * 100, 2), "kind": kind})
        return out

    def tx():
        return [{"name": b['name'], "net_amount": b['main_net_inflow'], "inflow": 0, "outflow": 0,
                 "change_pct": b['change_pct'], "turnover_rate": b['turnover_rate'], "net_ratio": 0,
                 "lead_stock": b['lead_stock'], "lead_code": b['lead_code'], "lead_pct": b['lead_pct'], "kind": kind}
                for b in _board_from_tx('hy2' if kind == 'industry' else 'gn', kind)]
    return _rs(f"sector_ff_{kind}", 'fund_flow', [("sina_sector_flow", sina), ("tx_sector_rank", tx)]) or []


# ===================== 龙虎榜 / 解禁 =====================

def _lhb_row(r):
    return {"code": r.get("SECURITY_CODE", ""), "name": r.get("SECURITY_NAME_ABBR", ""),
            "reason": r.get("EXPLANATION") or r.get("EXPLAIN", ""), "close": r.get("CLOSE_PRICE", 0),
            "close_price": r.get("CLOSE_PRICE", 0), "pct_change": r.get("CHANGE_RATE", 0),
            "change_pct": r.get("CHANGE_RATE", 0), "turnover_rate": r.get("TURNOVERRATE", 0),
            "total_amount": r.get("ACCUM_AMOUNT", 0), "lhb_buy": r.get("BILLBOARD_BUY_AMT", 0),
            "lhb_sell": r.get("BILLBOARD_SELL_AMT", 0), "lhb_amount": r.get("BILLBOARD_DEAL_AMT", 0),
            "lhb_net_buy": r.get("BILLBOARD_NET_AMT", 0), "net_rate": r.get("DEAL_NET_RATIO", 0),
            "amount_rate": r.get("DEAL_AMOUNT_RATIO", 0), "buy_total": r.get("BILLBOARD_BUY_AMT", 0),
            "sell_total": r.get("BILLBOARD_SELL_AMT", 0), "net_amount": r.get("BILLBOARD_NET_AMT", 0),
            "trade_date": _d10(r.get("TRADE_DATE"))}


def fetch_dragon_tiger_stock(code):
    """个股龙虎榜：上榜记录 + 买卖席位TOP5"""
    code = normalize_code(code)

    def em():
        rows = dc_query("RPT_DAILYBILLBOARD_DETAILSNEW", f'(SECURITY_CODE="{code}")', "TRADE_DATE", "-1", 20)
        res = [_lhb_row(r) for r in rows]
        if not res:
            return res
        try:
            buy = dc_query("RPT_BILLBOARD_DAILYDETAILSBUY", f'(SECURITY_CODE="{code}")', "TRADE_DATE,BUY", "-1,-1", 100)
            sell = dc_query("RPT_BILLBOARD_DAILYDETAILSSELL", f'(SECURITY_CODE="{code}")', "TRADE_DATE,SELL", "-1,-1", 100)
        except Exception:
            buy, sell = [], []
        for r in res:
            d = r["trade_date"]
            r["buy_seats"] = [{"name": s.get("OPERATEDEPT_NAME", ""), "amount": s.get("BUY", 0), "net": s.get("NET", 0)}
                              for s in buy if _d10(s.get("TRADE_DATE")) == d][:5]
            r["sell_seats"] = [{"name": s.get("OPERATEDEPT_NAME", ""), "amount": s.get("SELL", 0), "net": s.get("NET", 0)}
                               for s in sell if _d10(s.get("TRADE_DATE")) == d][:5]
        return res
    return _rs(f"lhb_{code}", 'datacenter', [("em_lhb_stock", em)]) or []


def _lhb_one_day(d):
    """d: YYYY-MM-DD → {stocks, institutions}"""
    flt = f"(TRADE_DATE>='{d}')(TRADE_DATE<='{d}')"
    rows = dc_query("RPT_DAILYBILLBOARD_DETAILSNEW", flt, "BILLBOARD_NET_AMT", "-1", 500)
    if not rows:
        return None
    stocks = [_lhb_row(r) for r in rows]
    insts = []
    for rep, side, col in (("RPT_BILLBOARD_DAILYDETAILSBUY", "0", "BUY"), ("RPT_BILLBOARD_DAILYDETAILSSELL", "1", "SELL")):
        try:
            for s in dc_query(rep, flt, col, "-1", 500):
                insts.append({"code": s.get("SECURITY_CODE", ""), "name": s.get("OPERATEDEPT_NAME", ""), "side": side,
                              "buy_amt": s.get("BUY", 0), "sell_amt": s.get("SELL", 0), "net_amt": s.get("NET", 0),
                              "reason": s.get("EXPLANATION", "")})
        except Exception as e:
            print(f"[DataService] lhb seats {rep}: {e}")
    return {"stocks": stocks, "institutions": insts}


def fetch_dragon_tiger_daily(date=None):
    """全市场龙虎榜（指定日；缺省/无数据则向前回退 3 个交易日）→ {stocks, institutions, trade_date(YYYYMMDD)}"""
    d0 = resolve_trade_date(date)
    cand = [d0] + prev_trade_dates(d0, 3)
    for d in cand:
        dd = f"{d[:4]}-{d[4:6]}-{d[6:]}"
        res = _rs(f"lhb_day_{d}", 'datacenter', [("em_lhb_daily", lambda dd=dd: _lhb_one_day(dd))],
                  validate=lambda r: bool(r and r.get("stocks")))
        if res:
            return {**res, "trade_date": d, "count": len(res["stocks"])}
    return {"stocks": [], "institutions": [], "trade_date": d0, "count": 0}


def fetch_lockup_expiry(code):
    """限售解禁：历史 + 未来（东财 RPT_LIFT_STAGE；单位：股数=万股，市值=万元）"""
    code = normalize_code(code)

    def em():
        rows = dc_query("RPT_LIFT_STAGE", f'(SECURITY_CODE="{code}")', "FREE_DATE", "-1", 40)
        today = datetime.now().strftime("%Y-%m-%d")
        res = {"history": [], "upcoming": []}
        for r in rows:
            fd = _d10(r.get("FREE_DATE"))
            rec = {"free_date": fd, "free_shares": r.get("CURRENT_FREE_SHARES", 0),
                   "free_market_value": r.get("LIFT_MARKET_CAP", 0), "free_ratio": r.get("FREE_RATIO", 0),
                   "total_ratio": r.get("TOTAL_RATIO", 0), "holder_name": r.get("FREE_SHARES_TYPE", ""),
                   "share_type": r.get("FREE_SHARES_TYPE", ""), "unit": "万股/万元"}
            (res["upcoming"] if fd >= today else res["history"]).append(rec)
        res["upcoming"].sort(key=lambda x: x["free_date"])
        return res
    return _rs(f"lockup_{code}", 'datacenter', [("em_lockup", em)],
               validate=lambda r: bool(r and (r["history"] or r["upcoming"]))) or {"history": [], "upcoming": []}


def fetch_lockup_upcoming(days=30):
    """全市场未来 N 天解禁日历"""
    def em():
        now = datetime.now()
        a, b = now.strftime("%Y-%m-%d"), (now + timedelta(days=days)).strftime("%Y-%m-%d")
        rows = dc_query("RPT_LIFT_STAGE", f"(FREE_DATE>='{a}')(FREE_DATE<='{b}')", "FREE_DATE", "1", 200)
        return [{"code": r.get("SECURITY_CODE", ""), "name": r.get("SECURITY_NAME_ABBR", ""),
                 "free_date": _d10(r.get("FREE_DATE")), "free_shares": r.get("CURRENT_FREE_SHARES", 0),
                 "free_market_value": r.get("LIFT_MARKET_CAP", 0), "free_ratio": r.get("FREE_RATIO", 0),
                 "share_type": r.get("FREE_SHARES_TYPE", "")} for r in rows]
    return _rs(f"lockup_up_{days}", 'datacenter', [("em_lockup_cal", em)]) or []


# ===================== 融资融券 / 大宗 / 股东户数 / 分红 =====================

def _margin_sse():
    end = datetime.now()
    url = ("https://query.sse.com.cn/commonSoaQuery.do?isPagination=false&sqlId=RZRQ_HZ_INFO"
           f"&beginDate={(end - timedelta(days=20)).strftime('%Y%m%d')}&endDate={end.strftime('%Y%m%d')}")
    d = http_json(url, {'User-Agent': UA, 'Referer': 'https://www.sse.com.cn/'}, 10)
    rows = (d.get('pageHelp') or {}).get('data') or []
    return [{"date": str(r.get('opDate', '')), "market": "沪市", "rz_balance": r.get('rzye', 0), "rz_buy": r.get('rzmre', 0),
             "rq_balance": r.get('rqylje', 0), "rz_rq_balance": (r.get('rzye', 0) or 0) + (r.get('rqylje', 0) or 0)} for r in rows]


def fetch_margin_market():
    """全市场两融余额历史（东财 → 上交所官方）"""
    def em():
        rows = dc_query("RPTA_RZRQ_LSHJ", "", "DIM_DATE", "-1", 30)
        return [{"date": _d10(r.get("DIM_DATE")), "market": "沪深两市", "rz_balance": r.get("RZYE", 0),
                 "rq_balance": r.get("RQYE", 0), "rz_rq_balance": r.get("RZRQYE", 0), "rz_buy": r.get("RZMRE", 0),
                 "rz_repay": r.get("RZCHE", 0), "rz_net_buy": r.get("RZJME", 0), "index_close": r.get("NEW", 0),
                 "index_pct": r.get("ZDF", 0)} for r in rows]
    return _rs("margin_market", 'datacenter', [("em_margin_market", em), ("sse_margin", _margin_sse)]) or []


def fetch_margin(code):
    """个股融资融券明细（无 code → 全市场汇总）"""
    if not code:
        return fetch_margin_market()
    code = normalize_code(code)

    def em():
        rows = dc_query("RPTA_WEB_RZRQ_GGMX", f'(SCODE="{code}")', "DATE", "-1", 30)
        return [{"date": _d10(r.get("DATE")), "rz_balance": r.get("RZYE", 0), "rz_buy": r.get("RZMRE", 0),
                 "rz_repay": r.get("RZCHE", 0), "rz_net_buy": r.get("RZJME", 0), "rq_balance": r.get("RQYE", 0),
                 "rq_sell": r.get("RQMCL", 0), "rq_repay": r.get("RQCHL", 0), "rq_volume": r.get("RQYL", 0),
                 "rz_rq_balance": r.get("RZRQYE", 0), "close": r.get("SPJ", 0), "change_pct": r.get("ZDF", 0)}
                for r in rows]
    return _rs(f"margin_{code}", 'datacenter', [("em_margin_stock", em)]) or []


def fetch_block_trade(code):
    """大宗交易（无 code → 全市场最近成交）"""
    code = normalize_code(code) if code else ''

    def em():
        flt = f'(SECURITY_CODE="{code}")' if code else ''
        rows = dc_query("RPT_DATA_BLOCKTRADE", flt, "TRADE_DATE", "-1", 30 if code else 60)
        out = []
        for r in rows:
            close_p, deal_p = r.get("CLOSE_PRICE") or 0, r.get("DEAL_PRICE") or 0
            prem = round((deal_p - close_p) / close_p * 100, 2) if close_p > 0 and deal_p > 0 else (r.get("PREMIUM_RATIO") or 0)
            out.append({"code": r.get("SECURITY_CODE", ""), "name": r.get("SECURITY_NAME_ABBR", ""),
                        "trade_date": _d10(r.get("TRADE_DATE")), "deal_price": deal_p,
                        "deal_volume": r.get("DEAL_VOLUME", 0), "deal_amount": r.get("DEAL_AMT", 0),
                        "close_price": close_p, "premium_rate": prem, "buyer": r.get("BUYER_NAME", ""),
                        "seller": r.get("SELLER_NAME", ""), "change_pct": r.get("CHANGE_RATE", 0)})
        return out
    return _rs(f"block_{code or 'all'}", 'datacenter', [("em_block_trade", em)]) or []


def fetch_shareholder_count(code):
    code = normalize_code(code)

    def em():
        rows = dc_query("RPT_F10_EH_HOLDERNUM", f'(SECURITY_CODE="{code}")', "END_DATE", "-1", 20,
                        source='WEB', client='WEB')
        return [{"end_date": _d10(r.get("END_DATE")), "holder_num": r.get("HOLDER_TOTAL_NUM", 0),
                 "holder_num_change": r.get("HOLDER_TOTAL_NUMCHANGE", 0),
                 "holder_num_change_rate": r.get("TOTAL_NUM_RATIO", 0), "avg_shares": r.get("AVG_FREE_SHARES", 0),
                 "avg_market_value": r.get("AVG_HOLD_AMT", 0), "price": r.get("PRICE", 0),
                 "concentration": r.get("HOLD_FOCUS", ""), "notice_date": _d10(r.get("NOTICE_DATE"))} for r in rows]
    return _rs(f"holders_{code}", 'datacenter', [("em_holder_num", em)]) or []


def fetch_dividend(code):
    """分红送转（A股：每10股；港股：东财港股分红）"""
    code = normalize_code(code)
    if market_of(code) == 'hk':
        def hk():
            rows = dc_query("RPT_HKF10_MAIN_DIVBASIC", f'(SECUCODE="{hk_code(code)}.HK")', "NOTICE_DATE", "-1", 30,
                            source='F10', client='PC')
            return [{"report_date": r.get("YEAR", ""), "plan_content": r.get("PLAN_EXPLAIN", ""),
                     "report_type": r.get("REPORT_TYPE", ""), "notice_date": _d10(r.get("NOTICE_DATE")),
                     "ex_date": _d10(r.get("EX_DIVIDEND_DATE")), "record_date": _d10(r.get("DIVIDEND_DATE")),
                     "progress": r.get("PLAN_EXPLAIN", "")} for r in rows]
        return _rs(f"div_{code}", 'datacenter', [("em_hk_dividend", hk)]) or []

    def em():
        rows = dc_query("RPT_SHAREBONUS_DET", f'(SECURITY_CODE="{code}")', "EX_DIVIDEND_DATE", "-1", 30)
        return [{"report_date": _d10(r.get("REPORT_DATE")), "plan_content": r.get("IMPL_PLAN_PROFILE", ""),
                 "bonus_per_share": r.get("PRETAX_BONUS_RMB", 0),     # 每10股派息(元,税前)
                 "transfer_per_share": r.get("IT_RATIO", 0),           # 每10股转增
                 "bonus_ratio": r.get("BONUS_RATIO", 0),               # 每10股送股
                 "notice_date": _d10(r.get("PLAN_NOTICE_DATE")), "ex_date": _d10(r.get("EX_DIVIDEND_DATE")),
                 "record_date": _d10(r.get("EQUITY_RECORD_DATE")), "progress": r.get("ASSIGN_PROGRESS", ""),
                 "dividend_ratio": r.get("DIVIDENT_RATIO", 0), "unit": "每10股"} for r in rows]
    return _rs(f"div_{code}", 'datacenter', [("em_dividend", em)]) or []


# ===================== 新闻（多源）=====================

def _news_em_search(code):
    param = {"uid": "", "keyword": code, "type": ["cmsArticleWebOld"], "client": "web", "clientType": "web",
             "clientVersion": "curr", "param": {"cmsArticleWebOld": {"searchScope": "default", "sort": "default",
                                                                    "pageIndex": 1, "pageSize": 20}}}
    r = em_get("https://search-api-web.eastmoney.com/search/jsonp",
               params={"cb": "cb", "param": json.dumps(param)}, headers={"Referer": "https://so.eastmoney.com/"})
    data = _jsonp(r.text)
    cms = (data.get("result") or {}).get("cmsArticleWebOld") or []
    if isinstance(cms, dict):
        cms = cms.get("list") or []
    return [{"title": _strip_tags(i.get("title", "")), "content": _strip_tags(i.get("content", ""))[:200],
             "time": i.get("date", ""), "source": i.get("mediaName", "") or "东财", "url": i.get("url", "")}
            for i in cms[:20]]


def _news_em_list(code):
    mk = market_of(code)
    mid = '116.' + hk_code(code) if mk == 'hk' else f"{get_market_id(code)}.{code}"
    d = http_json(f"https://np-listapi.eastmoney.com/comm/web/getListInfo?client=web&type=1&mTypeAndCode={mid}"
                  f"&pageSize=20&pageIndex=1&traceId=1", {'User-Agent': UA, 'Referer': 'https://www.eastmoney.com/'}, 10)
    return [{"title": i.get("Art_Title", ""), "content": "", "time": i.get("Art_ShowTime", ""), "source": "东财",
             "url": i.get("Art_Url", "")} for i in ((d.get("data") or {}).get("list") or [])]


def _news_sina(code):
    sym = tc_symbol(code)
    if market_of(sym) != 'cn':
        raise RuntimeError('sina stock news: A股only')
    html = http_get(f"https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllNewsStock.php?symbol={sym}&Page=1",
                    SINA_HEADERS, 10).decode('gbk', 'ignore')
    items = re.findall(r"(\d{4}-\d\d-\d\d)&nbsp;(\d\d:\d\d)&nbsp;+<a[^>]*href='([^']+)'[^>]*>([^<]+)</a>", html)
    return [{"title": t.strip(), "content": "", "time": f"{d} {h}", "source": "新浪财经", "url": u}
            for d, h, u, t in items[:20]]


def fetch_news_stock(code):
    code = normalize_code(code)
    return _rs(f"news_{code}", 'news', [("em_news_search", lambda: _news_em_search(code)),
                                         ("em_news_list", lambda: _news_em_list(code)),
                                         ("sina_news", lambda: _news_sina(code))]) or []


def _gnews_em():
    d = http_json("https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102"
                  f"&sortEnd=&pageSize=40&req_trace={int(time.time() * 1000)}",
                  {'User-Agent': UA, 'Referer': 'https://kuaixun.eastmoney.com/'}, 10)
    return [{"title": i.get("title", ""), "content": i.get("summary", ""), "time": i.get("showTime", ""),
             "source": "东财7x24", "url": f"https://finance.eastmoney.com/a/{i.get('code', '')}.html"}
            for i in ((d.get("data") or {}).get("fastNewsList") or [])]


def _gnews_sina():
    d = http_json("https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=40&zhibo_id=152&tag_id=0&dire=f&dpc=1&type=0",
                  SINA_HEADERS, 10)
    out = []
    for i in (((d.get("result") or {}).get("data") or {}).get("feed") or {}).get("list") or []:
        text = _strip_tags(i.get("rich_text", ""))
        m = re.match(r'^【([^】]+)】', text)
        out.append({"title": m.group(1) if m else text[:40], "content": text, "time": i.get("create_time", ""),
                    "source": "新浪7x24", "url": ""})
    return out


def _gnews_wscn():
    d = http_json("https://api-one-wscn.awtmt.com/apiv1/content/lives?channel=global-channel&limit=40", {'User-Agent': UA}, 10)
    out = []
    for i in (d.get("data") or {}).get("items") or []:
        text = i.get("content_text", "")
        out.append({"title": i.get("title") or (text[:40]), "content": text,
                    "time": datetime.utcfromtimestamp((i.get("display_time") or 0) + 28800).strftime("%Y-%m-%d %H:%M:%S"),
                    "source": "华尔街见闻", "url": i.get("uri", "")})
    return out


def _gnews_jin10():
    d = http_json("https://flash-api.jin10.com/get_flash_list?channel=-8200&vip=1",
                  {'User-Agent': UA, 'x-app-id': 'bVBF4FyRTn5NJF5n', 'x-version': '1.0.0'}, 10)
    out = []
    for i in d.get("data") or []:
        c = _strip_tags((i.get("data") or {}).get("content", ""))
        if c:
            out.append({"title": c[:40], "content": c, "time": i.get("time", ""), "source": "金十数据", "url": ""})
    return out


def fetch_news_global():
    return _rs("news_global2", 'news', [("em_fastnews", _gnews_em), ("sina_zhibo", _gnews_sina),
                                         ("wscn_lives", _gnews_wscn), ("jin10_flash", _gnews_jin10)]) or []


# ===================== 股吧 =====================

def fetch_guba(code):
    code = normalize_code(code)

    def html():
        gc = ('hk' + hk_code(code)) if market_of(code) == 'hk' else code
        text = http_get(f"https://guba.eastmoney.com/list,{gc}.html",
                        {'User-Agent': UA, 'Referer': 'https://guba.eastmoney.com/'}, 10).decode('utf-8', 'ignore')
        i = text.find('article_list=')
        if i < 0:
            raise RuntimeError('guba: no article_list')
        obj, _ = json.JSONDecoder().raw_decode(text[i + len('article_list='):])
        return [{"id": p.get("post_id", ""), "title": p.get("post_title", ""), "content": "",
                 "time": p.get("post_publish_time", ""), "author": p.get("user_nickname", ""),
                 "views": p.get("post_click_count", 0), "comments": p.get("post_comment_count", 0),
                 "url": f"https://guba.eastmoney.com/news,{gc},{p.get('post_id', '')}.html"}
                for p in (obj.get("re") or [])[:30]]

    def api():
        d = http_json(f"https://gbapi.eastmoney.com/webarticlelist/api/Article/Articlelist?code={code}&ps=30&p=1&type=0",
                      {'User-Agent': UA, 'Referer': 'https://guba.eastmoney.com/'}, 10)
        return [{"id": p.get("post_id", ""), "title": p.get("post_title", ""), "content": "",
                 "time": p.get("post_publish_time", ""), "author": p.get("user_nickname", ""),
                 "views": p.get("post_click_count", 0), "comments": p.get("post_comment_count", 0), "url": ""}
                for p in (d.get("re") or [])]
    return _rs(f"guba_{code}", 'news', [("em_guba_html", html), ("em_guba_api", api)]) or []


# ===================== 财务报表（东财 F10，A股/港股）=====================

_BS_NAMES = {'MONETARYFUNDS': '货币资金', 'ACCOUNTS_RECE': '应收账款', 'NOTE_ACCOUNTS_RECE': '应收票据及应收账款',
             'PREPAYMENT': '预付款项', 'INVENTORY': '存货', 'TOTAL_CURRENT_ASSETS': '流动资产合计',
             'FIXED_ASSET': '固定资产', 'CIP': '在建工程', 'INTANGIBLE_ASSET': '无形资产',
             'TOTAL_NONCURRENT_ASSETS': '非流动资产合计', 'TOTAL_ASSETS': '资产总计', 'ACCOUNTS_PAYABLE': '应付账款',
             'CONTRACT_LIAB': '合同负债', 'TOTAL_CURRENT_LIAB': '流动负债合计', 'TOTAL_NONCURRENT_LIAB': '非流动负债合计',
             'TOTAL_LIABILITIES': '负债合计', 'SHARE_CAPITAL': '股本', 'CAPITAL_RESERVE': '资本公积',
             'SURPLUS_RESERVE': '盈余公积', 'UNASSIGN_RPOFIT': '未分配利润', 'TOTAL_PARENT_EQUITY': '归母所有者权益',
             'MINORITY_EQUITY': '少数股东权益', 'TOTAL_EQUITY': '所有者权益合计', 'TOTAL_LIAB_EQUITY': '负债和权益总计'}
_INC_NAMES = {'TOTAL_OPERATE_INCOME': '营业总收入', 'OPERATE_INCOME': '营业收入', 'TOTAL_OPERATE_COST': '营业总成本',
              'OPERATE_COST': '营业成本', 'OPERATE_TAX_ADD': '税金及附加', 'SALE_EXPENSE': '销售费用',
              'MANAGE_EXPENSE': '管理费用', 'RESEARCH_EXPENSE': '研发费用', 'FINANCE_EXPENSE': '财务费用',
              'INVEST_INCOME': '投资收益', 'OPERATE_PROFIT': '营业利润', 'TOTAL_PROFIT': '利润总额',
              'INCOME_TAX': '所得税', 'NETPROFIT': '净利润', 'PARENT_NETPROFIT': '归母净利润',
              'DEDUCT_PARENT_NETPROFIT': '扣非归母净利润', 'BASIC_EPS': '基本每股收益',
              'DILUTED_EPS': '稀释每股收益', 'TOTAL_COMPRE_INCOME': '综合收益总额'}
_CF_NAMES = {'SALES_SERVICES': '销售商品、提供劳务收到的现金', 'TOTAL_OPERATE_INFLOW': '经营活动现金流入小计',
             'TOTAL_OPERATE_OUTFLOW': '经营活动现金流出小计', 'NETCASH_OPERATE': '经营活动现金流量净额',
             'CONSTRUCT_LONG_ASSET': '购建长期资产支付的现金', 'TOTAL_INVEST_INFLOW': '投资活动现金流入小计',
             'TOTAL_INVEST_OUTFLOW': '投资活动现金流出小计', 'NETCASH_INVEST': '投资活动现金流量净额',
             'TOTAL_FINANCE_OUTFLOW': '筹资活动现金流出小计', 'NETCASH_FINANCE': '筹资活动现金流量净额',
             'CCE_ADD': '现金及等价物净增加额', 'END_CCE': '期末现金及等价物余额'}


def _fin_a(code):
    sec = secucode_of(code)
    res = {"balance_sheet": [], "income_statement": [], "cash_flow": [], "indicators": []}
    for key, rep, names in (("balance_sheet", "RPT_F10_FINANCE_GBALANCE", _BS_NAMES),
                            ("income_statement", "RPT_F10_FINANCE_GINCOME", _INC_NAMES),
                            ("cash_flow", "RPT_F10_FINANCE_GCASHFLOW", _CF_NAMES)):
        rows = dc_query(rep, f'(SECUCODE="{sec}")', "REPORT_DATE", "-1", 4, source='HSF10', client='PC')
        for r in rows:
            items = [{"name": cn, "field": en, "value": r.get(en)} for en, cn in names.items() if r.get(en) is not None]
            res[key].append({"period": _d10(r.get("REPORT_DATE")), "report_type": r.get("REPORT_DATE_NAME", ""), "items": items})
    try:
        for r in dc_query("RPT_F10_FINANCE_MAINFINADATA", f'(SECUCODE="{sec}")', "REPORT_DATE", "-1", 8, source='HSF10', client='PC'):
            res["indicators"].append({"period": _d10(r.get("REPORT_DATE")), "eps": r.get("EPSJB"), "bps": r.get("BPS"),
                                      "roe": r.get("ROEJQ"), "gross_margin": r.get("XSMLL"), "net_margin": r.get("XSJLL"),
                                      "debt_ratio": r.get("ZCFZL"), "revenue": r.get("TOTALOPERATEREVE"),
                                      "revenue_yoy": r.get("TOTALOPERATEREVETZ"), "net_profit": r.get("PARENTNETPROFIT"),
                                      "net_profit_yoy": r.get("PARENTNETPROFITTZ")})
    except Exception:
        pass
    if not any(res[k] for k in ("balance_sheet", "income_statement", "cash_flow")):
        raise RuntimeError('fin empty')
    return res


def _fin_hk(code):
    sec = f"{hk_code(code)}.HK"
    res = {"balance_sheet": [], "income_statement": [], "cash_flow": [], "indicators": []}
    for key, rep in (("balance_sheet", "RPT_HKF10_FN_BALANCE_PC"), ("income_statement", "RPT_HKF10_FN_INCOME_PC"),
                     ("cash_flow", "RPT_HKF10_FN_CASHFLOW_PC")):
        rows = dc_query(rep, f'(SECUCODE="{sec}")', "REPORT_DATE", "-1", 300, source='F10', client='PC')
        periods = {}
        for r in rows:
            periods.setdefault(_d10(r.get("REPORT_DATE")), []).append(
                {"name": r.get("STD_ITEM_NAME", ""), "field": r.get("STD_ITEM_CODE", ""), "value": r.get("AMOUNT")})
        for p in sorted(periods, reverse=True)[:4]:
            res[key].append({"period": p, "report_type": "", "items": periods[p]})
    try:
        for r in dc_query("RPT_HKF10_FN_MAININDICATOR", f'(SECUCODE="{sec}")', "STD_REPORT_DATE", "-1", 8, source='F10', client='PC'):
            res["indicators"].append({"period": _d10(r.get("STD_REPORT_DATE")), "eps": r.get("BASIC_EPS"), "bps": r.get("BPS"),
                                      "roe": r.get("ROE_AVG"), "gross_margin": r.get("GROSS_PROFIT_RATIO"),
                                      "net_margin": r.get("NET_PROFIT_RATIO"), "debt_ratio": r.get("DEBT_ASSET_RATIO"),
                                      "revenue": r.get("OPERATE_INCOME"), "revenue_yoy": r.get("OPERATE_INCOME_YOY"),
                                      "net_profit": r.get("HOLDER_PROFIT"), "net_profit_yoy": r.get("HOLDER_PROFIT_YOY")})
    except Exception:
        pass
    if not any(res[k] for k in ("balance_sheet", "income_statement", "cash_flow")):
        raise RuntimeError('hk fin empty')
    return res


def fetch_financial_statements(code):
    code = normalize_code(code)
    fn = _fin_hk if market_of(code) == 'hk' else _fin_a
    return _rs(f"fin_{code}", 'f10', [("em_f10_statements", lambda: fn(code))]) or \
        {"balance_sheet": [], "income_statement": [], "cash_flow": [], "indicators": []}


# ===================== 公告（巨潮 → 东财 → 深交所）=====================

def _cninfo_org(code):
    key = f"cninfo_org_{code}"
    c = cache_get_stale(key, 30 * 86400)
    if c:
        return c
    t = http_post("https://www.cninfo.com.cn/new/information/topSearch/query", data={'keyWord': code, 'maxNum': 5},
                  headers={'Referer': 'https://www.cninfo.com.cn/'}).decode('utf-8', 'ignore')
    arr = json.loads(t)
    hit = next((x for x in arr if x.get('code') == code), arr[0] if arr else None)
    if not hit or not hit.get('orgId'):
        raise RuntimeError('cninfo org not found')
    cache_set(key, hit['orgId'])
    return hit['orgId']


def _ann_cninfo(code):
    org = _cninfo_org(code)
    col = 'hke' if market_of(code) == 'hk' else ('sse' if code.startswith(('6', '9')) else 'szse')
    form = {'stock': f"{code},{org}", 'tabName': 'fulltext', 'pageSize': 20, 'pageNum': 1, 'column': col,
            'category': '', 'plate': '', 'seDate': '', 'searchkey': '', 'secid': '', 'sortName': '', 'sortType': '',
            'isHLtitle': 'true'}
    d = json.loads(http_post("https://www.cninfo.com.cn/new/hisAnnouncement/query", data=form,
                             headers={'Referer': 'https://www.cninfo.com.cn/new/disclosure'}).decode('utf-8', 'ignore'))
    out = []
    for a in d.get('announcements') or []:
        ms = a.get('announcementTime') or 0
        out.append({'title': _strip_tags(a.get('announcementTitle', '')),
                    'time': datetime.utcfromtimestamp(ms / 1000 + 28800).strftime('%Y-%m-%d') if ms else '',
                    'type': a.get('announcementTypeName') or '',
                    'url': "https://static.cninfo.com.cn/" + (a.get('adjunctUrl') or ''), 'source': 'cninfo'})
    return out


def _ann_em(code):
    typ = 'H' if market_of(code) == 'hk' else 'A'
    d = http_json(f"https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=20&page_index=1&ann_type={typ}"
                  f"&client_source=web&stock_list={code}&f_node=0&s_node=0",
                  {'User-Agent': UA, 'Referer': 'https://data.eastmoney.com/'}, 10)
    out = []
    for i in (d.get('data') or {}).get('list') or []:
        cols = i.get('columns') or []
        out.append({'title': i.get('title_ch') or i.get('title', ''), 'time': str(i.get('notice_date') or i.get('display_time', ''))[:10],
                    'type': ','.join(c.get('column_name', '') for c in cols if isinstance(c, dict)),
                    'url': f"https://data.eastmoney.com/notices/detail/{code}/{i.get('art_code', '')}.html", 'source': 'eastmoney'})
    return out


def _ann_szse(code):
    if not code.startswith(('0', '3')):
        raise RuntimeError('szse only')
    d = json.loads(http_post("https://www.szse.cn/api/disc/announcement/annList",
                             json_body={"seDate": ["", ""], "stock": [code], "channelCode": ["listedNotice_disc"],
                                        "pageSize": 20, "pageNum": 1},
                             headers={'Referer': 'https://www.szse.cn/'}).decode('utf-8', 'ignore'))
    return [{'title': a.get('title', ''), 'time': _d10(a.get('publishTime')), 'type': '',
             'url': "https://disc.static.szse.cn/download" + (a.get('attachPath') or ''), 'source': 'szse'}
            for a in d.get('data') or []]


def fetch_announce_stock(code):
    code = normalize_code(code)
    return _rs(f"announce_{code}", 'announce', [("cninfo_ann", lambda: _ann_cninfo(code)),
                                                 ("em_ann", lambda: _ann_em(code)),
                                                 ("szse_ann", lambda: _ann_szse(code))]) or []


# ===================== 搜索（腾讯 smartbox → 东财 suggest → 新浪 suggest）=====================

def _search_tx(q):
    t = http_get("https://smartbox.gtimg.cn/s3/?v=2&t=all&q=" + urllib.parse.quote(q), TX_HEADERS, 8).decode('utf-8', 'ignore')
    m = re.search(r'v_hint="([^"]*)"', t)
    if not m or not m.group(1) or m.group(1) == 'N':
        raise RuntimeError('smartbox empty')
    raw = json.loads('"' + m.group(1).replace('"', '\\"') + '"') if '\\u' in m.group(1) else m.group(1)
    out = []
    for item in raw.split('^'):
        p = item.split('~')
        if len(p) < 5:
            continue
        mk, code, name, _, typ = p[0], p[1], p[2], p[3], p[4]
        if mk in ('sh', 'sz', 'bj'):
            out.append({"code": code, "name": name, "market": "cn", "symbol": mk + code, "type": typ})
        elif mk == 'hk':
            out.append({"code": code, "name": name, "market": "hk", "symbol": "hk" + code, "type": typ})
        elif mk == 'us':
            c = code.split('.')[0].upper()
            out.append({"code": c, "name": name, "market": "us", "symbol": "us" + c, "type": typ})
    return out[:20]


def _search_em(q):
    d = http_json("https://searchapi.eastmoney.com/api/suggest/get?type=14&token=D43BF722C8E33BDC906FB84D85E326E8"
                  f"&count=15&input={urllib.parse.quote(q)}", {'User-Agent': UA, 'Referer': 'https://www.eastmoney.com/'}, 8)
    out = []
    for r in ((d.get("QuotationCodeTable") or {}).get("Data")) or []:
        cls = r.get("Classify", "")
        c = r.get("Code", "")
        if cls == 'HK':
            out.append({"code": c, "name": r.get("Name", ""), "market": "hk", "symbol": "hk" + c, "type": r.get("SecurityTypeName", "")})
        elif cls in ('AStock', 'UniversalIndex', 'Index', 'Fund'):
            mkt = 'sh' if r.get("MktNum") == '1' else 'sz'
            out.append({"code": c, "name": r.get("Name", ""), "market": "cn", "symbol": mkt + c, "type": r.get("SecurityTypeName", "")})
        elif cls == 'UsStock':
            out.append({"code": c.upper(), "name": r.get("Name", ""), "market": "us", "symbol": "us" + c.upper(), "type": r.get("SecurityTypeName", "")})
    if not out:
        raise RuntimeError('em suggest empty')
    return out


def fetch_search(q):
    q = (q or '').strip()
    if not q:
        return []
    return _rs(f"search_{q}", 'news', [("tx_smartbox", lambda: _search_tx(q)), ("em_suggest", lambda: _search_em(q))],
               stale_age=86400) or []




# ===================== 全市场快照（腾讯代码段扫描）=====================

def _all_code_symbols():
    syms = []
    syms += [f"sh{c}" for c in range(600000, 606000)]
    syms += [f"sh{c}" for c in range(688000, 690000)]
    syms += [f"sz{c:06d}" for c in range(1, 4000)]
    syms += [f"sz{c}" for c in range(300000, 302000)]
    syms += [f"bj{c}" for c in range(920000, 921000)]
    return syms


_ALL_SYMBOLS = _all_code_symbols()
_snapshot_lock = threading.Lock()


def _scan_batch(batch):
    for attempt in range(2):
        try:
            return _tencent_batch(batch, timeout=12)
        except Exception as e:
            if attempt == 1:
                print(f"[DataService] scan batch error: {e}")
    return []


def fetch_snapshot():
    """全市场快照 → 原始腾讯 dict 列表（约 5500 只，0.5~2s）。20s 缓存，多线程并发只扫一次。"""
    key = "snapshot_raw"
    cached = cache_get(key, 'realtime')
    if cached:
        return cached
    with _snapshot_lock:
        cached = cache_get(key, 'realtime')
        if cached:
            return cached
        batches = [_ALL_SYMBOLS[i:i + 600] for i in range(0, len(_ALL_SYMBOLS), 600)]
        rows = []
        try:
            with ThreadPoolExecutor(max_workers=6) as ex:
                for part in ex.map(_scan_batch, batches):
                    rows.extend(part)
        except Exception as e:
            print(f"[DataService] snapshot error: {e}")
        # 去除价格<=0 已在解析阶段完成；数量过少视为失败，退回旧数据
        if len(rows) >= 3000:
            cache_set(key, rows)
            return rows
        stale = cache_get_stale(key, 12 * 3600)
        return stale or rows


def fetch_all_stocks():
    """全市场行情（给隔夜套利/选股用）。
    单位：amount=元，volume=手，total_mv/circ_mv=亿元。"""
    out = []
    for s in fetch_snapshot():
        out.append({
            'code': s['code'], 'name': s['name'],
            'close': s['price'], 'pre_close': s['pre_close'],
            'open': s['open'], 'high': s['high'], 'low': s['low'],
            'pct_chg': s['change_pct'],
            'volume': float(s['volume']),
            'amount': s['amount'] * 10000.0,
            'turnover_rate': s['turnover_rate'],
            'volume_ratio': s['volume_ratio'],
            'total_mv': s['mcap_yi'], 'circ_mv': s['float_mcap_yi'],
            'pe': s['pe_ttm'], 'pb': s['pb'],
            'limit_up_price': s['limit_up'], 'limit_down_price': s['limit_down'],
            'time': s['time'],
        })
    return out


def fetch_market_overview(date_str=None):
    """涨跌家数 / 总成交额（基于全市场快照）"""
    rows = fetch_snapshot()
    if not rows:
        return {"up_count": 0, "down_count": 0, "flat_count": 0, "total": 0}
    up = sum(1 for r in rows if r['change_pct'] > 0)
    down = sum(1 for r in rows if r['change_pct'] < 0)
    flat = len(rows) - up - down
    amount_yi = sum(r['amount'] for r in rows) / 10000.0  # 万元→亿元
    bins = {"<-9": 0, "-9~-6": 0, "-6~-3": 0, "-3~0": 0, "0": 0, "0~3": 0, "3~6": 0, "6~9": 0, ">9": 0}
    for r in rows:
        p = r['change_pct']
        if p < -9: bins["<-9"] += 1
        elif p < -6: bins["-9~-6"] += 1
        elif p < -3: bins["-6~-3"] += 1
        elif p < 0: bins["-3~0"] += 1
        elif p == 0: bins["0"] += 1
        elif p < 3: bins["0~3"] += 1
        elif p < 6: bins["3~6"] += 1
        elif p <= 9: bins["6~9"] += 1
        else: bins[">9"] += 1
    # 与看板一致的 9 档（涨停>=9.5 / 5~9.5 / 1~5 / 0~1 / 平 / ...）
    d9 = [0] * 9
    for r in rows:
        p = r['change_pct']
        if p >= 9.5: d9[0] += 1
        elif p >= 5: d9[1] += 1
        elif p >= 1: d9[2] += 1
        elif p > 0: d9[3] += 1
        elif p == 0: d9[4] += 1
        elif p > -1: d9[5] += 1
        elif p > -5: d9[6] += 1
        elif p > -9.5: d9[7] += 1
        else: d9[8] += 1
    ts = max((r['time'] for r in rows), default='')
    return {"up_count": up, "down_count": down, "flat_count": flat, "total": len(rows),
            "dist9": d9,
            "total_amount_yi": round(amount_yi, 2), "distribution": bins,
            "trade_date": date_str or (ts[:8] if ts else ''), "update_time": ts}


INDEX_LIST = [('sh000001', '上证指数'), ('sz399001', '深证成指'), ('sz399006', '创业板指'),
              ('sh000300', '沪深300'), ('sh000688', '科创50'), ('sh000905', '中证500'),
              ('sh000016', '上证50'), ('bj899050', '北证50')]


HK_INDEX_LIST = [('hkHSI', '恒生指数'), ('hkHSCEI', '国企指数'), ('hkHSTECH', '恒生科技指数')]
US_INDEX_LIST = [('us.DJI', '道琼斯'), ('us.IXIC', '纳斯达克'), ('us.INX', '标普500')]


def fetch_indices(market='cn'):
    """指数行情。market: cn(A股) / hk(港股) / us(美股) / all"""
    if market == 'all':
        out = []
        for m in ('cn', 'hk', 'us'):
            out.extend(fetch_indices(m))
        return out
    lst = {'cn': INDEX_LIST, 'hk': HK_INDEX_LIST, 'us': US_INDEX_LIST}.get(market, INDEX_LIST)
    syms = [s for s, _ in lst]
    key = f"indices_{market}"
    cached = cache_get(key, 'realtime')
    if cached:
        return cached
    out = []
    try:
        rows = _tencent_batch(syms)
        if len(rows) < len(syms) and market == 'cn':
            have = {r.get('symbol') for r in rows}
            rows += [r for r in _quote_sina([x for x in syms if x not in have]) if r.get('symbol') not in have]
        for r in rows:
            out.append({'code': r['code'], 'name': r['name'], 'price': r['price'],
                        'change_pct': r['change_pct'], 'change': r['change_amt'],
                        'high': r['high'], 'low': r['low'], 'open': r['open'],
                        'pre_close': r['pre_close'], 'amount': r['amount'], 'time': r['time'],
                        'market': market})
    except Exception as e:
        print(f"[DataService] indices error: {e}")
    if out:
        cache_set(key, out)
        return out
    return cache_get_stale(key, 3600) or []



# ===================== 涨停池 / 跌停池 / 炸板池（东财 push2ex）=====================

def resolve_trade_date(date_str):
    """把任意日期落到 <= 该日的最近一个交易日（节假日/周末自动回退）"""
    d = _norm_date(date_str)
    cal = get_trade_calendar()
    if not d:
        return cal[-1] if cal else datetime.now().strftime('%Y%m%d')
    if d in cal:
        return d
    earlier = [x for x in cal if x <= d]
    return earlier[-1] if earlier else d


def _fmt_t(v):
    try:
        return str(int(v)).zfill(6)
    except (TypeError, ValueError):
        return ''


def _fetch_pool(api, date_str, sort):
    """返回 (pool list, qdate)。push2ex 对非交易日返回最近交易日数据，所以必须先 resolve_trade_date"""
    url = (f"https://push2ex.eastmoney.com/{api}?ut={PUSH2EX_UT}&dpt=wz.ztzt"
           f"&Pageindex=0&pagesize=1000&sort={sort}&date={date_str}")
    last_err = None
    for attempt in range(3):
        try:
            d = http_json(url, EM_HEADERS, 10)
            data = d.get('data') or {}
            return data.get('pool') or [], str(data.get('qdate') or date_str)
        except Exception as e:
            last_err = e
            time.sleep(0.4 * (attempt + 1))
    print(f"[DataService] {api} error: {last_err}")
    raise last_err


def _pool_cached(api, date_str, sort):
    key = f"pool_{api}_{date_str}"
    cached = cache_get(key, 'realtime')
    if cached is not None:
        return cached
    try:
        pool, qdate = _fetch_pool(api, date_str, sort)
    except Exception:
        stale = cache_get_stale(key, 12 * 3600)
        return stale if stale is not None else []
    # 请求的日期与返回日期不符（超出历史范围/非交易日）→ 视为无数据
    if qdate != date_str:
        pool = []
    cache_set(key, pool)
    return pool


def _em_limit_up(date_str):
    stocks = []
    for r in _pool_cached('getTopicZTPool', date_str, 'fbt:asc'):
        lbc = int(r.get('lbc') or 1)
        stocks.append({
            "code": str(r.get('c', '')), "name": str(r.get('n', '')),
            "pct_chg": round(float(r.get('zdp') or 0), 2),
            "close": round((r.get('p') or 0) / 1000.0, 3),
            "amount": float(r.get('amount') or 0),
            "turnover_ratio": round(float(r.get('hs') or 0), 2),
            "limit_times": lbc,
            "first_time": _fmt_t(r.get('fbt')), "last_time": _fmt_t(r.get('lbt')),
            "open_times": int(r.get('zbc') or 0),
            "industry": str(r.get('hybk', '')), "tag": str(r.get('hybk', '')),
            "circ_mv": float(r.get('ltsz') or 0), "seal_amount": float(r.get('fund') or 0),
            "status": f"{lbc}连板" if lbc > 1 else "",
        })
    return stocks


def _em_limit_down(date_str):
    stocks = []
    for r in _pool_cached('getTopicDTPool', date_str, 'fund:asc'):
        days = int(r.get('days') or 1)
        stocks.append({
            "code": str(r.get('c', '')), "name": str(r.get('n', '')),
            "pct_chg": round(float(r.get('zdp') or 0), 2),
            "close": round((r.get('p') or 0) / 1000.0, 3),
            "amount": float(r.get('amount') or 0),
            "turnover_ratio": round(float(r.get('hs') or 0), 2),
            "limit_times": days, "last_time": _fmt_t(r.get('lbt')),
            "open_times": int(r.get('oc') or 0),
            "industry": str(r.get('hybk', '')), "tag": str(r.get('hybk', '')),
            "seal_amount": float(r.get('fund') or 0),
            "status": f"{days}连跌停" if days > 1 else "",
        })
    return stocks


def _em_broken(date_str):
    stocks = []
    for r in _pool_cached('getTopicZBPool', date_str, 'fbt:asc'):
        zt = r.get('zttj') or {}
        stocks.append({
            "code": str(r.get('c', '')), "name": str(r.get('n', '')),
            "pct_chg": round(float(r.get('zdp') or 0), 2),
            "close": round((r.get('p') or 0) / 1000.0, 3),
            "amount": float(r.get('amount') or 0),
            "turnover_ratio": round(float(r.get('hs') or 0), 2),
            "limit_times": int(zt.get('days') or 0),
            "first_time": _fmt_t(r.get('fbt')),
            "open_times": int(r.get('zbc') or 1),
            "amplitude": round(float(r.get('zf') or 0), 2),
            "industry": str(r.get('hybk', '')),
            "tag": "炸板", "status": "炸板",
        })
    return stocks


# ---- 同花顺涨跌停池（东财 push2ex 不可用/无数据时的兜底；历史较长）----
THS_POOL_FIELD = "199112,10,9001,330323,330324,330325,9002,330329,133971,133970,1968584,3475914,9003,9004"
THS_HEADERS = {'User-Agent': UA, 'Referer': 'https://data.10jqka.com.cn/'}


def _ths_hms(ts):
    try:
        t = datetime.utcfromtimestamp(int(ts) + 8 * 3600)
        return t.strftime('%H%M%S')
    except (TypeError, ValueError, OverflowError):
        return ''


def _ths_pool_rows(kind, date_str):
    """kind: limit_up_pool / lower_limit_pool / open_limit_pool"""
    rows, page = [], 1
    while page <= 6:
        url = (f"https://data.10jqka.com.cn/dataapi/limit_up/{kind}?page={page}&limit=200&field={THS_POOL_FIELD}"
               f"&filter=HS,GEM2STAR&order_field=330324&order_type=0&date={date_str}")
        d = http_json(url, THS_HEADERS, 10)
        data = d.get('data') or {}
        info = data.get('info') or []
        rows.extend(info)
        total = int((data.get('page') or {}).get('total') or 0)
        if not info or len(rows) >= total:
            break
        page += 1
    return rows


def _ths_pool(kind, date_str):
    key = f"thspool_{kind}_{date_str}"
    cached = cache_get(key, 'realtime')
    if cached is not None:
        return cached
    try:
        rows = _ths_pool_rows(kind, date_str)
    except Exception as e:
        _src_mark('ths_pool', False, e)
        stale = cache_get_stale(key, 12 * 3600)
        return stale if stale is not None else []
    _src_mark('ths_pool', True)
    cache_set(key, rows)
    return rows


def _ths_boards(r):
    try:
        return max(1, int(r.get('high_days_value') or 1) & 0xFFFF)
    except (TypeError, ValueError):
        return 1


def _ths_limit_up(date_str):
    out = []
    for r in _ths_pool('limit_up_pool', date_str):
        lb = _ths_boards(r)
        reason = str(r.get('reason_type') or '')
        out.append({
            "code": str(r.get('code', '')), "name": str(r.get('name', '')),
            "pct_chg": round(float(r.get('change_rate') or 0), 2),
            "close": float(r.get('latest') or 0),
            "amount": 0.0,
            "turnover_ratio": round(float(r.get('turnover_rate') or 0), 2),
            "limit_times": lb,
            "first_time": _ths_hms(r.get('first_limit_up_time')), "last_time": _ths_hms(r.get('last_limit_up_time')),
            "open_times": int(r.get('open_num') or 0),
            "industry": reason.split('+')[0] if reason else '', "tag": reason,
            "circ_mv": float(r.get('currency_value') or 0), "seal_amount": float(r.get('order_amount') or 0),
            "limit_up_type": str(r.get('limit_up_type') or ''),
            "status": f"{lb}连板" if lb > 1 else "",
        })
    return out


def _ths_limit_down(date_str):
    out = []
    for r in _ths_pool('lower_limit_pool', date_str):
        out.append({
            "code": str(r.get('code', '')), "name": str(r.get('name', '')),
            "pct_chg": round(float(r.get('change_rate') or 0), 2),
            "close": float(r.get('latest') or 0), "amount": 0.0,
            "turnover_ratio": round(float(r.get('turnover_rate') or 0), 2),
            "limit_times": 1, "last_time": "", "open_times": 0,
            "industry": "", "tag": "", "seal_amount": 0.0, "status": "",
        })
    return out


def _ths_broken(date_str):
    out = []
    for r in _ths_pool('open_limit_pool', date_str):
        out.append({
            "code": str(r.get('code', '')), "name": str(r.get('name', '')),
            "pct_chg": round(float(r.get('change_rate') or 0), 2),
            "close": float(r.get('latest') or 0), "amount": 0.0,
            "turnover_ratio": round(float(r.get('turnover_rate') or 0), 2),
            "limit_times": 0, "first_time": _ths_hms(r.get('first_limit_up_time')),
            "open_times": int(r.get('open_num') or 1), "amplitude": 0.0,
            "industry": "", "tag": "炸板", "status": "炸板",
        })
    return out


def _pool_multi(name, date_str, em_fn, ths_fn):
    """东财 push2ex → 同花顺，任一有数据即返回"""
    key = f"poolmulti_{name}_{date_str}"
    cached = cache_get(key, 'realtime')
    if cached is not None:
        return cached
    for src, fn in (('em_push2ex', em_fn), ('ths_pool', ths_fn)):
        try:
            r = fn(date_str)
            if r:
                for x in r:
                    x.setdefault('source', src)
                cache_set(key, r)
                return r
        except Exception as e:
            print(f"[DataService] pool {name} {src} error: {e}")
    return []


def fetch_limit_up(date_str):
    date_str = resolve_trade_date(date_str)
    return _pool_multi('zt', date_str, _em_limit_up, _ths_limit_up)


def fetch_limit_down(date_str):
    date_str = resolve_trade_date(date_str)
    return _pool_multi('dt', date_str, _em_limit_down, _ths_limit_down)


def fetch_broken_board(date_str):
    date_str = resolve_trade_date(date_str)
    return _pool_multi('zb', date_str, _em_broken, _ths_broken)


def fetch_board_ladder(date_str):
    date_str = resolve_trade_date(date_str)
    up = fetch_limit_up(date_str)
    if not up:
        return {"ladder": [], "highest_board": 0, "first_board_count": 0}
    max_board = max(s['limit_times'] for s in up)
    ladder = []
    for level in sorted({s['limit_times'] for s in up if s['limit_times'] >= 2}, reverse=True):
        stocks = [{
            "code": s['code'], "name": s['name'], "close": s['close'], "pct_chg": s['pct_chg'],
            "amount": s['amount'], "turnover_ratio": s['turnover_ratio'], "tag": s['industry'],
            "status": f"{level}连板", "first_time": s['first_time'], "last_time": s['last_time'],
        } for s in up if s['limit_times'] == level]
        ladder.append({"level": level, "count": len(stocks), "stocks": stocks})
    return {"ladder": ladder, "highest_board": max_board,
            "first_board_count": sum(1 for s in up if s['limit_times'] == 1)}


def fetch_market_stats(date_str):
    date_str = resolve_trade_date(date_str)
    up = fetch_limit_up(date_str)
    down = fetch_limit_down(date_str)
    broken = fetch_broken_board(date_str)
    highest = max([s.get('limit_times', 0) for s in up], default=0)
    total = len(up) + len(broken)
    broken_rate = len(broken) / total * 100 if total > 0 else 0
    return {"trade_date": date_str, "limit_up_count": len(up), "limit_down_count": len(down),
            "broken_count": len(broken), "highest_board": highest,
            "broken_rate": round(broken_rate, 1),
            "seal_ratio": f"{len(up)}:{len(down)}" if up or down else ""}


# ===================== 近N日涨停筛查（腾讯日K推导）=====================

def _had_limit_up(code, days):
    try:
        rows = fetch_kline_tencent(code, 'daily', days + 1, adjust='')
    except Exception:
        return False
    if len(rows) < 2:
        return False
    thr = 0.097 if not code.startswith(('30', '68')) else 0.195  # 主板10% / 创业板科创板20%
    if code.startswith(('4', '8', '92')):
        thr = 0.295  # 北交所30%
    for prev, cur in zip(rows[:-1], rows[1:]):
        if prev['close'] > 0 and cur['close'] / prev['close'] - 1 >= thr:
            return True
    return False


def fetch_recent_limit_up(codes, days=20):
    """从候选代码里筛出近 days 个交易日出现过涨停（收盘涨幅>=9.7%）的股票"""
    codes = [normalize_code(c) for c in codes if c.strip() and market_of(c) == 'cn']
    result = []
    with ThreadPoolExecutor(max_workers=8) as ex:
        flags = list(ex.map(lambda c: _had_limit_up(c, days), codes))
    for c, f in zip(codes, flags):
        if f:
            result.append(c)
    return result



# ===================== 个股基础信息（腾讯 + 东财 datacenter）=====================

def fetch_stock_info_em(code):
    """个股信息：行情源推导（总/流通市值、PE/PB），港股/美股同样适用"""
    cache_key = f"stock_info_{code}"
    cached = cache_get(cache_key, 'f10')
    if cached:
        return cached
    q = fetch_quote([code])
    if not q:
        return {}
    s = q[0]
    price = s.get('price') or 1
    result = {
        "code": s['code'], "name": s['name'], "industry": "", "market": s.get('market', 'cn'),
        "currency": s.get('currency', 'CNY'),
        "total_shares": round(s.get('mcap_yi', 0) * 1e8 / price),
        "float_shares": round(s.get('float_mcap_yi', 0) * 1e8 / price),
        "total_mv": s.get('mcap_yi', 0) * 1e8, "float_mv": s.get('float_mcap_yi', 0) * 1e8,
        "pe_ttm": s.get('pe_ttm', 0), "pe_static": s.get('pe_static', 0), "pb": s.get('pb', 0),
        "source": s.get('source', 'tencent'),
    }
    for k in ('en_name', 'high_52w', 'low_52w'):
        if s.get(k):
            result[k] = s[k]
    cache_set(cache_key, result)
    return result


def _f10_hk(code, result):
    sec = f"{hk_code(code)}.HK"
    try:
        rows = dc_query("RPT_HKF10_INFO_ORGPROFILE", f'(SECUCODE="{sec}")', size=1, source='F10', client='PC')
        if rows:
            r = rows[0]
            result.update({"industry": r.get("BELONG_INDUSTRY", "") or "", "chairman": r.get("CHAIRMAN", ""),
                           "listing_date": _d10(r.get("LISTING_DATE")), "org_name": r.get("ORG_NAME", ""),
                           "business": (r.get("ORG_PROFILE") or "")[:300]})
    except Exception as e:
        print(f"[DataService] hk f10 profile {code}: {e}")
    try:
        rows = dc_query("RPT_HKF10_FN_MAININDICATOR", f'(SECUCODE="{sec}")', "STD_REPORT_DATE", "-1", 1,
                        source='F10', client='PC')
        if rows:
            r = rows[0]
            result.update({"revenue": r.get("OPERATE_INCOME", 0), "profit": r.get("HOLDER_PROFIT", 0),
                           "eps": r.get("BASIC_EPS", 0), "roe": r.get("ROE_AVG", 0),
                           "bps": r.get("BPS", 0), "report_date": _d10(r.get("STD_REPORT_DATE"))})
    except Exception as e:
        print(f"[DataService] hk f10 indicator {code}: {e}")


def fetch_f10(code):
    """F10 基础/财务摘要：行情源股本市值 + 东财业绩报表（A股 RPT_LICO_FN_CPD / 港股 HKF10）"""
    cache_key = f"f10_{code}"
    cached = cache_get(cache_key, 'f10')
    if cached:
        return cached
    result = dict(fetch_stock_info_em(code) or {})
    if not result:
        return {}
    mk = market_of(code)
    if mk == 'hk':
        _f10_hk(code, result)
    elif mk == 'cn':
        try:
            rows = eastmoney_datacenter("RPT_LICO_FN_CPD", filter_str=f'(SECURITY_CODE="{normalize_code(code)}")',
                                        page_size=1, sort_columns="REPORTDATE")
            if rows:
                r = rows[0]
                result.update({
                    "revenue": r.get("TOTAL_OPERATE_INCOME", 0), "profit": r.get("PARENT_NETPROFIT", 0),
                    "eps": r.get("BASIC_EPS", 0), "roe": r.get("WEIGHTAVG_ROE", 0),
                    "report_date": str(r.get("REPORTDATE", ""))[:10],
                })
                if r.get("PUBLISHNAME"):
                    result["industry"] = r["PUBLISHNAME"]
        except Exception as e:
            print(f"[DataService] f10 datacenter error {code}: {e}")
    cache_set(cache_key, result)
    return result


# ===================== HTTP Server =====================

def _q(params, key, default=''):
    return (params.get(key) or [default])[0]


class DataServiceHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.0'

    def log_message(self, format, *args):
        sys.stdout.write(f"[DataService] {format % args}\n")
        sys.stdout.flush()

    def _headers(self, status, length=None):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        if length is not None:
            self.send_header('Content-Length', str(length))
        self.end_headers()

    def send_json(self, data, status=200):
        try:
            body = json.dumps(data, ensure_ascii=False, default=str).encode('utf-8')
            self._headers(status, len(body))
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass  # 客户端已超时断开

    def do_OPTIONS(self):
        try:
            self._headers(200, 0)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        params = parse_qs(parsed.query)
        try:
            self.route(path, params)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            print(f"[DataService] Handler error on {path}: {e}")
            traceback.print_exc()
            self.send_json({"code": -1, "error": str(e)}, 500)

    def route(self, path, params):
        send = self.send_json
        date_in = _q(params, 'trade_date') or _q(params, 'date')
        code = _q(params, 'code')

        def need_code():
            if not code:
                send({"code": -1, "error": "missing code"}, 400)
                return False
            return True

        def arr(data, src):
            send({"code": 0, "data": data, "count": len(data) if hasattr(data, '__len__') else 0, "source": src})

        if path == '/health':
            send({
                "status": "ok", "version": VERSION, "requests": REQUESTS_AVAILABLE,
                "breakers": {h: {"fails": s[0], "open_for": max(0, round(s[1] - time.time()))}
                             for h, s in _breaker.items()},
                "cache_items": len(_cache),
                "markets": ["A股(沪深北)", "港股", "美股"],
                "source_stats": _src_stats,
                "data_sources": ["腾讯财经(行情/K线/分时/全市场/搜索，A/港/美)", "新浪财经(行情/K线/板块/资金流/快讯)",
                                 "同花顺(K线/分时/热榜/北向/涨跌停池)", "搜狐(K线)", "Yahoo Finance(港美股行情/K线/分时)",
                                 "东财datacenter/reportapi/np-listapi/guba", "东财push2ex(涨跌停池)",
                                 "巨潮cninfo", "深交所SZSE", "上交所SSE(两融)", "华尔街见闻(快讯)"],
            })

        # ===== 行情层（A/港/美）=====
        elif path == '/quote':
            codes = [c.strip() for c in _q(params, 'codes').split(',') if c.strip()]
            if not codes:
                return send({"code": -1, "error": "missing codes"}, 400)
            data = fetch_quote(codes, _q(params, 'index') in ('1', 'true'))
            send({"code": 0, "data": data, "count": len(data),
                  "source": data[0].get('source', 'tencent') if data else 'none'})

        elif path == '/kline':
            if not need_code():
                return
            freq = _q(params, 'freq', 'daily')
            count = int(_q(params, 'count', '60') or 60)
            is_index = _q(params, 'index') in ('1', 'true')
            adjust = _q(params, 'adjust', 'qfq')
            data, src = fetch_kline_ex(code, freq, count, is_index, '' if adjust in ('none', 'bfq') else adjust)
            send({"code": 0, "data": data, "count": len(data), "source": src})

        elif path == '/kline/baidu':
            if not need_code():
                return
            send({"code": 0, "data": fetch_kline_baidu(code), "source": "baidu", "note": "自带MA5/MA10/MA20均线"})

        elif path == '/minute':
            if not need_code():
                return
            data, src = fetch_minute_ex(code, _q(params, 'index') in ('1', 'true'))
            send({"code": 0, "data": data, "count": len(data), "source": src})

        elif path == '/search':
            q = _q(params, 'q') or _q(params, 'keyword') or code
            data = fetch_search(q)
            arr(data, "tencent_smartbox+eastmoney_suggest")

        elif path == '/recent_limit_up':
            codes = [c for c in _q(params, 'codes').split(',') if c.strip()]
            days = int(_q(params, 'days', '20') or 20)
            data = fetch_recent_limit_up(codes, days)
            send({"code": 0, "data": {"codes": data, "count": len(data), "checked": len(codes), "days": days}})

        elif path == '/indices':
            data = fetch_indices(_q(params, 'market', 'cn'))
            send({"code": 0, "data": data, "count": len(data), "source": "tencent+sina"})

        elif path == '/last_trade_date':
            send({"code": 0, "data": {"trade_date": get_last_trade_date(),
                                      "prev_trade_dates": prev_trade_dates(get_last_trade_date() + '9', 25)}})

        elif path == '/trade_calendar':
            send({"code": 0, "data": {"dates": get_trade_calendar()}})

        # ===== 研报层 =====
        elif path in ('/research', '/research/market'):
            data = fetch_research_stock(code) if (code and path == '/research') else fetch_research_market()
            arr(data, "eastmoney_reportapi")

        # ===== 信号层 =====
        elif path == '/northbound':
            send({"code": 0, "data": fetch_northbound(), "source": "ths+eastmoney"})
        elif path == '/hot_stocks':
            arr(fetch_hot_stocks(), "ths+eastmoney+tencent")
        elif path == '/concept_blocks':
            if not need_code():
                return
            arr(fetch_concept_blocks(code), "eastmoney+tencent")
        elif path == '/fund_flow':
            if not need_code():
                return
            send({"code": 0, "data": fetch_fund_flow_minute(code), "source": "eastmoney+sina"})
        elif path == '/fund_flow_120d':
            if not need_code():
                return
            send({"code": 0, "data": fetch_fund_flow_120d(code), "source": "eastmoney+sina"})
        elif path == '/sector_fund_flow':
            data = fetch_sector_fund_flow(_q(params, 'kind', 'industry'))
            arr(data, "sina+eastmoney")
        elif path == '/dragon_tiger':
            if code:
                arr(fetch_dragon_tiger_stock(code), "eastmoney_datacenter")
            else:
                d = fetch_dragon_tiger_daily(date_in or None)
                send({"code": 0, "data": d, "count": d.get("count", 0), "source": "eastmoney_datacenter"})
        elif path == '/dragon_tiger_daily':
            d = fetch_dragon_tiger_daily(date_in or None)
            send({"code": 0, "data": d, "count": d.get("count", 0), "source": "eastmoney_datacenter"})
        elif path == '/lockup_expiry':
            if not need_code():
                return
            send({"code": 0, "data": fetch_lockup_expiry(code), "source": "eastmoney_datacenter"})
        elif path == '/lockup_upcoming':
            arr(fetch_lockup_upcoming(int(_q(params, 'days', '30') or 30)), "eastmoney_datacenter")
        elif path == '/industry_rank':
            arr(fetch_industry_rank(), "sina+tencent")

        # ===== 资金面 =====
        elif path in ('/margin', '/block_trade'):
            fn = {'/margin': fetch_margin, '/block_trade': fetch_block_trade}[path]
            arr(fn(code), "eastmoney_datacenter+sse")
        elif path in ('/shareholder_count', '/dividend'):
            if not need_code():
                return
            fn = {'/shareholder_count': fetch_shareholder_count, '/dividend': fetch_dividend}[path]
            arr(fn(code), "eastmoney_datacenter")

        # ===== 新闻 =====
        elif path == '/news':
            arr(fetch_news_stock(code) if code else fetch_news_global(), "eastmoney+sina")
        elif path in ('/news/market', '/news/global'):
            arr(fetch_news_global(), "eastmoney+sina+wallstreetcn")
        elif path == '/guba':
            if not need_code():
                return
            arr(fetch_guba(code), "eastmoney_guba")

        # ===== 基础数据 =====
        elif path in ('/f10', '/finance'):
            if not need_code():
                return
            send({"code": 0, "data": fetch_f10(code), "source": "quote+eastmoney_datacenter"})
        elif path == '/stock_info':
            if not need_code():
                return
            send({"code": 0, "data": fetch_stock_info_em(code), "source": "quote"})
        elif path == '/financial_statements':
            if not need_code():
                return
            send({"code": 0, "data": fetch_financial_statements(code), "source": "eastmoney_datacenter"})
        elif path == '/announce':
            if not need_code():
                return
            arr(fetch_announce_stock(code), "cninfo+eastmoney+szse")

        # ===== 涨跌停 / 连板 / 概览 =====
        elif path in ('/limit_up', '/limit_down', '/broken_board'):
            fn = {'/limit_up': fetch_limit_up, '/limit_down': fetch_limit_down,
                  '/broken_board': fetch_broken_board}[path]
            d = resolve_trade_date(date_in)
            data = fn(d)
            send({"code": 0, "data": {"stocks": data, "count": len(data), "trade_date": d}})
        elif path == '/board_ladder':
            d = resolve_trade_date(date_in)
            send({"code": 0, "data": {**fetch_board_ladder(d), "trade_date": d}})
        elif path == '/market_stats':
            send({"code": 0, "data": fetch_market_stats(date_in)})
        elif path == '/concept_heat':
            data = fetch_concept_heat()
            send({"code": 0, "data": {"concepts": data, "count": len(data)}})
        elif path == '/industry_heat':
            data = fetch_industry_heat()
            send({"code": 0, "data": {"sectors": data, "count": len(data)}})
        elif path == '/market_overview':
            send({"code": 0, "data": fetch_market_overview(_norm_date(date_in))})
        elif path == '/all_stocks':
            data = fetch_all_stocks()
            send({"code": 0, "data": {"all_stocks": data, "count": len(data)}})
        elif path == '/stock_quote':
            if not need_code():
                return
            data = fetch_quote([code])
            if data:
                send({"code": 0, "data": data[0]})
            else:
                send({"code": -1, "error": "not found"}, 404)
        else:
            send({"error": "Not found", "version": VERSION}, 404)


class QuietThreadingServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128

    def handle_error(self, request, client_address):
        # 客户端断开等网络异常不打印整段堆栈
        exc = sys.exc_info()[1]
        if isinstance(exc, (BrokenPipeError, ConnectionResetError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def _warmup():
    """启动后预热：交易日历 + 全市场快照 + 板块，保证首个请求就有缓存"""
    for name, fn in (("calendar", get_trade_calendar), ("snapshot", fetch_snapshot),
                     ("concept", fetch_concept_heat), ("industry", fetch_industry_heat)):
        try:
            fn()
        except Exception as e:
            print(f"[DataService] warmup {name} failed: {e}")
    print("[DataService] warmup done")
    sys.stdout.flush()


def main():
    port = int(os.environ.get('AKSHARE_PORT', os.environ.get('DATA_SERVICE_PORT', '9090')))
    server = QuietThreadingServer(('0.0.0.0', port), DataServiceHandler)
    print(f"[DataService] QuantMind Data Service v{VERSION} listening on :{port} (threaded)")
    sys.stdout.flush()
    threading.Thread(target=_warmup, daemon=True).start()
    server.serve_forever()


if __name__ == '__main__':
    main()

