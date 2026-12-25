/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Roboto Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Roboto Mono Variable"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        brand: {
          50: '#fdf1ea',
          100: '#fbe0cf',
          400: '#ec7d42',
          500: '#e76125',
          600: '#c94e1a',
          700: '#a13d14',
          900: '#54200b',
        },
        signal: {
          500: '#d21419',
          600: '#b01115',
        },
        // Warmer than the default gray
        gray: {
          50: '#f7f6f5',
          100: '#ececec',
          200: '#d9d8d6',
          300: '#b8b6b3',
          400: '#8f8d8a',
          500: '#646d72',
          600: '#4d5155',
          700: '#33363a',
          800: '#1f2226',
          900: '#14161a',
          950: '#0b0c0e',
        },
      },
      animation: {
        'fade-in': 'fade-in 0.2s ease-out',
        'slide-in': 'slide-in 0.3s ease-out',
        label: 'label 0.5s ease-out',
        notification: 'notification 0.3s ease-out',
        'pulse-glow': 'pulse-glow 2s ease-in-out infinite',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' } },
        'slide-in': { from: { transform: 'translateY(-10px)', opacity: '0' } },
        label: { from: { transform: 'translateY(-20px)', opacity: '0' } },
        notification: { from: { transform: 'translateX(100%)', opacity: '0' } },
        'pulse-glow': {
          '0%, 100%': { boxShadow: '0 0 0 0 rgb(16 185 129 / 0.55)' },
          '50%': { boxShadow: '0 0 0 4px rgb(16 185 129 / 0)' },
        },
      },
    },
  },
  plugins: [],
};
