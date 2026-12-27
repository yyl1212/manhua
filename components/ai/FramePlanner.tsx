import { Columns2, GalleryVerticalEnd, Grid2X2, PanelsTopLeft } from 'lucide-react'
import { ratios, type Ratio } from '@/lib/ai/types'
import { comicPages, imageSizes, layoutNames, layouts, makeFrames, type PanelFrame } from '@/lib/layout'
import css from './Studio.module.css'

const icons = { strip: GalleryVerticalEnd, grid: Grid2X2, cinema: PanelsTopLeft, duo: Columns2 }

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
          <div className={css.paper}>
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
}: {
  frames: PanelFrame[]
  change: (next: PanelFrame[]) => void
}) {
  const layout = frames[0].layout
  return (
    <section className={css.planner}>
      <div className={css.row}>
        <h3>版式与画幅</h3>
        <small>切换版式会重设画幅。尺寸为生图像素，另排对白。</small>
      </div>
      <div className={css.layouts} role="group" aria-label="漫画版式">
        {layouts.map((id) => {
          const Icon = icons[id]
          return (
            <button
              className={css.choice}
              key={id}
              aria-pressed={id === layout}
              onClick={() => id !== layout && change(makeFrames(id, frames.length))}
            >
              <Icon /> {layoutNames[id]}
            </button>
          )
        })}
      </div>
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
