'use client'
import { useState, type FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff, UserRound, LockKeyhole, LoaderCircle } from 'lucide-react'

export default function SignIn() {
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const info = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: String(info.get('username')).trim(),
          password: info.get('password'),
        }),
      })
      if (res.ok) {
        location.replace('/studio')
        return
      }
      setError((await res.json()).error)
    } catch {
      setError('暂时无法登录，请检查本地服务。')
    }
    setBusy(false)
  }
  return (
    <form onSubmit={submit} className="sign-in">
      <label htmlFor="username">管理员账号</label>
      <div className="input-shell">
        <UserRound />
        <input
          id="username"
          name="username"
          required
          autoComplete="username"
          autoCapitalize="off"
          placeholder="请输入账号"
        />
      </div>
      <label htmlFor="password">密码</label>
      <div className="input-shell">
        <LockKeyhole />
        <input
          id="password"
          name="password"
          type={show ? 'text' : 'password'}
          required
          autoComplete="current-password"
          placeholder="请输入密码"
        />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? '隐藏密码' : '显示密码'}>
          {show ? <EyeOff /> : <Eye />}
        </button>
      </div>
      <div role="alert" className="form-error">
        {error}
      </div>
      <button disabled={busy} className="submit">
        {busy ? (
          <>
            <LoaderCircle className="spin" />
            正在登录
          </>
        ) : (
          <>
            登录工作台 <ArrowRight />
          </>
        )}
      </button>
    </form>
  )
}
