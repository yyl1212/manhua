import { useEffect, useRef, useState, type PointerEvent } from 'react'
import css from './Studio.module.css'

type Point = { x: number; y: number }
const clamp = (n: number, max = 1) => Math.max(0, Math.min(max, n))

function point(e: PointerEvent<HTMLImageElement>): Point {
  const r = e.currentTarget.getBoundingClientRect()
  return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }
}

export default function ReferenceCrop({
  src,
  confirm,
  close,
}: {
  src: string
  confirm: (file: File) => void
  close: () => void
}) {
  const image = useRef<HTMLImageElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; start: Point } | undefined>(undefined)
  const [region, setRegion] = useState({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 })
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [encoding, setEncoding] = useState(false)
  const { x, y, w, h } = region

  function draw(canvas: HTMLCanvasElement, max: number) {
    const img = image.current!
    const sw = w * img.naturalWidth
    const sh = h * img.naturalHeight
    const scale = Math.min(1, max / Math.max(sw, sh))
    canvas.width = Math.max(1, Math.round(sw * scale))
    canvas.height = Math.max(1, Math.round(sh * scale))
    canvas
      .getContext('2d')!
      .drawImage(img, x * img.naturalWidth, y * img.naturalHeight, sw, sh, 0, 0, canvas.width, canvas.height)
  }

  useEffect(() => {
    if (loaded && preview.current) draw(preview.current, 300)
  }, [loaded, region])

  function select(e: PointerEvent<HTMLImageElement>) {
    if (!drag.current || e.pointerId !== drag.current.id) return
    const a = drag.current.start
    const b = point(e)
    const width = Math.abs(b.x - a.x)
    const height = Math.abs(b.y - a.y)
    if (width < 0.02 || height < 0.02) return
    setRegion({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: width, h: height })
  }

  function save() {
    const canvas = document.createElement('canvas')
    draw(canvas, 1800)
    setEncoding(true)
    canvas.toBlob(
      (data) => {
        if (!image.current) return
        setEncoding(false)
        if (!data) return setError('无法生成裁剪图，请重试。')
        confirm(new File([data], 'reference.jpg', { type: 'image/jpeg' }))
      },
      'image/jpeg',
      0.94,
    )
  }

  return (
    <section className={css.crop} aria-label="裁剪参考图">
      <small>在图上拖动选区。方向键可移动，按住 Shift 调整大小。原图会保留。</small>
      <div className={css.cropView}>
        <div className={css.source}>
          <img
            ref={image}
            src={src}
            alt="拖动选择参考区域"
            tabIndex={0}
            draggable={false}
            onLoad={() => setLoaded(true)}
            onError={() => setError('原图读取失败，请重新选择。')}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0 || !loaded || encoding) return
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { id: e.pointerId, start: point(e) }
            }}
            onPointerMove={select}
            onPointerUp={(e) => {
              select(e)
              if (drag.current?.id === e.pointerId) drag.current = undefined
            }}
            onLostPointerCapture={(e) => {
              if (drag.current?.id === e.pointerId) drag.current = undefined
            }}
            onKeyDown={(e) => {
              const dx = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0
              const dy = e.key === 'ArrowUp' ? -0.02 : e.key === 'ArrowDown' ? 0.02 : 0
              if (!dx && !dy) return
              e.preventDefault()
              setRegion(
                e.shiftKey
                  ? { x, y, w: Math.max(0.02, clamp(w + dx, 1 - x)), h: Math.max(0.02, clamp(h + dy, 1 - y)) }
                  : { x: clamp(x + dx, 1 - w), y: clamp(y + dy, 1 - h), w, h },
              )
            }}
          />
          {loaded && (
            <i
              style={{ left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' }}
            />
          )}
        </div>
        <div>
          <canvas ref={preview} aria-label="裁剪预览" />
          <small>选区预览</small>
        </div>
      </div>
      {error && <p className={css.warning}>{error}</p>}
      <div className={css.row}>
        <button className={css.light} onClick={close} disabled={encoding}>
          取消裁剪
        </button>
        <button className={css.primary} onClick={save} disabled={!loaded || encoding}>
          确认裁剪
        </button>
      </div>
    </section>
  )
}
