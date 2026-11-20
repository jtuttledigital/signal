import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SignalAppearance } from "@/components/signal/SignalAppearance";

import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ||
      (process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://localhost:3000"),
  ),
  title: "SIGNAL — A Continuous Visual Language for AI",
  description:
    "An independent interaction study by John Tuttle. Explore presence, response, interruption, and recovery through one continuous motion system. Public demo uses scripted replies.",
  openGraph: {
    title: "SIGNAL — A conversation in motion",
    description:
      "An interaction study by John Tuttle. One continuous signal, driven by observable events. Try the scripted demo.",
    type: "website",
    images: [
      {
        url: "/og-signal.png",
        width: 1200,
        height: 630,
        alt: "SIGNAL scripted interaction prototype by John Tuttle",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "SIGNAL — A conversation in motion",
    description: "A continuous motion language for AI. Try the scripted interaction study.",
    images: ["/og-signal.png"],
  },
};

interface RootLayoutProps {
  children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="en">
      <body>
        <SignalAppearance>{children}</SignalAppearance>
      </body>
    </html>
  );
}
