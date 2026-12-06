import React, { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { AppProvider } from "@/components/AppContext";
import { AppShell } from "@/components/AppShell";
import { ThemeProvider } from "@/components/ThemeProvider";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

export const metadata: Metadata = {
  title: "MacroPulse — Adaptive Calorie & Expenditure Tracker",
  description:
    "Mobile-first local-first PWA calorie tracker with barcode scanning, USDA FoodData Central search, Gemini AI meal parsing, and adaptive EMA TDEE check-ins.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icon-192.svg",
    apple: "/icon-192.svg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "MacroPulse",
  },
};

export const viewport: Viewport = {
  themeColor: "#1E6B52",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body>
        <ThemeProvider>
          <AppProvider>
            <Suspense fallback={<div className="main-container" />}>
              <AppShell>{children}</AppShell>
            </Suspense>
          </AppProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
