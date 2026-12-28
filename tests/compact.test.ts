import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AiFailure, type CompactInput, type ImageInput } from '../lib/ai/types'
import { compactRequest, parseScene, drawCompact } from '../lib/ai/compact'
import type { CastVerdict } from '../lib/ai/providers/cast-vision'

const input: CompactInput = {
  version: 1,
  checkCast: false,
  actors: [{ name: '圆圆', description: '蓝色企鹅，红围巾'.repeat(30) }],
  action: '圆圆在雪地上看脚印',
  shot: '近景，右上留白排气泡',
  continuity: '下雪了',
  style: '纸本水彩',
  scene: '雪山',
  mono: false,
  manga: false,
  spread: false,
}
const image: ImageInput = {
  seed: 52,
  prompt: '长提示'.repeat(330),
  ratio: '1:1',
  references: ['/api/images/star-1'],
  fingerprints: ['c'.repeat(64)],
}
const scene = 'The little penguin with a red scarf looks down at the tracks in the snow.'
const valid = async () => scene
const offline = async (): Promise<never> => {
  throw new AiFailure('LM_OFFLINE', '离线')
}
const fail = async (): Promise<never> => {
  throw new AiFailure('STOP_UNCERTAIN', '暂停')
}
function harness(verdicts: CastVerdict[] = []) {
  const calls: ImageInput[] = []
  const draw = async (im: ImageInput) => {
    calls.push(im)
    return Buffer.from('图' + calls.length)
  }
  const inspect = async () => {
    const v = verdicts.shift()
    assert.ok(v, '出现多余复核')
    return v
  }
  return { calls, draw, inspect, describe: valid, guard: async () => {} }
}
const active = new AbortController().signal
test('单格整理只传可见文本，无图库、编号、台词和额外参数，拒绝无效回复', () => {
  const extra = {
    ...input,
    story: 'private',
    dialogue: 'private',
    actors: [{ ...input.actors[0], id: 'private', image: 'private' }],
  }
  const req = compactRequest(extra, 'local', 8192)
  assert.doesNotMatch(JSON.stringify(req), /private/)
  assert.match(req.messages[1].content, /雪山/)
  assert.throws(() => compactRequest(input, 'local', 300), { code: 'CONTEXT_LIMIT' })
  assert.equal(parseScene(JSON.stringify({ scene })), scene)
  for (const value of [
    'bad',
    '{}',
    JSON.stringify({ scene, extra: 0 }),
    JSON.stringify({ scene: 'x'.repeat(670) }),
    JSON.stringify({ scene: scene + '\0' }),
    JSON.stringify({ scene: 'https://example.org/photo.png' }),
  ])
    assert.throws(() => parseScene(value), { code: 'LM_INVALID' })
})
test('固定定稿与种子，只向 Draw Things 传短提示，默认不发图复核', async () => {
  const deps = harness()
  const { rendered } = await drawCompact(image, input, active, deps)
  assert.equal(deps.calls.length, 1)
  const [im] = deps.calls
  assert.equal(im.seed, 52)
  assert.deepEqual(im.references, image.references)
  assert.deepEqual(im.fingerprints, image.fingerprints)
  assert.ok(im.prompt.includes(scene) && im.prompt.length < 380 && !im.prompt.includes('长提示'))
  assert.equal(rendered.source, 'model')
  assert.equal(rendered.castCheck, undefined)
  assert.equal(rendered.prompt, im.prompt)
})
test('本地文字模型离线时仍能画，黑白双人和跨页要求不丢，视觉不可用不重复生成', async () => {
  const deps = { ...harness(), describe: offline, inspect: offline }
  const { rendered } = await drawCompact(
    { ...image, castSheet: true, references: ['left', 'right'] },
    {
      ...input,
      checkCast: true,
      manga: true,
      mono: true,
      spread: true,
      actors: [...input.actors, { name: '阿黄', description: '黄色小鸟' }],
    },
    active,
    deps,
  )
  assert.equal(deps.calls.length, 1)
  assert.equal(rendered.source, 'local')
  assert.equal(rendered.castCheck, 'skipped')
  assert.match(rendered.prompt, /圆圆在雪地/)
  assert.match(rendered.prompt, /阿黄/)
  assert.match(rendered.prompt, /black and white/i)
  assert.match(rendered.prompt, /fold/)
  assert.ok(rendered.prompt.length < 500)
  assert.doesNotMatch(rendered.prompt, /排气泡|长提示/)
})
test('明确角色问题仅重画一次，复核通过才替换，存下实际采用的提示', async () => {
  for (const [checks, count, adopted, status] of [
    [['ok'], 1, 1, 'ok'],
    [['uncertain'], 1, 1, 'skipped'],
    [['duplicate', 'ok'], 2, 2, 'replaced'],
    [['mixed', 'missing'], 2, 1, 'flagged'],
    [['deformed', 'uncertain'], 2, 1, 'flagged'],
  ] as [CastVerdict[], number, number, string][]) {
    const deps = harness(checks)
    const { jpg, rendered } = await drawCompact(image, { ...input, checkCast: true }, active, deps)
    assert.equal(deps.calls.length, count)
    assert.equal(jpg.toString(), '图' + adopted)
    assert.equal(rendered.castCheck, status)
    assert.equal(rendered.prompt, deps.calls[adopted - 1].prompt)
    if (count === 2) {
      assert.notEqual(deps.calls[1].prompt, deps.calls[0].prompt)
      assert.equal(deps.calls[1].seed, deps.calls[0].seed)
      assert.deepEqual(deps.calls[1].references, image.references)
    }
  }
})
test('额外重画明确失败保留首图，无法确认停止、定稿变化和首画失败仍上抛', async () => {
  for (const code of ['DRAW_FAILED', 'DRAW_INVALID', 'STOP_UNCERTAIN', 'STALE']) {
    const deps = harness(['duplicate'])
    const draw = async (im: ImageInput) => {
      if (deps.calls.length) throw new AiFailure(code, '失败')
      return deps.draw(im)
    }
    const attempt = drawCompact(image, { ...input, checkCast: true }, active, { ...deps, draw })
    if (code === 'DRAW_FAILED' || code === 'DRAW_INVALID') {
      const { jpg, rendered } = await attempt
      assert.equal(jpg.toString(), '图1')
      assert.equal(rendered.castCheck, 'flagged')
      assert.equal(rendered.prompt, deps.calls[0].prompt)
    } else await assert.rejects(attempt, { code })
    await assert.rejects(drawCompact(image, input, active, { ...deps, draw }), { code })
  }
})
test('取消、租约丢失或无法确认本机模型停止时不继续绘制', async () => {
  const stop = new AbortController()
  const deps = harness()
  await assert.rejects(drawCompact(image, input, active, { ...deps, describe: fail }), {
    code: 'STOP_UNCERTAIN',
  })
  await assert.rejects(
    drawCompact(image, input, active, {
      ...deps,
      guard: async () => {
        throw Error('租约结束')
      },
    }),
    /租约结束/,
  )
  await assert.rejects(
    drawCompact(image, input, stop.signal, {
      ...deps,
      describe: async () => {
        stop.abort()
        return scene
      },
    }),
  )
  assert.equal(deps.calls.length, 0)
  await assert.rejects(
    drawCompact(image, { ...input, checkCast: true }, active, { ...deps, inspect: fail }),
    { code: 'STOP_UNCERTAIN' },
  )
  assert.equal(deps.calls.length, 1)
})
