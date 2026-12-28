import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import http, { type RequestOptions } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { inspectCast } from '../lib/ai/providers/cast-vision'
import type { ImageInput } from '../lib/ai/types'

const signal = new AbortController().signal
const model = process.env.STUDIO_LM_MODEL || 'manhua-local'
const fixture: ImageInput = {
  prompt: 'PRIVATE-DRAFT',
  seed: 123456789,
  ratio: '2:1',
  references: [],
  fingerprints: [],
}
let candidate: Buffer
let dir: string
const old = process.env.STUDIO_DATA_DIR

test.before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mh-review-'))
  process.env.STUDIO_DATA_DIR = dir
  await mkdir(join(dir, 'images'))
  for (const color of ['red', 'blue']) {
    const id = randomUUID()
    const data = await sharp({ create: { width: 600, height: 600, channels: 3, background: color } })
      .png()
      .toBuffer()
    await writeFile(join(dir, 'images', id + '.jpg'), data)
    fixture.references.push('/api/images/' + id)
    fixture.fingerprints!.push(createHash('sha256').update(data).digest('hex'))
  }
  fixture.castSheet = true
  candidate = await sharp({ create: { width: 1280, height: 640, channels: 3, background: 'lime' } })
    .withExif({ IFD0: { ImageDescription: 'PRIVATE-EXIF' } })
    .jpeg()
    .toBuffer()
})
test.after(async () => {
  if (old === undefined) delete process.env.STUDIO_DATA_DIR
  else process.env.STUDIO_DATA_DIR = old
  await rm(dir, { recursive: true, force: true })
})

function mockLM(t: TestContext, replies: string[], vision = true) {
  const calls: string[] = []
  t.mock.method(http, 'request', (options: RequestOptions, callback: (res: Readable) => void) => {
    let body = ''
    return new Writable({
      write(bytes, _enc, done) {
        body += bytes.toString()
        done()
      },
      final(done) {
        assert.equal(options.hostname, '127.0.0.1')
        assert.equal(options.port, 1234)
        const content = body ? replies.shift() : undefined
        if (body) calls.push(body)
        const response = body
          ? { model, choices: [{ finish_reason: 'stop', message: { content } }] }
          : {
              models: [
                {
                  type: 'llm',
                  format: 'mlx',
                  capabilities: { vision },
                  loaded_instances: [{ id: model, config: { context_length: 8192 } }],
                },
              ],
            }
        const res = Readable.from([Buffer.from(JSON.stringify(response))])
        Object.assign(res, { statusCode: 200, complete: !body || content !== undefined })
        callback(res)
        done()
      },
    })
  })
  return calls
}

test('只传定稿与待检缩略图，保留双人顺序，不传原始文件、提示、种子和素材地址', async (t) => {
  const calls = mockLM(t, ['{"verdict":"mixed"}'])
  assert.equal(await inspectCast(fixture, candidate, signal), 'mixed')
  const body = calls[0]
  for (const privateValue of [
    fixture.prompt,
    String(fixture.seed),
    ...fixture.references,
    ...fixture.fingerprints!,
  ])
    assert.ok(!body.includes(privateValue))
  const req = JSON.parse(body)
  assert.match(req.messages[0].content, /服装/)
  assert.match(req.messages[0].content, /身体/)
  assert.match(req.messages[0].content, /mixed/)
  assert.equal(req.response_format.json_schema.strict, true)
  assert.equal(req.stream, false)
  assert.equal(req.tools, undefined)
  const urls = [...body.matchAll(/data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/g)].map((m) =>
    Buffer.from(m[1], 'base64'),
  )
  assert.equal(urls.length, 2)
  const [sheet, frame] = urls.map((bytes) => sharp(bytes))
  const { width, height } = await sheet.metadata()
  assert.equal(width, height * 2)
  assert.ok(width < 1200)
  const { data } = await sheet.resize(2, 1, { kernel: 'nearest' }).raw().toBuffer({ resolveWithObject: true })
  assert.ok(data[0] > 220 && data[5] > 220 && data[2] < 20 && data[3] < 20)
  const meta = await frame.metadata()
  assert.equal(meta.width, 2 * meta.height)
  assert.ok(meta.width <= 640 && !meta.exif)
  assert.ok((await frame.stats()).channels[1].mean > 230)
})

test('仅采信严格枚举回复，截断、额外字段、未知结论均留待人工确认', async (t) => {
  const input: ImageInput = {
    ...fixture,
    castSheet: undefined,
    references: fixture.references.slice(0, 1),
    fingerprints: fixture.fingerprints!.slice(0, 1),
  }
  const invalid = [
    '{"verdict":"mixed"}',
    '{"verdict":"ok","verdict":"duplicate"}',
    '{"verdict":"ok","extra":1}',
    '{"verdict":"unrecognized"}',
    '{"verdict":',
    '["duplicate"]',
    'null',
  ]
  const verdicts = ['ok', 'duplicate', 'missing', 'deformed', 'uncertain']
  mockLM(t, [...verdicts.map((verdict) => JSON.stringify({ verdict })), ...invalid])
  for (const value of verdicts) assert.equal(await inspectCast(input, candidate, signal), value)
  for (const _ of invalid) assert.equal(await inspectCast(input, candidate, signal), 'uncertain')
})

test('缺少或不匹配的参考指纹、非角色构图参考和已取消任务不可送检', async (t) => {
  const calls = mockLM(t, [])
  await assert.rejects(
    inspectCast({ ...fixture, fingerprints: ['0'.repeat(64), fixture.fingerprints![1]] }, candidate, signal),
    { code: 'STALE' },
  )
  await assert.rejects(inspectCast({ ...fixture, fingerprints: undefined }, candidate, signal))
  assert.equal(await inspectCast({ ...fixture, castSheet: undefined }, candidate, signal), 'uncertain')
  await assert.rejects(inspectCast(fixture, candidate, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls.length, 0)
})

test('仅支持文本的模型不会收到图片', async (t) => {
  const calls = mockLM(t, [], false)
  await assert.rejects(inspectCast(fixture, candidate, signal), { code: 'LM_NO_VISION' })
  assert.equal(calls.length, 0)
})

test('已提交视觉请求后连接中断，必须上抛 STOP_UNCERTAIN', async (t) => {
  mockLM(t, [])
  await assert.rejects(inspectCast(fixture, candidate, signal), { code: 'STOP_UNCERTAIN' })
})

const observation = '{"visible":"女孩微笑，端着一只白杯"}'
const target = {
  action: '女孩攥拳忍住笑',
  features: 'Red scarf',
  props: 'Two white cups',
  prior: 'PRIVATE-OLD',
  id: 'PRIVATE-ID',
}

test('新版先独立观察候选再对照定稿和动作要求，两个请求都不带历史、提示和内部编号', async (t) => {
  const issues = ['appearance', 'expression', 'action', 'props'] as const
  const calls = mockLM(t, [
    ...issues.flatMap((verdict) => [observation, JSON.stringify({ verdict })]),
    '{"verdict":"props"}',
  ])
  for (const issue of issues) {
    assert.equal(await inspectCast(fixture, candidate, signal, target), issue)
  }
  assert.equal(await inspectCast(fixture, candidate, signal), 'uncertain')
  assert.equal(calls.length, 9)
  assert.equal((calls[0].match(/data:image\/jpeg/g) ?? []).length, 1)
  assert.doesNotMatch(calls[0], /攥拳忍住笑|Two white cups/)
  assert.match(calls[1], /攥拳忍住笑/)
  assert.match(calls[1], /端着一只白杯/)
  assert.match(calls[1], /Two white cups/)
  assert.doesNotMatch(calls.join(''), /PRIVATE-|api\/images/)
  assert.doesNotMatch(calls.at(-1)!, /攥拳忍住笑|Two white cups/)
})

test('新版缺观察、重复字段或无道具要求时的道具误报都不能触发重画', async (t) => {
  const calls = mockLM(t, [
    '{"verdict":"expression"}',
    '{"visible":"微笑","visible":"跳跃"}',
    '{"visible":" "}',
    observation,
    '{"verdict":"ok","verdict":"action"}',
    observation,
    '{"verdict":"props"}',
    observation,
    '{"verdict":"ok"}',
  ])
  for (const expected of ['uncertain', 'uncertain', 'uncertain', 'uncertain', 'uncertain', 'ok'])
    assert.equal(await inspectCast(fixture, candidate, signal, { ...target, props: '' }), expected)
  assert.deepEqual(JSON.parse(calls[0]).response_format.json_schema.schema.required, ['visible'])
})

test('独立观察和比对之间重新核对任务，停止后不再提交第二次推理', async (t) => {
  const calls = mockLM(t, [observation])
  await assert.rejects(
    inspectCast(fixture, candidate, signal, target, async () => {
      throw new Error('租约失效')
    }),
    /租约失效/,
  )
  assert.equal(calls.length, 1)
})
test('本格连续性明示道具时，模型漏填的摘要不能屏蔽复核', async (t) => {
  const calls = mockLM(t, [observation, '{"verdict":"props"}'])
  assert.equal(
    await inspectCast(fixture, candidate, signal, {
      ...target,
      props: '',
      continuity: '两只杯子分别在两人手中',
    }),
    'props',
  )
  assert.match(calls[1], /两只杯子分别在两人手中/)
})

test('明确要求两手分工时逐手核对，独立观察阶段不能看到预期动作', async (t) => {
  const calls = mockLM(t, ['{"visible":"女孩双手捧着茶杯"}', '{"verdict":"action"}'])
  const action = '女孩左手拿茶杯，右手挥舞小旗'
  assert.equal(await inspectCast(fixture, candidate, signal, { ...target, action }), 'action')
  assert.doesNotMatch(calls[0], /小旗/)
  assert.match(calls[1], /逐只手|分别核对左右手/)
  assert.match(calls[1], /小旗/)
})

test('真人模式先独立数手臂，再核对定稿与布偶造型', async (t) => {
  const calls = mockLM(t, ['{"visible":"布偶有三只手臂"}', '{"verdict":"deformed"}'])
  assert.equal(await inspectCast(fixture, candidate, signal, { ...target, live: true }), 'deformed')
  assert.match(calls[0], /手臂数量/)
  assert.match(calls[1], /多出.*手臂.*deformed/)
  assert.match(calls[1], /布偶.*手指/)
})
