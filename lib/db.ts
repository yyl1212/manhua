import { readFileSync } from 'node:fs'
import { Pool } from 'pg'

const context = globalThis as typeof globalThis & { studioDb?: Pool }

export function pool(): Pool {
  if (!context.studioDb) {
    const connectionString = process.env.DATABASE_URL || readFileSync('.local/database.url', 'utf8').trim()
    context.studioDb = new Pool({ connectionString, max: 6, connectionTimeoutMillis: 5000 })
    context.studioDb.on('error', () => console.error('数据库连接中断'))
  }
  return context.studioDb
}
