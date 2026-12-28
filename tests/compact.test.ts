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

const follow: CompactInput = {
  ...input,
  version: 2,
  checkCast: true,
  actors: [{ name: '圆圆', description: '蓝企鹅，系红围巾，白肚皮，短翅膀' }],
  prior: ['圆圆手里有两只白纸船', '圆圆把两只纸船放进湖里'],
  action: '圆圆鼓起腮帮，朝水里的纸船吹气',
  continuity: '纸船仍在湖面',
}
const plan = {
  scene: 'The penguin leans forward with puffed cheeks and pursed lips, blowing across a lake.',
  features: 'Blue penguin, short flippers, red scarf.',
  props: 'Exactly two white paper boats floating on the water.',
}
test('新配方把前格资料交给本机文字模型，保留本格的动作、特征和道具，旧配方隔离', async () => {
  const req = compactRequest(follow, 'local', 8192)
  assert.deepEqual(JSON.parse(req.messages[1].content).prior, follow.prior)
  assert.equal(
    JSON.parse(compactRequest({ ...follow, version: 1 }, 'local', 8192).messages[1].content).prior,
    undefined,
  )
  const deps = harness()
  const targets: unknown[] = []
  const { rendered } = await drawCompact(image, follow, active, {
    ...deps,
    describe: async () => plan,
    inspect: async (_im, _jpg, _signal, target) => {
      targets.push(target)
      return 'ok'
    },
  })
  for (const s of Object.values(plan)) assert.ok(rendered.prompt.includes(s))
  assert.doesNotMatch(rendered.prompt, /手里有/)
  assert.equal(targets.length, 1)
  assert.match(JSON.stringify(targets), /鼓起腮帮/)
  assert.match(JSON.stringify(targets), /pursed lips/)
  assert.match(JSON.stringify(targets), /纸船仍在湖面/)
  assert.match(JSON.stringify(targets), /two white paper boats/)
  assert.doesNotMatch(JSON.stringify(targets), /手里有|长提示|star-1/)
})
test('表情、动作、局部特征或道具异常只定向重画一次，两次均不满足时保留首图', async () => {
  for (const issue of ['appearance', 'expression', 'action', 'props'] as const) {
    const deps = harness([issue, 'ok'])
    const { rendered, jpg } = await drawCompact(image, follow, active, {
      ...deps,
      describe: async () => plan,
    })
    assert.equal(deps.calls.length, 2)
    assert.equal(jpg.toString(), '图2')
    assert.equal(rendered.castIssue, issue)
    assert.equal(rendered.castCheck, 'replaced')
    assert.ok(rendered.prompt.includes(plan.props))
    assert.ok(rendered.prompt.includes(plan.scene))
    assert.notEqual(deps.calls[0].prompt, deps.calls[1].prompt)
    assert.doesNotMatch(rendered.prompt, /undefined/)
  }
  const failed = await drawCompact(image, follow, active, harness(['props', 'expression']))
  assert.equal(failed.rendered.castIssue, 'props')
  assert.equal(failed.rendered.castCheck, 'flagged')
  assert.equal(failed.jpg.toString(), '图1')
})
test('新配方拦截无效道具、外部链接和附加字段，允许空道具', async () => {
  const { parsePlan } = await import('../lib/ai/compact')
  const empty = { ...plan, props: '' }
  assert.deepEqual(parsePlan(JSON.stringify(empty)), empty)
  for (const invalid of [
    null,
    { ...plan, props: [] },
    { ...plan, id: '123' },
    { ...plan, features: 'http://example.org' },
    { ...plan, props: 'x'.repeat(512) },
  ])
    assert.throws(() => parsePlan(JSON.stringify(invalid)), { code: 'LM_INVALID' })
})
test('只剔除新配方镜头里的排字要求，保留景别和动作中的泡泡', () => {
  const shot = '近景，平视，右上留白排气泡；speech bubble upper left'
  const input = { ...follow, shot, action: '圆圆看着肥皂气泡' }
  const read = (version: 1 | 2) =>
    JSON.parse(compactRequest({ ...input, version }, 'local', 8192).messages[1].content)
  assert.equal(read(2).shot, '近景，平视')
  assert.equal(read(2).action, input.action)
  assert.equal(read(1).shot, shot)
})
test('只有本格明确忍笑或绷脸才提示紧闭嘴唇，避免把表情示例带给别的格子', () => {
  const request = (action: string) =>
    compactRequest({ ...follow, prior: ['两人绷着脸'], action }, 'local', 8192).messages[0].content
  assert.doesNotMatch(request('两人都笑了'), /stern faces/)
  assert.match(request('两人绷着脸'), /lips pressed firmly shut/)
})

test('真人电影无论整理成功、离线或重画都保留摄影要求和作者补充，不被日漫版式覆盖', async () => {
  for (const describe of [async () => plan, offline]) {
    const deps = harness(['action', 'ok'])
    const photo: CompactInput = {
      ...follow,
      artStyle: 'live',
      style: '窗边侧光',
      manga: true,
      mono: true,
      spread: true,
    }
    await drawCompact(image, photo, active, { ...deps, describe })
    for (const { prompt } of deps.calls) {
      assert.match(prompt, /live.action/i)
      assert.match(prompt, /black and white/i)
      assert.match(prompt, /窗边侧光/)
      assert.match(prompt, /fold/)
      assert.doesNotMatch(prompt, /manga|comic illustration|screentone|cel shading/i)
    }
    assert.match(compactRequest(photo, 'local', 8192).messages[0].content, /摄影/)
  }
})

test('自由画风不追加固定漫画媒介，保留本格指令与个人画风', async () => {
  const deps = harness(['ok'])
  await drawCompact(image, { ...follow, artStyle: 'custom', style: '木刻套印', manga: true }, active, {
    ...deps,
    describe: async () => plan,
  })
  const prompt = deps.calls[0].prompt
  assert.match(prompt, /木刻套印/)
  assert.match(prompt, /pursed lips/)
  assert.doesNotMatch(prompt, /Japanese manga|comic illustration/i)
})

test('真人续拍的绘图指令沿用场景和光线，复核仍取演员定稿，不向文字模型透露参考地址', async () => {
  const photo: CompactInput = { ...follow, artStyle: 'live', style: '夏日午后' }
  const withScene = { ...image, sceneAnchor: { url: '/api/images/SECRET', fingerprint: '4'.repeat(64) } }
  const deps = harness()
  const result = await drawCompact(withScene, photo, active, {
    ...deps,
    describe: async () => plan,
    inspect: async (received) => {
      assert.deepEqual(received.references, image.references)
      return 'ok'
    },
  })
  assert.match(result.rendered.prompt, /same location/i)
  assert.doesNotMatch(result.rendered.prompt, /SECRET/)
  assert.doesNotMatch(JSON.stringify(compactRequest(photo, 'local', 8192)), /SECRET/)
})

test('旧版选择的日式彩漫切换为真人时不混入赛璐璐，带作者补充的画风原文保留', async () => {
  const text = '日式彩色漫画，干净轮廓，赛璐璐上色，明亮协调的色块和阴影。'
  for (const style of [text, text + '请保留窗外蓝花']) {
    const options: CompactInput = { ...follow, artStyle: 'live', style }
    const result = await drawCompact(image, options, active, harness(['ok']))
    const prompt = JSON.parse(compactRequest(options, 'local', 8192).messages[1].content).style
    for (const value of [result.rendered.prompt, prompt]) {
      assert.match(value, /live.action/i)
      if (style === text) assert.doesNotMatch(value, /赛璐璐/)
      else assert.match(value, /窗外蓝花/)
    }
  }
})

test('真人表情、动作、道具修正用本格首图，其他问题和普通漫画仍从原参考重画', async () => {
  for (const issue of ['expression', 'action', 'props', 'missing', 'appearance'] as const) {
    for (const artStyle of ['live', 'cel'] as const) {
      const deps = harness([issue, 'ok'])
      const trials: (Buffer | undefined)[] = []
      const { rendered } = await drawCompact(image, { ...follow, artStyle, manga: true }, active, {
        ...deps,
        describe: async () => plan,
        draw: async (im, _signal, repair) => {
          trials.push(repair)
          return deps.draw(im)
        },
      })
      const refine = artStyle === 'live' && ['expression', 'action', 'props'].includes(issue)
      assert.deepEqual(trials, [undefined, refine ? Buffer.from('图1') : undefined])
      assert.doesNotMatch(JSON.stringify(rendered), /图1|Buffer/)
      if (artStyle === 'live') assert.match(deps.calls[0].prompt, /right/i)
    }
  }
})

test('真人摄影不擅自给布偶加手指，复核时也采用实拍要求', async () => {
  const photo: CompactInput = { ...follow, artStyle: 'live' }
  const system = compactRequest(photo, 'local', 8192).messages[0].content
  assert.doesNotMatch(system, /ball paws|stitched line/)
  const puppet = { ...photo, actors: [{ name: '团团', description: '有球形圆手的布偶' }] }
  const describe = (action: string) =>
    compactRequest({ ...puppet, action }, 'local', 8192).messages[0].content
  assert.match(describe('团团举起圆手'), /布偶.*手指/)
  assert.doesNotMatch(describe('团团张嘴大笑'), /stitched line/)
  assert.match(describe('团团闭紧嘴巴'), /stitched line/)
  let live
  await drawCompact(image, photo, active, {
    ...harness(),
    describe: async () => plan,
    inspect: async (_image, _jpg, _signal, target) => {
      live = target?.live
      return 'ok'
    },
  })
  assert.equal(live, true)
})

test('显式预设在画面整理与离线绘图时都生效，自动模式保留旧文字', async () => {
  const { artStyles, isArtStyle, defaultStyle, styleDirection } = await import('../lib/ai/art-style')
  assert.equal(styleDirection('auto', defaultStyle, false), defaultStyle)
  for (const [key, preset] of Object.entries(artStyles)) {
    assert.ok(isArtStyle(key))
    if (key === 'auto' || key === 'custom') continue
    const options = { ...follow, artStyle: key, style: defaultStyle }
    const request = compactRequest(options, 'local', 8192)
    assert.equal(JSON.parse(request.messages[1].content).style, preset.prompt)
    const { rendered } = await drawCompact(image, options, active, { ...harness(['ok']), describe: offline })
    assert.ok(rendered.prompt.includes(preset.prompt), preset.label)
    assert.ok(!rendered.prompt.includes(defaultStyle))
  }
})
