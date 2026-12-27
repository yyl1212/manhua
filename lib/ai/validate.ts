import { createHash } from 'node:crypto'
import { AiFailure } from './types'

export function check(test: unknown, what: string): asserts test {
  if (!test) throw new AiFailure('INVALID_INPUT', what)
}
export function object(value: unknown) {
  check(value && typeof value === 'object' && !Array.isArray(value), '请提交有效的选项')
  return value as Record<string, unknown>
}
export function text(value: unknown, max: number, required = false) {
  check(
    typeof value === 'string' &&
      value.isWellFormed() &&
      !value.includes('\0') &&
      value.length <= max &&
      (!required || !!value.trim()),
    '请检查文字，最多 ' + max + ' 字',
  )
  return value.trim()
}
export const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export function uuid(value: unknown) {
  check(typeof value === 'string' && uuidPattern.test(value), '编号无效')
  return value
}
export function imageUrl(value: unknown) {
  if (value === null) return null
  check(
    typeof value === 'string' &&
      value.startsWith('/api/images/') &&
      (uuidPattern.test(value.slice(12)) || /^star-[1-6]$/.test(value.slice(12))),
    '只可使用本机已保存的图片',
  )
  return value
}
export function revision(actual: number, expected: unknown) {
  if (expected !== actual)
    throw new AiFailure('REVISION_CONFLICT', '本话已在其他窗口更新，请对照最新草稿。', 409)
}
export function stale(): never {
  throw new AiFailure('STALE', '目标或创作内容已变化，已保留历史结果，请重新生成。', 409)
}

// JSONB 可能重排对象键。数组（尤其是参考图）必须保留原顺序。
export function digest(value: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && !Array.isArray(v) && typeof v === 'object'
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex')
}
export function matchRequest(left: string, right: string) {
  if (left !== right) throw new AiFailure('KEY_REUSED', '该操作编号已用于其他请求，请重新确认。', 409)
}
