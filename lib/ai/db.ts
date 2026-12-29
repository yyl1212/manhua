import { readFile, realpath, statfs } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import type { PoolClient } from 'pg'
import { pool } from '../db'
import { comicSchema } from '../comic-schema'
import { AiFailure } from './types'

export async function transaction<T>(run: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool().connect()
  try {
    await db.query('BEGIN')
    const result = await run(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    db.release()
  }
}

async function localStorage() {
  const invalid = () => new AiFailure('NOT_LOCAL', '本地 AI 需要回环地址、本机数据库与本地素材目录', 503)
  const url = new URL(process.env.DATABASE_URL || (await readFile('.local/database.url', 'utf8')).trim())
  const site = new URL(process.env.APP_ORIGIN || 'http://127.0.0.1:3000')
  const loopback = ['127.0.0.1', '[::1]', 'localhost']
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !loopback.includes(url.hostname) ||
    !loopback.includes(site.hostname)
  )
    throw invalid()
  for (const [key, value] of url.searchParams) {
    if (key !== 'options' || !/^[-]c search_path=[a-zA-Z0-9_]+$/.test(value)) throw invalid()
  }
  const storage = resolve(process.env.STUDIO_DATA_DIR || '.local')
  for (const dir of new Set([resolve('.local'), storage])) {
    const path = await realpath(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return realpath(dirname(dir))
    })
    if (/\/(CloudStorage|Mobile Documents|Dropbox|OneDrive|iCloud Drive)(\/|$)/i.test(path)) throw invalid()
    // 当前实际支持的本地推理平台为使用 APFS 的 Mac。
    if (process.platform === 'darwin' && (await statfs(path)).type !== 26) throw invalid()
  }
  const actual = await realpath(storage).catch(() => null)
  if (actual)
    for (const sub of ['images', 'ai-candidates', 'ai', 'ai/tmp', 'publications']) {
      const path = resolve(actual, sub)
      const target = await realpath(path).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw invalid()
        return null
      })
      if (target && target !== path) throw invalid()
    }
}
export async function requireLocal() {
  if (process.env.STUDIO_AI !== 'local') throw new AiFailure('DISABLED', '本地 AI 未开启', 503)
  await localStorage()
}
export async function migrated(db: Pick<PoolClient, 'query'> = pool()) {
  const found = await db.query("SELECT to_regclass('ai_schema') IS NOT NULL AS installed")
  if (!found.rows[0].installed) return false
  return (await db.query('SELECT max(version) AS version FROM ai_schema')).rows[0].version === 1
}

export async function migrate() {
  await localStorage()
  const parts = await Promise.all(
    [
      '001-local-ai',
      '002-ai-queue',
      '003-ai-applications',
      '004-ai-runs',
      '005-cast-check',
      '006-series-bible',
      '007-showcase',
      '008-model-and-versions',
    ].map((name) => readFile(resolve('migrations', name + '.sql'), 'utf8')),
  )
  await transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(63108483)')
    await db.query(comicSchema)
    for (const sql of parts) await db.query(sql)
    if (!(await migrated(db))) throw new AiFailure('SCHEMA', '本地数据库版本不兼容', 503)
  })
}

export async function runsInstalled() {
  const {
    rows: [row],
  } = await pool().query(`
    SELECT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('ai_comic_runs')
      AND attname='check_cast' AND NOT attisdropped)
    AND EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('ai_worker')
      AND attname='cast_heartbeat_at' AND NOT attisdropped) AS installed
  `)
  return !!row.installed
}
