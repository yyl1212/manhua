import { pool } from '../db'
import { AiFailure, type AiStatus } from './types'
import { uuidPattern } from './validate'

export const recoveryMessage = '派发已暂停。请确认本机推理已停止，再以 --recover 重启工作进程。'

// 只读心跳，不在浏览器请求中探测模型。调用方已校验开关、迁移和本机环境。
export async function workerStatus(): Promise<AiStatus> {
  const hasModelsCol = (
    await pool().query<{ ok: boolean }>(
      `SELECT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('ai_worker')
       AND attname='available_models' AND NOT attisdropped) AS ok`,
    )
  ).rows[0]?.ok
  const {
    rows: [worker],
  } = await pool().query(`
    SELECT heartbeat_at > clock_timestamp() - interval '30 seconds' AS online,
           paused, storyboard, image, cast_heartbeat_at = heartbeat_at AS current${
             hasModelsCol ? ', available_models AS models' : ''
           }
    FROM ai_worker WHERE singleton
  `)
  if (worker?.online && !worker.current && !worker.paused) {
    const reason = '请重启本机 AI 工作进程以启用自动生成。'
    return { enabled: true, online: false, storyboard: reason, image: reason }
  }
  if (!worker?.online || worker.paused) {
    const reason = worker?.paused ? recoveryMessage : '请启动本机 AI 工作进程'
    return { enabled: true, online: false, storyboard: reason, image: reason }
  }
  return {
    enabled: true,
    online: true,
    storyboard: worker.storyboard,
    image: worker.image,
    ...(worker.models ? { models: worker.models } : {}),
  }
}

export async function cancelJob(
  id: string,
  db: Pick<ReturnType<typeof pool>, 'query'> = pool(),
): Promise<void> {
  const missing = new AiFailure('NOT_FOUND', '任务不存在', 404)
  if (!uuidPattern.test(id)) throw missing
  const result = await db.query(
    `
    UPDATE ai_jobs SET
      status=CASE WHEN status='queued' THEN 'canceled' ELSE 'canceling' END,
      finished_at=CASE WHEN status='queued' THEN clock_timestamp() END,
      updated_at=clock_timestamp()
    WHERE id=$1 AND status IN ('queued','running')
  `,
    [id],
  )
  if (!result.rowCount && !(await db.query('SELECT 1 FROM ai_jobs WHERE id=$1', [id])).rowCount) throw missing
}
