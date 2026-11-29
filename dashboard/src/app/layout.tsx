import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { MapConfigProvider } from "@/components/map-config";
import { Providers } from "@/components/providers";
import { tileConfig } from "@/lib/runtime-config";

export const metadata: Metadata = {
  title: { default: "Custos", template: "%s · Custos" },
  description: "Custos — administrare transparentă a dispozitivelor",
  icons: { icon: "/icon.svg" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f7f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0f14" },
  ],
};

// Applies the saved/system theme before first paint (no flash). Static string, no user data.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('custos-theme');var d=t==='dark'||((!t||t==='system')&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="ro" suppressHydrationWarning>
      <head>
        <script nonce={nonce}>{THEME_SCRIPT}</script>
      </head>
      <body className="min-h-dvh">
        <Providers>
          <MapConfigProvider value={tileConfig()}>{children}</MapConfigProvider>
        </Providers>
      </body>
    </html>
  );
}
