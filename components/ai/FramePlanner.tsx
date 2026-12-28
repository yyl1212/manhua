import {
  Columns2,
  GalleryVerticalEnd,
  Grid2X2,
  PanelsTopLeft,
  BookOpen,
  PanelTop,
  Square,
  GalleryHorizontalEnd,
} from 'lucide-react'
import { ratios, type Ratio } from '@/lib/ai/types'
import {
  comicPages,
  imageSizes,
  layoutNames,
  layouts,
  makeFrames,
  mangaLayouts,
  isManga,
  pageSize,
  type Layout,
  type PanelFrame,
} from '@/lib/layout'
import css from './Studio.module.css'

const icons = {
  strip: GalleryVerticalEnd,
  grid: Grid2X2,
  cinema: PanelsTopLeft,
  duo: Columns2,
  manga: BookOpen,
  mangaAction: PanelTop,
  mangaFull: Square,
  mangaSpread: GalleryHorizontalEnd,
}

export function RatioSelect({
  label,
  ratio,
  change,
}: {
  label: string
  ratio: Ratio
  change: (v: Ratio) => void
}) {
  return (
    <select aria-label={label} value={ratio} onChange={(e) => change(e.target.value as Ratio)}>
      {ratios.map((value) => (
        <option key={value} value={value}>
          {value} · {imageSizes[value].join(' × ')}
        </option>
      ))}
    </select>
  )
}

type Cell = { frame?: PanelFrame; image?: string | null }

export function PagePreview({ panels }: { panels: Cell[] }) {
  const pages = comicPages(panels.map((panel, index) => ({ ...panel, n: index + 1 })))
  return (
    <div className={css.pages} role="group" aria-label={`画框预览，共 ${pages.length} 页`}>
      {pages.map((page, i) => (
        <figure key={i}>
          <div className={css.paper} dir={isManga(page[0][0].frame?.layout) ? 'rtl' : 'ltr'}>
            {page.map((row, j) => (
              <div key={j}>
                {row.map(({ frame, image, n }) => (
                  <div
                    key={n}
                    className={css.cell}
                    title={`第 ${n} 格 · ${frame?.ratio ?? '原图'}`}
                    style={{ aspectRatio: (frame?.ratio ?? '4:3').replace(':', '/') }}
                  >
                    {image && <img src={image} alt="" loading="lazy" />}
                    <b>{n}</b>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <figcaption>第 {i + 1} 页</figcaption>
        </figure>
      ))}
    </div>
  )
}

export default function FramePlanner({
  frames,
  change,
  live = false,
}: {
  frames: PanelFrame[]
  change: (next: PanelFrame[]) => void
  live?: boolean
}) {
  const layout = frames[0].layout
  const manga = isManga(layout)
  const pages = comicPages(frames.map((frame, index) => ({ frame, index })))
  const mixed = frames.some((f) => f.layout !== layout)
  function changeLayout(next: Layout) {
    if (next === layout && !mixed) return
    const plan = makeFrames(next, frames.length)
    change(plan.map((f, i) => (isManga(next) && frames[i].manga ? { ...f, manga: frames[i].manga } : f)))
  }
  function changePage(index: number, length: number, next: Layout) {
    const fresh = makeFrames(next, pageSize(next)).map((f) =>
      frames[index].manga ? { ...f, manga: frames[index].manga } : f,
    )
    change([...frames.slice(0, index), ...fresh, ...frames.slice(index + length)])
  }
  function setOption(key: 'color' | 'vertical', value: boolean) {
    change(frames.map((f) => ({ ...f, manga: { ...f.manga, [key]: value } })))
  }
  return (
    <section className={css.planner}>
      <div className={css.row}>
        <h3>版式与画幅</h3>
        <small>切换版式会重设画幅。尺寸为生图像素。</small>
      </div>
      <div className={css.layouts} role="group" aria-label="漫画版式">
        {layouts.map((id) => {
          const Icon = icons[id]
          return (
            <button
              className={css.choice}
              key={id}
              aria-pressed={!mixed && id === layout}
              onClick={() => changeLayout(id)}
            >
              <Icon /> {layoutNames[id]}
            </button>
          )
        })}
      </div>
      {manga && (
        <>
          <div className={css.row}>
            <strong>日式页漫</strong>
            <small>行内从右向左阅读。更换单页模板会同步调整目标格数。</small>
          </div>
          <div className={css.pageSelectors}>
            <label>
              成品颜色
              <select
                value={frames[0].manga?.color ? 'color' : 'mono'}
                onChange={(e) => setOption('color', e.target.value === 'color')}
              >
                <option value="mono">{live ? '黑白摄影' : '黑白墨线'}</option>
                <option value="color">彩色</option>
              </select>
            </label>
            <label>
              对白排版
              <select
                value={frames[0].manga?.vertical === false ? 'horizontal' : 'vertical'}
                onChange={(e) => setOption('vertical', e.target.value === 'vertical')}
              >
                <option value="vertical">竖排</option>
                <option value="horizontal">横排</option>
              </select>
            </label>
            {pages.map((page, i) => {
              const first = page[0][0],
                size = page.flat().length
              return (
                <label key={i}>
                  第 {i + 1} 页 · {size} 格
                  <select
                    aria-label={`第 ${i + 1} 页版式`}
                    value={first.frame.layout}
                    onChange={(e) => changePage(first.index, size, e.target.value as Layout)}
                  >
                    {mangaLayouts.map((id) => (
                      <option key={id} value={id} disabled={frames.length - size + pageSize(id) > 12}>
                        {layoutNames[id]}
                      </option>
                    ))}
                  </select>
                </label>
              )
            })}
          </div>
          {pages.at(-1)!.flat().length < pageSize(frames.at(-1)!.layout) && (
            <small>末页按实际格数排版。可增加目标格数填满模板。</small>
          )}
        </>
      )}
      <div
        className={css.sizing}
        data-single={!frames.slice(1).some((frame) => frame.start) && layout !== 'strip'}
      >
        <PagePreview panels={frames.map((frame) => ({ frame }))} />
        <div className={css.ratios}>
          {frames.map((frame, i) => (
            <label key={i}>
              <span>{i + 1}</span>
              <RatioSelect
                label={`第 ${i + 1} 格画幅`}
                ratio={frame.ratio}
                change={(ratio) => change(frames.map((item, j) => (i === j ? { ...item, ratio } : item)))}
              />
            </label>
          ))}
        </div>
      </div>
    </section>
  )
}
