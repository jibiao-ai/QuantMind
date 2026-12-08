// 股票代码输入规范化（A股 / 港股 / 美股）
//   A股：600519、sh600519、600519.SH           → 600519
//   港股：01164、1164、h01164、hk01164、1164.HK → hk01164（恒生指数 HSI → hkHSI）
//   美股：AAPL、usAAPL、BRK.B、AAPL.US          → AAPL / BRK.B
// 返回 { code, market, valid }；无效时 code 为空串。

export const STOCK_CODE_HINT = 'A股6位 / 港股5位如 00700 或 h01164 / 美股如 AAPL'
export const STOCK_CODE_PLACEHOLDER = '输入股票代码，如 600519、h01164、AAPL'

const HK_INDEX = ['HSI', 'HSCEI', 'HSTECH', 'HSCCI']

export function normalizeStockCode(input) {
  const raw = String(input || '').trim().replace(/\s+/g, '')
  const invalid = { code: '', market: '', valid: false }
  if (!raw) return invalid
  const up = raw.toUpperCase()

  // 港股指数
  const idx = up.replace(/^HK/, '').replace(/\.HK$/, '')
  if (HK_INDEX.includes(idx)) return { code: 'hk' + idx, market: 'hk', valid: true }

  // 港股：hk/h 前缀 + 1~5 位数字、.HK 后缀、或纯 5 位数字
  let m = up.match(/^(?:HK|H)?(\d{1,5})(?:\.HK)?$/)
  if (m && (/^(HK|H)/.test(up) || /\.HK$/.test(up) || m[1].length === 5)) {
    return { code: 'hk' + m[1].padStart(5, '0'), market: 'hk', valid: true }
  }

  // A 股：6 位数字，可带 sh/sz/bj 前缀或 .SH/.SZ/.BJ 后缀
  m = up.match(/^(?:SH|SZ|BJ)?(\d{6})(?:\.(?:SH|SZ|BJ))?$/)
  if (m) return { code: m[1], market: 'cn', valid: true }

  // 美股：us 前缀 / .US 后缀 / 1~5 位字母（可带 .X 后缀如 BRK.B）
  const us = up.replace(/^US(?=[A-Z])/, '').replace(/\.US$/, '')
  if (us !== 'HK' && /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/.test(us)) return { code: us, market: 'us', valid: true }

  return invalid
}
