import { useState } from 'react'
import { BookOpen, Check, LoaderCircle, X } from 'lucide-react'
import type { SeriesBible } from '@/lib/ai/bible'
import { mergeBibleIntoSettings } from '@/lib/ai/bible-merge'
import type { AiSettings, Profile } from '@/lib/ai/types'
import css from './Studio.module.css'

export default function BibleImport({
  workId,
  settings,
  change,
}: {
  workId: string
  settings: AiSettings
  change: (next: AiSettings) => void
}) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [bible, setBible] = useState<SeriesBible | null>(null)
  const [error, setError] = useState('')
  const [charIds, setCharIds] = useState<Record<string, boolean>>({})
  const [outfits, setOutfits] = useState<Record<string, string>>({})
  const [sceneIds, setSceneIds] = useState<Record<string, boolean>>({})
  const [propIds, setPropIds] = useState<Record<string, boolean>>({})

  async function toggleOpen() {
    if (open) {
      setOpen(false)
      return
    }
    setOpen(true)
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/works/${workId}/bible`, { cache: 'no-store' })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || '读取作品设定集失败')
      setBible(data)
    } catch (e) {
      setError(e instanceof Error ? e.message : '读取失败')
    } finally {
      setLoading(false)
    }
  }

  async function applyImport() {
    const characters = Object.entries(charIds)
      .filter(([, on]) => on)
      .map(([id]) => ({ id, outfitId: outfits[id] || null }))
    const scenes = Object.entries(sceneIds)
      .filter(([, on]) => on)
      .map(([id]) => id)
    const props = Object.entries(propIds)
      .filter(([, on]) => on)
      .map(([id]) => id)
    if (!characters.length && !scenes.length && !props.length) {
      setError('请至少勾选一项要导入的角色、场景或道具')
      return
    }
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/works/${workId}/bible/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ characters, sceneIds: scenes, propIds: props }),
      })
      const data = (await res.json().catch(() => null)) as
        | { characters: Profile[]; scenes: Profile[]; propNotes: string; error?: string }
        | null
      if (!res.ok || !data) throw new Error(data?.error || '导入失败')
      change(mergeBibleIntoSettings(settings, data))
      setOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <button type="button" className={css.light} onClick={() => void toggleOpen()}>
        <BookOpen />
        从设定集导入
      </button>
      {open && (
        <div className={css.card} style={{ gridColumn: '1 / -1', background: '#f5f1ea' }}>
          <div className={css.row}>
            <strong>作品级设定集</strong>
            <a className={css.link} href={`/studio/works/${workId}/bible`} target="_blank" rel="noopener">
              管理设定集 ↗
            </a>
            <button type="button" className={css.icon} aria-label="收起导入" onClick={() => setOpen(false)}>
              <X />
            </button>
          </div>
          {loading && !bible && (
            <small className={css.row}>
              <LoaderCircle className="spin" /> 正在读取设定集…
            </small>
          )}
          {error && <p className={css.warning}>{error}</p>}
          {bible &&
            !bible.characters.length &&
            !bible.scenes.length &&
            !bible.props.length && (
              <small>作品设定集还是空的，先去「管理设定集」添加角色、服装、场景或道具。</small>
            )}
          {bible && bible.characters.length > 0 && (
            <div className={css.stack}>
              <small>角色（可指定本话服装）</small>
              {bible.characters.map((c) => (
                <div className={css.row} key={c.id}>
                  <label className={css.loraToggle}>
                    <input
                      type="checkbox"
                      checked={!!charIds[c.id]}
                      onChange={(e) => setCharIds((m) => ({ ...m, [c.id]: e.target.checked }))}
                    />
                    <span>{c.name}</span>
                  </label>
                  {c.outfits.length > 0 && (
                    <select
                      aria-label={`${c.name} 的服装`}
                      value={outfits[c.id] ?? ''}
                      onChange={(e) => setOutfits((m) => ({ ...m, [c.id]: e.target.value }))}
                    >
                      <option value="">基础定稿</option>
                      {c.outfits.map((o) => (
                        <option key={o.id} value={o.id}>
                          服装：{o.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          )}
          {bible && bible.scenes.length > 0 && (
            <div className={css.row}>
              <small>场景：</small>
              {bible.scenes.map((s) => (
                <label className={css.loraToggle} key={s.id}>
                  <input
                    type="checkbox"
                    checked={!!sceneIds[s.id]}
                    onChange={(e) => setSceneIds((m) => ({ ...m, [s.id]: e.target.checked }))}
                  />
                  <span>{s.name}</span>
                </label>
              ))}
            </div>
          )}
          {bible && bible.props.length > 0 && (
            <div className={css.row}>
              <small>道具：</small>
              {bible.props.map((p) => (
                <label className={css.loraToggle} key={p.id}>
                  <input
                    type="checkbox"
                    checked={!!propIds[p.id]}
                    onChange={(e) => setPropIds((m) => ({ ...m, [p.id]: e.target.checked }))}
                  />
                  <span>{p.name}</span>
                </label>
              ))}
            </div>
          )}
          {bible && (bible.characters.length > 0 || bible.scenes.length > 0 || bible.props.length > 0) && (
            <div className={css.row}>
              <button
                type="button"
                className={css.action}
                disabled={loading}
                onClick={() => void applyImport()}
              >
                <Check />
                {loading ? '导入中…' : '导入所选资产'}
              </button>
              <small>同编号角色或场景会被新选中的服装/描述更新；道具会追加至本话画风说明。</small>
            </div>
          )}
        </div>
      )}
    </>
  )
}
