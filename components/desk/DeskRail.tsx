'use client'

import { Grid2x2, List } from 'lucide-react'
import { isActive } from '@/components/ai/activity'
import type { AiJob, AiSettings } from '@/lib/ai/types'
import type { Chapter } from '@/lib/types'
import css from './StudioDesk.module.css'

export type LeftMode = 'strip' | 'pages'

const beatNames = ['起', '承', '转', '合']

export default function DeskRail({
  chapter,
  settings,
  jobs,
  index,
  leftMode,
  onLeftMode,
  onSelect,
}: {
  chapter: Chapter
  settings: AiSettings
  jobs: AiJob[]
  index: number
  leftMode: LeftMode
  onLeftMode: (mode: LeftMode) => void
  onSelect: (index: number) => void
}) {
  return (
    <aside className={css.leftRail}>
      <div className={css.leftSwitch} role="tablist" aria-label="画格视图">
        <button
          type="button"
          role="tab"
          aria-selected={leftMode === 'strip'}
          className={leftMode === 'strip' ? css.swActive : css.swBtn}
          onClick={() => onLeftMode('strip')}
        >
          <List size={13} />
          格序
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={leftMode === 'pages'}
          className={leftMode === 'pages' ? css.swActive : css.swBtn}
          onClick={() => onLeftMode('pages')}
        >
          <Grid2x2 size={13} />
          页览
        </button>
      </div>

      <div className={css.railHead}>
        <span>本话画格</span>
        <small>{chapter.panels.length} 格</small>
      </div>

      <div className={leftMode === 'pages' ? css.pageGrid : css.beatList}>
        {chapter.panels.map((p, i) => {
          const pJobs = jobs.filter((j) => j.kind === 'panel' && j.target === p.id)
          const activeCount = pJobs.filter(isActive).length
          const ready = pJobs.some((j) => j.status === 'ready' && !j.applied)
          const active = i === index
          return (
            <button
              key={p.id}
              type="button"
              draggable={Boolean(p.image)}
              onDragStart={(e) => {
                if (p.image) e.dataTransfer.setData('text/inkgrid-ref', p.image)
              }}
              className={active ? css.beatActive : css.beatCard}
              onClick={() => onSelect(i)}
            >
              <div className={css.beatThumb}>
                {p.image ? (
                  <img src={p.image} alt={`第 ${i + 1} 格`} />
                ) : (
                  <span className={css.thumbEmpty}>#{i + 1}</span>
                )}
                <em className={active ? css.beatBadgeOn : css.beatBadge}>
                  {chapter.panels.length === 4 ? beatNames[i] : i + 1}
                </em>
              </div>
              <div className={css.beatMeta}>
                <strong>
                  {String(i + 1).padStart(2, '0')} {p.description.slice(0, 8) || '未写描述'}
                </strong>
                <small
                  className={
                    activeCount > 0 ? css.stWarn : ready ? css.stHot : p.image ? css.stOk : css.stMuted
                  }
                >
                  {activeCount > 1
                    ? `绘图中（余 ${activeCount}）`
                    : activeCount === 1
                      ? '绘图中'
                      : ready
                        ? '有候选'
                        : p.image
                          ? '已定稿'
                          : '待绘制'}
                </small>
              </div>
            </button>
          )
        })}
      </div>

      <div className={css.railFoot}>
        <div className={css.castHead}>
          <span>本话角色</span>
          <a href={`/studio/works/${chapter.workId}/bible`}>设定集 ↗</a>
        </div>
        <div className={css.castAvatars}>
          {settings.characters.slice(0, 4).map((c) => (
            <span key={c.id} className={css.avatar} title={c.name}>
              {c.image ? <img src={c.image} alt={c.name} /> : c.name.slice(0, 1)}
            </span>
          ))}
          {settings.characters.length === 0 && <small>未绑定角色</small>}
        </div>
        <small className={css.keyHint}>← / → 切格 · 拖图到参考源卡</small>
      </div>
    </aside>
  )
}
