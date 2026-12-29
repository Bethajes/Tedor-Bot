/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        // The Ethiopic fallbacks matter: names and notes arrive in Amharic.
        sans: [
          '"Schibsted Grotesk Variable"',
          '"Noto Sans Ethiopic"',
          "Nyala",
          "Kefa",
          "system-ui",
          "sans-serif",
        ],
      },
      borderRadius: {
        // The logo's T: square, with one turned corner at the lower left.
        turn: "4px 4px 4px 1rem",
        "turn-lg": "4px 4px 4px 2.25rem",
      },
      colors: {
        // From the logo. Its blue and orange are too light to carry white text
        // (3.2:1 and 2.7:1), so words sit on `action`, or in navy on `flame`.
        brand: { DEFAULT: "#1498e3", ink: "var(--brand-ink)" },
        flame: "#fa7603",
        action: { DEFAULT: "#0a6cb4", dark: "#085690" },
        navy: "#0b2239",
        // Per theme, in index.css.
        surface: "var(--surface)",
        ink: "var(--ink)",
        muted: "var(--muted)",
        rule: "var(--rule)",
        page: "var(--page)",
        field: "var(--field)",
        tint: { DEFAULT: "var(--tint)", strong: "var(--tint-strong)" },
        wait: { DEFAULT: "var(--wait)", ink: "var(--wait-ink)" },
        bad: { DEFAULT: "var(--bad)", ink: "var(--bad-ink)" },
      },
    },
  },
  plugins: [],
};
