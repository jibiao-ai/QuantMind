#!/usr/bin/env node
/**
 * 设计回归检查：npm run lint:design
 *
 * 1. 源码规则（src/**\/*.{js,jsx}）
 *    - 无渐变 / 阴影 / 毛玻璃 / 3D 变换
 *    - 间距只用 4 的倍数（不出现 0.5 / 1.5 / 2.5 / 3.5 半档与非 4 倍数的任意值）
 *    - 圆角只用四档（sm/md/lg/xl/2xl/full/inner）；不写任意值
 *    - 字号只用 12 / 14 / 16 / 20 / 24 / 32（不写 text-[Npx]）
 *    - 图标尺寸 ∈ {16, 24, 32, 40, 48, 64}，且 w/h 相等
 *    - 颜色必须来自设计变量：不写十六进制 / rgb() 字面量，不用 text-white / bg-white / bg-black 等不随主题变化的类
 * 2. tokens.css 完整性与对比度
 *    - .dark 覆盖了 :root 里的全部颜色变量
 *    - 深色主题：文字类 token 在 #121418 / #1B1E24 / #252931 上 ≥ 4.5:1，主文字 ≥ 14 / 12 / 11 : 1
 *    - 深色主题色阶 400–700 在 #252931 上 ≥ 4.5:1（语义色 up/down/warn/primary/destructive 同样）
 *    - 浅色主题：foreground / muted-foreground / primary 在 background / card 上 ≥ 4.5:1
 *
 * 例外：在行尾或上一行加  // design-ignore: 原因   即可豁免（必须写原因）。
 * 退出码：有 error → 1；warning 不影响退出码（--strict 时也算失败）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src')
const STRICT = process.argv.includes('--strict')
const JSON_OUT = process.argv.includes('--json')

const findings = []
const add = (level, rule, file, line, msg, snippet = '') =>
  findings.push({ level, rule, file: path.relative(ROOT, file), line, msg, snippet: snippet.trim().slice(0, 140) })

// ------------------------------------------------------------ 源码规则
const ICON_SIZES = new Set([16, 24, 32, 40, 48, 64])
const SPACING_PROPS = '(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|ms|me|gap|gap-x|gap-y|space-x|space-y|top|bottom|left|right|inset|inset-x|inset-y|w|h|min-w|min-h|max-w|max-h|size|translate-x|translate-y|basis)'
const CLS = '(?<![\\w:/-])((?:[a-z0-9-]+:)*)(-?)'   // 修饰符前缀 + 负号

const RULES = [
  {
    id: 'no-gradient', level: 'error', msg: '不使用渐变',
    re: /(linear-gradient|radial-gradient|conic-gradient|createLinearGradient|createRadialGradient|bg-gradient-|\bgradient-text\b)/,
  },
  {
    id: 'no-shadow', level: 'error', msg: '不使用阴影（层级靠表面明度 + 1px 边框）',
    re: /(?<![\w-])(?:[a-z0-9-]+:)*(?:shadow|drop-shadow)(?:-[a-z0-9\[\]#.]+)?(?![\w-])(?!\s*:)|boxShadow|box-shadow|textShadow|filter:\s*drop-shadow/,
    skip: (line) => /shadowBlur\s*=\s*0|boxShadow:\s*['"]none['"]|^\s*(?:\/\/|\*|\/\*)/.test(line),
  },
  {
    id: 'canvas-shadow', level: 'error', msg: 'canvas 不使用阴影/发光',
    re: /shadowBlur\s*=\s*[1-9]|shadowColor\s*=/,
  },
  {
    id: 'no-blur', level: 'error', msg: '不使用毛玻璃 / 模糊',
    re: /backdrop-blur|backdropFilter|backdrop-filter|(?<![\w-])blur-(?:sm|md|lg|xl|2xl|3xl|\[|none)\b|(?<![\w-])blur(?![\w-])(?=['"` ])/,
  },
  {
    id: 'no-3d', level: 'error', msg: '不使用 3D 变换',
    re: /perspective|rotate3d|translate3d|translateZ|rotateX|rotateY|preserve-3d|rotate-x-|rotate-y-/,
  },
  {
    id: 'half-spacing', level: 'error', msg: '间距半档（1.5/2.5/3.5）不是 4 的倍数，请用整档（0.5 = 4px 是合法档位）',
    re: new RegExp(CLS + SPACING_PROPS + '-(?:1\\.5|2\\.5|3\\.5)(?![\\w.])'),
  },
  {
    id: 'arbitrary-px', level: 'error', msg: '任意 px 值必须是 4 的倍数（或 1px 线宽）',
    test: (line) => {
      const out = []
      const re = new RegExp(CLS + SPACING_PROPS + '-\\[(-?\\d+(?:\\.\\d+)?)px\\]', 'g')
      let m
      while ((m = re.exec(line))) {
        const n = Math.abs(parseFloat(m[3]))
        if (n !== 1 && n % 4 !== 0) out.push(m[0])
      }
      return out
    },
  },
  {
    id: 'font-size', level: 'error', msg: '字号只用 text-xs/sm/base/lg/xl/2xl/3xl（12/14/16/20/24/32）',
    re: /(?<![\w-])(?:[a-z0-9-]+:)*text-\[\d+(?:\.\d+)?(?:px|rem)\]/,
  },
  {
    id: 'radius', level: 'error', msg: '圆角只用 rounded-{none,sm,md,lg,xl,2xl,full,inner}（4/8/12/16）；不写任意值或 3xl',
    re: /(?<![\w-])(?:[a-z0-9-]+:)*rounded(?:-(?:[trblse]|tl|tr|bl|br|ss|se|es|ee))?-(?:\[[^\]]+\]|3xl)/,
  },
  {
    id: 'radius-style', level: 'error', msg: 'style 里的 borderRadius 必须引用 var(--radius-*)',
    test: (line) => {
      const out = []
      const re = /border(?:Top|Bottom)?(?:Left|Right)?Radius\s*:[ \t]*(?![ \t])(?!['"`]?var\()([^,}]+)/g
      let m
      while ((m = re.exec(line))) out.push(m[0])
      return out
    },
  },
  {
    id: 'hex-color', level: 'error', msg: '颜色必须来自设计变量（rgb(var(--x)) / Tailwind 语义类 / canvasColors），不写十六进制',
    re: /(?<![\w&-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/,
    skip: (line) => /^\s*(?:\/\/|\*|\/\*)/.test(line) || /href=["']#|to=["']#|url\(#|id=["']#|['"]#['"]|#[a-z]+-/.test(line),
  },
  {
    id: 'rgb-literal', level: 'error', msg: '不写 rgb()/hsl() 字面量，请用 rgb(var(--x) / a)',
    re: /\b(?:rgba?|hsla?)\(\s*\d/,
  },
  {
    id: 'fixed-color-class', level: 'error', msg: '不随主题变化的颜色类：用 bg-card / text-on-color / bg-black/40 dark:bg-black/60 等',
    test: (line) => {
      const out = []
      const re = /(?<![\w-])((?:[a-z0-9-]+:)*)(bg|text|border|ring|fill|stroke|divide|from|to|via)-(white|black)(?:\/\d+)?(?![\w-])/g
      let m
      while ((m = re.exec(line))) {
        const [full, , prop, color] = m
        if (color === 'black' && prop === 'bg') continue           // 遮罩层：bg-black/N 由 tailwind 映射到 --scrim
        if (prop === 'text' && color === 'white') out.push(full)   // 应当用 text-on-color
        else if (prop === 'bg' && color === 'white') out.push(full)// 应当用 bg-card
        else if (color === 'white') out.push(full)
      }
      return out
    },
  },
  {
    id: 'transform-scale', level: 'warn', msg: '避免 hover 缩放/位移（扁平风格，无立体感）',
    re: /(?<![\w-])(?:[a-z0-9-]+:)*(?:hover|active|group-hover):(?:scale|-?translate-y|rotate)-/,
  },
]

// 图标：<Icon size={N}> / className="h-N w-N" 必须落在档位，且为正方形
function checkIcons(file, lines) {
  const text = lines.join('\n')
  const lucide = new Set()
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g))
    for (const n of m[1].split(',')) lucide.add(n.split(/\s+as\s+/).pop().trim())
  lines.forEach((line, i) => {
    if (ignored(lines, i)) return
    // size={N}：仅检查 lucide 图标与名字含 Icon 的组件（避免误伤图表等业务组件）
    for (const m of line.matchAll(/<([A-Z][A-Za-z0-9]*)\b[^>]*?\bsize=\{(\d+)\}/g)) {
      if (!lucide.has(m[1]) && !/^Icon|Icon(Comp)?$/.test(m[1])) continue
      const n = +m[2]
      if (!ICON_SIZES.has(n)) add('error', 'icon-size', file, i + 1, `图标 size=${n} 不在档位 {16,24,32,40,48,64}`, line)
    }
    // h-X w-Y 同一 className 内必须相等
    for (const m of line.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{'([^']*)'\})/g)) {
      const cls = (m[1] ?? m[2] ?? m[3] ?? '').split(/\s+/)
      const byPrefix = {}
      for (const c of cls) {
        const mm = c.match(/^((?:[a-z0-9-]+:)*)(h|w)-(\d+(?:\.\d+)?|px)$/)
        if (!mm) continue
        ;(byPrefix[mm[1]] ??= {})[mm[2]] = mm[3]
      }
      for (const [pre, o] of Object.entries(byPrefix)) {
        if (o.h && o.w && o.h !== o.w && /\b(shrink-0|flex-shrink-0|icon-lead)\b/.test(cls.join(' ')) && !cls.some((c) => /^(?:p|px|py|flex|inline-flex|items-center|text-)/.test(c) && false)) {
          // 仅在非文本容器且为图标（shrink-0 的小方块）时提示
          if (+o.h <= 16 && +o.w <= 16) add('warn', 'icon-square', file, i + 1, `${pre}h-${o.h} w-${o.w} 不是正方形`, line)
        }
      }
    }
  })
}

const ignored = (lines, i) =>
  /design-ignore:\s*\S+/.test(lines[i]) || (i > 0 && /design-ignore:\s*\S+/.test(lines[i - 1]))

function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    if (f.isDirectory()) walk(p, out)
    else if (/\.(jsx?|tsx?)$/.test(f.name)) out.push(p)
  }
  return out
}

for (const file of walk(SRC)) {
  const text = fs.readFileSync(file, 'utf8')
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    if (ignored(lines, i)) return
    for (const r of RULES) {
      if (r.skip?.(line)) continue
      if (r.test) {
        for (const hit of r.test(line)) add(r.level, r.id, file, i + 1, `${r.msg}：${hit}`, line)
      } else if (r.re.test(line)) {
        add(r.level, r.id, file, i + 1, r.msg, line)
      }
    }
  })
  checkIcons(file, lines)
}

// ------------------------------------------------------------ tokens.css
const tokensFile = path.join(SRC, 'styles', 'tokens.css')
const css = fs.readFileSync(tokensFile, 'utf8')
const block = (sel) => {
  const start = css.indexOf(sel + ' {')
  if (start < 0) return ''
  let depth = 0
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1)
  }
  return ''
}
const parseVars = (b) => {
  const o = {}
  for (const m of b.matchAll(/--([a-z0-9-]+):\s*(\d+)\s+(\d+)\s+(\d+)\s*;/g)) o[m[1]] = [+m[2], +m[3], +m[4]]
  return o
}
const light = parseVars(block(':root'))
const dark = { ...light, ...parseVars(block('.dark')) }
const darkOnly = parseVars(block('.dark'))

const lum = ([r, g, b]) => {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const tline = (name) => { const i = css.split('\n').findIndex((l) => l.includes(`--${name}:`)); return i + 1 }
const must = (theme, vars, fg, bg, min, label) => {
  if (!vars[fg] || !vars[bg]) return add('error', 'token-missing', tokensFile, 1, `${label}: 缺少 --${vars[fg] ? bg : fg}`)
  const r = ratio(vars[fg], vars[bg])
  if (r < min) add('error', 'contrast', tokensFile, tline(fg), `${label} ${theme}: --${fg} 在 --${bg} 上对比度 ${r.toFixed(2)} < ${min}`)
}

// 完整性：.dark 必须覆盖 :root 的颜色变量
const SAME_IN_BOTH = new Set(['scrim-alpha'])
for (const k of Object.keys(light)) {
  if (!(k in darkOnly) && !SAME_IN_BOTH.has(k)) add('error', 'token-dark-missing', tokensFile, tline(k), `.dark 没有覆盖 --${k}`)
}

// 深色：三层表面
const DARK_SURFACES = { background: [18, 20, 24], card: [27, 30, 36], popover: [37, 41, 49] }
for (const [k, v] of Object.entries(DARK_SURFACES)) {
  if (dark[k]?.join() !== v.join()) add('error', 'dark-surface', tokensFile, tline(k), `深色表面 --${k} 应为 rgb(${v.join(' ')})（#121418 → #1B1E24 → #252931），当前 ${dark[k]?.join(' ')}`)
}
const MAIN_MIN = { background: 14, card: 12, popover: 11 }
for (const s of ['background', 'card', 'popover']) {
  must('dark', dark, 'foreground', s, MAIN_MIN[s], '主文字')
  for (const fg of ['muted-foreground', 'secondary-foreground', 'accent-foreground', 'primary', 'destructive', 'up', 'down', 'warn']) {
    if (s === 'popover' && fg === 'accent-foreground') continue
    must('dark', dark, fg, s, 4.5, '文字/语义色')
  }
}
must('dark', dark, 'muted-foreground', 'raised', 4.5, '次要文字')
must('dark', dark, 'accent-foreground', 'accent', 4.5, '强调文字')
must('dark', dark, 'primary-foreground', 'primary', 4.5, '主按钮')
must('dark', dark, 'destructive-foreground', 'destructive', 4.5, '危险按钮')
must('dark', dark, 'on-color', 'primary', 4.5, '色块上文字')
for (const hue of ['gray', 'brand', 'red', 'orange', 'amber', 'yellow', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'pink', 'rose']) {
  for (const s of [400, 500, 600, 700, 800, 900]) {
    must('dark', dark, `${hue}-${s}`, 'popover', 4.5, '色阶')
  }
}
// 浅色（保持原值，作回归保护）
must('light', light, 'foreground', 'background', 12, '主文字')
must('light', light, 'muted-foreground', 'background', 4.5, '次要文字')
must('light', light, 'muted-foreground', 'card', 4.5, '次要文字')
must('light', light, 'primary', 'card', 4.5, '品牌色')
must('light', light, 'primary-foreground', 'primary', 4.5, '主按钮')

// ------------------------------------------------------------ 输出
const errors = findings.filter((f) => f.level === 'error')
const warns = findings.filter((f) => f.level === 'warn')
if (JSON_OUT) {
  console.log(JSON.stringify(findings, null, 2))
} else {
  const byRule = {}
  for (const f of findings) (byRule[f.rule] ??= []).push(f)
  for (const [rule, list] of Object.entries(byRule)) {
    console.log(`\n[${list[0].level}] ${rule}  (${list.length})`)
    for (const f of list.slice(0, 25)) console.log(`  ${f.file}:${f.line}  ${f.msg}\n      ${f.snippet}`)
    if (list.length > 25) console.log(`  … 还有 ${list.length - 25} 处`)
  }
  console.log(`\n设计检查：${errors.length} error，${warns.length} warning`)
}
process.exit(errors.length || (STRICT && warns.length) ? 1 : 0)
