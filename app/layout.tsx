import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "IPO Meter | Indian IPOs and listing gains",
  description: "Track Indian mainboard and SME IPO prices, subscriptions, GMP, and listing gains.",
};
export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f3f6fa" },
    { media: "(prefers-color-scheme: dark)", color: "#10141b" }],
};

const themeScript = `try {
  const choice = localStorage.getItem('ipo-chart-theme');
  document.documentElement.dataset.theme = choice === 'light' || choice === 'dark' ? choice :
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
} catch {}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
    <body>{children}</body>
  </html>;
}
