import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'

import './globals.css'

export const metadata: Metadata = {
  title: '元良科技手机门店经营管理系统',
  description: '元良科技自用门店经营管理系统',
  // 供 Android WebView / 桌面安装识别为可全屏运行的应用。
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '元良门店',
  },
}

// 手机端与 APK 内嵌 WebView 需要正确的视口与安全区处理，
// 否则页面会被缩放、或内容被刘海/手势条遮挡。
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // 保留双指缩放：门店需要放大查看表格与串号。
  maximumScale: 5,
  userScalable: true,
  // 主题色与状态栏背景保持一致（iOS / Android 均生效）。
  themeColor: '#ffffff',
  // 视口延伸进刘海与手势条区域，配合 globals.css 的 safe-area 变量使用。
  viewportFit: 'cover',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  )
}
