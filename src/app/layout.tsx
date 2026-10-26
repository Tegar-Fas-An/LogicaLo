import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: "LogicaLo",
  title: "LogicaLo - Simulator Gerbang Logika",
  description:
    "Simulator gerbang logika berbasis web.\nRangkai saklar, gerbang AND/OR/NOT/XOR, pembangkit pulsa, dan lampu indikator.",
  icons: {
    icon: "/favicon.svg",
  },
  openGraph: {
    title: "LogicaLo - Simulator Gerbang Logika",
    description:
      "Simulator gerbang logika berbasis web.\nRangkai saklar, gerbang, dan pembangkit pulsa.",
    siteName: "LogicaLo",
    type: "website",
  },
};

const siteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "LogicaLo",
  url: SITE_URL,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(siteJsonLd) }}
        />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
