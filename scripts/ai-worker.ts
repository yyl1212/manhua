import { pool } from '../lib/db'
import { AiFailure } from '../lib/ai/types'
import { runWorker } from '../lib/ai/worker'

async function main() {
  process.umask(0o077)
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 1 || args[0] !== '--recover'))
    throw new AiFailure('ARGUMENT', '仅支持 --recover 参数')
  const shutdown = new AbortController()
  process.once('SIGINT', () => shutdown.abort())
  process.once('SIGTERM', () => shutdown.abort())
  console.log('正在启动本机 AI 工作进程，按 Ctrl+C 停止。')
  await runWorker(shutdown.signal, { recover: args[0] === '--recover' })
}

main()
  .catch((error) => {
    console.error(
      error instanceof AiFailure ? error.message : '本机 AI 工作进程停止，请检查数据库和本机环境。',
    )
    process.exitCode = 1
  })
  .finally(() => pool().end())
