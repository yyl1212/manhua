import http from 'node:http'
import { AiFailure, type StoryInput, type Proposal } from '../types'
import { parseProposal, storyboardRequest } from './storyboard'

const modelId = () => process.env.STUDIO_LM_MODEL || 'manhua-local'
const offline = () => new AiFailure('LM_OFFLINE', '请启动本机 LM Studio 服务并加载所选模型', 422)
const uncertain = () =>
  new AiFailure('STOP_UNCERTAIN', '与本机模型的连接中断，请确认推理已停止再重启工作进程', 422)
const badReply = () => new AiFailure('LM_INVALID', '本机分镜模型返回无效或不完整的内容', 422)

// 使用直连、短连接，不读取代理配置、不跟随重定向，响应按收到的字节限额。
function localJSON(signal: AbortSignal, payload?: object): Promise<unknown> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const token = process.env.STUDIO_LM_TOKEN
    const body = payload && JSON.stringify(payload)
    let sent = false
    const disconnected = () => reject(sent && payload ? uncertain() : offline())
    const request = http.request(
      {
        hostname: '127.0.0.1',
        port: 1234,
        agent: false,
        signal,
        path: payload ? '/v1/chat/completions' : '/api/v1/models',
        method: payload ? 'POST' : 'GET',
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}),
        },
      },
      (response) => {
        response.once('error', disconnected)
        if (response.statusCode !== 200) {
          if (response.statusCode === 401 || response.statusCode === 403) {
            reject(new AiFailure('LM_AUTH', '请检查 LM Studio 的本机授权设置', 422))
          } else reject(payload ? badReply() : offline())
          response.destroy()
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 256 * 1024) {
            reject(
              payload && !response.complete
                ? uncertain()
                : new AiFailure('LM_TOO_LARGE', '分镜响应过大，请缩短故事或减少格数', 422),
            )
            response.destroy()
            return
          }
          chunks.push(chunk)
        })
        response.once('end', () => {
          if (!response.complete) return disconnected()
          try {
            resolve(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))))
          } catch {
            reject(badReply())
          }
        })
      },
    )
    request.once('finish', () => {
      sent = true
    })
    request.once('error', disconnected)
    request.end(body)
  })
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export async function inspectLM(signal = AbortSignal.timeout(4000)) {
  const model = modelId()
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(4000)])
  const { models } = object(await localJSON(timeout))
  if (!Array.isArray(models)) throw offline()
  for (const row of models) {
    const { type, format, loaded_instances: loaded, capabilities } = object(row)
    if (type !== 'llm' || (format !== 'mlx' && format !== 'gguf') || !Array.isArray(loaded)) continue
    for (const entry of loaded) {
      const instance = object(entry)
      if (instance.id !== model) continue
      const context = object(instance.config).context_length
      if (typeof context !== 'number' || !Number.isSafeInteger(context) || context < 1) throw badReply()
      return { model, context: Math.min(32768, context), vision: object(capabilities).vision === true }
    }
  }
  throw new AiFailure('LM_UNLOADED', '请在 LM Studio 中加载已配置的分镜模型实例', 422)
}

export async function localCompletion(
  signal: AbortSignal,
  build: (model: string, context: number, vision: boolean) => object,
): Promise<string> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(120_000)])
  try {
    const { model, context, vision } = await inspectLM(limit)
    const request = build(model, context, vision)
    const reply = object(await localJSON(limit, request))
    if (reply.model !== model || !Array.isArray(reply.choices) || reply.choices.length !== 1) throw badReply()
    const choice = object(reply.choices[0])
    const message = object(choice.message)
    // LM Studio 在没有调用工具时也可能返回空数组。
    const calls = message.tool_calls
    if (
      choice.finish_reason !== 'stop' ||
      message.refusal ||
      (calls != null && (!Array.isArray(calls) || calls.length > 0)) ||
      typeof message.content !== 'string'
    )
      throw badReply()
    limit.throwIfAborted()
    return message.content
  } catch (error) {
    if (error instanceof AiFailure) throw error
    if (limit.aborted) throw new AiFailure('LM_ABORTED', '本机分镜已取消或超时', 422)
    throw offline()
  }
}

export async function generateStory(input: StoryInput, signal: AbortSignal): Promise<Proposal> {
  const result = await localCompletion(signal, (model, context) => storyboardRequest(input, model, context))
  return parseProposal(result, input)
}
