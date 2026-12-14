import type { Metadata } from "next";
import { Lexend, Nunito } from "next/font/google";
import "./globals.css";
import PostHogInit from "@/providers/posthog/posthog-init";

const lexend = Lexend({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-lexend",
  display: "swap",
});

const nunito = Nunito({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-nunito",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Cleanse.ng — Book a Cleaning",
  description:
    "Book professional residential cleaning in Ibadan. Flat pricing, vetted teams, secure Paystack checkout.",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/favicon-96.png", type: "image/png", sizes: "96x96" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: { capable: true, title: "Cleanse Cleaner", statusBarStyle: "black-translucent" },
};

export const viewport = {
  themeColor: "#1A0D33",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${lexend.variable} ${nunito.variable}`}>
      <head>
        <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-NWZKPKQF" />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date());`,
          }}
        />
      </head>
      <body>
        <PostHogInit />
        {children}
      </body>
    </html>
  );
}
