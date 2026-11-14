import type { Metadata, Viewport } from "next";
import { NativeShellBridge } from "@/components/realti/native-shell-bridge";
import { Toaster } from "@/components/ui/toaster";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Realti",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#f4f5f3",
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="font-sans">
        {children}
        <NativeShellBridge />
        <Toaster />
      </body>
    </html>
  );
}
