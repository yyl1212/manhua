import { placeAutoBubble } from './auto-bubble'
import { paginatePlan } from '../layout'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { lockChapter, validatePanels } from '../comics'
import { pool } from '../db'
import type { Chapter, Panel } from '../types'
import { imageExists } from '../images'
import { transaction } from './db'
import { discardPending, prepareImage } from './assets'
import { loadSettings, saveWorld, updateDraft } from './settings'
import { readSpecs, storeSpecs } from './panels'
import {
  AiFailure,
  ratios,
  type AiUpdate,
  type Ratio,
  type JobKind,
  type JobSnapshot,
  type Proposal,
} from './types'
import { check, digest, matchRequest, object, revision, stale, text, uuid } from './validate'
import { snapshot } from './visual'

type Source = {
  chapterId: string
  kind: JobKind
  target: string
  snapshot: JobSnapshot
  proposal: Proposal | null
}

// 完整映射必须显式覆盖原画格，每条建议最多应用一次。
async function storyboard(db: PoolClient, ch: Chapter, proposal: Proposal, data: Record<string, unknown>) {
  const { rows, remove } = data
  check(
    Array.isArray(rows) && Array.isArray(remove) && rows.length >= 1 && rows.length <= 48,
    '请确认 1 至 48 格的最终顺序',
  )
  const originals = new Map(ch.panels.map((p) => [p.id, p]))
  const specs = await readSpecs(db, ch)
  const used = new Set<number>()
  function take(value: unknown) {
    const id = text(value, 80, true)
    const original = originals.get(id)
    check(original, '原画格不存在或被重复选择')
    originals.delete(id)
    return original
  }
  for (const id of remove) take(id)
  const panels: Panel[] = []
  const updated: typeof specs = []
  for (const item of rows) {
    const row = object(item)
    const prior = row.panelId === null ? null : take(row.panelId)
    const i = row.proposalIndex
    if (i === null) {
      check(prior, '请指定保留的画格')
      panels.push(prior)
      updated.push(specs.find((p) => p.spec.panelId === prior.id)!)
      continue
    }
    check(
      typeof i === 'number' && Number.isInteger(i) && proposal.panels[i] && !used.has(i),
      '提案编号错误或重复',
    )
    used.add(i)
    const { action, dialogue, frame, ...fields } = proposal.panels[i]
    if (row.ratio !== undefined) {
      check(frame && ratios.includes(row.ratio as Ratio), '请检查提案画幅')
      fields.ratio = row.ratio as Ratio
    }
    if (row.shot !== undefined) fields.shot = text(row.shot, 120)
    if (row.continuity !== undefined) fields.continuity = text(row.continuity, 300)
    const layout = frame ?? prior?.frame
    const id = prior?.id ?? randomUUID()
    const description = row.description === undefined ? action : text(row.description, 1000, true)
    const proposed = dialogue.map((d) => d.text).join('\n')
    const lines = row.dialogue === undefined ? proposed : text(row.dialogue, 256)
    panels.push({
      id,
      description,
      dialogue: lines,
      image: prior?.image ?? null,
      ...(layout ? { frame: { ...layout, ratio: fields.ratio } } : {}),
    })
    const speakers = lines === proposed ? dialogue.map((d) => d.speakerRef) : undefined
    updated.push({ instance: randomUUID(), spec: { ...fields, speakers, panelId: id, needsReview: false } })
  }
  check(!originals.size && used.size > 0, '请确认每个原画格的去向并至少选择一条建议')
  const checked = validatePanels(
    paginatePlan(panels, (i) => ch.panels.find((p) => p.id === panels[i].id)?.frame),
  )
  await storeSpecs(db, ch.id, updated)
  return checked
}

// 自动生成仅通过内部事务回调推进，外部请求不能指定回调或绕过采纳校验。
type OnApply = (
  db: PoolClient,
  previous: Chapter,
  next: AiUpdate,
  kind: JobKind,
  source: JobSnapshot,
) => Promise<void>
export async function applyResult(resultId: string, raw: unknown, onApply?: OnApply) {
  const data = object(raw)
  const key = uuid(data.key)
  const restore = data.restore === true
  const hash = digest([uuid(resultId), data])
  const {
    rows: [source],
  } = await pool().query<Source>(
    `
 SELECT j.chapter_id AS "chapterId",j.kind,j.target,j.snapshot,r.proposal
 FROM ai_results r JOIN ai_jobs j ON j.id=r.job_id WHERE r.id=$1 AND j.status='ready'`,
    [resultId],
  )
  if (!source) throw new AiFailure('NOT_FOUND', '生成结果不存在', 404)
  const { chapterId, kind, target, snapshot: input, proposal } = source
  const isImage = kind !== 'storyboard'
  check(isImage || !restore, '只能恢复已换过的图片')
  const prior = await pool().query('SELECT 1 FROM ai_applications WHERE key=$1', [key])
  // 准备在锁章之前完成。重试和并发请求只会提交一份文件。
  const file = isImage && !restore && !prior.rowCount ? await prepareImage(resultId) : null
  let adopted = false
  try {
    const update = await transaction(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,20))', [key])
      const ch = await lockChapter(db, chapterId)
      const old = (await db.query('SELECT digest FROM ai_applications WHERE key=$1', [key])).rows[0]
      if (old) {
        matchRequest(old.digest, hash)
        return { chapter: ch, settings: await loadSettings(db, ch, true) }
      }
      revision(ch.revision, data.revision)
      const actions = await db.query('SELECT * FROM ai_applications WHERE result_id=$1', [resultId])
      if (actions.rows.some((a) => a.restore === restore))
        throw new AiFailure('ALREADY_APPLIED', '已执行过此操作，请查看最新草稿。', 409)
      const applied = actions.rows.find((a) => !a.restore)
      if (restore && !applied) stale()
      let previous: string | null = null
      let next: string | null = null
      let panels = ch.panels
      if (!restore) {
        const now = await snapshot(
          db,
          ch,
          {
            chapterId,
            key,
            kind,
            target,
            revision: ch.revision,
            range: input.range,
            count: input.story?.count,
            frames: input.story?.frames,
            lead: input.story?.lead,
            discover: input.story?.discover,
            bind: input.story?.bind ? true : undefined,
            identity: input.identity,
            autoDraw: input.compact?.version === 2 ? { checkCast: input.compact.checkCast } : undefined,
            stable: input.stable,
            view: input.view,
            instruction: input.instruction,
            reference: input.reference,
          },
          true,
        )
        if (now.visual !== input.visual || (input.compact && now.image?.seed !== input.image?.seed)) stale()
        if (input.compact?.version === 2 && (!now.compact || digest(now.compact) !== digest(input.compact)))
          stale()
      }
      if (isImage) {
        const settings = await loadSettings(db, ch)
        const recipient =
          kind === 'panel'
            ? panels.find((p) => p.id === target)
            : settings.characters.find((c) => c.id === target)
        if (!recipient) stale()
        previous = recipient.image
        if (previous !== data.confirmImage)
          throw new AiFailure('IMAGE_CHANGED', '当前图片已改变，请对照后重新确认。', 409)
        if (restore) {
          if (previous !== applied.next_image) stale()
          if (
            kind === 'panel' &&
            !(await readSpecs(db, ch)).some(
              (row) => row.instance === input.instance && row.spec.panelId === target,
            )
          )
            stale()
          next = applied.previous_image
          if (next && !(await imageExists(next)))
            throw new AiFailure('MISSING', '原图缺失，保留当前图片。', 422)
        } else {
          if (!file) stale()
          const moved = await db.query(
            'UPDATE ai_files SET committed=true WHERE id=$1 AND result_id=$2 AND NOT committed',
            [file, resultId],
          )
          if (!moved.rowCount) stale()
          next = '/api/images/' + file
          adopted = true
        }
        recipient.image = next
        if (onApply && kind === 'panel' && previous === null && !restore)
          await placeAutoBubble(
            panels,
            target,
            input.compact?.artStyle === 'live' && input.compact.actors.length === 2,
          )
        if (kind === 'character') await saveWorld(db, ch, settings)
      } else {
        if (!proposal || !input.story || proposal.panels.length !== input.story.count) stale()
        // 升级期间旧工作进程可能忽略新增的版式或主角要求，不接受这种不匹配的结果。
        const { frames, lead } = input.story
        for (const [i, panel] of proposal.panels.entries()) {
          const expected = frames?.[i]
          if (
            expected &&
            (panel.ratio !== expected.ratio || digest(panel.frame ?? null) !== digest(expected))
          )
            stale()
          if (lead && panel.characterRefs[0] !== lead) stale()
        }
        if (input.story.bind) {
          // 给旧稿补角色时只更新出镜映射，禁止把识别结果当作改写分镜的提案。
          if (!onApply || data.rows !== undefined || ch.panels.length !== proposal.panels.length) stale()
          const specs = await readSpecs(db, ch)
          for (const [i, row] of specs.entries()) {
            if (row.spec.characterRefs.length) stale()
            row.spec.characterRefs = proposal.panels[i].characterRefs
          }
          await storeSpecs(db, ch.id, specs)
        } else {
          panels = await storyboard(db, ch, proposal, data)
        }
        const discovered = proposal.discovered
        if (input.story.discover) {
          if (
            input.story.characters.length ||
            !Array.isArray(discovered) ||
            discovered.some((a) => a.image !== null)
          )
            stale()
          const settings = await loadSettings(db, { ...ch, panels })
          if (settings.characters.length) stale()
          const used = new Set(settings.specs.flatMap((s) => s.characterRefs))
          if ([...used].some((id) => !discovered.some((c) => c.id === id))) stale()
          if (used.size)
            await saveWorld(db, ch, { ...settings, characters: discovered.filter((c) => used.has(c.id)) })
        } else if (discovered?.length) stale()
      }
      await db.query(
        `INSERT INTO ai_applications(key,result_id,digest,restore,previous_image,next_image,revision)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [key, resultId, hash, restore, previous, next, ch.revision + 1],
      )
      const updated = await updateDraft(db, ch, panels)
      await onApply?.(db, ch, updated, kind, input)
      return updated
    })
    if (file && !adopted) await discardPending(file)
    return update
  } catch (e) {
    if (file) await discardPending(file)
    throw e
  }
}
