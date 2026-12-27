import { migrate } from '../lib/ai/db'
import { AiFailure } from '../lib/ai/types'
import { pool } from '../lib/db'
migrate()
  .then(() => console.log('本地 AI 数据表已就绪。'))
  .catch((e) => {
    console.error(e instanceof AiFailure ? e.message : '迁移失败，请检查本机数据库和迁移文件。')
    process.exitCode = 1
  })
  .finally(() => pool().end())
