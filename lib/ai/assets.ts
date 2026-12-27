import { randomUUID, createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { PoolClient } from 'pg'
import { pool } from '../db'
import { MAX_BYTES } from '../images'
import { AiFailure } from './types'
import { uuid, uuidPattern } from './validate'

function directory(formal = false) {
  return join(process.env.STUDIO_DATA_DIR || '.local', formal ? 'images' : 'ai-candidates')
}
function filename(id: string, formal = false) {
  return join(directory(formal), uuid(id) + '.jpg')
}
async function write(id: string, bytes: Buffer, formal: boolean) {
  if (!bytes.length || bytes.length > MAX_BYTES)
    throw new AiFailure('SIZE', '生成图大小异常，已停止保存。', 422)
  await mkdir(directory(formal), { recursive: true, mode: 0o700 })
  await writeFile(filename(id, formal), bytes, { mode: 0o600, flag: 'wx' })
}
export function writeCandidate(id: string, jpg: Buffer) {
  return write(id, jpg, false)
}
export function discardCandidate(id: string) {
  return rm(filename(id), { force: true })
}
export async function readCandidate(id: string) {
  const result = await pool().query(
    `SELECT r.image_sha256 FROM ai_results r JOIN ai_jobs j ON j.id=r.job_id WHERE r.id=$1 AND j.status='ready' AND j.kind<>'storyboard'`,
    [uuid(id)],
  )
  if (!result.rowCount) throw new AiFailure('NOT_FOUND', '候选图不存在', 404)
  const path = filename(id)
  const info = await lstat(path).catch(() => null)
  if (!info) throw new AiFailure('NOT_FOUND', '候选文件不可用，请重新生成', 404)
  const damaged = new AiFailure('DAMAGED', '候选文件不完整，已保留原图，请重新生成。', 422)
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > MAX_BYTES) throw damaged
  const bytes = await readFile(path)
  if (createHash('sha256').update(bytes).digest('hex') !== result.rows[0].image_sha256) throw damaged
  return bytes
}

// 即使旧客户端只发送四字段 PUT，也不能以候选编号或待转正编号伪装成上传图。
export async function checkFormalImages(db: Pick<PoolClient, 'query'>, images: (string | null)[]) {
  const ids = images.flatMap((s) => (s && uuidPattern.test(s.slice(12)) ? [s.slice(12)] : []))
  if (!ids.length) return
  const res = await db.query(
    `SELECT id FROM ai_results WHERE id=ANY($1::uuid[]) UNION ALL
   SELECT id FROM ai_files WHERE id=ANY($1::uuid[]) AND NOT committed`,
    [ids],
  )
  if (res.rowCount) throw new AiFailure('NOT_FORMAL', '请先在候选图中确认采用。')
}

// 先提交不可见的占位，再复制。只有后面的采纳事务能使这份副本可读。
export async function prepareImage(resultId: string) {
  const bytes = await readCandidate(resultId)
  const id = randomUUID()
  await pool().query('INSERT INTO ai_files (id,result_id) VALUES ($1,$2)', [id, resultId])
  try {
    await write(id, bytes, true)
  } catch (e) {
    await discardPending(id)
    throw e
  }
  return id
}
export async function discardPending(id: string) {
  const db = await pool().connect()
  try {
    await db.query('BEGIN')
    const pending = await db.query('SELECT 1 FROM ai_files WHERE id=$1 AND NOT committed FOR UPDATE', [
      uuid(id),
    ])
    if (pending.rowCount) {
      await rm(filename(id, true), { force: true })
      await db.query('DELETE FROM ai_files WHERE id=$1', [id])
    }
    await db.query('COMMIT')
  } catch {
    await db.query('ROLLBACK').catch(() => undefined)
    console.warn('未采纳的临时图片待清理')
  } finally {
    db.release()
  }
}
