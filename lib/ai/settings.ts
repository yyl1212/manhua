import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { lockChapter } from '../comics'
import type { Chapter, Panel } from '../types'
import { imageExists } from '../images'
import { defaultStyle, isArtStyle } from './art-style'
import { parseImageModelConfig } from './models'
import { transaction } from './db'
import { checkFormalImages } from './assets'
import { readSpecs, storeSpecs } from './panels'
import { AiFailure, ratios, type AiSettings, type PanelSpec, type Profile, type World, type Ratio } from './types'
import { check, object, revision, text, uuid, imageUrl, digest } from './validate'

export { defaultStyle }

export async function loadSettings(db: PoolClient, ch: Chapter, history = false): Promise<AiSettings> {
  const { rows } = await db.query<{ content: World; previous: string }>(
    `
 SELECT p.content,s.previous FROM ai_chapter_settings s JOIN ai_profiles p ON s.profile_id=p.id WHERE s.chapter_id=$1`,
    [ch.id],
  )
  const content = rows[0]?.content ?? { style: defaultStyle, characters: [], scenes: [] }
  const specs = (await readSpecs(db, ch)).map((r) => r.spec)
  const library: AiSettings['library'] = []
  if (history) {
    const versions = await db.query(
      `
   SELECT p.content,p.id AS version,c.title AS "chapterTitle",c.number FROM ai_profiles p
   JOIN comic_chapters c ON p.chapter_id=c.id
   WHERE p.work_id=$1 AND p.id IS DISTINCT FROM (SELECT profile_id FROM ai_chapter_settings WHERE chapter_id=$2)
   ORDER BY p.created_at DESC LIMIT 20`,
      [ch.workId, ch.id],
    )
    for (const { content: prior, ...info } of versions.rows) library.push({ ...info, ...prior })
  }
  return { ...content, previous: rows[0]?.previous ?? '', specs, library }
}

export function getSettings(id: string) {
  return transaction(async (db) => loadSettings(db, await lockChapter(db, uuid(id)), true))
}

function profiles(value: unknown, role: boolean) {
  check(Array.isArray(value) && value.length <= 12, '角色和场景各最多 12 项')
  const rows: Profile[] = value.map((raw) => {
    const data = object(raw)
    const image = imageUrl(data.image ?? null)
    check(role || !image, '场景设定只支持文字')
    return {
      id: uuid(data.id),
      name: text(data.name, 40, true),
      description: text(data.description, 500),
      image,
    }
  })
  check(new Set(rows.map((r) => r.id)).size === rows.length, '重复的设定编号')
  return rows
}

function panelSpec(value: unknown, world: World): PanelSpec {
  const data = object(value)
  const refs = data.characterRefs
  check(
    Array.isArray(refs) &&
      refs.length <= 2 &&
      new Set(refs).size === refs.length &&
      refs.every((id) => world.characters.some((p) => p.id === id)),
    '每格最多选两位已有角色',
  )
  const sceneRef = data.sceneRef === null ? null : uuid(data.sceneRef)
  check(!sceneRef || world.scenes.some((s) => s.id === sceneRef), '场景不存在')
  check(ratios.includes(data.ratio as Ratio), '请选择支持的画幅')
  check(typeof data.needsReview === 'boolean', '请确认画格设定')
  return {
    panelId: text(data.panelId, 80, true),
    shot: text(data.shot, 120),
    continuity: text(data.continuity, 300),
    ratio: data.ratio as Ratio,
    characterRefs: refs,
    sceneRef,
    needsReview: data.needsReview,
  }
}

export async function saveWorld(db: PoolClient, ch: Chapter, settings: AiSettings) {
  const { rows } = await db.query<{ id: string; content: World }>(
    'SELECT p.id,p.content FROM ai_chapter_settings s JOIN ai_profiles p ON s.profile_id=p.id WHERE s.chapter_id=$1',
    [ch.id],
  )
  // 旧客户端省略编号时沿用本话画风。显式选择自动时恢复旧版 JSON 形状。
  const artStyle = settings.artStyle ?? rows[0]?.content.artStyle
  const imageModel = Object.hasOwn(settings, 'imageModel')
    ? settings.imageModel
    : rows[0]?.content.imageModel
  const content: World = { style: settings.style, characters: settings.characters, scenes: settings.scenes }
  if (artStyle && artStyle !== 'auto') content.artStyle = artStyle
  if (imageModel) content.imageModel = imageModel
  let id = rows[0]?.id
  if (!id || digest(rows[0].content) !== digest(content)) {
    id = randomUUID()
    await db.query('INSERT INTO ai_profiles(id,work_id,chapter_id,content) VALUES ($1,$2,$3,$4)', [
      id,
      ch.workId,
      ch.id,
      content,
    ])
  }
  await db.query(
    `INSERT INTO ai_chapter_settings(chapter_id,profile_id,previous) VALUES ($1,$2,$3)
 ON CONFLICT(chapter_id) DO UPDATE SET profile_id=$2,previous=$3`,
    [ch.id, id, settings.previous],
  )
}

export async function updateDraft(db: PoolClient, ch: Chapter, panels: Panel[]) {
  await db.query(
    'UPDATE comic_chapters SET revision=revision+1,updated_at=clock_timestamp(),panels=$2 WHERE id=$1',
    [ch.id, JSON.stringify(panels)],
  )
  const chapter = await lockChapter(db, ch.id)
  return { chapter, settings: await loadSettings(db, chapter, true) }
}

export function saveSettings(id: string, value: unknown) {
  const input = object(value)
  return transaction(async (db) => {
    const ch = await lockChapter(db, uuid(id))
    revision(ch.revision, input.revision)
    const raw = object(input.settings)
    const { artStyle } = raw
    check(artStyle === undefined || isArtStyle(artStyle), '请选择支持的画风')
    const hasModel = Object.hasOwn(raw, 'imageModel')
    const imageModel = hasModel
      ? parseImageModelConfig(raw.imageModel, (msg) => {
          throw new AiFailure('INVALID_INPUT', msg)
        })
      : undefined
    const world = {
      artStyle,
      ...(hasModel ? { imageModel } : {}),
      style: text(raw.style, 500),
      characters: profiles(raw.characters, true),
      scenes: profiles(raw.scenes, false),
    }
    const refs = world.characters.map((c) => c.image)
    await checkFormalImages(db, refs)
    for (const url of refs) if (url) check(await imageExists(url), '参考图缺失，请重新选择')
    check(Array.isArray(raw.specs) && raw.specs.length === ch.panels.length, '请按当前画格保存设定')
    const specs = raw.specs.map((s) => panelSpec(s, world))
    const current = await readSpecs(db, ch)
    for (const row of current) {
      const spec = specs.find((s) => s.panelId === row.spec.panelId)
      check(spec, '设定与当前画格不匹配')
      if (row.spec.speakers?.every((id) => !id || spec.characterRefs.includes(id)))
        spec.speakers = row.spec.speakers
      const panel = ch.panels.find((p) => p.id === spec.panelId)!
      if (panel.frame) panel.frame.ratio = spec.ratio
      row.spec = spec
    }
    await saveWorld(db, ch, {
      style: world.style,
      characters: world.characters,
      scenes: world.scenes,
      ...(artStyle !== undefined ? { artStyle } : {}),
      ...(hasModel ? { imageModel } : {}),
      previous: text(raw.previous, 2000),
      specs,
      library: [],
    })
    await storeSpecs(db, ch.id, current)
    return updateDraft(db, ch, ch.panels)
  })
}
