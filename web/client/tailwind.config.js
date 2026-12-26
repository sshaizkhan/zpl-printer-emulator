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
        fall: 'fall 1s linear forwards',
        printing: 'printing 0.5s steps(2, jump-none) infinite alternate',
      },
      keyframes: {
        appear: { from: { opacity: '0', transform: 'translateY(6px)' } },
        // Labels are torn off from left to right, in jerks, and then they fall
        fall: {
          '0%, 5%': { transform: 'none' },
          '13%': { transform: 'rotate(-0.7deg)' },
          '18%': { transform: 'rotate(-0.8deg)' },
          '27%': { transform: 'rotate(-1.9deg)' },
          '32%': { transform: 'rotate(-2deg)' },
          '44%': { transform: 'rotate(-3.6deg)', animationTimingFunction: 'cubic-bezier(0.5, 0, 0.9, 0.6)' },
          '80%': { opacity: '1' },
          '100%': { transform: 'translateY(105cqh) rotate(-9deg)', opacity: '0' },
        },
        printing: { to: { opacity: '0.25' } },
      },
    },
  },
  plugins: [],
};
