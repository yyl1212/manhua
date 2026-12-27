import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { Chapter, Panel } from '../types'
import { checkFormalImages } from './assets'
import { migrated } from './db'
import type { PanelSpec } from './types'

type Stored = { instance: string; spec: PanelSpec }
export function emptySpec(panelId: string): PanelSpec {
  return {
    panelId,
    ratio: '4:3',
    shot: '',
    continuity: '',
    characterRefs: [],
    sceneRef: null,
    needsReview: false,
  }
}
export async function readSpecs(db: PoolClient, ch: Chapter) {
  const res = await db.query<Stored>(
    'SELECT instance,spec FROM ai_panel_specs WHERE chapter_id=$1 AND NOT retired',
    [ch.id],
  )
  const known = new Map(res.rows.map((r) => [r.spec.panelId, r]))
  return ch.panels.map((p) => {
    const row = known.get(p.id) ?? { instance: randomUUID(), spec: emptySpec(p.id) }
    if (p.frame) row.spec.ratio = p.frame.ratio
    return row
  })
}

// 调用处已经持有章节行锁。退役实例永不重用，包括文本 ID 删除后再新增。
export async function storeSpecs(db: PoolClient, id: string, rows: Stored[]) {
  await db.query(
    'UPDATE ai_panel_specs SET retired=true WHERE chapter_id=$1 AND NOT retired AND NOT(instance=ANY($2::uuid[]))',
    [id, rows.map((r) => r.instance)],
  )
  await db.query(
    `INSERT INTO ai_panel_specs (instance,chapter_id,panel_id,spec)
 SELECT (e->>'instance')::uuid,$1,e->'spec'->>'panelId',e->'spec' FROM jsonb_array_elements($2::jsonb) e
 ON CONFLICT(instance) DO UPDATE SET spec=EXCLUDED.spec WHERE ai_panel_specs.spec IS DISTINCT FROM EXCLUDED.spec`,
    [id, JSON.stringify(rows)],
  )
}

export async function manualSave(db: PoolClient, ch: Chapter, panels: Panel[], resplit: boolean) {
  if (!(await migrated(db))) return
  await checkFormalImages(
    db,
    panels.map((p) => p.image),
  )
  const old = await readSpecs(db, ch)
  const rows = panels.map((p) => {
    const i = ch.panels.findIndex((prev) => prev.id === p.id)
    const row = i < 0 || resplit ? { instance: randomUUID(), spec: emptySpec(p.id) } : old[i]
    if (p.frame) row.spec.ratio = p.frame.ratio
    if (i < 0 || resplit) return row
    if (p.dialogue !== ch.panels[i].dialogue) delete row.spec.speakers
    if (p.description !== ch.panels[i].description) row.spec.needsReview = true
    return row
  })
  await storeSpecs(db, ch.id, rows)
}
