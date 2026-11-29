/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        hmi: {
          bg: '#F1F5F9',
          surface: '#FFFFFF',
          subtle: '#F8FAFC',
          primary: '#087FC1',
          primaryHover: '#066CA6',
          text: '#172B43',
          muted: '#64748B',
          border: '#E2E8F0',
          connected: '#16A34A',
          warning: '#D97706',
          error: '#DC2626',
        },
      },
      fontFamily: {
        sans: ['"Segoe UI"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"Consolas"', '"Cascadia Mono"', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
