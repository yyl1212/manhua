import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from 'pg'
import { POST as login } from '../app/api/auth/login/route'
import { POST as logout } from '../app/api/auth/logout/route'
import { createAdmin, resetAdmin, sessionAdmin } from '../lib/auth'
import { isSameOrigin } from '../lib/auth-http'
import { pool } from '../lib/db'

const origin = 'https://manhua.rosasite.cc'
function request(body: unknown, from = origin, cookie = '') {
  return new Request(origin + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: from, cookie },
    body: JSON.stringify(body),
  })
}

test('写请求必须来自配置的本站', async () => {
  process.env.APP_ORIGIN = origin
  assert.ok(isSameOrigin(request({})))
  assert.ok(!isSameOrigin(new Request(origin)))
  assert.equal((await login(request({}, 'https://rosasite.cc'))).status, 403)
  assert.equal((await logout(request({}, 'null'))).status, 403)
  assert.equal((await login(request({ password: 'x'.repeat(10000) }))).status, 400)
  assert.equal((await login(request({ username: 'admin', password: 1 }))).status, 400)
})

test('单管理员、双设备、重置与登录限速', async (t) => {
  process.env.APP_ORIGIN = origin
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/manhua_test')
  const schema = 'auth_test_' + randomBytes(8).toString('hex')
  url.searchParams.set('options', '-csearch_path=' + schema)
  process.env.DATABASE_URL = url.href
  await pool().query('CREATE SCHEMA ' + schema)
  t.after(async () => {
    await pool().query('DROP SCHEMA ' + schema + ' CASCADE')
    await pool().end()
  })
  const password = randomBytes(24).toString('base64url')
  const credentials = { username: 'admin', password }
  assert.equal((await login(request(credentials))).status, 401)
  await assert.rejects(createAdmin('short'))
  const attempts = await Promise.allSettled([createAdmin(password), createAdmin(password)])
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1)
  const wrong = await login(request({ ...credentials, password: password + '!' }))
  const unknown = await login(request({ ...credentials, username: 'nobody' }))
  assert.equal(wrong.status, 401)
  assert.equal(unknown.status, 401)
  assert.deepEqual(await wrong.json(), await unknown.json())

  async function signIn() {
    const response = await login(request(credentials))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
    const header = response.headers.get('set-cookie') || ''
    for (const flag of ['__Host-', 'HttpOnly', 'SameSite=lax', 'Path=/', 'Secure']) {
      assert.ok(header.includes(flag))
    }
    assert.ok(!header.toLowerCase().includes('domain='))
    const cookie = header.split(';')[0]
    const token = cookie.split('=')[1]
    assert.equal(await sessionAdmin(token), 'admin')
    return { cookie, token }
  }
  const expired = await signIn()
  await pool().query("UPDATE auth_sessions SET expires_at=now()-interval '1 minute'")
  assert.equal(await sessionAdmin(expired.token), null)
  const a = await signIn(),
    b = await signIn()
  assert.ok(a.token !== b.token)
  assert.equal((await logout(request({}, origin, a.cookie))).status, 200)
  assert.equal(await sessionAdmin(a.token), null)
  assert.equal(await sessionAdmin(b.token), 'admin')
  const c = await signIn()
  await resetAdmin(randomBytes(24).toString('base64url'))
  assert.equal(await sessionAdmin(b.token), null)
  assert.equal(await sessionAdmin(c.token), null)
  assert.equal((await login(request(credentials))).status, 401)
  let status = 401
  for (let n = 0; n < 12 && status === 401; n++) status = (await login(request(credentials))).status
  assert.equal(status, 429)
})

test('仅本地 bootstrap 可写一次受限凭据，不向终端输出密码', async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/manhua_test')
  const schema = 'bootstrap_test_' + randomBytes(8).toString('hex')
  const client = new Client({ connectionString: url.href })
  await client.connect()
  await client.query('CREATE SCHEMA ' + schema)
  const cwd = await mkdtemp(join(tmpdir(), 'manhua-auth-'))
  t.after(async () => {
    await client.query('DROP SCHEMA ' + schema + ' CASCADE')
    await client.end()
    await rm(cwd, { recursive: true, force: true })
  })
  const local = join(cwd, '.local')
  await mkdir(local, { mode: 0o700 })
  const file = join(local, '管理员登录.txt')
  url.searchParams.set('options', '-csearch_path=' + schema)
  await writeFile(join(local, 'database.url'), url.href, { mode: 0o600 })
  function bootstrap(mode: 'development' | 'production') {
    return spawnSync(
      process.execPath,
      ['--import', require.resolve('tsx'), resolve('scripts/admin.ts'), 'bootstrap'],
      { cwd, encoding: 'utf8', timeout: 10000, env: { NODE_ENV: mode } },
    )
  }
  assert.equal(bootstrap('production').status, 1)
  await assert.rejects(stat(file))
  const first = bootstrap('development')
  assert.equal(first.status, 0)
  assert.ok(!first.stdout.includes('密码：'))
  const before = await stat(file)
  assert.equal(before.mode & 0o777, 0o600)
  assert.equal(bootstrap('development').status, 1)
  assert.equal((await stat(file)).mtimeMs, before.mtimeMs)
})
