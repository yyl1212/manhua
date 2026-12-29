'use client'

import { useState } from 'react'
import { Download, ExternalLink, Upload, X } from 'lucide-react'
import VisibilityControl from '@/components/VisibilityControl'
import type { Chapter } from '@/lib/types'
import css from './StudioDesk.module.css'

export default function DeskPublishPopover({
  chapter,
  onChapterUpdate,
  onNotice,
  onError,
}: {
  chapter: Chapter
  onChapterUpdate: (next: Chapter) => void
  onNotice: (msg: string) => void
  onError: (msg: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const allPainted = chapter.panels.length > 0 && chapter.panels.every((p) => Boolean(p.image))

  async function runPublish(method: 'POST' | 'DELETE') {
    setBusy(true)
    onError('')
    try {
      const res = await fetch(`/api/chapters/${chapter.id}/publish`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision: chapter.revision }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || (method === 'POST' ? '上架失败' : '下架失败'))
      onChapterUpdate(data)
      onNotice(method === 'POST' ? '已上架至书架并更新成品快照' : '已下架，可见性已重置为私密')
    } catch (e) {
      onError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={css.popWrap}>
      <button type="button" className={css.pubLink} onClick={() => setOpen((v) => !v)}>
        <Upload size={13} />
        {chapter.publicationId ? '发布 / 导出' : '上架 / 导出'}
      </button>

      {open && (
        <div className={css.popover} role="dialog" aria-label="发布与导出">
          <div className={css.popHead}>
            <strong>发布与导出</strong>
            <button type="button" aria-label="关闭" onClick={() => setOpen(false)}>
              <X size={14} />
            </button>
          </div>

          <div className={css.popActions}>
            <button
              type="button"
              className={css.btnFire}
              disabled={busy || !allPainted}
              onClick={() => void runPublish('POST')}
            >
              {busy ? '处理中…' : chapter.publicationId ? '更新上架成品' : '上架至书架'}
            </button>
            {chapter.publicationId && (
              <button
                type="button"
                className={css.btnGhost}
                disabled={busy}
                onClick={() => void runPublish('DELETE')}
              >
                下架
              </button>
            )}
          </div>
          {!allPainted && (
            <small className={css.popHint}>需先为本话全部 {chapter.panels.length} 格完成配图后再上架。</small>
          )}

          {chapter.publicationId && (
            <>
              <div className={css.popSection}>
                <small>可见性与版本</small>
                <VisibilityControl chapterId={chapter.id} />
              </div>
              <div className={css.popExports}>
                <a href={`/read/${chapter.id}`} target="_blank" rel="noopener">
                  <ExternalLink size={12} /> 预览成品
                </a>
                <a href={`/api/chapters/${chapter.id}/export?format=zip`}>
                  <Download size={12} /> ZIP
                </a>
                <a href={`/api/chapters/${chapter.id}/export?format=pdf`}>
                  <Download size={12} /> PDF
                </a>
                <a href={`/api/chapters/${chapter.id}/export?format=cbz`}>
                  <Download size={12} /> CBZ
                </a>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
