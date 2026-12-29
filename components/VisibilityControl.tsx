'use client'

import { useEffect, useState } from 'react'
import { Globe, Link2, Lock } from 'lucide-react'
import type { Visibility } from '@/lib/showcase'

const items: { id: Visibility; label: string; icon: typeof Lock }[] = [
  { id: 'private', label: '私密', icon: Lock },
  { id: 'unlisted', label: '凭链接', icon: Link2 },
  { id: 'public', label: '公开', icon: Globe },
]

export default function VisibilityControl({ chapterId }: { chapterId: string }) {
  const [value, setValue] = useState<Visibility>('private')
  const [versions, setVersions] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    let cancel = false
    fetch(`/api/chapters/${chapterId}/visibility`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancel && data) {
          setValue(data.visibility)
          setVersions(Array.isArray(data.versions) ? data.versions.length : 0)
        }
      })
      .catch(() => undefined)
    return () => {
      cancel = true
    }
  }, [chapterId])

  async function update(next: Visibility) {
    if (next === value || busy) return
    setBusy(true)
    setMsg('')
    try {
      const res = await fetch(`/api/chapters/${chapterId}/visibility`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ visibility: next }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || '修改失败')
      setValue(data.visibility)
      setMsg(next === 'public' ? '已公开到展厅' : next === 'unlisted' ? '凭链接可访问' : '已设为私密')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '修改失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <span
      role="group"
      aria-label="可见性设置"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}
    >
      {items.map(({ id, label, icon: Icon }) => {
        const active = value === id
        return (
          <button
            key={id}
            type="button"
            disabled={busy}
            aria-pressed={active}
            onClick={() => void update(id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '3px 9px',
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 600,
              border: active ? '1px solid #c84025' : '1px solid #dcd5c9',
              background: active ? '#fff1e8' : '#fffcf7',
              color: active ? '#a3371c' : '#555046',
            }}
          >
            <Icon size={12} />
            {label}
          </button>
        )
      })}
      {value !== 'private' && (
        <a
          href={`/showcase/${chapterId}`}
          target="_blank"
          rel="noopener"
          style={{ fontSize: 12, fontWeight: 600, color: '#36666b' }}
        >
          查看公开页 ↗
        </a>
      )}
      {versions > 0 && <small style={{ color: '#8f8779', fontSize: 11 }}>版本 {versions}</small>}
      {msg && <small style={{ color: '#a3371c', fontSize: 11 }}>{msg}</small>}
    </span>
  )
}
