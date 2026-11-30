import type { Metadata } from "next";
import localFont from "next/font/local";

import { Providers } from "@/app/providers";
import "@/app/globals.css";

const sans = localFont({
  src: "./fonts/PlusJakartaSans.woff2",
  weight: "400 800",
  display: "swap",
  variable: "--font-sans",
  fallback: ["-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "sans-serif"],
});

export const metadata: Metadata = {
  title: "Sepsis Sentinel",
  description: "Early sepsis warning for ICUs, held to an alarm budget and validated at every hospital it runs in.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={sans.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
