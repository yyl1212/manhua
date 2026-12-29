import { createHash, randomUUID } from 'node:crypto'
import { lstat, readdir, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { PoolClient } from 'pg'
import { pool } from '../db'
import { migrated, requireLocal, runsInstalled } from './db'
import { drawCompact } from './compact'
import { imageModels, isImageModel } from './models'
import { advanceRun } from './auto-run'
import { recoveryMessage } from './status'
import { discardCandidate, discardPending, writeCandidate } from './assets'
import { uuidPattern } from './validate'
import { AiFailure, type JobKind, type JobSnapshot, type Proposal } from './types'

type Providers = typeof import('./providers')
type Claimed = { id: string; generation: number; kind: JobKind; snapshot: JobSnapshot }

export { cancelJob, workerStatus } from './status'

// 持有单实例锁且确认没有遗留推理进程后再清理。候选文件可能已提交但当时
// 没收到数据库的响应，必须检查结果表。正式图片仅通过待转正登记加锁清理。
async function cleanOrphans(db: PoolClient) {
  const base = await realpath(process.env.STUDIO_DATA_DIR || '.local')
  const threshold = Date.now() - 24 * 60 * 60 * 1000
  const images = join(base, 'images')
  const imageDir = await lstat(images).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (!imageDir || imageDir.isDirectory()) {
    const stale = await db.query(`
      SELECT id FROM ai_files WHERE NOT committed AND created_at < now() - interval '24 hours'
    `)
    for (const row of stale.rows) await discardPending(row.id)
  }
  for (const scratch of [false, true]) {
    const dir = scratch ? join(base, 'ai', 'tmp') : join(base, 'ai-candidates')
    if ((await realpath(dir).catch(() => null)) !== dir) continue
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const id = item.name.slice(0, -4)
      if (scratch) {
        if (!item.isDirectory() || !/^draw-[a-zA-Z0-9]{6}$/.test(item.name)) continue
      } else if (!item.isFile() || !item.name.endsWith('.jpg') || !uuidPattern.test(id)) continue
      const path = join(dir, item.name)
      if ((await lstat(path)).mtimeMs >= threshold) continue
      if (scratch) await rm(path, { recursive: true, force: true })
      else if (!(await db.query('SELECT 1 FROM ai_results WHERE id=$1', [id])).rowCount) {
        await discardCandidate(id)
      }
    }
  }
}

// 同一连接持有会话锁。能拿到锁却有在途任务，意味着上个进程异常退出，
// 不能假定其推理子进程也已退出，更不能自动重发。
async function recoverQueue(db: PoolClient, confirmed: boolean) {
  const {
    rows: [state],
  } = await db.query(
    `
    WITH abandoned AS (
      UPDATE ai_jobs SET
        status=CASE WHEN status='canceling' THEN 'canceled' ELSE 'interrupted' END,
        error=CASE WHEN status='running' THEN '工作进程中断，请手动重试' END,
        lease_until=NULL, finished_at=clock_timestamp(), updated_at=clock_timestamp()
      WHERE status IN ('running','canceling') RETURNING id
    )
    UPDATE ai_worker SET heartbeat_at=NULL,
      paused=(paused OR EXISTS (SELECT 1 FROM abandoned)) AND NOT $1
    WHERE singleton RETURNING paused
  `,
    [confirmed],
  )
  await closeInterruptedRuns(db)
  if (state.paused) throw new AiFailure('RECOVERY_REQUIRED', recoveryMessage, 503)
}

async function closeInterruptedRuns(db: PoolClient) {
  // 暂停派发后没有下一轮 advanceRun，需同步结束已终止的子任务所属批次。
  await db.query(`UPDATE ai_comic_runs a
    SET status=CASE WHEN j.status='canceled' THEN 'canceled' ELSE 'failed' END,error=j.error
    FROM ai_jobs j WHERE a.job_id=j.id AND a.status='running'
    AND j.status IN ('interrupted','failed','canceled')`)
}

async function claim(db: PoolClient): Promise<Claimed | undefined> {
  const { rows } = await db.query<Claimed>(`
    WITH next AS (
      SELECT id FROM ai_jobs WHERE status='queued'
      ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE ai_jobs j SET status='running', generation=generation+1,
      lease_until=clock_timestamp()+interval '60 seconds',
      started_at=clock_timestamp(), updated_at=clock_timestamp()
    FROM next WHERE j.id=next.id
    RETURNING j.id,j.generation,j.kind,j.snapshot
  `)
  return rows[0]
}

async function pause(signal: AbortSignal) {
  try {
    await delay(500, undefined, { signal })
  } catch (e) {
    if (!signal.aborted) throw e
  }
}

const validLease = `id=$1 AND generation=$2 AND status='running' AND lease_until>clock_timestamp()`

// 同一语句的时间戳一致。旧进程接手时只会更新旧列，即便上次心跳刚写入也可区分。
const heartbeat = `heartbeat_at=statement_timestamp(), auto_heartbeat_at=statement_timestamp(),
  cast_heartbeat_at=statement_timestamp()`

// 半秒检测一次取消。每十秒在未过期的条件下续租，休眠后禁止续回旧租约。
async function monitor(db: PoolClient, job: Claimed, done: AbortSignal, stop: AbortController) {
  let renewed = Date.now()
  while (!done.aborted) {
    await pause(done)
    if (done.aborted) return
    const renew = Date.now() - renewed >= 10_000
    const query = renew
      ? `UPDATE ai_jobs SET lease_until=clock_timestamp()+interval '60 seconds' WHERE ` + validLease
      : 'SELECT 1 FROM ai_jobs WHERE ' + validLease
    const result = await db.query(query, [job.id, job.generation])
    if (!result.rowCount) {
      stop.abort()
      return
    }
    if (renew) {
      await db.query(`UPDATE ai_worker SET ${heartbeat} WHERE singleton`)
      renewed = Date.now()
    }
  }
}

async function execute(db: PoolClient, job: Claimed, providers: Providers, shutdown: AbortSignal) {
  const done = new AbortController()
  const stop = new AbortController()
  const modelId = job.snapshot.image?.modelConfig?.model
  const imageTimeout = modelId && isImageModel(modelId) ? imageModels[modelId].timeoutMs : 360_000
  const deadline = AbortSignal.timeout(job.kind === 'storyboard' ? 120_000 : imageTimeout)
  const signal = AbortSignal.any([shutdown, stop.signal, deadline])
  const watcher = monitor(db, job, done.signal, stop).catch(() => stop.abort())
  const resultId = randomUUID()
  let proposal: Proposal | null = null
  let error: AiFailure | undefined
  let imageDigest: string | null = null
  let rendered: JobSnapshot['rendered']
  try {
    signal.throwIfAborted()
    if (job.kind === 'storyboard' && job.snapshot.story) {
      proposal = await providers.generateStory(job.snapshot.story, signal)
    } else if (job.kind !== 'storyboard' && job.snapshot.image) {
      const { image, compact } = job.snapshot
      let jpg: Buffer
      if (job.kind === 'panel' && compact && (compact.version === 1 || compact.version === 2)) {
        const result = await drawCompact(image, compact, signal, {
          draw: providers.generateImage,
          guard: async () => {
            const active = await db.query('SELECT 1 FROM ai_jobs WHERE ' + validLease, [
              job.id,
              job.generation,
            ])
            if (!active.rowCount) {
              stop.abort()
              signal.throwIfAborted()
            }
          },
        })
        jpg = result.jpg
        rendered = result.rendered
      } else {
        jpg = await providers.generateImage(image, signal)
      }
      signal.throwIfAborted()
      await writeCandidate(resultId, jpg)
      imageDigest = createHash('sha256').update(jpg).digest('hex')
    } else {
      throw new AiFailure('SNAPSHOT', '任务数据不完整，请重新生成')
    }
  } catch (e) {
    error = e instanceof AiFailure ? e : new AiFailure('GENERATION', '本机生成未完成，请检查模型和磁盘空间')
  } finally {
    done.abort()
    await watcher
  }

  if (!signal.aborted && !error) {
    // 在一个语句内校验代次、有效租约和未取消状态，再交付唯一结果。
    // 连接丢失时不能判定是否已提交，不删除可能已交付的文件。
    const delivered = await db.query(
      `
      WITH completed AS (
        UPDATE ai_jobs SET status='ready', lease_until=NULL,
          snapshot=CASE WHEN $6::jsonb IS NULL THEN snapshot ELSE jsonb_set(snapshot,'{rendered}',$6::jsonb) END,
          finished_at=clock_timestamp(), updated_at=clock_timestamp()
        WHERE ${validLease} RETURNING id
      )
      INSERT INTO ai_results(id,job_id,proposal,image_sha256) SELECT $3,id,$4,$5 FROM completed
    `,
      [job.id, job.generation, resultId, proposal, imageDigest, rendered ?? null],
    )
    if (delivered.rowCount) return
  }
  if (imageDigest) await discardCandidate(resultId)
  const uncertain = error?.code === 'STOP_UNCERTAIN'
  if (uncertain) await db.query('UPDATE ai_worker SET paused=true WHERE singleton')
  const finished = await db.query(
    `
    UPDATE ai_jobs SET status=CASE
        WHEN status='canceling' THEN 'canceled'
        WHEN $3 OR lease_until<=clock_timestamp() THEN 'interrupted'
        ELSE 'failed' END,
      error=CASE
        WHEN status='canceling' THEN NULL
        WHEN $3 OR lease_until<=clock_timestamp() THEN '任务中断，请手动重试'
        ELSE $4 END,
      lease_until=NULL, finished_at=clock_timestamp(), updated_at=clock_timestamp()
    WHERE id=$1 AND generation=$2 AND status IN ('running','canceling')
  `,
    [
      job.id,
      job.generation,
      shutdown.aborted || stop.signal.aborted,
      deadline.aborted ? '本机生成超时，请减少格数或简化描述' : error?.message,
    ],
  )
  if (shutdown.aborted || uncertain) await closeInterruptedRuns(db)
  if (uncertain) throw new AiFailure('STOP_UNCERTAIN', recoveryMessage, 503)
  if (!finished.rowCount) throw new AiFailure('WORKER_LOST', '任务归属已变化，已停止派发', 503)
}

export async function runWorker(
  signal: AbortSignal,
  options: { providers?: Providers; recover?: boolean } = {},
) {
  await requireLocal()
  // 初版旧表仍可供手工保存使用，但不能领取会写入图片摘要的新任务。
  const compatible =
    (await migrated()) &&
    (await runsInstalled()) &&
    (
      await pool().query(`
    SELECT 1 FROM pg_attribute
    WHERE attrelid=to_regclass('ai_results') AND attname='image_sha256' AND NOT attisdropped
  `)
    ).rowCount
  if (!compatible) throw new AiFailure('SCHEMA', '请先运行 npm run ai:migrate', 503)
  const providers = options.providers ?? (await import('./providers'))
  const db = await pool().connect()
  const lost = new AbortController()
  const shutdown = AbortSignal.any([signal, lost.signal])
  db.on('error', () => lost.abort())
  let locked = false
  try {
    const lock = await db.query("SELECT pg_try_advisory_lock(hashtext('manhua-ai-worker-v1')) AS acquired")
    locked = lock.rows[0].acquired
    if (!locked) throw new AiFailure('WORKER_BUSY', '已有工作进程正在运行', 409)
    await recoverQueue(db, options.recover === true)
    await cleanOrphans(db).catch(() => console.warn('本机 AI 的过期临时文件待清理'))
    const hasModelsCol = (
      await db.query(
        `SELECT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('ai_worker')
         AND attname='available_models' AND NOT attisdropped) AS ok`,
      )
    ).rows[0].ok
    let checked = 0
    while (!shutdown.aborted) {
      if (Date.now() - checked >= 10_000) {
        const info = await providers.inspectProviders()
        if (hasModelsCol) {
          await db.query(
            `UPDATE ai_worker SET ${heartbeat}, storyboard=$1, image=$2, available_models=$3::jsonb WHERE singleton`,
            [info.storyboard, info.image, info.models ? JSON.stringify(info.models) : null],
          )
        } else {
          await db.query(`UPDATE ai_worker SET ${heartbeat}, storyboard=$1, image=$2 WHERE singleton`, [
            info.storyboard,
            info.image,
          ])
        }
        checked = Date.now()
      }
      if (shutdown.aborted) break
      await advanceRun()
      if (shutdown.aborted) break
      const job = await claim(db)
      if (job) await execute(db, job, providers, shutdown)
      else await pause(shutdown)
    }
    if (lost.signal.aborted) throw new AiFailure('DB_LOST', '数据库中断，已停止派发', 503)
  } finally {
    if (locked && !lost.signal.aborted) {
      await db.query('UPDATE ai_worker SET heartbeat_at=NULL WHERE singleton').catch(() => {})
    }
    // 锁必须随连接释放，不能把持锁的连接还给连接池。
    db.release(true)
  }
}
