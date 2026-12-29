import { useRef, useState, type ReactNode } from 'react'
import { Crop, ImagePlus, Plus, Trash2, UserRound, X } from 'lucide-react'
import { artStyles } from '@/lib/ai/art-style'
import type { AiSettings, Profile, World } from '@/lib/ai/types'
import type { Panel } from '@/lib/types'
import ReferenceCrop from './ReferenceCrop'
import BibleImport from './BibleImport'
import css from './Studio.module.css'

export type Upload = (file: File, onImage: (url: string) => void) => void

export function ReferencePicker({
  value,
  panels,
  upload,
  onChange,
}: {
  value: string | null
  panels: Panel[]
  upload: Upload
  onChange: (image: string | null) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [crop, setCrop] = useState(false)
  const [source, setSource] = useState<{ original: string; derived: string }>()
  const original = source?.derived === value ? source?.original : undefined
  function replace(url: string | null) {
    setCrop(false)
    setSource(undefined)
    onChange(url)
  }
  return (
    <div className={css.row}>
      {value && <img className={css.thumb} src={value} alt="参考图" />}
      <input
        ref={ref}
        type="file"
        hidden
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) upload(file, replace)
        }}
      />
      <button className={css.light} onClick={() => ref.current?.click()}>
        <ImagePlus /> {value ? '更换参考图' : '上传参考图'}
      </button>
      {panels.some((p) => p.image) && (
        <select aria-label="使用本话画格作为参考图" value="" onChange={(e) => replace(e.target.value)}>
          <option value="" disabled>
            选本话画格
          </option>
          {panels.map(
            (p, i) =>
              p.image && (
                <option key={p.id} value={p.image}>
                  第 {i + 1} 格
                </option>
              ),
          )}
        </select>
      )}
      {value && !crop && (
        <button className={css.light} onClick={() => setCrop(true)}>
          <Crop />
          裁剪参考
        </button>
      )}
      {original && !crop && (
        <button className={css.link} onClick={() => replace(original)}>
          改用原图
        </button>
      )}
      {value && (
        <button className={css.icon} aria-label="取消参考图" onClick={() => replace(null)}>
          <X />
        </button>
      )}
      {value && crop && (
        <ReferenceCrop
          key={value}
          src={original ?? value}
          close={() => setCrop(false)}
          confirm={(file) =>
            upload(file, (derived) => {
              setSource({ original: original ?? value, derived })
              setCrop(false)
              onChange(derived)
            })
          }
        />
      )}
    </div>
  )
}

type WorldProps = {
  workId?: string
  settings: AiSettings
  panels: Panel[]
  character: Profile | undefined
  choose: (id: string) => void
  change: (settings: AiSettings) => void
  upload: Upload
  children?: ReactNode
}

export default function WorldEditor({
  workId,
  settings,
  panels,
  character,
  choose,
  change,
  upload,
  children,
}: WorldProps) {
  const { characters, scenes, library, specs } = settings
  function replace(world: World) {
    const affected = specs.filter((spec) => spec.characterRefs.length || spec.sceneRef)
    if (
      !window.confirm(
        '将替换本话的画风、角色和场景，需重新核对 ' +
          affected.length +
          ' 格的设定。现有画面和其他章节保持不变。保存后生效。',
      )
    )
      return
    change({
      ...settings,
      artStyle: world.artStyle ?? 'auto',
      style: world.style,
      characters: world.characters,
      scenes: world.scenes,
      specs: specs.map((spec) => ({
        ...spec,
        characterRefs: spec.characterRefs.filter((id) => world.characters.some((p) => p.id === id)),
        sceneRef: world.scenes.some((s) => s.id === spec.sceneRef) ? spec.sceneRef : null,
        needsReview: spec.needsReview || affected.includes(spec),
      })),
    })
    choose(world.characters[0]?.id ?? '')
  }

  function add(group: 'characters' | 'scenes') {
    const entry = { id: crypto.randomUUID(), name: '', description: '', image: null }
    change({ ...settings, [group]: [...settings[group], entry] })
    if (group === 'characters') choose(entry.id)
  }

  function patch(group: 'characters' | 'scenes', id: string, part: Partial<Profile>) {
    change({ ...settings, [group]: settings[group].map((p) => (p.id === id ? { ...p, ...part } : p)) })
  }

  function remove(group: 'characters' | 'scenes', id: string) {
    const affected = specs.filter((s) => s.sceneRef === id || s.characterRefs.includes(id))
    if (
      affected.length &&
      !window.confirm('移除此设定会解除 ' + affected.length + ' 格的关联，保留原图。确定继续？')
    )
      return
    change({
      ...settings,
      [group]: settings[group].filter((p) => p.id !== id),
      specs: specs.map((spec) =>
        affected.includes(spec)
          ? {
              ...spec,
              characterRefs: spec.characterRefs.filter((ref) => ref !== id),
              sceneRef: spec.sceneRef === id ? null : spec.sceneRef,
              needsReview: true,
            }
          : spec,
      ),
    })
    if (group === 'characters') choose('')
  }

  return (
    <div className={css.stack}>
      <div className={css.row}>
        <h3>本话设定</h3>
        {workId && <BibleImport workId={workId} settings={settings} change={change} />}
        {library.length > 0 && (
          <select
            aria-label="沿用其他版本的设定"
            value=""
            onChange={(e) => replace(library[Number(e.target.value)])}
          >
            <option disabled value="">
              沿用已存版本
            </option>
            {library.map((world, i) => (
              <option key={world.version} value={i}>
                第 {world.number} 话 · {world.chapterTitle} · {artStyles[world.artStyle ?? 'auto'].label} ·{' '}
                {world.version.slice(0, 6)}
              </option>
            ))}
          </select>
        )}
      </div>
      <small>
        在每格的「连续性」里写明道具数量、位置和归属，例如两只茶杯，小满和小星各一只。切换场景时以「换景至」开头。
      </small>
      <div className={css.row}>
        <h3>角色 · {characters.length} / 12</h3>
        <button className={css.light} disabled={characters.length >= 12} onClick={() => add('characters')}>
          <Plus /> 添加角色
        </button>
      </div>
      {characters.length > 0 ? (
        <div className={css.row}>
          {characters.map((c, i) => (
            <button
              key={c.id}
              className={css.choice}
              aria-pressed={character?.id === c.id}
              onClick={() => choose(c.id)}
            >
              {c.image ? <img alt="" src={c.image} /> : <UserRound />}
              {c.name || '角色 ' + (i + 1)}
            </button>
          ))}
        </div>
      ) : (
        <p className={css.hint}>先写外观，再上传参考图或生成角色图。单格生图时可指定出场角色。</p>
      )}
      {character && (
        <div className={css.card}>
          <div className={css.row}>
            <input
              aria-label="角色名"
              value={character.name}
              placeholder="角色名"
              maxLength={40}
              onChange={(e) => patch('characters', character.id, { name: e.target.value })}
            />
            <button
              className={css.icon}
              aria-label="移除角色"
              onClick={() => remove('characters', character.id)}
            >
              <Trash2 />
            </button>
          </div>
          <label>
            外观与特征
            <textarea
              value={character.description}
              rows={2}
              maxLength={500}
              placeholder="身形、服饰、颜色和标志性道具…"
              onChange={(e) => patch('characters', character.id, { description: e.target.value })}
            />
          </label>
          <ReferencePicker
            key={character.id}
            panels={panels}
            value={character.image}
            upload={upload}
            onChange={(image) => patch('characters', character.id, { image })}
          />
          {children}
        </div>
      )}
      <div className={css.row}>
        <h3>场景 · {scenes.length} / 12</h3>
        <button className={css.light} disabled={scenes.length >= 12} onClick={() => add('scenes')}>
          <Plus /> 添加场景
        </button>
      </div>
      {scenes.map((s, i) => (
        <div className={css.card} key={s.id}>
          <div className={css.row}>
            <input
              value={s.name}
              aria-label={`场景 ${i + 1} 名称`}
              maxLength={40}
              placeholder="场景名称"
              onChange={(e) => patch('scenes', s.id, { name: e.target.value })}
            />
            <button
              className={css.icon}
              aria-label={`移除场景 ${i + 1}`}
              onClick={() => remove('scenes', s.id)}
            >
              <Trash2 />
            </button>
          </div>
          <textarea
            rows={2}
            maxLength={500}
            value={s.description}
            placeholder="地点、空间关系、天气和光线…"
            aria-label={`场景 ${i + 1} 描述`}
            onChange={(e) => patch('scenes', s.id, { description: e.target.value })}
          />
        </div>
      ))}
    </div>
  )
}
