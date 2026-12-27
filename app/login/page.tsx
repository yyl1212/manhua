import { redirect } from 'next/navigation'
import { currentAdmin } from '@/lib/auth-http'
import Logo from '@/components/Logo'
import SignIn from './sign-in'
import { LockKeyhole } from 'lucide-react'

export default async function Login() {
  if (await currentAdmin()) redirect('/studio')
  return (
    <main className="login">
      <div className="login-art" role="img" aria-label="明亮的海边画室里，漫画家与黑猫一起创作" />
      <div className="login-side">
        <div className="login-box">
          <div className="brand">
            <Logo />
            <span className="brand-sub">漫画工作台</span>
          </div>
          <h1>欢迎回来</h1>
          <p className="login-sub">登录你的私人画室，继续创作。</p>
          <SignIn />
          <div className="privacy">
            <LockKeyhole size={14} />
            仅限管理员访问
          </div>
        </div>
      </div>
    </main>
  )
}
