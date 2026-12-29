'use client'

import { useRef, useState, type FormEvent } from 'react'
import {
  Archive,
  ArrowLeft,
  ImagePlus,
  MapPin,
  Package,
  PencilLine,
  Plus,
  Shirt,
  UsersRound,
  X,
} from 'lucide-react'
import type { AssetKind, BibleAsset, BibleCharacter, SeriesBible } from '@/lib/ai/bible'
import css from './Bible.module.css'

type Tab = 'character' | 'scene' | 'prop'

type Draft = {
  id?: string
  kind: AssetKind
  parentId: string | null
  parentName?: string
  name: string
  description: string
  image: string | null
}

const kindLabel: Record<AssetKind, string> = {
  character: '角色',
  outfit: '服装',
  scene: '场景',
  prop: '道具',
}

export default function BibleManager({
  workTitle,
  initial,
}: {
  workTitle: string
  initial: SeriesBible
}) {
  const [bible, setBible] = useState(initial)
  const [tab, setTab] = useState<Tab>('character')
  const [activeOutfit, setActiveOutfit] = useState<Record<string, string | null>>({})
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const endpoint = `/api/works/${bible.workId}/bible`
  const outfitCount = bible.characters.reduce((sum, c) => sum + c.outfits.length, 0)

  async function refresh() {
    const res = await fetch(endpoint, { cache: 'no-store' })
    const data = await res.json().catch(() => null)
    if (!res.ok) throw new Error(data?.error || '读取设定集失败')
    setBible(data)
  }

  function openNew(kind: AssetKind, parent?: BibleCharacter) {
    setError('')
    setNotice('')
    setDraft({
      kind,
      parentId: parent?.id ?? null,
      parentName: parent?.name,
      name: '',
      description: '',
      image: null,
    })
  }

  function openEdit(asset: BibleAsset, parentName?: string) {
    setError('')
    setNotice('')
    setDraft({
      id: asset.id,
      kind: asset.kind,
      parentId: asset.parentId,
      parentName,
      name: asset.name,
      description: asset.description,
      image: asset.image,
    })
  }

  async function uploadImage(file: File) {
    setUploading(true)
    setError('')
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/images', { method: 'POST', body: form })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.url) throw new Error(data?.error || '上传失败，请使用 8 MiB 内静态图片')
      setDraft((d) => (d ? { ...d, image: data.url } : d))
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!draft) return
    if (!draft.name.trim()) {
      setError(`请填写${kindLabel[draft.kind]}名称`)
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: draft.id,
          kind: draft.kind,
          parentId: draft.parentId,
          name: draft.name,
          description: draft.description,
          image: draft.image,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || '保存失败')
      await refresh()
      setNotice(`已保存${kindLabel[draft.kind]}「${draft.name.trim()}」`)
      setDraft(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function archive(asset: BibleAsset) {
    const extra = asset.kind === 'character' ? '，其下所有服装也会一并归档' : ''
    if (!confirm(`确定归档${kindLabel[asset.kind]}「${asset.name}」吗${extra}？已生成的历史话次不会受影响。`)) {
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await fetch(endpoint, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: asset.id }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || '归档失败')
      setBible(data)
      setNotice(`已归档「${asset.name}」`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '归档失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={css.shell}>
      <header className={css.topbar}>
        <div className={css.brandGroup}>
          <a href="/studio" className={css.backBtn} title="返回作品列表">
            <ArrowLeft size={15} />
          </a>
          <span className={css.seal}>格</span>
          <strong>墨格</strong>
          <i className={css.div} />
          <span className={css.crumb}>{workTitle}</span>
        </div>
        <nav className={css.topNav} aria-label="作品导航">
          <a aria-current="page" href={`/studio/works/${bible.workId}/bible`}>
            设定集
          </a>
          <a href={`/studio/works/${bible.workId}/outline`}>大纲与前情</a>
          <a href="/showcase">公开展厅</a>
        </nav>
      </header>
      <main className={css.page}>
        <header className={css.head}>
          <div>
            <h1>{workTitle} · 设定集</h1>
            <p className={css.sub}>
              作品级共享资产库。更新或归档不会改变已生成话次的历史快照。
            </p>
          </div>
          <button className={css.primary} onClick={() => openNew(tab)}>
            <Plus size={16} />
            新增{kindLabel[tab]}
          </button>
        </header>

      <div className={css.stats}>
        <span>角色 {bible.characters.length}</span>
        <span>服装 {outfitCount}</span>
        <span>场景 {bible.scenes.length}</span>
        <span>道具 {bible.props.length}</span>
      </div>

      <nav className={css.tabs} aria-label="设定集分类">
        <button aria-current={tab === 'character' ? 'page' : undefined} onClick={() => setTab('character')}>
          <UsersRound size={16} />
          角色与服装
        </button>
        <button aria-current={tab === 'scene' ? 'page' : undefined} onClick={() => setTab('scene')}>
          <MapPin size={16} />
          场景参考
        </button>
        <button aria-current={tab === 'prop' ? 'page' : undefined} onClick={() => setTab('prop')}>
          <Package size={16} />
          常驻道具
        </button>
      </nav>

      {(error || notice) && !draft && (
        <div className={error ? css.alert : css.notice} role="status">
          {error || notice}
        </div>
      )}

      {tab === 'character' && (
        <section className={css.charGrid}>
          {bible.characters.length === 0 ? (
            <div className={css.empty}>
              <UsersRound size={30} strokeWidth={1.4} />
              <strong>还没有作品级角色</strong>
              <p>先建立常驻角色定稿，再为不同剧情添加多套服装。</p>
              <button className={css.primary} onClick={() => openNew('character')}>
                <Plus size={16} />
                添加第一位角色
              </button>
            </div>
          ) : (
            bible.characters.map((actor) => {
              const selectedOutfit =
                actor.outfits.find((o) => o.id === activeOutfit[actor.id]) ?? null
              const shownImage = selectedOutfit?.image ?? actor.image
              return (
                <article key={actor.id} className={css.charCard}>
                  <div className={css.charTop}>
                    <div className={css.portrait}>
                      {shownImage ? (
                        <img src={shownImage} alt={actor.name} />
                      ) : (
                        <span>{actor.name.slice(0, 1)}</span>
                      )}
                    </div>
                    <div className={css.charMeta}>
                      <div className={css.charTitle}>
                        <h2>{actor.name}</h2>
                        <span className={css.pill}>
                          <Shirt size={12} />
                          {actor.outfits.length} 套服装
                        </span>
                      </div>
                      <p>{actor.description || '尚未填写外形描述。'}</p>
                      {selectedOutfit && (
                        <div className={css.outfitDetail}>
                          <strong>当前查看：{selectedOutfit.name}</strong>
                          <span>{selectedOutfit.description || '沿用基础描述。'}</span>
                          <div className={css.miniActions}>
                            <button onClick={() => openEdit(selectedOutfit, actor.name)}>
                              <PencilLine size={13} />
                              编辑服装
                            </button>
                            <button disabled={busy} onClick={() => archive(selectedOutfit)}>
                              <Archive size={13} />
                              归档
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className={css.outfitRow}>
                    <button
                      aria-pressed={!selectedOutfit}
                      onClick={() => setActiveOutfit((m) => ({ ...m, [actor.id]: null }))}
                    >
                      基础定稿
                    </button>
                    {actor.outfits.map((outfit) => (
                      <button
                        key={outfit.id}
                        aria-pressed={selectedOutfit?.id === outfit.id}
                        onClick={() => setActiveOutfit((m) => ({ ...m, [actor.id]: outfit.id }))}
                      >
                        {outfit.name}
                      </button>
                    ))}
                    <button className={css.addOutfit} onClick={() => openNew('outfit', actor)}>
                      <Plus size={13} />
                      加服装
                    </button>
                  </div>
                  <footer className={css.cardFoot}>
                    <button onClick={() => openEdit(actor)}>
                      <PencilLine size={14} />
                      编辑角色
                    </button>
                    <button disabled={busy} onClick={() => archive(actor)}>
                      <Archive size={14} />
                      归档
                    </button>
                  </footer>
                </article>
              )
            })
          )}
        </section>
      )}

      {(tab === 'scene' || tab === 'prop') && (
        <section className={css.assetGrid}>
          {(tab === 'scene' ? bible.scenes : bible.props).length === 0 ? (
            <div className={css.empty}>
              {tab === 'scene' ? <MapPin size={30} strokeWidth={1.4} /> : <Package size={30} strokeWidth={1.4} />}
              <strong>还没有{kindLabel[tab]}参考</strong>
              <p>
                {tab === 'scene'
                  ? '上传房间、街道等空镜参考图，保持光线与布景一致。'
                  : '登记常驻道具的数量、材质与形状（例如两只白瓷茶杯）。'}
              </p>
              <button className={css.primary} onClick={() => openNew(tab)}>
                <Plus size={16} />
                新增{kindLabel[tab]}
              </button>
            </div>
          ) : (
            (tab === 'scene' ? bible.scenes : bible.props).map((item) => (
              <article key={item.id} className={css.assetCard}>
                <div className={tab === 'scene' ? css.sceneThumb : css.propThumb}>
                  {item.image ? (
                    <img src={item.image} alt={item.name} />
                  ) : tab === 'scene' ? (
                    <MapPin size={28} strokeWidth={1.3} />
                  ) : (
                    <Package size={28} strokeWidth={1.3} />
                  )}
                </div>
                <div className={css.assetBody}>
                  <h3>{item.name}</h3>
                  <p>{item.description || '尚未填写说明。'}</p>
                </div>
                <footer className={css.cardFoot}>
                  <button onClick={() => openEdit(item)}>
                    <PencilLine size={14} />
                    编辑
                  </button>
                  <button disabled={busy} onClick={() => archive(item)}>
                    <Archive size={14} />
                    归档
                  </button>
                </footer>
              </article>
            ))
          )}
        </section>
      )}

      {draft && (
        <div className={css.backdrop} role="dialog" aria-modal="true" aria-label={`编辑${kindLabel[draft.kind]}`}>
          <form className={css.modal} onSubmit={save}>
            <header className={css.modalHead}>
              <h2>
                {draft.id ? '编辑' : '新增'}
                {kindLabel[draft.kind]}
                {draft.parentName ? ` · ${draft.parentName}` : ''}
              </h2>
              <button type="button" className={css.iconBtn} onClick={() => setDraft(null)} aria-label="关闭">
                <X size={18} />
              </button>
            </header>
            {error && <div className={css.alert}>{error}</div>}
            <label>
              名称
              <input
                maxLength={40}
                required
                placeholder={
                  draft.kind === 'outfit'
                    ? '例如：日常黄衫 / 冬装大衣'
                    : draft.kind === 'scene'
                      ? '例如：和室矮桌'
                      : draft.kind === 'prop'
                        ? '例如：白瓷茶杯 × 2'
                        : '例如：小岚'
                }
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              特征与连续性说明
              <textarea
                rows={4}
                maxLength={500}
                placeholder={
                  draft.kind === 'outfit'
                    ? '描写服装配色、材质、配饰和常驻细节。'
                    : draft.kind === 'scene'
                      ? '描写空间结构、家具位置、光源方向与色温。'
                      : draft.kind === 'prop'
                        ? '描写道具数量、尺寸、颜色和常见摆放位置。'
                        : '描写年龄感、发型、五官、眼镜/配饰及体型比例。'
                }
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            </label>
            <div className={css.uploadBox}>
              {draft.image && <img src={draft.image} alt="参考图预览" />}
              <input
                ref={fileRef}
                type="file"
                hidden
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void uploadImage(file)
                }}
              />
              <button
                type="button"
                className={css.secondary}
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus size={15} />
                {uploading ? '上传中…' : draft.image ? '更换参考图' : '上传本机参考图'}
              </button>
              {draft.image && (
                <button
                  type="button"
                  className={css.linkBtn}
                  onClick={() => setDraft({ ...draft, image: null })}
                >
                  移除
                </button>
              )}
              <small>支持 8 MiB 内静态 JPG / PNG / WebP</small>
            </div>
            <footer className={css.modalFoot}>
              <button type="button" className={css.secondary} onClick={() => setDraft(null)}>
                取消
              </button>
              <button type="submit" className={css.primary} disabled={busy || uploading}>
                {busy ? '保存中…' : '保存资产'}
              </button>
            </footer>
          </form>
        </div>
      )}
      </main>
    </div>
  )
}
