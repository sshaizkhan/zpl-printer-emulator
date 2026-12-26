const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    // index.css sets the colors of the light and the dark theme
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      white: '#fff',
      black: '#000',
      stage: token('stage'), // behind labels
      surface: token('surface'),
      sunken: token('sunken'), // fields and pressed buttons
      line: token('line'),
      ink: token('ink'),
      muted: token('muted'),
      accent: token('accent'),
      button: token('button'), // the accent behind white text
      ok: token('ok'),
      warn: token('warn'),
      bad: token('bad'),
    },
    extend: {
      fontFamily: {
        sans: ['"Geist Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono Variable"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      animation: {
        appear: 'appear 0.18s ease-out',
        feed: 'feed 0.7s cubic-bezier(0.25, 0.8, 0.35, 1)',
      },
      keyframes: {
        appear: { from: { opacity: '0', transform: 'translateY(6px)' } },
        feed: { from: { transform: 'translateY(-100%)' } }, // a label leaves the printer
      },
    },
  },
  plugins: [],
};
