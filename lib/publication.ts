import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { comicPages } from './layout'
import { renderPage } from './render'
import type { Panel } from './types'

function directory(id: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw Error('无效的书架版本')
  return join(process.env.STUDIO_DATA_DIR || '.local', 'publications', id)
}

export function readPage(id: string, index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= 48) throw Error('页码无效')
  return readFile(join(directory(id), String(index) + '.jpg'))
}

export async function discardPublication(id: string) {
  await rm(directory(id), { recursive: true, force: true }).catch(() => console.warn('旧成品待清理', id))
}

/** 在数据库切换读者可见版本以前，先把新版本的所有图片写好。 */
export async function preparePublication(id: string, panels: Panel[]) {
  const root = directory(id)
  await mkdir(join(root, '..'), { recursive: true, mode: 0o700 })
  await mkdir(root, { mode: 0o700 })
  try {
    for (const [index, rows] of comicPages(panels).entries()) {
      const image = await renderPage(rows)
      await writeFile(join(root, index + '.jpg'), image, { flag: 'wx', mode: 0o600 })
    }
  } catch (e) {
    await discardPublication(id)
    throw e
  }
}
