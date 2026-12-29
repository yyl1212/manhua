import { handle, type Context } from '@/lib/ai/http'
import { lockChapter } from '@/lib/comics'
import { transaction } from '@/lib/ai/db'
import { loadSettings } from '@/lib/ai/settings'
import { buildSeriesRecap, type RecapEntry } from '@/lib/ai/recap'
import { uuid } from '@/lib/ai/validate'
import type { Chapter } from '@/lib/types'

export function GET(request: Request, { params }: Context) {
  return handle(request, async () =>
    transaction(async (db) => {
      const current = await lockChapter(db, uuid((await params).id))
      if (current.mode !== 'serial' || current.number <= 1) {
        return {
          workId: current.workId,
          chapterNumber: current.number,
          basedOnChapters: [] as number[],
          recap: '',
        }
      }
      const { rows } = await db.query<{
        id: string
        work_id: string
        work_title: string
        title: string
        number: number
        mode: Chapter['mode']
        template: Chapter['template']
        topics: string[]
        story: string
        panels: Chapter['panels']
        revision: number
        updated_at: Date
        publication_id: string | null
      }>(
        `SELECT c.id, c.work_id, w.title AS work_title, c.title, c.number, w.mode,
                c.template, w.topics, c.story, c.panels, c.revision, c.updated_at, c.publication->>'publicationId' AS publication_id
         FROM comic_chapters c
         JOIN comic_works w ON c.work_id = w.id
         WHERE c.work_id = $1 AND c.number < $2
         ORDER BY c.number DESC
         LIMIT 5`,
        [current.workId, current.number],
      )
      const entries: RecapEntry[] = []
      for (const r of rows.reverse()) {
        const ch: Chapter = {
          id: r.id,
          workId: r.work_id,
          workTitle: r.work_title,
          title: r.title,
          number: r.number,
          mode: r.mode,
          template: r.template,
          topics: r.topics,
          story: r.story,
          panels: r.panels,
          revision: r.revision,
          updatedAt: r.updated_at.toISOString(),
          publicationId: r.publication_id,
        }
        const settings = await loadSettings(db, ch, false)
        entries.push({ chapter: ch, settings })
      }
      return {
        workId: current.workId,
        chapterNumber: current.number,
        basedOnChapters: entries.map((e) => e.chapter.number),
        recap: buildSeriesRecap(entries),
      }
    }),
  )
}
