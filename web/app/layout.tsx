import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "@/lib/wallet";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Toasts } from "@/components/Toasts";

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-display", weight: ["600", "700", "800"] });
const body = Inter({ subsets: ["latin"], variable: "--font-body" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", weight: ["400", "600"] });

export const metadata: Metadata = {
  metadataBase: new URL("https://leash.kutluhaneth.com"),
  title: { default: "Leash · spending limits for payment agents on Aevum", template: "%s · Leash" },
  description:
    "Let an agent pay invoices from your vault inside onchain limits: caps, daily budgets, approvals, payee lists, expiry and instant revoke. Invoices can carry ML-DSA-65 post quantum signatures.",
  openGraph: {
    title: "Leash · put your payment agent on a leash",
    description: "Onchain spending mandates for agents on Aevum, with post quantum signed invoices.",
    type: "website",
  },
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = { themeColor: "#0e0a1f", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <WalletProvider>
          <Header />
          <main>{children}</main>
          <Footer />
          <Toasts />
        </WalletProvider>
      </body>
    </html>
  );
}
