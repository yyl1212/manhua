import { redirect } from 'next/navigation'

// 首页合并收口：已登录创作者直接进入工作台 /studio，对外展示统一由 /showcase 承担。
export default function Home() {
  redirect('/studio')
}
