/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          navy: 'var(--brand-navy)',
          blue: 'var(--brand-blue)',
          teal: 'var(--brand-teal)',
        },
        ks: {
          app: 'var(--app-background)',
          sidebar: 'var(--sidebar-background)',
          viewport: 'var(--viewport-background)',
          base: 'var(--surface-base)',
          elevated: 'var(--surface-elevated)',
          input: 'var(--surface-input)',
          hover: 'var(--surface-hover)',
          border: 'var(--border-subtle)',
          borderStrong: 'var(--border-strong)',
          borderAccent: 'var(--border-accent)',
          text: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          muted: 'var(--text-muted)',
        },
        hmi: {
          bg: 'var(--app-background)',
          surface: 'var(--surface-base)',
          subtle: 'var(--surface-elevated)',
          primary: 'var(--brand-teal)',
          primaryHover: '#00B3A3',
          accent: 'var(--brand-blue)',
          text: 'var(--text-primary)',
          muted: 'var(--text-muted)',
          border: 'var(--border-subtle)',
          connected: 'var(--status-success)',
          warning: 'var(--status-warning)',
          error: 'var(--status-danger)',
        },
      },
      fontFamily: {
        brand: ['"Space Grotesk"', 'Inter', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['"IBM Plex Mono"', '"Cascadia Mono"', 'Consolas', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
