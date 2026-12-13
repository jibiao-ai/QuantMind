import animate from 'tailwindcss-animate'

// 所有取值都来自 src/styles/tokens.css 的设计变量；这里只做「类名 → 变量」的映射。
// 颜色 = rgb(var(--x) / <alpha-value>)：浅色/深色由 :root / .dark 切换，类名不用改。
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]
const ramp = (name) => Object.fromEntries(SHADES.map((s) => [s, v(`${name}-${s}`)]))
const HUES = [
  'gray', 'brand', 'red', 'orange', 'amber', 'yellow', 'green', 'emerald', 'teal', 'cyan',
  'sky', 'blue', 'indigo', 'violet', 'purple', 'pink', 'rose',
]

/** @type {import('tailwindcss').Config} */
export default {
  // 主题由 <html data-theme> 切换；保留 dark: 变体映射以兼容历史类名（新代码禁止使用 dark:）
  darkMode: ['variant', ["[data-theme='dark'] &", '.dark &']],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    container: { center: true, padding: '16px' },

    // 间距：只有 4 的倍数。半档（0.5/1.5/2.5/3.5）向上归并，作为漏网之鱼的安全网。
    spacing: {
      px: '1px', 0: '0px',
      0.5: '4px', 1: '4px', 1.5: '8px', 2: '8px', 2.5: '12px', 3: '12px', 3.5: '16px', 4: '16px',
      5: '24px', 6: '24px', 7: '32px', 8: '32px', 9: '40px', 10: '40px', 11: '40px', 12: '48px',
      14: '56px', 16: '64px', 20: '80px', 24: '96px', 28: '112px', 32: '128px', 36: '144px',
      40: '160px', 44: '176px', 48: '192px', 52: '208px', 56: '224px', 60: '240px', 64: '256px',
      72: '288px', 80: '320px', 96: '384px',
    },

    // 字号：12 / 14 / 16 / 20 / 24 / 32（行高 16 / 20 / 24 / 28 / 32 / 40），图标 16 恰好等于 12px 文字的行高
    fontSize: {
      xs: ['12px', '16px'],
      sm: ['14px', '20px'],
      base: ['16px', '24px'],
      lg: ['20px', '28px'],
      xl: ['20px', '28px'],
      '2xl': ['24px', '32px'],
      '3xl': ['32px', '40px'],
      '4xl': ['32px', '40px'],
      '5xl': ['48px', '48px'],
    },

    // 圆角：4 / 8 / 12 / 16 四档；inner = 同心内圆角 max(0, 外圆角 - 内边距)
    borderRadius: {
      none: '0px', sm: '4px', DEFAULT: '4px', md: '8px', lg: '8px', xl: '12px',
      '2xl': '16px', '3xl': '16px', full: '9999px',
      inner: 'var(--radius-inner)', glass: 'var(--radius-glass)', pop: 'var(--radius-pop)',
    },

    // 阴影只有两档令牌：--shadow（L1 玻璃）/ --shadow-pop（L2 浮层）；历史 shadow-sm/md 等归并到 glass
    boxShadow: {
      none: 'none', DEFAULT: 'var(--shadow)', sm: 'var(--shadow)', md: 'var(--shadow)', lg: 'var(--shadow)', xl: 'var(--shadow-pop)', '2xl': 'var(--shadow-pop)',
      inner: 'none', card: 'var(--shadow)', 'card-hover': 'var(--shadow)', glass: 'inset 0 1px 0 var(--rim-hi), var(--shadow)', pop: 'inset 0 1px 0 var(--rim-hi), var(--shadow-pop)',
    },
    dropShadow: { none: 'none', DEFAULT: 'none', sm: 'none', md: 'none', lg: 'none', xl: 'none', '2xl': 'none' },

    extend: {
      colors: {
        white: v('white'),
        black: v('scrim'),
        scrim: v('scrim'),
        border: v('border'),
        'border-strong': v('border-strong'),
        input: v('input'),
        ring: v('ring'),
        background: v('background'),
        foreground: v('foreground'),
        raised: v('raised'),
        hover: v('hover'),
        fg: { DEFAULT: v('foreground'), title: v('fg-title'), muted: v('fg-muted'), subtle: v('fg-subtle') },
        'primary-text': v('primary-text'),
        success: { DEFAULT: v('success'), text: v('success-text') },
        warning: { DEFAULT: v('warning'), text: v('warning-text') },
        danger: { DEFAULT: v('danger'), text: v('danger-text') },
        info: { DEFAULT: v('info'), text: v('info-text') },
        'on-color': v('on-color'),
        primary: { DEFAULT: v('primary'), foreground: v('primary-foreground') },
        secondary: { DEFAULT: v('secondary'), foreground: v('secondary-foreground') },
        destructive: { DEFAULT: v('destructive'), foreground: v('destructive-foreground') },
        muted: { DEFAULT: v('muted'), foreground: v('muted-foreground') },
        accent: { DEFAULT: v('accent'), foreground: v('accent-foreground') },
        popover: { DEFAULT: v('popover'), foreground: v('popover-foreground') },
        card: { DEFAULT: v('card'), foreground: v('card-foreground') },
        // A 股语义色：红涨绿跌
        up: v('up'),
        down: v('down'),
        warn: v('warn'),
        ...Object.fromEntries(HUES.map((h) => [h, ramp(h)])),
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        mono: ['"SF Mono"', 'ui-monospace', 'Menlo', 'Consolas', 'monospace'],
      },
      backgroundColor: { glass: 'var(--g-surface)', 'glass-raised': 'var(--g-raised)', sunken: 'var(--g-sunken)' },
      borderColor: { glass: 'var(--g-line)' },
      transitionTimingFunction: { spring: 'var(--spring)', out: 'var(--ease-out)' },
      keyframes: {
        'accordion-down': { from: { height: '0' }, to: { height: 'var(--radix-accordion-content-height)' } },
        'accordion-up': { from: { height: 'var(--radix-accordion-content-height)' }, to: { height: '0' } },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [animate],
}
