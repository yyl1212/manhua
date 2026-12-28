import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { startPostgres } from './postgres'

const host = '127.0.0.1'
const abort = new AbortController()
const children: ChildProcess[] = []

async function unusedPort() {
  const server = createServer().listen(0, host)
  await once(server, 'listening')
  const address = server.address()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  if (!address || typeof address === 'string') throw Error('测试服务端口不可用')
  return address.port
}

function launch(command: string, args: string[], env: NodeJS.ProcessEnv) {
  abort.signal.throwIfAborted()
  const child = spawn(command, args, { env, stdio: 'inherit' })
  child.on('error', () => abort.abort())
  children.push(child)
  return child
}

async function ready(child: ChildProcess, probe: () => Promise<boolean>) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    abort.signal.throwIfAborted()
    if (child.exitCode !== null || child.signalCode) throw Error('测试服务提前退出')
    if (await probe().catch(() => false)) return
    await pause(200)
  }
  throw Error('测试服务未在 30 秒内就绪')
}

async function stop(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return
  const ended = once(child, 'exit')
  child.kill('SIGTERM')
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000)
  try {
    await ended
  } finally {
    clearTimeout(timeout)
  }
}

async function run() {
  await access('.next/BUILD_ID')
  process.umask(0o077)
  const four = process.argv.includes('--four')
  const live = process.argv.includes('--live')
  const auto = live || process.argv.includes('--auto')
  const withAI = auto || four || process.argv.includes('--ai')
  const testFile = auto
    ? 'tests/auto-browser.ts'
    : process.argv.includes('--manga')
      ? 'tests/manga-browser.ts'
      : four
        ? 'tests/four-browser.ts'
        : withAI
          ? 'tests/ai-browser.ts'
          : 'tests/browser.ts'
  const dir = await mkdtemp(join(tmpdir(), 'mh-e2e-'))
  const cancel = () => abort.abort()
  process.once('SIGINT', cancel)
  process.once('SIGTERM', cancel)
  const timer = setTimeout(cancel, 300_000)
  let database: Awaited<ReturnType<typeof startPostgres>> | undefined
  try {
    database = await startPostgres(dir, await unusedPort(), 'manhua_test')
    const sitePort = await unusedPort()
    const origin = `http://${host}:${sitePort}`
    const appEnv: NodeJS.ProcessEnv = {
      DATABASE_URL: database.url,
      STUDIO_DATA_DIR: dir,
      APP_ORIGIN: origin,
      STUDIO_AI: withAI ? 'local' : 'off',
      NEXT_TELEMETRY_DISABLED: '1',
      SITE_VISIBILITY: 'private',
      TRUST_PROXY: '0',
      NODE_ENV: 'production',
    }
    Object.assign(process.env, appEnv)
    const { createAdmin } = await import('../lib/auth')
    const { seedSample } = await import('../lib/comics')
    const { pool } = await import('../lib/db')
    const password = randomBytes(32).toString('base64url')
    try {
      if (withAI) await (await import('../lib/ai/db')).migrate()
      await createAdmin(password)
      await seedSample()
    } finally {
      await pool().end()
    }

    if (withAI) {
      launch(process.execPath, ['--import', 'tsx', 'scripts/ai-worker.ts'], { ...process.env, ...appEnv })
    }
    const next = launch(
      process.execPath,
      [require.resolve('next/dist/bin/next'), 'start', '--hostname', host, '-p', String(sitePort)],
      { ...process.env, ...appEnv, STUDIO_LM_TOKEN: undefined, STUDIO_TEST_PASSWORD: undefined },
    )
    await ready(next, async () => {
      const res = await fetch(origin + '/login', { redirect: 'manual', signal: AbortSignal.timeout(2000) })
      await res.body?.cancel()
      return res.ok
    })
    const browser = launch(process.execPath, ['--import', 'tsx', testFile], {
      ...process.env,
      APP_ORIGIN: origin,
      STUDIO_TEST_PASSWORD: password,
      STUDIO_TEST_LIVE: live ? '1' : undefined,
      DATABASE_URL: undefined,
      STUDIO_LM_TOKEN: undefined,
    })
    const [code] = await once(browser, 'exit', { signal: abort.signal })
    process.exitCode = code ?? 1
  } finally {
    clearTimeout(timer)
    for (const child of children.reverse()) await stop(child)
    await database?.pg.stop()
    await rm(dir, { recursive: true, force: true })
    process.removeListener('SIGINT', cancel)
    process.removeListener('SIGTERM', cancel)
  }
}

run().catch((error) => {
  console.error(abort.signal.aborted ? '浏览器验收已停止或超时。' : error)
  process.exitCode = 1
})
