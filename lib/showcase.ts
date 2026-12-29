import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { pool } from './db'
import { transaction } from './ai/db'
import { AiFailure } from './ai/types'
import { check, object, uuid } from './ai/validate'
import type { Chapter } from './types'
import { comicPages, isManga } from './layout'

export const visibilities = ['private', 'unlisted', 'public'] as const
export type Visibility = (typeof visibilities)[number]

export function isVisibility(value: unknown): value is Visibility {
  return typeof value === 'string' && visibilities.includes(value as Visibility)
}

import { readPage } from './publication'

export type PublicationVersion = {
  id: string
  chapterId: string
  publicationId: string
  versionNumber: number
  title: string
  createdAt: string
  hasSnapshot?: boolean
}

export type PublicWorkGroup = {
  workId: string
  workTitle: string
  mode: Chapter['mode']
  topics: string[]
  latestChapter: PublicChapterCard
  firstChapter: PublicChapterCard
  episodeCount: number
  chapters: PublicChapterCard[]
}

export type PublicChapterCard = {
  id: string
  workId: string
  workTitle: string
  title: string
  number: number
  mode: Chapter['mode']
  topics: string[]
  publicationId: string
  updatedAt: string
  pageCount: number
  unit: '格' | '页'
}

export async function recordPublicationVersion(
  db: Pick<PoolClient, 'query'>,
  chapterId: string,
  publicationId: string,
  title: string,
  snapshot?: Chapter,
): Promise<PublicationVersion> {
  const {
    rows: [next],
  } = await db.query<{ n: number }>(
    'SELECT COALESCE(MAX(version_number), 0)::int + 1 AS n FROM publication_versions WHERE chapter_id=$1',
    [chapterId],
  )
  const id = randomUUID()
  const { rows } = await db.query<{
    id: string
    chapter_id: string
    publication_id: string
    version_number: number
    title: string
    created_at: Date
    has_snapshot: boolean
  }>(
    `INSERT INTO publication_versions(id, chapter_id, publication_id, version_number, title, snapshot)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb)
     RETURNING id, chapter_id, publication_id, version_number, title, created_at, (snapshot IS NOT NULL) AS has_snapshot`,
    [id, chapterId, publicationId, next.n, title, snapshot ? JSON.stringify(snapshot) : null],
  )
  const r = rows[0]
  return {
    id: r.id,
    chapterId: r.chapter_id,
    publicationId: r.publication_id,
    versionNumber: r.version_number,
    title: r.title,
    createdAt: r.created_at.toISOString(),
    hasSnapshot: r.has_snapshot,
  }
}

export async function getChapterVisibilityState(chapterIdRaw: string) {
  const chapterId = uuid(chapterIdRaw)
  return transaction(async (db) => {
    const { rows } = await db.query<{
      id: string
      visibility: Visibility
      publication_id: string | null
    }>(
      `SELECT id, visibility, publication->>'publicationId' AS publication_id
       FROM comic_chapters WHERE id=$1`,
      [chapterId],
    )
    if (!rows[0]) throw new AiFailure('NOT_FOUND', '章节不存在', 404)
    const versions = await db.query<{
      id: string
      chapter_id: string
      publication_id: string
      version_number: number
      title: string
      created_at: Date
      has_snapshot: boolean
    }>(
      `SELECT id, chapter_id, publication_id, version_number, title, created_at, (snapshot IS NOT NULL) AS has_snapshot
       FROM publication_versions WHERE chapter_id=$1 ORDER BY version_number DESC LIMIT 20`,
      [chapterId],
    )
    return {
      chapterId: rows[0].id,
      visibility: rows[0].visibility,
      currentPublicationId: rows[0].publication_id,
      published: Boolean(rows[0].publication_id),
      versions: versions.rows.map((r) => ({
        id: r.id,
        chapterId: r.chapter_id,
        publicationId: r.publication_id,
        versionNumber: r.version_number,
        title: r.title,
        createdAt: r.created_at.toISOString(),
        hasSnapshot: r.has_snapshot,
      })),
    }
  })
}

export async function rollbackPublicationVersion(chapterIdRaw: string, versionIdRaw: string) {
  const chapterId = uuid(chapterIdRaw)
  const versionId = uuid(versionIdRaw)
  return transaction(async (db) => {
    const { rows: chRows } = await db.query<{ id: string }>(
      'SELECT id FROM comic_chapters WHERE id=$1 FOR UPDATE',
      [chapterId],
    )
    if (!chRows[0]) throw new AiFailure('NOT_FOUND', '章节不存在', 404)
    const { rows: verRows } = await db.query<{
      id: string
      publication_id: string
      snapshot: Chapter | null
      version_number: number
    }>(
      `SELECT id, publication_id, snapshot, version_number
       FROM publication_versions WHERE id=$1 AND chapter_id=$2`,
      [versionId, chapterId],
    )
    const target = verRows[0]
    if (!target) throw new AiFailure('NOT_FOUND', '历史版本不存在', 404)
    if (!target.snapshot) throw new AiFailure('NO_SNAPSHOT', '该历史版本未保留完整快照，无法回滚', 409)
    try {
      await readPage(target.publication_id, 0)
    } catch {
      throw new AiFailure('SNAPSHOT_MISSING', '该版本的成品图片已被清理，无法回滚', 409)
    }
    const updatedAt = new Date().toISOString()
    await db.query(
      `UPDATE comic_chapters
       SET publication=$2::jsonb, revision=revision+1, updated_at=$3
       WHERE id=$1`,
      [chapterId, JSON.stringify(target.snapshot), updatedAt],
    )
    return {
      chapterId,
      publicationId: target.publication_id,
      versionNumber: target.version_number,
    }
  })
}

export function groupPublicWorks(cards: PublicChapterCard[]): PublicWorkGroup[] {
  const map = new Map<string, PublicChapterCard[]>()
  for (const card of cards) {
    const key = card.mode === 'serial' ? `serial:${card.workId}` : `single:${card.id}`
    const list = map.get(key)
    if (list) list.push(card)
    else map.set(key, [card])
  }
  return Array.from(map.values())
    .map((group) => {
      const sorted = [...group].sort((a, b) => a.number - b.number)
      const latest = [...group].sort((a, b) => b.number - a.number)[0]
      return {
        workId: latest.workId,
        workTitle: latest.mode === 'serial' ? latest.workTitle : latest.title,
        mode: latest.mode,
        topics: latest.topics,
        latestChapter: latest,
        firstChapter: sorted[0],
        episodeCount: sorted.length,
        chapters: sorted,
      }
    })
    .sort((a, b) => b.latestChapter.updatedAt.localeCompare(a.latestChapter.updatedAt))
}

export async function setChapterVisibility(chapterIdRaw: string, rawBody: unknown) {
  const chapterId = uuid(chapterIdRaw)
  const data = object(rawBody)
  const visibility = data.visibility
  check(isVisibility(visibility), '请选择有效的可见性（私密、凭链接或公开）')

  return transaction(async (db) => {
    const { rows } = await db.query<{
      id: string
      title: string
      publication_id: string | null
    }>(
      `SELECT id, title, publication->>'publicationId' AS publication_id
       FROM comic_chapters WHERE id=$1 FOR UPDATE`,
      [chapterId],
    )
    if (!rows[0]) throw new AiFailure('NOT_FOUND', '章节不存在', 404)
    if (visibility !== 'private' && !rows[0].publication_id) {
      throw new AiFailure('UNPUBLISHED', '请先上架该话到书架，再设为凭链接或公开', 409)
    }
    await db.query('UPDATE comic_chapters SET visibility=$2 WHERE id=$1', [chapterId, visibility])
    return {
      chapterId,
      visibility,
      published: Boolean(rows[0].publication_id),
    }
  })
}

export function toPublicCard(row: {
  id: string
  work_id: string
  work_title: string
  title: string
  number: number
  mode: Chapter['mode']
  topics: string[]
  publication: Chapter
  updated_at: Date
}): PublicChapterCard {
  const pages = comicPages(row.publication.panels)
  const manga = pages.some((r) => isManga(r[0][0].frame?.layout))
  const count = pages.length
  return {
    id: row.id,
    workId: row.work_id,
    workTitle: row.work_title,
    title: row.title,
    number: row.number,
    mode: row.mode,
    topics: row.topics,
    publicationId: row.publication.publicationId!,
    updatedAt: row.updated_at.toISOString(),
    pageCount: count,
    unit: !manga && count === row.publication.panels.length ? '格' : '页',
  }
}

export async function listPublicWorks(): Promise<PublicChapterCard[]> {
  try {
    const { rows } = await pool().query<{
      id: string
      work_id: string
      work_title: string
      title: string
      number: number
      mode: Chapter['mode']
      topics: string[]
      publication: Chapter
      updated_at: Date
    }>(
      `SELECT c.id, c.work_id, w.title AS work_title, c.title, c.number, w.mode,
              w.topics, c.publication, c.updated_at
       FROM comic_chapters c
       JOIN comic_works w ON c.work_id = w.id
       WHERE c.publication IS NOT NULL
         AND c.publication->>'publicationId' IS NOT NULL
         AND c.visibility = 'public'
       ORDER BY c.updated_at DESC
       LIMIT 60`,
    )
    return rows.map(toPublicCard)
  } catch (err) {
    // 尚未运行 007 迁移时安全降级为空展示页，不泄露内部错误。
    const pgErr = err as { code?: string; message?: string }
    if (pgErr?.code === '42703' && pgErr?.message?.includes('visibility')) return []
    throw err
  }
}

export async function getPublicChapter(chapterIdRaw: string): Promise<PublicChapterCard | null> {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(chapterIdRaw)) return null
  const { rows } = await pool().query<{
    id: string
    work_id: string
    work_title: string
    title: string
    number: number
    mode: Chapter['mode']
    topics: string[]
    publication: Chapter
    updated_at: Date
  }>(
    `SELECT c.id, c.work_id, w.title AS work_title, c.title, c.number, w.mode,
            w.topics, c.publication, c.updated_at
     FROM comic_chapters c
     JOIN comic_works w ON c.work_id = w.id
     WHERE c.id = $1
       AND c.publication IS NOT NULL
       AND c.publication->>'publicationId' IS NOT NULL
       AND c.visibility IN ('public', 'unlisted')`,
    [chapterIdRaw],
  )
  return rows[0] ? toPublicCard(rows[0]) : null
}

// 为公开阅读器提供与 /read/[id] 完全一致的分页与上下话信息，复用同一 Reader 组件。
export async function getPublicReaderData(chapterIdRaw: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(chapterIdRaw)) return null
  const { rows } = await pool().query<{
    id: string
    work_id: string
    work_title: string
    title: string
    number: number
    mode: Chapter['mode']
    publication: Chapter
  }>(
    `SELECT c.id, c.work_id, w.title AS work_title, c.title, c.number, w.mode, c.publication
     FROM comic_chapters c
     JOIN comic_works w ON c.work_id = w.id
     WHERE c.id = $1
       AND c.publication IS NOT NULL
       AND c.publication->>'publicationId' IS NOT NULL
       AND c.visibility IN ('public', 'unlisted')`,
    [chapterIdRaw],
  )
  const row = rows[0]
  if (!row) return null
  const pages = comicPages(row.publication.panels)
  const count = pages.length
  const layouts = pages.map((r) => r[0][0].frame?.layout)
  const manga = layouts.some((layout) => isManga(layout))
  const standalone = layouts.flatMap((layout, i) =>
    !isManga(layout) || layout === 'mangaSpread' ? [i + 1] : [],
  )
  let previousId: string | undefined
  let nextId: string | undefined
  if (row.mode === 'serial') {
    const siblings = await pool().query<{ id: string; number: number }>(
      `SELECT id, number FROM comic_chapters
       WHERE work_id=$1 AND id<>$2 AND publication IS NOT NULL
         AND publication->>'publicationId' IS NOT NULL
         AND visibility = 'public'
       ORDER BY number ASC`,
      [row.work_id, row.id],
    )
    previousId = siblings.rows.filter((s) => s.number < row.number).at(-1)?.id
    nextId = siblings.rows.find((s) => s.number > row.number)?.id
  }
  return {
    chapterId: row.id,
    publicationId: row.publication.publicationId!,
    title: row.title,
    workTitle: row.work_title,
    count,
    standalone: manga ? standalone : undefined,
    unit: (!manga && count === row.publication.panels.length ? '格' : '页') as '格' | '页',
    number: row.mode === 'serial' ? row.number : undefined,
    previousId,
    nextId,
  }
}
