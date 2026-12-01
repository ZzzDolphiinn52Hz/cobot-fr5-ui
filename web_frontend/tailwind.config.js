/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        hmi: {
          bg: '#F8FAFC',
          surface: '#FFFFFF',
          subtle: '#F1F5F9',
          primary: '#0D9488',
          primaryHover: '#0F766E',
          accent: '#06B6D4',
          text: '#0F172A',
          muted: '#64748B',
          border: '#E2E8F0',
          connected: '#10B981',
          warning: '#D97706',
          error: '#DC2626',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"Segoe UI"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Cascadia Mono"', 'Consolas', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
