import type { Config } from 'tailwindcss'

const config: Config = {
  // Light/Dark/System theming (see ui-theme.md "Light/Dark/System"):
  // ThemeProvider sets data-theme="dark"|"light" on <html>. Only components
  // that opt in with an explicit `dark:` class respond — every page/component
  // that hasn't been touched keeps rendering exactly as it always has.
  darkMode: ['selector', '[data-theme="dark"]'],
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        gold: {
          DEFAULT: '#F59E0B',
          light: '#FBBF24',
          dim: '#B45309',
          glow: 'rgba(245,158,11,0.15)',
        },
        crimson: {
          DEFAULT: '#DC2626',
          dark: '#B91C1C',
        },
        ink: {
          DEFAULT: '#02040A',
          2: '#0A0A0A',
          3: '#121214',
          4: '#18181B',
          5: '#27272A',
        },
        parchment: {
          DEFAULT: '#F8F4EE',
          2: '#EEEAE2',
          3: '#E2DACE',
        },
      },
      // Motion system (ui-theme.md "Motion"). Values come from CSS variables in
      // globals.css so the reduced-motion rule can zero them in one place.
      transitionDuration: {
        fast: 'var(--motion-fast)',
        base: 'var(--motion-base)',
        slow: 'var(--motion-slow)',
      },
      transitionTimingFunction: {
        standard: 'var(--ease-standard)',
        enter: 'var(--ease-enter)',
        exit: 'var(--ease-exit)',
      },
      // Keyframes define only the `from` state and the animations use
      // `backwards` fill: once finished, no transform is left on the element,
      // so a fixed-position descendant is never re-anchored (navigation.md §4.1).
      keyframes: {
        'fade-in':   { from: { opacity: '0' } },
        'rise-in':   { from: { opacity: '0', transform: 'translateY(8px)' } },
        'sheet-up':  { from: { transform: 'translateY(100%)' } },
        'dialog-in': { from: { opacity: '0', transform: 'scale(0.96)' } },
        // Bars reveal with clip-path rather than scale, so labels drawn inside
        // a bar are never squashed while it grows.
        'bar-grow':  { from: { clipPath: 'inset(0 100% 0 0)' } },
        'bar-grow-y': { from: { clipPath: 'inset(100% 0 0 0)' } },
        expand:      { from: { gridTemplateRows: '0fr', opacity: '0' }, to: { gridTemplateRows: '1fr', opacity: '1' } },
        // Exit animations end with the element unmounted, so `forwards` is safe.
        'fade-out':   { to: { opacity: '0' } },
        'sheet-down': { to: { transform: 'translateY(100%)' } },
        'dialog-out': { to: { opacity: '0', transform: 'scale(0.96)' } },
        pop: {
          '0%':  { transform: 'scale(0.9)' },
          '55%': { transform: 'scale(1.08)' },
        },
      },
      animation: {
        'fade-in':   'fade-in var(--motion-base) var(--ease-enter) backwards',
        'rise-in':   'rise-in var(--motion-slow) var(--ease-enter) backwards',
        'sheet-up':  'sheet-up var(--motion-slow) var(--ease-enter) backwards',
        'dialog-in': 'dialog-in var(--motion-base) var(--ease-enter) backwards',
        'bar-grow':  'bar-grow var(--motion-slow) var(--ease-enter) backwards',
        'bar-grow-y': 'bar-grow-y var(--motion-slow) var(--ease-enter) backwards',
        expand:      'expand var(--motion-slow) var(--ease-standard) backwards',
        'fade-out':   'fade-out var(--motion-base) var(--ease-exit) forwards',
        'sheet-down': 'sheet-down var(--motion-base) var(--ease-exit) forwards',
        'dialog-out': 'dialog-out var(--motion-fast) var(--ease-exit) forwards',
        pop:         'pop var(--motion-slow) var(--ease-enter) backwards',
      },
      fontFamily: {
        cinzel: ['Cinzel', 'serif'],
        rajdhani: ['Rajdhani', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
export default config