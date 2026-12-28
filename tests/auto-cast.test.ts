import test from 'node:test'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import { parseProposal, storyboardRequest } from '../lib/ai/providers/storyboard'
import { defaultStyle } from '../lib/ai/settings'
import type { StoryInput, Profile } from '../lib/ai/types'
import { uuidPattern } from '../lib/ai/validate'
import { snapshot } from '../lib/ai/visual'
import { makeFrames } from '../lib/layout'
import type { Chapter } from '../lib/types'

const input: StoryInput = {
  discover: true,
  story: '阿点和栗子挥手。阿点举起纸飞机。',
  count: 2,
  template: 'daily',
  topics: [],
  characters: [],
  scenes: [],
  previous: '',
  style: '黑白漫画',
}
const pair = [
  { id: 'c1', name: '阿点', description: '方头机器人，胸前圆形按钮' },
  { id: 'c2', name: '栗子', description: '小狐狸，浅色尾尖和深色围巾' },
]
const one = {
  characterRefs: ['c1'],
  shot: '中景',
  action: '阿点举起纸飞机',
  dialogue: [{ speakerRef: 'c1', text: '再见' }],
  ratio: '1:1',
  continuity: '',
  sceneRef: null,
}
const both = { ...one, action: '左边的栗子和右边的阿点挥手', characterRefs: ['c2', 'c1'] }
const raw = (overrides: object = {}) =>
  JSON.stringify({ schemaVersion: 1, discovered: pair, panels: [both, one], ...overrides })

test('同一次分镜可提取角色，临时代号在出镜列表和台词中映射到同一私有编号', () => {
  const request = storyboardRequest(input, 'local', 32768)
  const schema = request.response_format.json_schema.schema.properties as Record<string, any>
  assert.equal(schema.discovered.maxItems, 4)
  assert.equal(schema.panels.items.properties.characterRefs.maxItems, 2)
  const proposal = parseProposal(raw(), input)
  const [hero, friend] = proposal.discovered!
  assert.match(hero.id, uuidPattern)
  assert.match(friend.id, uuidPattern)
  assert.notEqual(hero.id, friend.id)
  assert.deepEqual(hero, { ...pair[0], id: hero.id, image: null })
  assert.deepEqual(
    proposal.panels.map((p) => p.characterRefs),
    [[hero.id, friend.id], [hero.id]],
  )
  assert.ok(proposal.panels.every((p) => p.dialogue[0].speakerRef === hero.id))
})

test('空景不创建角色，预置角色表和旧请求保留原协议', () => {
  const landscape = { ...one, action: '窗外下雨', characterRefs: [], dialogue: [] }
  const panels = [landscape, landscape]
  const empty = parseProposal(raw({ discovered: [], panels }), input)
  assert.deepEqual(empty.discovered, [])
  const legacy = { ...input, discover: undefined }
  assert.deepEqual(parseProposal(JSON.stringify({ schemaVersion: 1, panels }), legacy), {
    schemaVersion: 1,
    panels,
  })
  const prior = {
    ...input,
    characters: pair.map((actor, i) => ({ ...actor, id: 'private-' + i })),
    lead: 'private-1',
  }
  const req = storyboardRequest(prior, 'local', 32768)
  assert.doesNotMatch(JSON.stringify(req), /private-|discovered/)
  assert.throws(() => parseProposal(raw(), prior), { code: 'BAD_PROPOSAL' })
  const result = parseProposal(JSON.stringify({ schemaVersion: 1, panels: [both, both] }), prior)
  assert.deepEqual(result.panels[0].characterRefs, ['private-1', 'private-0'])
  assert.equal(result.discovered, undefined)
})

test('拒绝模型自带的图片、重复身份、超限角色表与未声明代号', () => {
  for (const discovered of [
    [{ ...pair[0], image: '/api/images/star-1' }, pair[1]],
    [{ ...pair[0], id: 'outside' }, pair[1]],
    [pair[0], { ...pair[1], id: 'c1' }],
    [pair[0], { ...pair[1], name: ' 阿点 ' }],
    [{ ...pair[0], description: ' ' }, pair[1]],
    [...pair, ...pair, pair[0]],
    [pair[0]],
  ])
    assert.throws(() => parseProposal(raw({ discovered }), input), { code: 'BAD_PROPOSAL' })
})

test('开启身份约束后沿用角色定稿、绑定双人特征，旧图仍按原提示复核', async () => {
  const characters: Profile[] = pair.map((actor, i) => ({ ...actor, image: '/api/images/star-' + (i + 1) }))
  const frames = makeFrames('mangaAction', 2)
  const chapter: Chapter = {
    id: 'ch',
    title: '纸飞机',
    workTitle: '纸飞机',
    workId: 'w',
    mode: 'single',
    number: 1,
    revision: 1,
    publicationId: null,
    template: 'daily',
    topics: [],
    story: input.story,
    updatedAt: '',
    panels: frames.map((frame, i) => ({
      frame,
      image: null,
      description: [both, one][i].action,
      dialogue: '',
      id: 'p' + i,
    })),
  }
  const db = {
    query: async (sql: string) => {
      if (sql.includes('ai_profiles'))
        return { rows: [{ content: { style: defaultStyle, characters, scenes: [] } }] }
      if (sql.includes('ai_panel_specs'))
        return {
          rows: chapter.panels.map((p, i) => ({
            instance: 'i' + i,
            spec: {
              panelId: p.id,
              characterRefs: i ? ['c1'] : ['c1', 'c2'],
              shot: '中景',
              continuity: '',
              sceneRef: null,
              ratio: p.frame?.ratio,
            },
          })),
        }
      throw Error('未知查询')
    },
  } as unknown as PoolClient
  const params = { chapterId: 'ch', revision: 1, key: 'key' }
  const draw = (target: string, identity?: boolean) =>
    snapshot(db, chapter, { ...params, kind: 'panel', identity, target, stable: true }, true)
  const first = await draw('p0', true),
    second = await draw('p1', true)
  assert.equal(first.image!.seed, second.image!.seed)
  assert.deepEqual(
    first.image!.references,
    characters.map((c) => c.image),
  )
  assert.equal(first.identity, true)
  assert.equal(first.image!.castSheet, true)
  assert.equal(second.image!.castSheet, undefined)
  assert.equal((await draw('p0')).image!.castSheet, undefined)
  assert.match(first.image!.prompt, /Left.*阿点/)
  assert.match(first.image!.prompt, /Right.*栗子/)
  assert.match(first.image!.prompt, /separate/)
  assert.notEqual(first.visual, (await draw('p0')).visual)
  const portrait = await snapshot(db, chapter, { ...params, kind: 'character', identity: true, target: 'c1' })
  assert.match(portrait.image!.prompt, /Monochrome/)
  assert.doesNotMatch(portrait.image!.prompt, /纸本水粉/)
  frames[0].manga = { color: true }
  const colorPanel = await draw('p0', true)
  const colorPortrait = await snapshot(db, chapter, {
    ...params,
    kind: 'character',
    identity: true,
    target: 'c1',
  })
  for (const image of [colorPanel.image!, colorPortrait.image!]) {
    assert.match(image.prompt, /Full color Japanese manga/)
    assert.doesNotMatch(image.prompt, /纸本水粉/)
  }
  assert.match(colorPanel.image!.prompt, /individual features and colors/)
  assert.match(second.image!.prompt, /ink values/)
  frames[1].manga = { color: true }
  assert.match((await draw('p1', true)).image!.prompt, /color palette/)
  assert.match((await draw('p0')).image!.prompt, /纸本水粉/)
  characters.length = 0
  const request = { ...params, kind: 'storyboard' as const, count: 2, discover: true }
  const automatic = await snapshot(db, chapter, request)
  assert.equal(automatic.story?.discover, true)
  assert.notEqual(automatic.visual, (await snapshot(db, chapter, { ...request, discover: undefined })).visual)
})

test('旧稿可独立匹配 48 格角色，无需原故事，消息只包含描述和临时代号', () => {
  const bind = Array.from({ length: 48 }, (_, i) => (i % 2 ? '窗外下雨。' : '栗子和阿点挥手。'))
  const prior = {
    ...input,
    story: '',
    count: 48,
    bind,
    previous: 'private-前情',
    scenes: [{ id: 'private-s', name: 'private-场景', description: '' }],
    characters: pair.map((actor, i) => ({ ...actor, id: 'private-' + i, image: '/api/images/star-1' })),
  }
  const req = storyboardRequest(prior, 'local', 32768)
  assert.doesNotMatch(JSON.stringify(req), /private-|images|discovered|dialogue/)
  const message = JSON.parse(req.messages[1].content)
  assert.deepEqual(message.panels, bind)
  assert.deepEqual(message.characters, pair)
  const schema = req.response_format.json_schema.schema.properties as Record<string, any>
  assert.deepEqual(schema.panels.items.required, ['characterRefs'])
  assert.equal(schema.panels.maxItems, 48)
  const rows = bind.map((_, i) => ({ characterRefs: i % 2 ? [] : ['c2', 'c1'] }))
  const result = parseProposal(JSON.stringify({ schemaVersion: 1, panels: rows }), prior)
  assert.equal(result.discovered, undefined)
  assert.deepEqual(
    result.panels.map((p) => p.action),
    bind,
  )
  assert.deepEqual(result.panels[0].characterRefs, ['private-0', 'private-1'])
  assert.deepEqual(result.panels[1].characterRefs, [])
  assert.deepEqual(result.panels[0].dialogue, [])
  const normal = parseProposal(JSON.stringify({ schemaVersion: 1, panels: [both, one] }), {
    ...input,
    characters: prior.characters,
  })
  assert.deepEqual(normal.panels[0].characterRefs, ['private-0', 'private-1'])
  assert.throws(() => storyboardRequest({ ...prior, count: 49, bind: [...bind, ''] }, 'local', 32768), {
    code: 'INVALID_STORY',
  })
  assert.throws(() => storyboardRequest({ ...prior, count: 47 }, 'local', 32768), { code: 'INVALID_STORY' })
  assert.throws(
    () => storyboardRequest({ ...prior, bind: bind.map(() => '长'.repeat(200)) }, 'local', 32768),
    { code: 'CONTEXT_LIMIT' },
  )
})

test('旧稿识别可提取角色，禁止模型改写画面、越权写资料或返回错误格数', () => {
  const req = { ...input, bind: ['阿点给栗子挥手。', ''] }
  const refs = { characterRefs: ['c2', 'c1'] }
  const empty = { characterRefs: [] }
  const result = parseProposal(raw({ panels: [refs, empty] }), req)
  assert.deepEqual(
    result.panels[0].characterRefs,
    result.discovered!.map((c) => c.id),
  )
  assert.equal(result.panels[1].action, '')
  assert.deepEqual(parseProposal(raw({ panels: [refs, refs] }), req).panels[1].characterRefs, [])
  for (const panels of [
    [both, empty],
    [{ ...refs, dialogue: [] }, empty],
    [{ characterRefs: ['c3'] }, empty],
    [refs],
  ]) {
    assert.throws(() => parseProposal(raw({ panels }), req), { code: 'BAD_PROPOSAL' })
  }
})

test('识别任务按草稿格序读取全部描述，已有插图和对白不会发给模型', async () => {
  const chapter = {
    id: 'ch',
    template: 'free',
    story: '',
    panels: [
      { id: 'private-id', image: '/api/images/star-1', dialogue: 'private-对白', description: '阿点挥手。' },
      { id: 'private-b', image: null, dialogue: '', description: '阿点回家。' },
    ],
  } as Chapter
  const db = { query: async () => ({ rows: [] }) } as unknown as PoolClient
  const req = {
    kind: 'storyboard' as const,
    chapterId: 'ch',
    key: 'key',
    revision: 1,
    bind: true as const,
    discover: true,
    count: 2,
  }
  const first = await snapshot(db, chapter, req)
  assert.equal(first.story?.discover, true)
  assert.equal(first.story?.count, 2)
  assert.deepEqual(first.story?.bind, ['阿点挥手。', '阿点回家。'])
  assert.doesNotMatch(JSON.stringify(storyboardRequest(first.story!, 'local', 32768)), /private-|images/)
  assert.equal((await snapshot(db, chapter, req, true)).visual, first.visual)
  chapter.panels.reverse()
  assert.notEqual((await snapshot(db, chapter, req, true)).visual, first.visual)
})
