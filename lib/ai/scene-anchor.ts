import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'
import { MAX_BYTES, readImage } from '../images'
import type { Chapter, Panel } from '../types'
import type { PanelSpec } from './types'
import { digest } from './validate'

export function isSceneCut(description: string, continuity: string) {
  const cut = /^\s*换景\s*(?:至|到|[：:])/u
  return cut.test(description) || cut.test(continuity)
}

// 一格改过分镜仍可能沿用原实例和图片。对白与气泡排版不影响拍摄内容。
export function sceneSource(panel: Panel, spec: PanelSpec): string {
  const { shot, continuity, ratio } = spec
  return digest({ description: panel.description, shot, continuity, ratio })
}

// 单人照片很容易把全身姿势带入特写。切换明确的景别时重新以定稿构图。
function framing(spec: PanelSpec) {
  return /大特写|特写|中近景|近景|中远景|中景|全景|远景|close[- ]?up|medium shot|wide shot/i
    .exec(spec.shot)?.[0]
    .toLowerCase()
}

type Anchor = { url: string; fingerprint: string }

// 调用方已锁章。按当前格序回溯，换景首格可为新场景提供参考，但不可再往前找。
export async function findSceneAnchor(
  db: PoolClient,
  ch: Chapter,
  specs: PanelSpec[],
  target: PanelSpec,
  sceneKey: string,
): Promise<Anchor | undefined> {
  const index = ch.panels.findIndex((p) => p.id === target.panelId)
  const cast = target.characterRefs
  if (
    index < 1 ||
    target.needsReview ||
    !ch.panels[index].description.trim() ||
    !cast.length ||
    cast.length > 2
  )
    return
  const ids: string[] = []
  const images: string[] = []
  const sources: string[] = []
  let next = target
  for (let i = index - 1; i >= 0; i--) {
    if (isSceneCut(ch.panels[i + 1].description, next.continuity)) break
    const panel = ch.panels[i]
    const spec = specs[i]
    if (
      !spec ||
      spec.panelId !== panel.id ||
      spec.needsReview ||
      !panel.description.trim() ||
      !panel.image ||
      spec.sceneRef !== target.sceneRef ||
      (!target.sceneRef &&
        !spec.characterRefs.some((id) => cast.includes(id) && next.characterRefs.includes(id)))
    )
      break
    next = spec
    if (cast.length === 1 && framing(spec) !== framing(target)) continue
    if (spec.characterRefs.length === cast.length && cast.every((id, n) => spec.characterRefs[n] === id)) {
      ids.push(panel.id)
      images.push(panel.image)
      sources.push(sceneSource(panel, spec))
    }
  }
  if (!ids.length) return

  // 按画格、当前图片和分镜摘要逐格匹配，避免沿用衍生图的偏差。
  const {
    rows: [anchor],
  } = await db.query<Anchor>(
    `SELECT a.next_image AS url, r.image_sha256 AS fingerprint
     FROM unnest($3::text[], $4::text[], $5::text[]) WITH ORDINALITY AS p(panel_id, image, source, ord)
     JOIN ai_jobs j ON j.chapter_id=$1 AND j.target=p.panel_id AND j.kind='panel' AND j.status='ready'
     JOIN ai_panel_specs s ON s.chapter_id=j.chapter_id AND s.panel_id=j.target AND NOT s.retired
       AND s.instance::text=j.snapshot->>'instance'
     JOIN ai_results r ON r.job_id=j.id AND r.image_sha256 IS NOT NULL
     JOIN ai_applications a ON a.result_id=r.id AND NOT a.restore AND a.next_image=p.image
     JOIN ai_files f ON f.result_id=r.id AND f.committed AND a.next_image='/api/images/' || f.id::text
     WHERE j.snapshot->'image'->>'sceneKey'=$2
       AND j.snapshot->'image'->>'sceneSource'=p.source
       AND j.snapshot->'image'->'sceneAnchor' IS NULL AND j.snapshot->>'reference' IS NULL
       AND COALESCE(j.snapshot->'rendered'->>'castCheck','ok') IN ('ok','replaced','skipped')
       AND NOT EXISTS (SELECT 1 FROM ai_applications u WHERE u.result_id=r.id AND u.restore)
     ORDER BY p.ord DESC LIMIT 1`,
    [ch.id, sceneKey, ids, images, sources],
  )
  if (!anchor) return
  const bytes = await readImage(anchor.url).catch(() => null)
  if (!bytes?.length || bytes.length > MAX_BYTES) return
  if (createHash('sha256').update(bytes).digest('hex') !== anchor.fingerprint) return
  return anchor
}
