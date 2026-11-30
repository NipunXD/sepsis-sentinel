import type { Config } from "tailwindcss";

/**
 * Same design language as the Sovereign AI Workbench: light ground, white cards, soft layered
 * shadows, one indigo accent. Indigo is kept on purpose: the clinical states (alarm red, watch amber,
 * stable green) must never be confusable with a primary button.
 */
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "hsl(var(--bg) / <alpha-value>)",
        surface: "hsl(var(--surface) / <alpha-value>)",
        "surface-raised": "hsl(var(--surface-raised) / <alpha-value>)",
        "surface-sunken": "hsl(var(--surface-sunken) / <alpha-value>)",
        border: "hsl(var(--border) / <alpha-value>)",
        "border-strong": "hsl(var(--border-strong) / <alpha-value>)",
        fg: "hsl(var(--fg) / <alpha-value>)",
        "fg-muted": "hsl(var(--fg-muted) / <alpha-value>)",
        "fg-subtle": "hsl(var(--fg-subtle) / <alpha-value>)",
        accent: {
          DEFAULT: "hsl(var(--accent) / <alpha-value>)",
          fg: "hsl(var(--accent-fg) / <alpha-value>)",
          muted: "hsl(var(--accent-muted) / <alpha-value>)",
          strong: "hsl(var(--accent-strong) / <alpha-value>)",
        },
        ok: "hsl(160 84% 32%)",
        warn: "hsl(32 95% 44%)",
        danger: "hsl(0 72% 51%)",
        info: "hsl(200 98% 39%)",
        // monitor convention, used only for vital-sign numbers and traces
        vital: { hr: "hsl(152 62% 34%)", bp: "hsl(0 70% 50%)", spo2: "hsl(199 89% 40%)", rr: "hsl(38 92% 42%)", temp: "hsl(262 52% 50%)" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "SF Mono", "Menlo", "Consolas", "monospace"],
      },
      fontSize: {
        "2xs": ["0.75rem", { lineHeight: "1.0625rem", letterSpacing: "0.005em" }],
        xs: ["0.8125rem", { lineHeight: "1.1875rem" }],
        sm: ["0.875rem", { lineHeight: "1.3125rem" }],
        base: ["0.9375rem", { lineHeight: "1.4375rem" }],
        md: ["1rem", { lineHeight: "1.5625rem" }],
        lg: ["1.125rem", { lineHeight: "1.6875rem", letterSpacing: "-0.01em" }],
        xl: ["1.375rem", { lineHeight: "1.875rem", letterSpacing: "-0.015em" }],
        "2xl": ["1.625rem", { lineHeight: "2.125rem", letterSpacing: "-0.02em" }],
        "3xl": ["2rem", { lineHeight: "2.375rem", letterSpacing: "-0.025em" }],
      },
      borderRadius: { DEFAULT: "0.375rem", md: "0.5rem", lg: "0.625rem", xl: "0.875rem", "2xl": "1.125rem" },
      spacing: { header: "3.5rem", sidebar: "15rem" },
      boxShadow: {
        xs: "0 1px 2px 0 hsl(222 47% 11% / 0.04)",
        card: "0 1px 2px 0 hsl(222 47% 11% / 0.04), 0 4px 12px -3px hsl(222 47% 11% / 0.07)",
        lifted: "0 2px 4px -1px hsl(222 47% 11% / 0.05), 0 12px 28px -8px hsl(222 47% 11% / 0.12)",
        popover: "0 4px 8px -2px hsl(222 47% 11% / 0.08), 0 24px 48px -12px hsl(222 47% 11% / 0.18)",
        alarm: "0 0 0 3px hsl(0 72% 51% / 0.14)",
      },
      keyframes: {
        "fade-in-up": { from: { opacity: "0", transform: "translateY(6px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        "pulse-dot": { "0%, 100%": { opacity: "1" }, "50%": { opacity: "0.35" } },
        shimmer: { "100%": { transform: "translateX(100%)" } },
      },
      animation: {
        "fade-in-up": "fade-in-up 240ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "pulse-dot": "pulse-dot 1.6s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
