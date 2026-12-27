import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { PoolClient } from 'pg'
import { pool } from './db'

export class AdminInputError extends Error {}

export const sessionSeconds = 7 * 24 * 60 * 60
const digest = (value: string) => createHash('sha256').update(value).digest()
const tokenFormat = /^[A-Za-z0-9_-]{43}$/

async function transaction<T>(action: (db: PoolClient) => Promise<T>) {
  const db = await pool().connect()
  try {
    await db.query('BEGIN')
    const result = await action(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
}

let schema: Promise<void> | undefined
function ensureSchema() {
  return (schema ??= transaction(async (db) => {
    // Next.js 的不同路由可能在不同进程中同时初始化。
    await db.query("SELECT pg_advisory_xact_lock(hashtext('manhua-auth-v1'))")
    await db.query(`
      CREATE TABLE IF NOT EXISTS auth_admin (
        username text PRIMARY KEY CHECK (username='admin'),
        salt bytea NOT NULL, password_hash bytea NOT NULL
      );
      CREATE TABLE IF NOT EXISTS auth_sessions (
        token_hash bytea PRIMARY KEY,
        username text NOT NULL REFERENCES auth_admin(username),
        expires_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS auth_attempts (
        bucket text PRIMARY KEY, attempts integer NOT NULL, until_at timestamptz NOT NULL
      )
    `)
  }).catch((error) => {
    schema = undefined
    throw error
  }))
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce: salt,
        memory: 65536,
        passes: 3,
        parallelism: 1,
        tagLength: 32,
      },
      (error, hash) => (error ? reject(error) : resolve(hash)),
    )
  })
}

function validatePassword(password: string) {
  if (!password.isWellFormed() || [...password].length < 15 || Buffer.byteLength(password) > 1024) {
    throw new AdminInputError('密码至少需要 15 个字符，最多 1024 字节。')
  }
}

async function passwordRecord(password: string) {
  validatePassword(password)
  const salt = randomBytes(16)
  return [salt, await derive(password, salt)]
}

export async function createAdmin(password: string, beforeCommit?: () => Promise<void>) {
  const record = await passwordRecord(password)
  await ensureSchema()
  await transaction(async (db) => {
    const inserted = await db.query(
      "INSERT INTO auth_admin VALUES ('admin',$1,$2) ON CONFLICT DO NOTHING",
      record,
    )
    if (!inserted.rowCount) throw new AdminInputError('管理员已存在，未覆盖账号。')
    await beforeCommit?.()
  })
}

async function replacePassword(db: PoolClient, record: Buffer[]) {
  const updated = await db.query('UPDATE auth_admin SET salt=$1, password_hash=$2', record)
  if (!updated.rowCount) throw new AdminInputError('管理员尚未创建。')
  await db.query('DELETE FROM auth_sessions')
  await db.query('DELETE FROM auth_attempts')
}

export async function resetAdmin(password: string) {
  const record = await passwordRecord(password)
  await ensureSchema()
  await transaction((db) => replacePassword(db, record))
}

export async function changePassword(token: string, current: string, next: string) {
  validatePassword(next)
  if (current === next) throw new AdminInputError('新密码不能与当前密码相同。')
  if (!current || !current.isWellFormed() || Buffer.byteLength(current) > 1024) {
    throw new AdminInputError('请检查当前密码。')
  }
  await ensureSchema()
  if (!(await reserveAttempt('password', 'change'))) return 429
  return transaction(async (db) => {
    // 等待其他改密完成后重新核验会话，确保旧会话不能覆盖新密码。
    const {
      rows: [admin],
    } = await db.query('SELECT * FROM auth_admin FOR UPDATE')
    const session = await db.query(
      'SELECT username FROM auth_sessions WHERE token_hash=$1 AND expires_at > clock_timestamp() FOR UPDATE',
      [digest(token)],
    )
    if (!admin || !session.rowCount) return 401
    if (!timingSafeEqual(admin.password_hash, await derive(current, admin.salt))) return 400
    await replacePassword(db, await passwordRecord(next))
    return 200
  })
}

async function reserveAttempt(source: string, account = 'account') {
  const bucket = 'source:' + digest(source).toString('hex')
  // 仅一名管理员，共用账号桶。先预占次数，再验证密码，避免并发请求绕过限速。
  const { rows } = await pool().query(
    `
    INSERT INTO auth_attempts AS a (bucket, attempts, until_at)
    VALUES ($2, 1, now() + interval '5 minutes'), ($1, 1, now() + interval '5 minutes')
    ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN a.until_at <= now() THEN 1 ELSE a.attempts + 1 END,
      until_at = CASE WHEN a.until_at <= now() THEN excluded.until_at ELSE a.until_at END
    RETURNING bucket, attempts
  `,
    [bucket, account],
  )
  return rows.every((row) => row.attempts <= (row.bucket === account ? 10 : 6))
}

export async function authenticate(username: string, password: string, source: string) {
  await ensureSchema()
  if (!(await reserveAttempt(source))) return { status: 429 } as const
  return transaction(async (db) => {
    // 改密会等待当前登录结束，再一次性撤销所有设备的会话。
    const {
      rows: [admin],
    } = await db.query('SELECT * FROM auth_admin FOR SHARE')
    const candidate = await derive(password, admin?.salt ?? randomBytes(16))
    if (!admin || !timingSafeEqual(admin.password_hash, candidate) || username !== admin.username) {
      return { status: 401 } as const
    }
    const token = randomBytes(32).toString('base64url')
    await db.query(
      `
      INSERT INTO auth_sessions (token_hash, username, expires_at)
      VALUES ($1, $2, now() + $3 * interval '1 second')
    `,
      [digest(token), admin.username, sessionSeconds],
    )
    await db.query('DELETE FROM auth_sessions WHERE expires_at <= now()')
    await db.query("DELETE FROM auth_attempts WHERE until_at <= now() OR bucket IN ('account', $1)", [
      'source:' + digest(source).toString('hex'),
    ])
    return { status: 200, token } as const
  })
}

export async function sessionAdmin(token: string | undefined): Promise<string | null> {
  if (!token || !tokenFormat.test(token)) return null
  await ensureSchema()
  const { rows } = await pool().query(
    'SELECT username FROM auth_sessions WHERE token_hash=$1 AND expires_at > now()',
    [digest(token)],
  )
  return rows[0]?.username ?? null
}

export async function revokeSession(token: string | undefined) {
  if (!token || !tokenFormat.test(token)) return
  await ensureSchema()
  await pool().query('DELETE FROM auth_sessions WHERE token_hash=$1', [digest(token)])
}
