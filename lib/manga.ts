export type MangaOptions = {
  color?: boolean
  vertical?: boolean
  bubble?: 'speech' | 'box' | 'burst' | 'thought'
  x?: number
  y?: number
  scale?: number
  tail?: 'left' | 'right' | 'none'
  effect?: 'none' | 'speed' | 'focus' | 'tone'
  sfx?: string
  split?: number
  slant?: number
  bleed?: boolean
  rowWeight?: number
}

const defaults: Required<MangaOptions> = {
  color: false,
  vertical: true,
  bubble: 'speech',
  x: 82,
  y: 22,
  scale: 100,
  tail: 'left',
  effect: 'none',
  sfx: '',
  split: 50,
  slant: 0,
  bleed: false,
  rowWeight: 100,
}
export function mangaOptions(options?: MangaOptions): Required<MangaOptions> {
  return { ...defaults, ...options }
}
function range(value: unknown, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}
export function validMangaOptions(value: unknown): value is MangaOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([k, v]) => {
    switch (k) {
      case 'vertical':
      case 'bleed':
      case 'color':
        return typeof v === 'boolean'
      case 'x':
      case 'y':
        return range(v, 0, 100)
      case 'scale':
        return range(v, 60, 160)
      case 'split':
        return range(v, 30, 70)
      case 'slant':
        return range(v, -15, 15)
      case 'rowWeight':
        return range(v, 50, 150)
      case 'bubble':
        return ['speech', 'box', 'burst', 'thought'].includes(v)
      case 'tail':
        return ['left', 'right', 'none'].includes(v)
      case 'effect':
        return ['none', 'speed', 'focus', 'tone'].includes(v)
      case 'sfx':
        return typeof v === 'string' && v.isWellFormed() && v.length <= 8 && !/[\p{Cc}\p{Cf}]/u.test(v)
      default:
        return false
    }
  })
}
