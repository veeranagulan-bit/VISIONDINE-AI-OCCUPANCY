/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        moss: {
          950: "#0F110D",
          900: "#151A14",
          800: "#1B211A",
          700: "#222A20",
        },
        cream: {
          primary: "#F0E5C8",
          secondary: "#A4AD96",
          muted: "#7F8A6A",
        },
        sage: {
          accent: "#7FA8A3",
        },
        status: {
          occupied: "#E65B52",
          available: "#8BCB83",
          warning: "#E6B66A",
        },
      },
      fontFamily: {
        sans: ['"Geist"', "Inter", "system-ui", "sans-serif"],
        mono: ['"Geist Mono"', "ui-monospace", "SFMono-Regular", "monospace"],
        serif: ['"Instrument Serif"', "Georgia", "serif"],
      },
      borderColor: {
        subtle: "rgba(201, 212, 184, 0.12)",
      },
    },
  },
  plugins: [],
};
