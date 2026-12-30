import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "IPO Chart",
  description: "Track Indian mainboard and SME IPOs, GMP, issue prices, listing prices and listing-day gains or losses.",
};
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f2f2f7" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" }],
};

const themeScript = `try {
  const choice = localStorage.getItem('ipo-chart-theme');
  document.documentElement.dataset.theme = choice === 'light' || choice === 'dark' ? choice :
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
} catch {}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning>
    <head><link rel="stylesheet" href="/styles.css" /><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
    <body>{children}</body>
  </html>;
}
