import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "全自动合成大西瓜",
  description: "无聊时放松一下的全自动合成大西瓜，支持手动游玩与 RL / 物理前瞻 AI 自动代打",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#fff6e8",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen overflow-x-hidden antialiased no-select">
        {children}
      </body>
    </html>
  );
}
