'use client'

import { useEffect, useState } from 'react'
import { Globe, History, Link2, Lock, RotateCcw } from 'lucide-react'
import type { PublicationVersion, Visibility } from '@/lib/showcase'
import css from './VisibilityControl.module.css'

const items: { id: Visibility; label: string; icon: typeof Lock }[] = [
  { id: 'private', label: '私密', icon: Lock },
  { id: 'unlisted', label: '凭链接', icon: Link2 },
  { id: 'public', label: '公开', icon: Globe },
]

export default function VisibilityControl({ chapterId }: { chapterId: string }) {
  const [value, setValue] = useState<Visibility>('private')
  const [versions, setVersions] = useState<PublicationVersion[]>([])
  const [currentPubId, setCurrentPubId] = useState<string | null>(null)
  const [openVersions, setOpenVersions] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  function load() {
    return fetch(`/api/chapters/${chapterId}/visibility`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) {
          setValue(data.visibility)
          setCurrentPubId(data.currentPublicationId ?? null)
          setVersions(Array.isArray(data.versions) ? data.versions : [])
        }
      })
      .catch(() => undefined)
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  async function rollback(version: PublicationVersion) {
    if (busy || !version.hasSnapshot) return
    setBusy(true)
    setMsg('')
    try {
      const res = await fetch(`/api/chapters/${chapterId}/versions/${version.id}/rollback`, {
        method: 'POST',
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || '回滚失败')
      await load()
      setMsg(`已回滚至版本 ${version.versionNumber}`)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '回滚失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <span role="group" aria-label="可见性设置" className={css.wrap}>
      {items.map(({ id, label, icon: Icon }) => {
        const active = value === id
        return (
          <button
            key={id}
            type="button"
            disabled={busy}
            aria-pressed={active}
            onClick={() => void update(id)}
            className={active ? css.btnActive : css.btn}
          >
            <Icon size={12} />
            {label}
          </button>
        )
      })}
      {value !== 'private' && (
        <a href={`/showcase/${chapterId}`} target="_blank" rel="noopener" className={css.link}>
          查看公开页 ↗
        </a>
      )}
      {versions.length > 0 && (
        <button
          type="button"
          className={css.versionBtn}
          aria-expanded={openVersions}
          onClick={() => setOpenVersions((v) => !v)}
        >
          <History size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />
          版本 {versions.length}
        </button>
      )}
      {msg && <small className={css.msg}>{msg}</small>}
      {openVersions && versions.length > 0 && (
        <div className={css.panel}>
          {versions.slice(0, 10).map((ver) => {
            const current = ver.publicationId === currentPubId
            return (
              <div key={ver.id} className={css.versionRow}>
                <span>
                  <strong>v{ver.versionNumber}</strong> {ver.title}{' '}
                  <small>
                    {new Date(ver.createdAt).toLocaleString('zh-CN', {
                      timeZone: 'Asia/Shanghai',
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </small>
                </span>
                {current ? (
                  <span className={css.currentTag}>当前</span>
                ) : ver.hasSnapshot ? (
                  <button
                    type="button"
                    disabled={busy}
                    className={css.rollbackBtn}
                    onClick={() => void rollback(ver)}
                  >
                    <RotateCcw size={10} /> 回滚
                  </button>
                ) : (
                  <small>无快照</small>
                )}
              </div>
            )
          })}
        </div>
      )}
    </span>
  )
}
