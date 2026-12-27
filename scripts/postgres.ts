import Postgres from 'embedded-postgres'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export async function startPostgres(dir: string, port: number, database: 'manhua_test' | 'manhua') {
  process.umask(0o077)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const urlFile = resolve(dir, 'database.url')
  const dbDir = resolve(dir, 'pgdata')
  const initialized = existsSync(resolve(dbDir, 'PG_VERSION'))
  if (initialized && !existsSync(urlFile)) throw Error('本地数据库配置文件丢失，请先恢复备份。')
  const password = initialized
    ? new URL(readFileSync(urlFile, 'utf8')).password
    : randomBytes(32).toString('hex')
  const url = 'postgresql://studio:' + password + '@127.0.0.1:' + port + '/' + database
  const pg = new Postgres({
    databaseDir: dbDir,
    port,
    user: 'studio',
    password,
    persistent: true,
    authMethod: 'scram-sha-256',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-h', '127.0.0.1', '-k', ''],
    autoRehydrateSymlinks: true,
    onLog: () => {},
  })
  if (!initialized) {
    writeFileSync(urlFile, url, { mode: 0o600 })
    await pg.initialise()
  }
  await pg.start()
  const client = pg.getPgClient('postgres', '127.0.0.1')
  try {
    await client.connect()
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [database])
    if (!exists.rowCount) await client.query('CREATE DATABASE "' + database + '"')
  } finally {
    await client.end()
  }
  return { pg, url }
}
