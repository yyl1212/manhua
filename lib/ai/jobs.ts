import { isFrame, makeFrames } from '../layout'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { pool } from '../db'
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
 r.id AS "resultId",r.proposal,(j.snapshot->'image'->>'seed')::bigint::float8 AS seed,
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
function request(raw: unknown): JobRequest {
  const data = object(raw)
  const { kind } = data
  check(kind === 'storyboard' || kind === 'character' || kind === 'panel', '请选择有效的任务')
  const allowed = [
    'kind',
    'key',
    'chapterId',
    'revision',
    ...(kind === 'storyboard'
      ? ['count', 'range', 'frames', 'lead']
      : ['target', 'reference', 'instruction']),
    ...(kind === 'panel' ? ['stable'] : kind === 'character' ? ['view'] : []),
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
      const plan = makeFrames(frames[0].layout, frames.length)
      check(
        frames.every((f, i) => f.layout === plan[i].layout && f.start === plan[i].start),
        '请使用同一版式并检查分页',
      )
      req.frames = frames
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
  return {
    ...req,
    target: kind === 'character' ? uuid(data.target) : text(data.target, 80, true),
    instruction: text(data.instruction ?? '', 500),
    reference: imageUrl(data.reference ?? null),
  }
}

export async function enqueue(raw: unknown, status: () => Promise<AiStatus>) {
  const req = request(raw)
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
    const reason = req.kind === 'storyboard' ? info.storyboard : info.image
    if (reason || !info.online || !info.enabled)
      throw new AiFailure('UNAVAILABLE', reason || '请先启动本机 AI 工作进程', 503)
    const input = await snapshot(db, ch, req)
    const args = [ch.id, req.kind, req.target ?? '', input.visual]
    const active = await db.query(
      `SELECT id FROM ai_jobs WHERE chapter_id=$1 AND kind=$2 AND target=$3 AND digest=$4 AND status IN ('queued','running') FOR UPDATE`,
      args,
    )
    const id = active.rows[0]?.id ?? randomUUID()
    if (!active.rowCount)
      await db.query(
        'INSERT INTO ai_jobs(chapter_id,kind,target,digest,id,snapshot) VALUES ($1,$2,$3,$4,$5,$6)',
        [...args, id, input],
      )
    await db.query('INSERT INTO ai_requests(key,digest,job_id) VALUES ($1,$2,$3)', [req.key, hash, id])
    return getJob(id, db)
  })
}
