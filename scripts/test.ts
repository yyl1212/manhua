import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { startPostgres } from './postgres'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'manhua-test-'))
  const server = createServer()
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('测试数据库端口不可用')
  await new Promise<void>((r) => server.close(() => r()))
  const { pg, url } = await startPostgres(dir, address.port, 'manhua_test')
  try {
    const files =
      process.argv.length > 2
        ? process.argv.slice(2)
        : (await readdir('tests')).filter((f) => f.endsWith('.test.ts')).map((f) => join('tests', f))
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--test', '--test-timeout=120000', ...files],
      {
        env: { ...process.env, TEST_DATABASE_URL: url, DATABASE_URL: url, STUDIO_DATA_DIR: dir },
        stdio: 'inherit',
        timeout: 300000,
      },
    )
    process.exitCode = await new Promise<number>((resolve) =>
      child.once('close', (code) => resolve(code ?? 1)),
    )
  } finally {
    await pg.stop()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
