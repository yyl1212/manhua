import './global.css'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: '墨格 · InkGrid — 漫画工作台',
  description: '私人的漫画创作空间',
  robots: { index: false, follow: false },
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  )
}
