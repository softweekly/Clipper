/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        filmora: {
          bg: "#0a0a0a",
          panel: "#121212",
          border: "#2a2a2a",
          accent: "#1a7a4a",
          accentHover: "#1e8f57",
          text: "#eeeeee",
          muted: "#999999",
        },
      },
      backgroundImage: {
        "grid-pattern": "linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px)",
      },
    },
  },
  plugins: [],
};
