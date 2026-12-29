'use client'
import { usePathname } from 'next/navigation'
import { useRef, useState, type FormEvent } from 'react'
import { PanelsTopLeft, BookOpen, LogOut, KeyRound } from 'lucide-react'
import Logo from './Logo'

export default function SiteHeader({ admin }: { admin: string }) {
  const pathname = usePathname()
  const studio = pathname.startsWith('/studio')
  const hideHeader =
    /^\/studio\/(episodes\/[^/]+\/(desk|refine)|works\/[^/]+\/(bible|outline))(\/|$)/.test(pathname)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  if (hideHeader) return null
  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const currentPassword = form.get('currentPassword')
    const newPassword = form.get('newPassword')
    if (newPassword !== form.get('confirmation')) {
      setError('两次输入的新密码不一致。')
      return
    }
    setError('')
    setBusy(true)
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      if (!res.ok) {
        setError((await res.json()).error || '修改失败，请重试。')
        return
      }
      dialog.current?.close()
      location.replace('/login')
    } catch {
      setError('无法确认修改结果，请检查连接。')
    } finally {
      setBusy(false)
    }
  }
  async function logout() {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' })
      if (!res.ok) throw Error()
      location.replace('/login')
    } catch {
      window.alert('退出失败，请稍后重试。')
      setBusy(false)
    }
  }
  return (
    <>
      <header className="site-head">
        <div>
          <a href="/studio" aria-label="墨格首页">
            <Logo />
          </a>
          <nav>
            <a href="/studio" aria-current={studio ? 'page' : undefined}>
              <PanelsTopLeft />
              工作台
            </a>
            <a href="/showcase" aria-current={!studio ? 'page' : undefined}>
              <BookOpen />
              公开展厅
            </a>
          </nav>
          <button
            className="account"
            type="button"
            aria-label="修改密码"
            title="修改密码"
            disabled={busy}
            onClick={() => dialog.current?.showModal()}
          >
            <b>{admin[0].toUpperCase()}</b>
            <span>{admin}</span>
            <KeyRound />
          </button>
          <button type="button" title="退出登录" aria-label="退出登录" disabled={busy} onClick={logout}>
            <LogOut />
          </button>
        </div>
      </header>
      <dialog
        className="new-work password-dialog"
        ref={dialog}
        aria-labelledby="change-title"
        onCancel={(event) => {
          if (busy) event.preventDefault()
        }}
        onClose={(event) => {
          event.currentTarget.querySelector('form')?.reset()
          setError('')
        }}
      >
        <form onSubmit={changePassword}>
          <h2 id="change-title">修改密码</h2>
          <p>修改后会退出所有设备，请先保存草稿。</p>
          <label htmlFor="current-password">当前密码</label>
          <input
            id="current-password"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            required
          />
          <label htmlFor="new-password">新密码</label>
          <input
            id="new-password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            minLength={15}
            placeholder="至少 15 个字符，最多 1024 字节"
            required
          />
          <label htmlFor="confirmation">确认新密码</label>
          <input
            id="confirmation"
            name="confirmation"
            type="password"
            autoComplete="new-password"
            required
          />
          {error && <p role="alert">{error}</p>}
          <div className="row end">
            <button
              className="muted-btn"
              type="button"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              取消
            </button>
            <button className="action" type="submit" disabled={busy}>
              {busy ? '正在保存…' : '保存新密码'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
