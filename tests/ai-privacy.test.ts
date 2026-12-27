import assert from 'node:assert/strict'
import test from 'node:test'
import { requireLocal } from '../lib/ai/db'

test('拒绝非本机地址和将数据库改到其他主机的参数', async () => {
  const old = { ...process.env }
  try {
    process.env.STUDIO_AI = 'local'
    for (const db of ['postgres://someone.invalid/studio', 'postgres://127.0.0.1/test?host=other.invalid']) {
      process.env.DATABASE_URL = db
      await assert.rejects(requireLocal(), { code: 'NOT_LOCAL' })
    }
    process.env.DATABASE_URL = 'postgresql://127.0.0.1/test'
    process.env.APP_ORIGIN = 'https://example.org'
    await assert.rejects(requireLocal(), { code: 'NOT_LOCAL' })
  } finally {
    process.env = old
  }
})
test('本地 AI 命令拒绝无长度标头的大请求、损坏 JSON 和非 JSON', async () => {
  const http = await import('../lib/ai/http').catch(() => null)
  assert.ok(http?.readCommand, '读请求时需要限制字节数')
  const send = (body: string, type = 'application/json') =>
    http.readCommand(
      new Request('http://127.0.0.1/api/ai/jobs', {
        method: 'POST',
        body,
        headers: { 'Content-Type': type },
      }),
    )
  await assert.rejects(send(JSON.stringify({ note: '星'.repeat(45000) })), { status: 413 })
  await assert.rejects(send('{'), { status: 400 })
  await assert.rejects(send('{}', 'text/plain'), { status: 415 })
  assert.deepEqual(await send('{"count":2}'), { count: 2 })
})
