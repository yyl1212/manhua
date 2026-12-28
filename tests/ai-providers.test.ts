import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import http, { type RequestOptions } from 'node:http'
import { createHash } from 'node:crypto'
import { ChildProcess } from 'node:child_process'
import { PassThrough, Readable, Writable } from 'node:stream'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { generateStory, generateImage } from '../lib/ai/providers'
import { parseProposal } from '../lib/ai/providers/storyboard'
import {
  prepareCastSheet,
  prepareReference,
  readCandidate,
  drawArgs,
  waitForDrawing,
} from '../lib/ai/providers/draw-things'
import type { StoryInput } from '../lib/ai/types'

const story: StoryInput = {
  story: '小雁把书放回书架。',
  template: 'daily',
  count: 1,
  previous: '',
  style: '',
  topics: ['生活'],
  characters: [
    { id: 'private-a', name: '小雁', description: '穿蓝衣' },
    { id: 'private-b', name: '明明', description: '戴贝雷帽' },
  ],
  scenes: [{ id: 'private-s', name: '书房', description: '夜里' }],
}
const panel = {
  characterRefs: ['c1'],
  sceneRef: 's1',
  action: '小雁把书放回书架。',
  shot: '中景',
  continuity: '书在架上',
  ratio: '3:2',
  dialogue: [{ speakerRef: 'c1', text: '晚安' }],
}
const proposal = { schemaVersion: 1, panels: [panel] }
const model = process.env.STUDIO_LM_MODEL || 'manhua-local'
const loaded = {
  models: [
    { type: 'llm', format: 'mlx', loaded_instances: [{ id: model, config: { context_length: 32768 } }] },
  ],
}

function mockLM(t: TestContext, responses: [number, unknown, boolean?][]) {
  const calls: { options: RequestOptions; body: string }[] = []
  t.mock.method(http, 'request', (options: RequestOptions, callback: (res: Readable) => void) => {
    let body = ''
    return new Writable({
      write(data, _encoding, done) {
        body += data.toString()
        done()
      },
      final(done) {
        calls.push({ options, body })
        const [statusCode, reply, complete = true] = responses.shift() ?? [500, {}]
        const res = Readable.from([Buffer.from(JSON.stringify(reply))])
        Object.assign(res, { statusCode, complete, headers: {} })
        callback(res)
        done()
      },
    })
  })
  return calls
}

test('推理响应超限且尚未接收完整时，不能视为可继续的格式错误', async (t) => {
  const large = 'x'.repeat(262145)
  mockLM(t, [
    [200, loaded],
    [200, large, false],
    [200, loaded],
    [200, large, true],
  ])
  const signal = new AbortController().signal
  await assert.rejects(generateStory(story, signal), { code: 'STOP_UNCERTAIN' })
  await assert.rejects(generateStory(story, signal), { code: 'LM_TOO_LARGE' })
})

test('分镜仅传本地代号，不暴露素材 ID，返回后还原角色、场景和发言人', async (t) => {
  const calls = mockLM(t, [
    [200, loaded],
    [
      200,
      {
        model,
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(proposal), tool_calls: [] } }],
      },
    ],
  ])
  const result = await generateStory(story, new AbortController().signal)
  assert.equal(calls.length, 2)
  for (const { options, body } of calls) {
    assert.equal(options.hostname, '127.0.0.1')
    assert.equal(options.port, 1234)
    assert.equal(options.agent, false)
    assert.ok(!body.includes('private-'))
  }
  assert.equal(calls[0].options.path, '/api/v1/models')
  assert.equal(calls[0].body, '')
  const request = JSON.parse(calls[1].body)
  assert.equal(calls[1].options.path, '/v1/chat/completions')
  assert.equal(request.model, model)
  assert.equal(request.response_format.json_schema.strict, true)
  assert.equal(
    request.response_format.json_schema.schema.properties.panels.items.properties.characterRefs.maxItems,
    2,
  )
  assert.equal(request.stream, false)
  assert.equal(request.tools, undefined)
  assert.deepEqual(result.panels[0], {
    ...panel,
    characterRefs: ['private-a'],
    sceneRef: 'private-s',
    dialogue: [{ speakerRef: 'private-a', text: '晚安' }],
  })
})

test('没有预设的故事允许空角色与场景，额外字段、失配引用、错格数和超限一律拒绝', () => {
  const free = { ...story, characters: [], scenes: [] }
  const withEmpty = {
    ...panel,
    sceneRef: null,
    characterRefs: [],
    dialogue: [{ speakerRef: null, text: '晚安' }],
  }
  const input = (patch: object) => JSON.stringify({ schemaVersion: 1, panels: [{ ...panel, ...patch }] })
  assert.deepEqual(parseProposal(input(withEmpty), free).panels[0], withEmpty)
  const trio = {
    ...story,
    characters: [...story.characters, { id: 'private-c', name: '豆豆', description: '灰色短发' }],
  }
  assert.throws(() => parseProposal(input({ characterRefs: ['c1', 'c2', 'c3'] }), trio), /最多两位/)
  for (const patch of [
    { characterRefs: ['c1', 'c1'] },
    { characterRefs: ['c3'] },
    { sceneRef: 's2' },
    { dialogue: [{ speakerRef: 'c2', text: '未出镜' }] },
    { dialogue: [{ speakerRef: null, text: 'x'.repeat(257) }] },
    {
      dialogue: [
        { speakerRef: null, text: 'x'.repeat(128) },
        { speakerRef: null, text: 'x'.repeat(128) },
      ],
    },
    { action: ' ' },
    { action: '\u0000' },
    { shot: 'x'.repeat(121) },
    { ratio: '16:9' },
    { image: '外部' },
  ])
    assert.throws(() => parseProposal(input(patch), story), { code: 'BAD_PROPOSAL' })
  for (const raw of ['{', '{"schemaVersion":1,"panels":[]}', input({}).repeat(2)]) {
    assert.throws(() => parseProposal(raw, story), { code: 'BAD_PROPOSAL' })
  }
})

test('故事超出本地模型预算时不截断、不提交到聊天接口', async (t) => {
  const calls = mockLM(t, [[200, loaded]])
  await assert.rejects(generateStory({ ...story, story: '星'.repeat(10000) }, new AbortController().signal), {
    code: 'CONTEXT_LIMIT',
  })
  assert.equal(calls.length, 1)
  await assert.rejects(generateStory(story, AbortSignal.abort()), { code: 'LM_ABORTED' })
  assert.equal(calls.length, 1)
})

for (const [name, responses] of Object.entries({
  模型未加载: [[200, { models: [] }]],
  本机接口重定向: [[302, {}]],
  模型拒答: [
    [200, loaded],
    [200, { model, choices: [{ finish_reason: 'stop', message: { refusal: 'no' } }] }],
  ],
  模型请求工具: [
    [200, loaded],
    [
      200,
      {
        model,
        choices: [
          { finish_reason: 'stop', message: { tool_calls: [{}], content: JSON.stringify(proposal) } },
        ],
      },
    ],
  ],
  模型截断: [
    [200, loaded],
    [200, { model, choices: [{ finish_reason: 'length', message: { content: 'x' } }] }],
  ],
  输出过大: [
    [200, loaded],
    [200, { response: 'x'.repeat(256 * 1024) }],
  ],
}) as [string, [number, unknown][]][]) {
  test(name + '时拒绝且不重试', async (t) => {
    const expected = responses.length
    const calls = mockLM(t, responses)
    await assert.rejects(generateStory(story, new AbortController().signal))
    assert.equal(calls.length, expected)
  })
}

test('作画参数固定本机离线，不把用户提示和素材地址放到命令行', async () => {
  const input = { prompt: '私人提示', ratio: '4:3' as const, seed: 1, references: ['私人路径', '私人路径2'] }
  const args = drawArgs(input)
  for (const flag of [
    '--local',
    '--offline',
    '--no-download-missing',
    '--disable-preview',
    '--prompt-file',
  ]) {
    assert.ok(args.includes(flag))
  }
  assert.equal(args.filter((a) => a === '--image').length, 2)
  const duo = drawArgs({ ...input, castSheet: true })
  assert.equal(duo.filter((a) => a === '--image').length, 1)
  assert.ok(duo.includes('ref0.png') && !duo.includes('ref1.png'))
  assert.throws(() => drawArgs({ ...input, castSheet: true, references: ['one'] }))
  assert.equal(args[args.indexOf('--width') + 1], '1024')
  assert.equal(args[args.indexOf('--height') + 1], '768')
  assert.doesNotMatch(args.join(' '), /私人|--cloud-compute|--remote/)
  assert.throws(() => drawArgs({ ...input, references: ['a', 'b', 'c'] }))
  assert.throws(() => drawArgs({ ...input, fingerprints: ['0'.repeat(64)] }))
  assert.throws(() => drawArgs({ ...input, seed: NaN }))
  await assert.rejects(generateImage(input, AbortSignal.abort()))
})

test('双角色参考先逐张核对内容，再同框并排，左右顺序和目标比例隔离', async () => {
  const make = (background: string) =>
    sharp({ create: { width: 380, height: 460, channels: 3, background } })
      .png()
      .toBuffer()
  const pair = await Promise.all([make('red'), make('blue')])
  const hashes = pair.map((b) => createHash('sha256').update(b).digest('hex'))
  const sheet = await prepareCastSheet(pair, '1:1', hashes)
  const { data, info } = await sharp(sheet).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  assert.notEqual(info.width, info.height)
  const pixel = (x: number) => {
    const i = ((info.width * info.height) / 2 + info.width * x) * 3
    return [...data.subarray(i, i + 3)]
  }
  assert.deepEqual(pixel(0.25), [255, 0, 0])
  assert.deepEqual(pixel(0.75), [0, 0, 255])
  await assert.rejects(prepareCastSheet([pair[0], pair[0]], '2:1', hashes), { code: 'STALE' })
  await assert.rejects(prepareCastSheet([pair[0]], '2:1', hashes))
})

test('参考图派生副本去除元数据并避开目标画幅，候选仅接收正确尺寸的独立 PNG', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'manhua-provider-'))
  try {
    const file = join(dir, 'out.png')
    const image = await sharp({ create: { width: 1024, height: 768, channels: 3, background: 'yellow' } })
      .withExif({ IFD0: { ImageDescription: 'private marker' } })
      .png()
      .toBuffer()
    await assert.rejects(prepareReference(image, '1:1', '0'.repeat(64)), { code: 'STALE' })
    const digest = createHash('sha256').update(image).digest('hex')
    for (const ratio of ['1:1', '4:3'] as const) {
      const out = await sharp(await prepareReference(image, ratio, digest)).metadata()
      assert.ok(!out.exif && out.format === 'png')
      assert.notEqual(out.width / out.height, ratio === '1:1' ? 1 : 4 / 3)
    }
    await writeFile(file, image)
    const jpeg = await readCandidate(file, '4:3')
    const meta = await sharp(jpeg).metadata()
    assert.equal(meta.format, 'jpeg')
    assert.ok(!meta.exif && !meta.xmp)
    await assert.rejects(readCandidate(file, '3:4'))
    const link = join(dir, 'link.png')
    await symlink(file, link)
    await assert.rejects(readCandidate(link, '4:3'))
    await writeFile(file, jpeg)
    await assert.rejects(readCandidate(file, '4:3'))
    await writeFile(file, 'x')
    await assert.rejects(readCandidate(file, '4:3'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

function drawingProcess() {
  // 未调用 spawn 的进程对象。测试只驱动本机管道和退出事件。
  const signals: unknown[] = []
  const child = Object.assign(new ChildProcess(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: (signal?: NodeJS.Signals | number) => {
      signals.push(signal)
      return true
    },
  })
  return { child, signals }
}

test('作画收到取消后必须等 close，不能把终止信号当成进程退出', async () => {
  const { child, signals } = drawingProcess()
  const cancel = new AbortController()
  const closed = waitForDrawing(child, cancel.signal)
  let done = false
  const checked = assert.rejects(closed, { code: 'DRAW_ABORTED' }).then(() => {
    done = true
  })
  cancel.abort()
  child.emit('exit', null, 'SIGTERM')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(signals, ['SIGTERM'])
  assert.equal(done, false)
  child.emit('close', null, 'SIGTERM')
  await checked
})

test('作画仅在本机后端标记及成功退出同时成立时交付', async () => {
  for (const [backend, code] of [
    ['local', 0],
    ['local', 1],
    ['remote', 0],
    ['', 0],
  ] as const) {
    const { child } = drawingProcess()
    const closed = waitForDrawing(child, new AbortController().signal)
    child.stdout.write('Backend: ')
    child.stdout.write(backend + '\n')
    child.emit('close', code, null)
    if (backend === 'local' && code === 0) await closed
    else await assert.rejects(closed, { code: 'DRAW_FAILED' })
  }
})

test('指定主角和版式后，每格按计划构图，首位角色固定，站内 ID 不进提示词', async () => {
  const { makeFrames } = await import('../lib/layout')
  const { storyboardRequest } = await import('../lib/ai/providers/storyboard')
  const frames = makeFrames('cinema', 4)
  const input = { ...story, count: 4, frames, lead: 'private-b' }
  const req = storyboardRequest(input, 'local', 32768)
  const messages = JSON.stringify(req.messages)
  assert.ok(!messages.includes('private-'))
  assert.ok(messages.includes('c2') && messages.includes('2:1') && messages.includes('3:4'))
  const raw = JSON.stringify({
    schemaVersion: 1,
    panels: frames.map(() => ({ ...panel, characterRefs: ['c1', 'c2'] })),
  })
  const result = parseProposal(raw, input)
  assert.deepEqual(
    result.panels.map((p) => p.frame),
    frames,
  )
  assert.deepEqual(
    result.panels.map((p) => p.ratio),
    frames.map((f) => f.ratio),
  )
  for (const p of result.panels) assert.deepEqual(p.characterRefs, ['private-b', 'private-a'])
  assert.throws(() => parseProposal(JSON.stringify(proposal), { ...story, lead: 'private-b' }), /主角/)
})

test('本机聊天只使用已加载实例，识别视觉能力并拒绝截断输出', async (t) => {
  const { localCompletion } = await import('../lib/ai/providers/lm-studio')
  const calls = mockLM(t, [
    [200, { models: [{ ...loaded.models[0], capabilities: { vision: true } }] }],
    [200, { model, choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }],
    [200, loaded],
    [200, { model, choices: [{ finish_reason: 'length', message: { content: 'bad' } }] }],
  ])
  const send = () =>
    localCompletion(new AbortController().signal, (model, context, vision) => ({ model, context, vision }))
  assert.equal(await send(), 'ok')
  assert.deepEqual(JSON.parse(calls[1].body), { model, context: 32768, vision: true })
  await assert.rejects(send(), { code: 'LM_INVALID' })
  assert.equal(JSON.parse(calls[3].body).vision, false)
})

test('安静画格允许模型用单个空白占位，仍严格校验发言人、长度及混杂台词', () => {
  function parse(dialogue: unknown[]) {
    return parseProposal(JSON.stringify({ schemaVersion: 1, panels: [{ ...panel, dialogue }] }), story)
  }
  for (const speakerRef of ['c1', null]) {
    assert.deepEqual(parse([{ speakerRef, text: '  ' }]).panels[0].dialogue, [])
  }
  for (const lines of [
    [{ speakerRef: 'c2', text: '' }],
    [{ speakerRef: null, text: ' '.repeat(257) }],
    [{ speakerRef: null, text: 3 }],
    [{ speakerRef: null, text: '' }, ...panel.dialogue],
  ])
    assert.throws(() => parse(lines), { code: 'BAD_PROPOSAL' })
})
