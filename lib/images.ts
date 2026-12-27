import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

export const MAX_BYTES = 8 * 1024 * 1024
const imageDir = () => join(process.env.STUDIO_DATA_DIR || '.local', 'images')

function imageFile(url: string) {
  if (/^\/api\/images\/star-[1-6]$/.test(url)) return join(process.cwd(), 'assets', url.slice(12) + '.jpg')
  if (!/^\/api\/images\/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(url)) throw Error('素材编号无效')
  return join(imageDir(), url.slice(12) + '.jpg')
}
export async function imageExists(url: string) {
  try {
    await access(imageFile(url))
    return true
  } catch {
    return false
  }
}
export async function readImage(url: string) {
  return readFile(imageFile(url))
}

export async function storeImage(file: File) {
  if (!file.size || file.size > MAX_BYTES) throw Error('请选择 8 MB 以内的图片')
  const decoder = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 40_000_000 })
  const info = await decoder.metadata()
  if (!['png', 'webp', 'jpeg'].includes(info.format) || (info.pages ?? 1) > 1) throw Error('格式不支持')
  const pixels = await decoder
    .rotate()
    .resize({ width: 2400, height: 3600, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' })
    .jpeg({ quality: 94 })
    .toBuffer()
  await mkdir(imageDir(), { recursive: true, mode: 0o700 })
  const url = '/api/images/' + randomUUID()
  await writeFile(imageFile(url), pixels, { flag: 'wx', mode: 0o600 })
  return url
}
