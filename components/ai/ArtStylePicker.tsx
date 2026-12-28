import { useId } from 'react'
import { Clapperboard, Palette } from 'lucide-react'
import { artStyles, styleNotes, type ArtStyle } from '@/lib/ai/art-style'
import type { AiSettings } from '@/lib/ai/types'
import css from './Studio.module.css'

type Props = {
  settings: AiSettings
  change: (settings: AiSettings) => void
  changed: boolean
  hasResults: boolean
  mono: boolean
  colorize?: () => void
  editWorld?: () => void
}

export default function ArtStylePicker({
  settings,
  change,
  changed,
  hasResults,
  mono,
  colorize,
  editWorld,
}: Props) {
  const hint = useId()
  const key = settings.artStyle ?? 'auto'
  const Icon = key === 'live' ? Clapperboard : Palette
  // 只在显示时隐去旧预设文字。切回自动仍能取回原稿。
  const notes = styleNotes(key, settings.style)
  const hasPortrait = settings.characters.some((c) => c.image)
  return (
    <div className={css.artStyle} role="group" aria-label="本话画风">
      <div className={css.artChoice}>
        <label>
          <span>
            <Icon aria-hidden="true" /> 画风预设
          </span>
          <select
            value={key}
            aria-describedby={hint}
            onChange={(e) => change({ ...settings, artStyle: e.target.value as ArtStyle })}
          >
            {Object.entries(artStyles).map(([id, item]) => (
              <option key={id} value={id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <small id={hint} aria-live="polite">
          {artStyles[key].hint}
        </small>
      </div>
      <label>
        画风与共用道具
        <textarea
          rows={2}
          maxLength={500}
          placeholder={
            key === 'custom'
              ? '描述想要的画风，例如粗线条木刻、留白背景。'
              : '补充说明，例如傍晚逆光，桌上有两只白瓷杯。'
          }
          value={notes}
          onChange={(e) => change({ ...settings, style: e.target.value })}
        />
      </label>
      {mono && key !== 'auto' && key !== 'manga' && (
        <div className={css.artNote}>
          <small>{key === 'live' ? '黑白日漫页将使用黑白摄影。' : '黑白日漫页仍按黑白出图。'}</small>
          {colorize && (
            <button className={css.link} onClick={colorize}>
              改为彩色
            </button>
          )}
        </div>
      )}
      {changed && (hasPortrait || hasResults) && (
        <div className={css.artNote}>
          <small>
            {hasResults && '已有图片不变，未采纳的候选需重新生成。'}
            {hasPortrait && '新图仍会参考原定稿，画风不符时请先更换定稿。'}
          </small>
          {hasPortrait && editWorld && (
            <button className={css.link} onClick={editWorld}>
              查看角色定稿
            </button>
          )}
        </div>
      )}
    </div>
  )
}
