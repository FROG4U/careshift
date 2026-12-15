import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Bricolage_Grotesque, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { SplashScreen } from "@/components/SplashScreen";

import { StaleBuildRecovery } from "@/components/StaleBuildRecovery";
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Facelift fonts: a rounded display face for headings and a friendly body face
// for the worker app. Loaded here as CSS variables; the worker screens opt in
// via WorkerShell (body) and the .font-display utility (headings). Admin screens
// are unaffected until their own facelift.
const displayFont = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
});

const jakartaFont = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PCG Shift Care — NDIS Care Management",
  description: "NDIS-ready care management, rostering and clock-in for Pristine Care Group.",
  manifest: "/manifest.webmanifest",
  applicationName: "PCG Shift Care",
  appleWebApp: {
    capable: true,
    title: "Shift Care",
    statusBarStyle: "default",
  },
  icons: {
    icon: "/icon-192.png",
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#003146",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Android Chrome otherwise slides the keyboard OVER the page, leaving
  // fixed-to-bottom UI (the chat composer) stranded behind it.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${displayFont.variable} ${jakartaFont.variable} h-full antialiased`}
    >
      <head>
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200"
        />
      </head>
      <body className="min-h-full flex flex-col">
        <StaleBuildRecovery />
        <SplashScreen />
        {children}
      </body>
    </html>
  );
}
