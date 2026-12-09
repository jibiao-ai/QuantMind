import animate from 'tailwindcss-animate'

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    container: { center: true, padding: '1rem' },
    extend: {
      colors: {
        // shadcn/ui 语义令牌（值在 src/styles/index.css 的 :root 中，HSL 三元组）
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
        secondary: { DEFAULT: 'hsl(var(--secondary))', foreground: 'hsl(var(--secondary-foreground))' },
        destructive: { DEFAULT: 'hsl(var(--destructive))', foreground: 'hsl(var(--destructive-foreground))' },
        muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        accent: { DEFAULT: 'hsl(var(--accent))', foreground: 'hsl(var(--accent-foreground))' },
        popover: { DEFAULT: 'hsl(var(--popover))', foreground: 'hsl(var(--popover-foreground))' },
        card: { DEFAULT: 'hsl(var(--card))', foreground: 'hsl(var(--card-foreground))' },
        // A 股语义色：红涨绿跌
        up: 'hsl(var(--up))',
        down: 'hsl(var(--down))',
        warn: 'hsl(var(--warn))',
        // 保留原品牌色阶（旧页面仍在使用）
        brand: {
          50: '#F0EDFA', 100: '#DED8F5', 200: '#BDB1EB', 300: '#9C8AE1', 400: '#7B63D7',
          500: '#513CC8', 600: '#4430B8', 700: '#3726A0', 800: '#2A1C88', 900: '#1D1270',
        },
        // 中性灰带一点品牌紫的冷调，与 #513CC8 搭配更协调（覆盖 Tailwind 默认 gray）
        gray: {
          50: '#F8F9FC', 100: '#F1F2F8', 200: '#E5E7F0', 300: '#CFD2E0', 400: '#9A9FB6',
          500: '#6B7088', 600: '#51556C', 700: '#3A3D52', 800: '#262839', 900: '#171827',
        },
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        mono: ['"SF Mono"', 'ui-monospace', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        // 更柔和的 macOS 式分层阴影
        card: '0 1px 2px 0 rgb(23 24 39 / 0.04), 0 1px 3px 0 rgb(23 24 39 / 0.03)',
        'card-hover': '0 4px 14px -2px rgb(81 60 200 / 0.10), 0 2px 4px -1px rgb(23 24 39 / 0.05)',
        pop: '0 12px 32px -8px rgb(23 24 39 / 0.18), 0 4px 10px -4px rgb(23 24 39 / 0.08)',
      },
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
