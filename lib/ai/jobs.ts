import { isFrame, validPlan } from '../layout'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { pool } from '../db'
import type { Chapter } from '../types'
import { lockChapter } from '../comics'
import { transaction } from './db'
import {
  AiFailure,
  portraitViews,
  type PortraitView,
  type AiJob,
  type AiStatus,
  type JobRequest,
} from './types'
import { check, digest, uuid, text, imageUrl, matchRequest, object, revision } from './validate'
import { snapshot } from './visual'

const selection = `SELECT j.id, j.chapter_id AS "chapterId", j.kind,j.target,j.status,j.created_at AS "createdAt",j.error,
 r.id AS "resultId",CASE WHEN j.snapshot->>'recipe'='bind-v1' THEN NULL ELSE r.proposal END AS proposal,(j.snapshot->'image'->>'seed')::bigint::float8 AS seed,
 (j.snapshot ? 'rendered') AS compact,
 (j.snapshot->'image'->'sceneAnchor' IS NOT NULL) AS "sceneReference",
 CASE WHEN j.snapshot->'image'->'modelConfig'->>'model' IN ('flux4b','flux9b_kv','qwen21')
   THEN j.snapshot->'image'->'modelConfig'->>'model' END AS "modelId",
 CASE WHEN j.snapshot->'rendered'->>'castCheck' IN ('ok','replaced','flagged','skipped')
   THEN j.snapshot->'rendered'->>'castCheck' END AS "castCheck",
 CASE WHEN j.snapshot->'rendered'->>'castIssue' IN
   ('duplicate','missing','mixed','deformed','appearance','expression','action','props')
   THEN j.snapshot->'rendered'->>'castIssue' END AS "castIssue",
 (a.key IS NOT NULL) AS applied,
 (a.next_image IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ai_applications u WHERE u.result_id=r.id AND u.restore)) AS "canRestore"
 FROM ai_jobs j LEFT JOIN ai_results r ON r.job_id=j.id
 LEFT JOIN ai_applications a ON a.result_id=r.id AND NOT a.restore`

export async function listJobs(chapterId: string) {
  return (
    await pool().query<AiJob>(selection + ` WHERE j.chapter_id=$1 ORDER BY j.created_at DESC`, [
      uuid(chapterId),
    ])
  ).rows
}
export async function getJob(id: string, db: Pick<PoolClient, 'query'> = pool()) {
  const job = (await db.query<AiJob>(selection + ' WHERE j.id=$1', [uuid(id)])).rows[0]
  if (!job) throw new AiFailure('NOT_FOUND', '任务不存在', 404)
  return job
}
export function jobRequest(raw: unknown): JobRequest {
  const data = object(raw)
  const { kind } = data
  check(kind === 'storyboard' || kind === 'character' || kind === 'panel', '请选择有效的任务')
  const allowed = [
    'kind',
    'key',
    'chapterId',
    'revision',
    ...(kind === 'storyboard'
      ? ['count', 'range', 'frames', 'lead', 'discover']
      : ['target', 'reference', 'instruction']),
    ...(kind === 'panel' ? ['stable', 'variant'] : kind === 'character' ? ['view'] : []),
  ]
  check(
    Object.keys(data).every((key) => allowed.includes(key)),
    '仅支持本机任务选项',
  )
  const req: JobRequest = {
    kind,
    chapterId: uuid(data.chapterId),
    revision: Number(data.revision),
    key: uuid(data.key),
  }
  check(Number.isSafeInteger(data.revision), '请先保存本话')
  if (kind === 'storyboard') {
    check(
      Number.isInteger(data.count) && Number(data.count) >= 1 && Number(data.count) <= 12,
      '分镜格数应为 1 到 12',
    )
    const frames = data.frames
    if (frames !== undefined) {
      check(
        Array.isArray(frames) && frames.length === data.count && frames.every(isFrame),
        '每格都需要指定版式和画幅',
      )
      check(validPlan(frames), '请检查所选版式和分页')
      req.frames = frames
    }
    if (data.discover !== undefined) {
      check(typeof data.discover === 'boolean', '请检查角色提取设置')
      if (data.discover) req.discover = true
    }
    if (data.lead !== undefined) req.lead = uuid(data.lead)
    const range = data.range
    if (range !== undefined) {
      check(
        Array.isArray(range) &&
          range.length === 2 &&
          range.every(Number.isSafeInteger) &&
          range[0] >= 0 &&
          range[1] > range[0],
        '请重新选择故事片段',
      )
      req.range = range
    }
    return { ...req, count: Number(data.count) }
  }
  if (data.view !== undefined) {
    check(typeof data.view === 'string' && Object.hasOwn(portraitViews, data.view), '请选择角色定稿视角')
    req.view = data.view as PortraitView
  }
  if (data.stable !== undefined) {
    check(typeof data.stable === 'boolean', '请选择是否沿用角色种子')
    req.stable = data.stable
  }
  if (data.variant !== undefined) {
    check(
      kind === 'panel' && Number.isInteger(data.variant) && Number(data.variant) >= 1 && Number(data.variant) <= 4,
      '候选序号应为 1 到 4',
    )
    req.variant = Number(data.variant)
  }
  return {
    ...req,
    identity: true,
    target: kind === 'character' ? uuid(data.target) : text(data.target, 80, true),
    instruction: text(data.instruction ?? '', 500),
    reference: imageUrl(data.reference ?? null),
  }
}

export async function enqueue(raw: unknown, status: () => Promise<AiStatus>) {
  const req = jobRequest(raw)
  const hash = digest(req)
  const info = await status()
  return transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,10))', [req.key])
    const old = (await db.query('SELECT digest,job_id FROM ai_requests WHERE key=$1', [req.key])).rows[0]
    if (old) {
      matchRequest(old.digest, hash)
      return getJob(old.job_id, db)
    }
    const ch = await lockChapter(db, req.chapterId)
    revision(ch.revision, req.revision)
    if (
      (await db.query("SELECT 1 FROM ai_comic_runs WHERE chapter_id=$1 AND status='running'", [ch.id]))
        .rowCount
    )
      throw new AiFailure('ACTIVE_RUN', '本话正在自动生成，请等待完成或先停止。', 409)
    const reason = req.kind === 'storyboard' ? info.storyboard : info.image
    if (reason || !info.online || !info.enabled)
      throw new AiFailure('UNAVAILABLE', reason || '请先启动本机 AI 工作进程', 503)
    const id = await queueJob(db, ch, req)
    await db.query('INSERT INTO ai_requests(key,digest,job_id) VALUES ($1,$2,$3)', [req.key, hash, id])
    return getJob(id, db)
  })
}

// 调用者须先锁章。自动批次不可复用作者手动提交且尚未确认的候选任务。
export async function queueJob(db: PoolClient, ch: Chapter, req: JobRequest, exclusive = false) {
  const input = await snapshot(db, ch, req)
  const queueDigest = req.variant ? digest([input.visual, req.variant]) : input.visual
  const args = [ch.id, req.kind, req.target ?? '', queueDigest]
  const active = await db.query(
    `SELECT id FROM ai_jobs WHERE chapter_id=$1 AND kind=$2 AND target=$3 AND digest=$4 AND status IN ('queued','running') FOR UPDATE`,
    args,
  )
  if (exclusive && active.rowCount) throw new AiFailure('BUSY', '已有相同任务，请先处理当前生成。', 409)
  const id = active.rows[0]?.id ?? randomUUID()
  if (!active.rowCount)
    await db.query(
      'INSERT INTO ai_jobs(chapter_id,kind,target,digest,id,snapshot) VALUES ($1,$2,$3,$4,$5,$6)',
      [...args, id, input],
    )
  return id
}
