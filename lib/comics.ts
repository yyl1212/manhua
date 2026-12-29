import { isFrame } from './layout'
import type { PoolClient } from 'pg'
import { manualSave } from './ai/panels'
import { transaction } from './ai/db'
import { AiFailure } from './ai/types'
import { comicSchema } from './comic-schema'
import { randomUUID } from 'node:crypto'
import sample from '../docs/借一颗星.分镜.json'
import { preparePublication, discardPublication } from './publication'
import { recordPublicationVersion } from './showcase'
import { pool } from './db'
import { imageExists } from './images'
import { splitStory } from './split'
import type { Chapter, Panel } from './types'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const sampleWorkId = '64f955ed-34c1-49ad-b24d-ab319961cd27'

export class ComicError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ComicError(400, '请提供有效的稿件数据')
  }
  return value as Record<string, unknown>
}

function text(value: unknown, label: string, max: number, required = false) {
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    !value.isWellFormed() ||
    value.length > max ||
    (required && !value.trim())
  ) {
    throw new ComicError(400, `请检查${label}，最多 ${max} 字`)
  }
  return required ? value.trim() : value
}

function readTemplate(value: unknown): Chapter['template'] {
  if (value === 'free' || value === 'explain' || value === 'daily' || value === 'drama') return value
  throw new ComicError(400, '请选择有效的创作模板')
}

export function validatePanels(value: unknown): Panel[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 48) {
    throw new ComicError(400, '每话需要 1 到 48 格')
  }
  const ids = new Set<string>()
  return value.map((item) => {
    const panel = object(item)
    const id = text(panel.id, '画格编号', 80, true)
    if (ids.has(id)) throw new ComicError(400, '画格编号不能重复')
    ids.add(id)
    const image = panel.image
    if (
      image !== null &&
      (typeof image !== 'string' ||
        !image.startsWith('/api/images/') ||
        !(uuid.test(image.slice(12)) || /^star-[1-6]$/.test(image.slice(12))))
    ) {
      throw new ComicError(400, '请选择已上传的图片')
    }
    if (panel.frame !== undefined && !isFrame(panel.frame)) throw new ComicError(400, '请检查画格版式和尺寸')
    return {
      id,
      ...(panel.frame ? { frame: panel.frame } : {}),
      description: text(panel.description, '画面描述', 1000),
      dialogue: text(panel.dialogue, '对白', 256),
      image,
    }
  })
}

let initialized: Promise<void> | undefined
async function initialize() {
  initialized ??= pool()
    .query('SELECT pg_advisory_xact_lock(63108483);' + comicSchema)
    .then(() => undefined)
    .catch((error) => {
      initialized = undefined
      throw error
    })
  await initialized
}

const draftFields = `
  c.id, c.work_id AS "workId", w.title AS "workTitle", w.mode, w.topics,
  c.number, c.title, c.template, c.story, c.panels, c.revision,
  c.publication->>'publicationId' AS "publicationId", c.updated_at AS "updatedAt"`
const drafts = `SELECT ${draftFields} FROM comic_chapters c JOIN comic_works w ON w.id=c.work_id`

type DraftRow = Omit<Chapter, 'updatedAt'> & { updatedAt: Date }
function draft(row: DraftRow): Chapter {
  return { ...row, updatedAt: row.updatedAt.toISOString() }
}

export async function lockChapter(db: PoolClient, id: string): Promise<Chapter> {
  const { rows } = await db.query<DraftRow>(drafts + ' WHERE c.id=$1 FOR UPDATE OF c', [id])
  if (!rows[0]) throw new AiFailure('NOT_FOUND', '章节不存在', 404)
  return draft(rows[0])
}

export async function listChapters(): Promise<Chapter[]> {
  await initialize()
  return (await pool().query<DraftRow>(drafts + ' ORDER BY c.updated_at DESC, c.id')).rows.map(draft)
}

export async function getChapter(id: string): Promise<Chapter | null> {
  if (!uuid.test(id)) return null
  await initialize()
  const { rows } = await pool().query<DraftRow>(drafts + ' WHERE c.id=$1', [id])
  return rows[0] ? draft(rows[0]) : null
}

export async function listPublished(): Promise<Chapter[]> {
  await initialize()
  const { rows } = await pool().query<{ publication: Chapter }>(`
    SELECT publication FROM comic_chapters WHERE publication IS NOT NULL
    ORDER BY publication->>'updatedAt' DESC, number
  `)
  return rows.map((row) => row.publication)
}

async function readPublication(id: string, byChapter: boolean): Promise<Chapter | null> {
  if (!uuid.test(id)) return null
  await initialize()
  const field = byChapter ? 'id' : "publication->>'publicationId'"
  const { rows } = await pool().query<{ publication: Chapter | null }>(
    `SELECT publication FROM comic_chapters WHERE ${field}=$1`,
    [id],
  )
  return rows[0]?.publication ?? null
}

export function getPublished(id: string) {
  return readPublication(id, true)
}
export function getPublication(id: string) {
  return readPublication(id, false)
}

async function insertChapter(value: unknown, newWork: boolean): Promise<Chapter> {
  const data = object(value)
  const title = text(data.title, '标题', 80, true)
  const story = text(data.story, '故事', 10000)
  const template = readTemplate(data.template)
  const scenes = story.trim() ? splitStory(story) : [{ description: '', dialogue: '' }]
  const panels = validatePanels(scenes.map((scene) => ({ ...scene, id: randomUUID(), image: null })))
  const workId = newWork ? randomUUID() : text(data.workId, '作品编号', 36, true)
  if (!uuid.test(workId)) throw new ComicError(400, '作品编号无效')
  const params: unknown[] = [workId, randomUUID(), title, template, story, JSON.stringify(panels)]
  if (newWork) {
    if (data.mode !== 'single' && data.mode !== 'serial') throw new ComicError(400, '请选择单篇或连载')
    if (!Array.isArray(data.topics)) throw new ComicError(400, '题材格式有误')
    const topics = [...new Set(data.topics.map((topic) => text(topic, '题材', 20, true)))]
    params.push(data.mode, topics)
  }
  // 领取话序与写入章节在同一个数据库语句中完成，并发新增不会分到同一话序。
  const owner = newWork
    ? 'INSERT INTO comic_works (id,title,mode,topics) VALUES ($1,$3,$7,$8) RETURNING *'
    : "UPDATE comic_works SET last_number=last_number+1 WHERE id=$1 AND mode='serial' RETURNING *"
  await initialize()
  const { rows } = await pool().query<DraftRow>(
    `
    WITH w AS (${owner}), c AS (
      INSERT INTO comic_chapters (id,work_id,number,title,template,story,panels)
      SELECT $2,id,last_number,$3,$4,$5,$6 FROM w RETURNING *
    )
    SELECT ${draftFields} FROM c JOIN w ON w.id=c.work_id
  `,
    params,
  )
  if (!rows.length) {
    const found = await pool().query('SELECT 1 FROM comic_works WHERE id=$1', [workId])
    if (!found.rowCount) throw new ComicError(404, '作品不存在')
    throw new ComicError(409, '单篇作品不能追加章节')
  }
  return draft(rows[0])
}

export function createWork(value: unknown) {
  return insertChapter(value, true)
}
export function createChapter(value: unknown) {
  return insertChapter(value, false)
}

function conflict(): never {
  throw new ComicError(409, '章节已更新，请保留当前修改并刷新后重试')
}

async function changeChapter(id: string, input: unknown, action: 'save' | 'publish' | 'unpublish') {
  const data = object(input)
  if (!Number.isSafeInteger(data.revision)) throw new ComicError(400, '缺少有效的章节修订号')
  const current = await getChapter(id)
  if (!current) throw new ComicError(404, '章节不存在')
  if (current.revision !== data.revision) conflict()
  const next = { ...current, revision: current.revision + 1, updatedAt: new Date().toISOString() }
  if (action === 'save') {
    next.title = text(data.title, '标题', 80, true)
    next.story = text(data.story, '故事', 10000)
    next.panels = validatePanels(data.panels)
    // 旧版保存请求中没有 frame，不能因只修改对白而丢失已设定的版式。
    for (const panel of next.panels) {
      const previous = current.panels.find((p) => p.id === panel.id)
      if (!panel.frame && previous?.frame) panel.frame = previous.frame
    }
  } else if (action === 'publish') {
    const ready = await Promise.all(next.panels.map((p) => p.image && imageExists(p.image)))
    if (!ready.every(Boolean)) throw new ComicError(400, '请先为每一格选好可用的图片')
    next.publicationId = randomUUID()
    try {
      await preparePublication(next.publicationId, next.panels)
    } catch {
      throw new ComicError(422, '成品渲染失败，请检查图片和对白。原书架版已保留。')
    }
  } else {
    if (!current.publicationId) throw new ComicError(409, '该话尚未上架')
    next.publicationId = null
  }
  // 草稿与书架快照共用一个修订条件。等待图片校验期间发生的修改也会导致冲突。
  const prunedPublications: string[] = []
  const result = await transaction(async (db) => {
    const changed = await db.query(
      `
    UPDATE comic_chapters SET
      title=$3, story=$4, panels=$5, revision=revision+1, updated_at=$6,
      publication=CASE WHEN $7 THEN publication ELSE $8::jsonb END,
      visibility=CASE WHEN $9 THEN 'private' ELSE visibility END
    WHERE id=$1 AND revision=$2
  `,
      [
        id,
        current.revision,
        next.title,
        next.story,
        JSON.stringify(next.panels),
        next.updatedAt,
        action === 'save',
        action === 'publish' ? JSON.stringify(next) : null,
        action === 'unpublish',
      ],
    )
    if (changed.rowCount && action === 'save') {
      await manualSave(db, current, next.panels, data.resplit === true)
    } else if (changed.rowCount && action === 'publish' && next.publicationId) {
      await recordPublicationVersion(db, id, next.publicationId, next.title, next)
      const old = await db.query<{ id: string; publication_id: string }>(
        `SELECT id, publication_id FROM publication_versions
         WHERE chapter_id=$1
         ORDER BY version_number DESC OFFSET 10`,
        [id],
      )
      if (old.rows.length) {
        await db.query('DELETE FROM publication_versions WHERE id = ANY($1::uuid[])', [
          old.rows.map((r) => r.id),
        ])
        for (const r of old.rows) prunedPublications.push(r.publication_id)
      }
    }
    return changed
  })
  if (!result.rowCount) {
    if (action === 'publish' && next.publicationId) await discardPublication(next.publicationId)
    conflict()
  }
  for (const pubId of prunedPublications) await discardPublication(pubId)
  return next
}

export function saveChapter(id: string, data: unknown) {
  return changeChapter(id, data, 'save')
}
export function publishChapter(id: string, data: unknown) {
  return changeChapter(id, data, 'publish')
}
export function unpublishChapter(id: string, data: unknown) {
  return changeChapter(id, data, 'unpublish')
}

export async function seedSample(): Promise<void> {
  await initialize()
  const existing = await pool().query('SELECT 1 FROM comic_works WHERE id=$1', [sampleWorkId])
  if (existing.rowCount) return
  const chapter: Chapter = {
    id: randomUUID(),
    workId: sampleWorkId,
    title: sample.title,
    workTitle: sample.title,
    mode: 'single',
    topics: ['故事'],
    template: 'free',
    number: 1,
    revision: 1,
    story: sample.story,
    publicationId: randomUUID(),
    updatedAt: new Date().toISOString(),
    panels: sample.panels.map((panel, i) => ({
      id: panel.id,
      description: panel.action,
      dialogue: panel.dialogue.map((line) => line.text).join('\n'),
      image: `/api/images/star-${i + 1}`,
    })),
  }
  await preparePublication(chapter.publicationId!, chapter.panels)
  const seeded = await pool().query(
    `
    WITH w AS (
      INSERT INTO comic_works (id,title,mode,topics) VALUES ($1,$2,'single',$3)
      ON CONFLICT (id) DO NOTHING RETURNING id
    )
    INSERT INTO comic_chapters (id,work_id,number,title,template,story,panels,publication,updated_at)
    SELECT $4,id,1,$2,'free',$5,$6,$7,$8 FROM w
  `,
    [
      chapter.workId,
      chapter.title,
      chapter.topics,
      chapter.id,
      chapter.story,
      JSON.stringify(chapter.panels),
      JSON.stringify(chapter),
      chapter.updatedAt,
    ],
  )
  if (!seeded.rowCount) await discardPublication(chapter.publicationId!)
}
