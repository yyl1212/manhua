import { useRef, useState, type ReactNode } from 'react'
import { Crop, ImagePlus, Plus, Trash2, UserRound, X } from 'lucide-react'
import type { AiSettings, Profile, World } from '@/lib/ai/types'
import type { Panel } from '@/lib/types'
import ReferenceCrop from './ReferenceCrop'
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

const styles = {
  日式黑白: '黑白日漫，利落的黑色墨线，清晰的黑白块面与细密网点，背景适当留白。',
  少年漫画: '少年漫画，强烈明暗对比，动态透视，夸张而有力的动作和表情。',
  少女漫画: '少女漫画，纤细富有变化的笔触，柔和渐变网点，点缀花瓣与光斑。',
  青年漫画: '青年漫画，写实比例和建筑细节，电影分镜，明暗交错的排线。',
  日常治愈: '日常喜剧漫画，清爽的线条，柔和圆润的造型，轻松生动的表情。',
  日式彩漫: '日式彩色漫画，干净轮廓，赛璐璐上色，明亮协调的色块和阴影。',
}
type WorldProps = {
  settings: AiSettings
  panels: Panel[]
  character: Profile | undefined
  choose: (id: string) => void
  change: (settings: AiSettings) => void
  upload: Upload
  children?: ReactNode
}

export default function WorldEditor({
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
                第 {world.number} 话 · {world.chapterTitle} · {world.version.slice(0, 6)}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className={css.row}>
        <strong>画风预设</strong>
        <select
          aria-label="画风预设"
          value=""
          onChange={(e) => {
            const next = styles[e.target.value as keyof typeof styles]
            if (
              next &&
              (!settings.style.trim() ||
                window.confirm('将替换当前画风文字，包括写在其中的共用道具。确认后仍可修改，保存才生效。'))
            )
              change({ ...settings, style: next })
          }}
        >
          <option disabled value="">
            选择并替换画风
          </option>
          {Object.keys(styles).map((key) => (
            <option key={key}>{key}</option>
          ))}
        </select>
        <small>使用彩漫时，请将日漫页的成品颜色设为彩色。</small>
      </div>
      <label>
        画风与共用道具
        <textarea
          rows={2}
          maxLength={500}
          placeholder="例如，靛蓝与暖黄的纸本水粉，深蓝色轮廓线。"
          value={settings.style}
          onChange={(e) => change({ ...settings, style: e.target.value })}
        />
      </label>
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
