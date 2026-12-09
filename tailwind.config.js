/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        background: 'var(--background)',
        surface: 'var(--surface)',
        surfaceLighter: 'var(--surface-lighter)',
        primary: 'var(--primary)',
        primaryHover: 'var(--primary-hover)',
        accent: 'var(--accent)',
        textBase: 'var(--text-base)',
        textMuted: 'var(--text-muted)',
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
      }
    },
  },
  plugins: [],
}
