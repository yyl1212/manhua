import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { lockChapter } from '../comics'
import { pool } from '../db'
import type { Chapter } from '../types'
import { applyResult } from './apply'
import type { AutoRun, AutoState } from './auto-types'
import { transaction } from './db'
import { jobRequest, queueJob } from './jobs'
import { loadSettings } from './settings'
import { cancelJob } from './status'
import { AiFailure, type AiSettings, type AiStatus, type JobRequest, type Proposal } from './types'
import { check, digest, matchRequest, object, revision, stale, uuid } from './validate'

const fields = 'id,chapter_id AS "chapterId",revision,status,phase,total,done,position,error'
const conflict = () => new AiFailure('ACTIVE_RUN', '本话正在生成漫画，请先等待或停止。', 409)

export async function readRun(chapterId: string, since: number, id?: string): Promise<AutoState> {
  return transaction(async (db) => {
    const ch = await lockChapter(db, uuid(chapterId))
    const {
      rows: [run],
    } = await db.query<AutoRun>(
      `SELECT ${fields} FROM ai_comic_runs WHERE chapter_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY created_at DESC LIMIT 1`,
      [ch.id, id],
    )
    if (!run) return { run: null }
    if (ch.revision !== run.revision || ch.revision <= since) return { run }
    return { run, update: { chapter: ch, settings: await loadSettings(db, ch, true) } }
  })
}

function blankPanels(ch: Chapter, settings: AiSettings) {
  const blanks = ch.panels.filter((p) => !p.image)
  check(blanks.length, '本话已经配齐画面。')
  for (const p of blanks) {
    const n = ch.panels.indexOf(p) + 1
    check(p.description.trim(), '请先填写第 ' + n + ' 格的画面描述。')
    check(
      !settings.specs.find((s) => s.panelId === p.id)?.needsReview,
      '第 ' + n + ' 格的描述已修改，请先在 AI 生图中确认设置。',
    )
  }
  return blanks
}

// 仅安排下一项，每次从已提交的草稿读取定稿和出场表。已配图画格永远不列入。
async function schedule(db: PoolClient, id: string, ch: Chapter, settings: AiSettings, checkCast: boolean) {
  const blanks = blankPanels(ch, settings)
  const roles = new Set(
    settings.specs.filter((s) => blanks.some((p) => p.id === s.panelId)).flatMap((s) => s.characterRefs),
  )
  const actor = settings.characters.find((c) => roles.has(c.id) && !c.image)
  const position = actor ? settings.characters.indexOf(actor) + 1 : ch.panels.indexOf(blanks[0]) + 1
  const req = jobRequest({
    chapterId: ch.id,
    key: randomUUID(),
    revision: ch.revision,
    ...(actor
      ? { kind: 'character', target: actor.id, view: 'angle' }
      : { kind: 'panel', target: blanks[0].id, stable: true }),
  })
  if (req.kind === 'panel') req.autoDraw = { checkCast }
  const job = await queueJob(db, ch, req, true)
  await db.query('UPDATE ai_comic_runs SET job_id=$2,phase=$3,position=$4 WHERE id=$1', [
    id,
    job,
    req.kind,
    position,
  ])
}

async function insertRun(
  db: PoolClient,
  id: string,
  hash: string,
  ch: Chapter,
  settings: AiSettings,
  checkCast: boolean,
  story?: JobRequest,
) {
  const active = await db.query("SELECT 1 FROM ai_comic_runs WHERE chapter_id=$1 AND status='running'", [
    ch.id,
  ])
  if (active.rowCount) throw conflict()
  const total = story && !story.bind ? story.count! : blankPanels(ch, settings).length
  const job = story ? await queueJob(db, ch, story, true) : null
  await db.query(
    `INSERT INTO ai_comic_runs(id,chapter_id,digest,revision,status,phase,total,job_id,check_cast)
    VALUES($1,$2,$3,$4,'running',$5,$6,$7,$8)`,
    [id, ch.id, hash, ch.revision, story ? 'storyboard' : 'panel', total, job, checkCast],
  )
  if (!story) await schedule(db, id, ch, settings, checkCast)
}

// 旧稿或旧版提案没有绑定任何角色时，只分析出场表，不重新拆格。
function bindingRequest(ch: Chapter, key: string, info: AiStatus): JobRequest {
  if (info.storyboard)
    throw new AiFailure(
      'UNAVAILABLE',
      '本话尚未关联角色，需要本机分镜服务识别出场人物。' + info.storyboard,
      503,
    )
  return {
    chapterId: ch.id,
    key,
    revision: ch.revision,
    kind: 'storyboard',
    bind: true,
    count: ch.panels.length,
    discover: true,
  }
}

export async function startRun(raw: unknown, status: () => Promise<AiStatus>): Promise<AutoState> {
  const input = object(raw)
  const id = uuid(input.key),
    chapterId = uuid(input.chapterId)
  const { mode, checkCast = false } = input
  check(typeof checkCast === 'boolean', '请检查本机复核选项。')
  check(mode === 'story' || mode === 'proposal' || mode === 'fill', '请选择生成方式。')
  const allowed = [
    'chapterId',
    'revision',
    'mode',
    'checkCast',
    'key',
    ...(mode === 'story'
      ? ['count', 'range', 'frames', 'lead']
      : mode === 'proposal'
        ? ['resultId', 'remove', 'rows']
        : []),
  ]
  check(
    Object.keys(input).every((k) => allowed.includes(k)),
    '请检查自动生成选项。',
  )
  check(typeof input.revision === 'number' && Number.isSafeInteger(input.revision), '请先保存本话。')
  const since = input.revision
  const hash = digest(raw)
  const previous = async (db: Pick<PoolClient, 'query'>) => {
    const {
      rows: [old],
    } = await db.query('SELECT digest FROM ai_comic_runs WHERE id=$1', [id])
    if (old) matchRequest(old.digest, hash)
    return !!old
  }
  if (await previous(pool())) return readRun(chapterId, since, id)
  const info = await status()
  const reason = info.image || (mode === 'story' && info.storyboard)
  if (!info.enabled || !info.online || reason)
    throw new AiFailure('UNAVAILABLE', reason || '请先启动本机 AI 工作进程', 503)
  if (mode === 'proposal') {
    // 采纳与启动同一次提交。已有图必须仍归原格，不能借整份替换删除。
    await applyResult(
      uuid(input.resultId),
      { key: id, revision: since, rows: input.rows, remove: input.remove },
      async (db, prior, next, kind, source) => {
        check(prior.id === chapterId && kind === 'storyboard', '请选择本话分镜。')
        for (const p of prior.panels)
          if (p.image)
            check(
              next.chapter.panels.some((n) => n.id === p.id && n.image === p.image),
              '自动生成会保留已有图片，请先调整提案去向。',
            )
        const legacy = !source.story?.discover && !next.settings.characters.length
        await insertRun(
          db,
          id,
          hash,
          next.chapter,
          next.settings,
          checkCast,
          legacy ? bindingRequest(next.chapter, id, info) : undefined,
        )
      },
    )
    if (!(await previous(pool()))) stale()
  } else {
    await transaction(async (db) => {
      const ch = await lockChapter(db, chapterId)
      if (await previous(db)) return
      revision(ch.revision, since)
      const settings = await loadSettings(db, ch)
      let story: JobRequest | undefined
      if (mode === 'story') {
        check(
          ch.panels.every((p) => !p.image),
          '已有图片，请改用补齐空白画格。',
        )
        const { count, frames, range, lead } = input
        story = jobRequest({
          chapterId,
          key: id,
          revision: since,
          kind: 'storyboard',
          count,
          frames,
          range,
          lead,
          discover: true,
        })
      } else if (settings.specs.every((s) => !s.characterRefs.length)) {
        story = bindingRequest(ch, id, info)
      }
      await insertRun(db, id, hash, ch, settings, checkCast, story)
    })
  }
  return readRun(chapterId, since, id)
}

export async function stopRun(raw: unknown): Promise<AutoState> {
  const id = uuid(object(raw).id)
  const chapter = await transaction(async (db) => {
    const {
      rows: [row],
    } = await db.query('SELECT chapter_id FROM ai_comic_runs WHERE id=$1', [id])
    if (!row) throw new AiFailure('NOT_FOUND', '生成记录不存在。', 404)
    await lockChapter(db, row.chapter_id)
    const {
      rows: [stopped],
    } = await db.query(
      "UPDATE ai_comic_runs SET status='canceled' WHERE id=$1 AND status='running' RETURNING job_id",
      [id],
    )
    if (stopped?.job_id) await cancelJob(stopped.job_id, db)
    return row.chapter_id
  })
  return readRun(chapter, 0, id)
}

type Pending = {
  id: string
  chapter_id: string
  job_id: string | null
  revision: number
  phase: AutoRun['phase']
  check_cast: boolean
  bind: boolean
  result_id: string | null
  proposal: Proposal | null
  error: string | null
  status: string
}

// 只由持有唯一派发锁的 Worker 调用。轮询网页不负责派发或采纳。
// 上次交付后即使工作进程退出，重启时也能从已提交的结果继续。
export async function advanceRun() {
  const {
    rows: [r],
  } = await pool().query<Pending>(`
    SELECT a.id,a.chapter_id,a.job_id,a.phase,a.revision,a.check_cast,j.status,j.error,(j.snapshot->>'recipe'='bind-v1') AS bind,v.id AS result_id,v.proposal
    FROM ai_comic_runs a LEFT JOIN ai_jobs j ON j.id=a.job_id LEFT JOIN ai_results v ON v.job_id=a.job_id
    WHERE a.status='running' AND (a.job_id IS NULL OR j.status NOT IN ('queued','running','canceling'))
    ORDER BY a.created_at LIMIT 1`)
  if (!r) return
  const confirm = async (db: PoolClient, ch: Chapter) => {
    const active = await db.query(
      `SELECT 1 FROM ai_comic_runs WHERE id=$1 AND status='running'
      AND job_id IS NOT DISTINCT FROM $2 AND revision=$3 FOR UPDATE`,
      [r.id, r.job_id, r.revision],
    )
    if (!active.rowCount || ch.id !== r.chapter_id) stale()
    revision(ch.revision, r.revision)
  }
  try {
    if (!r.job_id) {
      await transaction(async (db) => {
        const ch = await lockChapter(db, r.chapter_id)
        await confirm(db, ch)
        await schedule(db, r.id, ch, await loadSettings(db, ch), r.check_cast)
      })
      return
    }
    if (r.status !== 'ready' || !r.result_id)
      throw new AiFailure('STEP', r.error || '任务已停止，已保留完成的画面。')
    const plan =
      r.phase === 'storyboard' && !r.bind
        ? await transaction(async (db) => {
            const ch = await lockChapter(db, r.chapter_id)
            await confirm(db, ch)
            if (!r.proposal || ch.panels.some((p) => p.image)) stale()
            return {
              remove: ch.panels.map((p) => p.id),
              rows: r.proposal.panels.map((_, proposalIndex) => ({ panelId: null, proposalIndex })),
            }
          })
        : { confirmImage: null }
    await applyResult(
      r.result_id,
      { key: randomUUID(), revision: r.revision, ...plan },
      async (db, before, next, kind) => {
        await confirm(db, before)
        if (kind !== r.phase) stale()
        const complete = next.chapter.panels.every((p) => !!p.image)
        await db.query(
          `UPDATE ai_comic_runs SET revision=$2,job_id=NULL,done=done+$3,status=$4 WHERE id=$1`,
          [r.id, next.chapter.revision, kind === 'panel' ? 1 : 0, complete ? 'ready' : 'running'],
        )
      },
    )
  } catch (e) {
    const error = e instanceof AiFailure ? e.message : '自动生成中断，已保留完成的画面。请检查本机服务。'
    await pool().query(
      `UPDATE ai_comic_runs SET status=$2,error=$3 WHERE id=$1 AND status='running'
      AND revision=$4 AND job_id IS NOT DISTINCT FROM $5`,
      [r.id, r.status === 'canceled' ? 'canceled' : 'failed', error, r.revision, r.job_id],
    )
  }
}
