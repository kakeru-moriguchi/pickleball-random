import type { Metadata, Viewport } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "KAKERUN PICKLE | ダブルス乱数表メーカー", description: "ログイン不要。公平な出場と多彩なペアで、ピックルボールの練習会をもっとスムーズに。最大30ラウンドの乱数表を端末内で生成・保存。" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };
export default function Layout({ children }: { children: React.ReactNode }) { return <html lang="ja"><body>{children}</body></html>; }
