import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { POST } from '../app/api/auth/password/route'
import { createAdmin, authenticate, sessionAdmin } from '../lib/auth'
import { pool } from '../lib/db'

test('密码修改必须校验原密码，撤销所有终端，且不会清理其他数据库的初始化文件', async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/manhua_test')
  const schema = 'pwd_test_' + randomBytes(8).toString('hex')
  url.searchParams.set('options', '-csearch_path=' + schema)
  const origin = 'http://127.0.0.1:3000'
  process.env.APP_ORIGIN = origin
  process.env.DATABASE_URL = url.href
  const dir = await mkdtemp(join(tmpdir(), 'manhua-password-'))
  const previous = process.cwd()
  process.chdir(dir)
  t.after(async () => {
    process.chdir(previous)
    await pool().query('DROP SCHEMA ' + schema + ' CASCADE')
    await pool().end()
    await rm(dir, { recursive: true, force: true })
  })
  await pool().query('CREATE SCHEMA ' + schema)
  const marker = '.local/管理员登录.txt'
  await mkdir('.local', { mode: 0o700 })
  await writeFile(marker, '仅作存在性检查', { mode: 0o600 })
  const password = () => randomBytes(20).toString('base64url')
  const old = password(),
    updated = password()
  await createAdmin(old)
  async function device(pw: string) {
    const login = await authenticate('admin', pw, 'test')
    assert.equal(login.status, 200)
    return login.token
  }
  const first = await device(old),
    second = await device(old)
  function change(token: string, currentPassword: unknown, newPassword: unknown, from = origin) {
    return POST(
      new Request(origin + '/api/auth/password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: from,
          cookie: 'manhua-local=' + token,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
    )
  }
  assert.equal((await change('', old, updated)).status, 401)
  assert.equal((await change(first, old, updated, 'https://rosasite.cc')).status, 403)
  for (const invalid of [old, 42, null, '短', 'x'.repeat(1025), 'x'.repeat(20000)]) {
    assert.equal((await change(first, old, invalid)).status, 400)
  }
  const wrong = await change(first, password(), updated)
  assert.equal(wrong.status, 400)
  assert.ok((await wrong.json()).error)
  assert.equal((await pool().query('SELECT * FROM auth_sessions')).rowCount, 2)
  const ok = await change(first, old, updated)
  assert.equal(ok.status, 200)
  assert.deepEqual(await ok.json(), { ok: true })
  assert.ok(ok.headers.get('set-cookie')?.includes('Max-Age=0'))
  assert.ok((await stat(marker)).isFile())
  assert.equal(await sessionAdmin(first), null)
  assert.equal(await sessionAdmin(second), null)
  assert.equal((await change(second, updated, old)).status, 401)
  assert.equal((await authenticate('admin', old, 'test')).status, 401)
  const token = await device(updated)
  let status = 400
  for (let i = 0; i < 12 && status === 400; i++) status = (await change(token, password(), old)).status
  assert.equal(status, 429)
  await pool().query('UPDATE auth_attempts SET until_at=now()')
  // 工作目录与连接池均已隔离。此处仅测试临时目录中模拟凭据文件的清理。
  delete process.env.DATABASE_URL
  const changes = await Promise.all([
    change(token, updated, password()),
    change(token, updated, password()),
  ])
  assert.deepEqual(changes.map((r) => r.status).sort(), [200, 401])
  await assert.rejects(stat(marker), { code: 'ENOENT' })
})
