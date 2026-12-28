'use client'

import { useId, useRef, type PointerEvent as Pointer, type KeyboardEvent } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  MoveDiagonal2,
  MoveHorizontal,
  MoveVertical,
} from 'lucide-react'
import { mangaGeometry, mangaSvg } from '@/lib/manga-art'
import { mangaOptions, type MangaOptions } from '@/lib/manga'
import type { Panel } from '@/lib/types'
import css from './MangaBoard.module.css'

type BoardProps = {
  rows: Panel[][]
  current: Panel
  first: number
  page: number
  count: number
  locked: boolean
  select: (index: number) => void
  change: (id: string, patch: MangaOptions) => void
  upload: () => void
}

function privateImage(panel: Panel) {
  return panel.image && /^\/api\/images\/(?:star-[1-6]|[a-f0-9-]{36})$/.test(panel.image) ? panel.image : null
}

export function MangaPage({ rows }: { rows: Panel[][] }) {
  const prefix = 'page' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const label = rows
    .flat()
    .map((p) => [p.description, p.dialogue].filter(Boolean).join('，'))
    .join('。')
  // 浏览器和出图共用转义后的 SVG，插图仅允许来自本站正式素材。
  return (
    <div
      className={css.art}
      data-manga-page
      role="img"
      aria-label={label || '日漫画页'}
      dangerouslySetInnerHTML={{ __html: mangaSvg(rows, privateImage, prefix) }}
    />
  )
}

const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, value)))
const pct = (value: number, total: number) => (100 * value) / total + '%'

type Adjust = (dx: number, dy: number) => void

function track(move: Adjust) {
  const drag = (e: Pointer<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary) return
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const sx = e.clientX,
      sy = e.clientY
    // 拖动时画布实时重绘，位移始终相对按下瞬间的几何与参数计算。
    const update = (ev: PointerEvent) => {
      if (ev.pointerId === e.pointerId) move(ev.clientX - sx, ev.clientY - sy)
    }
    const stop = () => {
      handle.removeEventListener('pointermove', update)
      handle.removeEventListener('lostpointercapture', stop)
    }
    handle.addEventListener('pointermove', update)
    handle.addEventListener('lostpointercapture', stop)
  }
  function key(e: KeyboardEvent<HTMLButtonElement>) {
    const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
    const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
    if (!dx && !dy) return
    e.preventDefault()
    const step = e.shiftKey ? 16 : 4
    move(dx * step, dy * step)
  }
  return { onPointerDown: drag, onKeyDown: key }
}

type Geometry = ReturnType<typeof mangaGeometry>
function Canvas({
  rows,
  current,
  first,
  select,
  change,
  locked,
  geometry,
}: BoardProps & { geometry: Geometry }) {
  const stage = useRef<HTMLDivElement>(null)
  const { width, height, cells } = geometry
  const cell = cells.find((c) => c.panel.id === current.id)!
  const { bubble } = cell
  const options = mangaOptions(current.frame?.manga)
  const units = () => width / (stage.current?.clientWidth || width)
  const move = track((dx, dy) => {
    if (!bubble || bubble.below) return
    // 长对白可能已贴边，以渲染后的中心为起点，避免键盘微调落入边缘的无效区。
    const x = bubble.x + bubble.width / 2 - cell.x
    const y = bubble.y + bubble.height / 2 - cell.y
    change(current.id, {
      x: clamp(((x + dx * units()) * 100) / cell.width, 0, 100),
      y: clamp(((y + dy * units()) * 100) / cell.height, 0, 100),
    })
  })
  const resize = track((dx, dy) =>
    change(current.id, {
      scale: clamp(options.scale + (dx - dy) * units() * 0.45, 60, 160),
    }),
  )
  return (
    <div
      className={css.page}
      ref={stage}
      style={{ aspectRatio: width + '/' + height }}
      data-wide={width > height}
    >
      <MangaPage rows={rows} />
      <svg className={css.hitLayer} viewBox={`0 0 ${width} ${height}`}>
        {cells.map(({ panel, points }, i) => {
          const picked = panel.id === current.id
          const choose = () => !locked && select(first + i)
          return (
            <polygon
              key={panel.id}
              points={points}
              role="button"
              aria-disabled={locked}
              aria-pressed={picked}
              aria-label={`选择第 ${first + i + 1} 格`}
              tabIndex={locked ? -1 : 0}
              onClick={choose}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  choose()
                }
              }}
            />
          )
        })}
      </svg>
      {cells.map((c, i) => (
        <span
          key={c.panel.id}
          className={css.number}
          aria-hidden="true"
          data-selected={c.panel.id === current.id}
          style={{
            left: pct(c.x + c.width * (rows[c.row].length === 1 ? 0.18 : 0.5), width),
            top: pct(c.y, height),
          }}
        >
          {first + i + 1}
        </span>
      ))}
      {bubble && !bubble.below && (
        <>
          <button
            aria-label="移动气泡"
            title="拖动或用方向键移动气泡"
            className={css.bubble}
            style={{
              width: pct(bubble.width, width),
              height: pct(bubble.height, height),
              left: pct(bubble.x, width),
              top: pct(bubble.y, height),
            }}
            {...move}
          />
          <button
            aria-label="缩放气泡"
            title="向右上拖动可放大气泡"
            className={css.scale}
            style={{ left: pct(bubble.x + bubble.width, width), top: pct(bubble.y, height) }}
            {...resize}
          >
            <MoveDiagonal2 />
          </button>
        </>
      )}
      {cells
        .filter((c) => c.col === 0)
        .map((c) => {
          const row = mangaOptions(c.panel.frame?.manga)
          const next = cells.find((x) => x.row === c.row + 1 && x.col === 0)
          return (
            <div key={c.panel.id}>
              {rows[c.row].length === 2 && (
                <button
                  aria-label={`调整第 ${c.row + 1} 行分隔线`}
                  title="左右拖动或用方向键调整分隔线"
                  className={css.split}
                  style={{ left: pct(c.x - 8, width), top: pct(c.y + c.height / 2, height) }}
                  {...track((dx) =>
                    change(c.panel.id, {
                      split: clamp(row.split - (dx * units() * 100) / (width - 80), 30, 70),
                    }),
                  )}
                >
                  <MoveHorizontal />
                </button>
              )}
              {next && (
                <button
                  aria-label={`调整第 ${c.row + 1} 行高度`}
                  title="上下拖动或用方向键调整行高"
                  className={css.height}
                  style={{ left: '50%', top: pct(next.y - 8, height) }}
                  {...track((_, dy) => {
                    const lower = mangaOptions(next.panel.frame?.manga).rowWeight
                    const d = dy * units()
                    change(c.panel.id, {
                      rowWeight: clamp((row.rowWeight * (c.height + d)) / c.height, 50, 150),
                    })
                    change(next.panel.id, {
                      rowWeight: clamp((lower * (next.height - d)) / next.height, 50, 150),
                    })
                  })}
                >
                  <MoveVertical />
                </button>
              )}
            </div>
          )
        })}
    </div>
  )
}

export default function MangaBoard(props: BoardProps) {
  const { rows, current, change, select, first, page, count, upload } = props
  const row = rows.find((r) => r.includes(current))!
  const rowOptions = mangaOptions(row[0].frame?.manga)
  const options = mangaOptions(current.frame?.manga)
  const geometry = mangaGeometry(rows)
  const edit = (patch: MangaOptions) => change(current.id, patch)
  const editRow = (patch: MangaOptions) => change(row[0].id, patch)
  const i = first + rows.flat().indexOf(current)
  return (
    <div className={css.board}>
      <div className={css.workarea}>
        <div className={css.stage} role="group" aria-label="日漫画布">
          <div className={css.navigation}>
            <button
              aria-label="下一页"
              title="下一页"
              disabled={page === count}
              onClick={() => select(first + rows.flat().length)}
            >
              <ChevronLeft />
            </button>
            <b>右起阅读</b>
            <button
              aria-label="上一页"
              title="上一页"
              disabled={page === 1}
              onClick={() => select(first - 1)}
            >
              <ChevronRight />
            </button>
          </div>
          <Canvas {...props} geometry={geometry} />
          <small>
            {geometry.cells[i - first].bubble?.below
              ? '对白较长，已排到画格下方。缩短对白可恢复拖动。'
              : '选格后拖动气泡或分隔线，也可用方向键微调。'}
          </small>
        </div>
        <section className={css.controls} aria-label="日漫排版">
          <div className={css.group}>
            <header>
              <strong>第 {i + 1} 格</strong>
              <button className={css.upload} onClick={upload}>
                <ImagePlus />
                {current.image ? '替换图片' : '上传画面'}
              </button>
            </header>
            <div className={css.pair}>
              <label>
                本格色彩
                <select
                  aria-label="本格色彩"
                  value={options.color ? 'color' : 'mono'}
                  onChange={(e) => edit({ color: e.target.value === 'color' })}
                >
                  <option value="mono">黑白</option>
                  <option value="color">彩色</option>
                </select>
              </label>
              <label>
                画面效果
                <select
                  aria-label="画面效果"
                  value={options.effect}
                  onChange={(e) => edit({ effect: e.target.value as MangaOptions['effect'] })}
                >
                  <option value="none">无特效</option>
                  <option value="speed">速度线</option>
                  <option value="focus">集中线</option>
                  <option value="tone">网点</option>
                </select>
              </label>
            </div>
            <div className={css.pair}>
              <label>
                拟声字
                <input
                  type="text"
                  placeholder="咚！"
                  maxLength={8}
                  value={options.sfx}
                  onChange={(e) => edit({ sfx: e.target.value.replace(/[\p{Cc}\p{Cf}]/gu, '') })}
                />
              </label>
              <label className={css.check}>
                <input
                  type="checkbox"
                  checked={options.bleed}
                  onChange={(e) => edit({ bleed: e.target.checked })}
                />
                破框
              </label>
            </div>
          </div>
          <div className={css.group}>
            <header>
              <strong>对白气泡</strong>
              <button onClick={() => edit({ x: 82, y: 22, scale: 100 })}>位置复原</button>
            </header>
            <div className={css.pair}>
              <label>
                气泡形状
                <select
                  aria-label="气泡形状"
                  value={options.bubble}
                  onChange={(e) => edit({ bubble: e.target.value as MangaOptions['bubble'] })}
                >
                  <option value="speech">圆形</option>
                  <option value="box">方框</option>
                  <option value="burst">爆炸</option>
                  <option value="thought">思考</option>
                </select>
              </label>
              <label>
                文字方向
                <select
                  aria-label="文字方向"
                  value={options.vertical ? 'vertical' : 'horizontal'}
                  onChange={(e) => edit({ vertical: e.target.value === 'vertical' })}
                >
                  <option value="vertical">竖排</option>
                  <option value="horizontal">横排</option>
                </select>
              </label>
            </div>
            <label>
              气泡指向
              <select
                aria-label="气泡指向"
                value={options.tail}
                onChange={(e) => edit({ tail: e.target.value as MangaOptions['tail'] })}
              >
                <option value="left">左侧</option>
                <option value="right">右侧</option>
                <option value="none">无尾</option>
              </select>
            </label>
            <Range
              name="气泡大小"
              min={60}
              max={160}
              value={options.scale}
              onChange={(scale) => edit({ scale })}
            />
            {!current.dialogue.trim() ? (
              <small>填写下方对白后显示气泡。</small>
            ) : (
              (options.bubble === 'box' || options.bubble === 'burst') && (
                <small>方框和爆炸气泡无尾，切换为圆形或思考气泡后显示指向。</small>
              )
            )}
          </div>
          <div className={css.group}>
            <header>
              <strong>{rows.length === 1 && row.length === 1 ? '画幅' : '本行分格'}</strong>
            </header>
            {row.length === 2 && (
              <>
                <Range
                  name="右格宽度"
                  min={30}
                  max={70}
                  value={rowOptions.split}
                  onChange={(split) => editRow({ split })}
                />
                <Range
                  name="分隔线倾斜"
                  min={-15}
                  max={15}
                  value={rowOptions.slant}
                  onChange={(slant) => editRow({ slant })}
                />
              </>
            )}
            {rows.length > 1 && (
              <Range
                name="行高权重"
                min={50}
                max={150}
                value={rowOptions.rowWeight}
                onChange={(rowWeight) => editRow({ rowWeight })}
              />
            )}
            <small>图片居中，可能留白或裁切边缘。</small>
          </div>
        </section>
      </div>
    </div>
  )
}

type RangeProps = { name: string; min: number; max: number; value: number; onChange: (value: number) => void }
function Range({ name, min, max, value, onChange }: RangeProps) {
  return (
    <div className={css.range}>
      <span>{name}</span>
      <b>{value}%</b>
      <input
        aria-label={name}
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
    </div>
  )
}
