import { test } from 'node:test'
import assert from 'node:assert/strict'

test('连接到隔离的测试库，复用进程连接池', async () => {
  const url = process.env.TEST_DATABASE_URL
  assert.ok(url && new URL(url).pathname === '/manhua_test', '请使用临时数据库执行测试')
  process.env.DATABASE_URL = url
  const { pool } = await import('../lib/db')
  assert.equal(pool(), pool())
  try {
    const q = await pool().query('SELECT current_database() AS name')
    assert.equal(q.rows[0].name, 'manhua_test')
  } finally {
    await pool().end()
  }
})
