import test from 'node:test'
import assert from 'node:assert/strict'
import { comicPages, makeFrames, isFrame, isManga, validPlan, resizePlan, paginatePlan } from '../lib/layout'
import { mangaOptions } from '../lib/manga'
import { storyboardRequest } from '../lib/ai/providers/storyboard'

test('日漫预定页型、分格顺序和跨页几何标记', () => {
  const frames = [...makeFrames('mangaAction', 4), ...makeFrames('manga', 5), ...makeFrames('mangaSpread', 1)]
  assert.ok(validPlan(frames))
  assert.ok(frames.every((f) => isFrame(f) && isManga(f.layout)))
  const pages = comicPages(frames.map((frame, index) => ({ frame, index })))
  assert.deepEqual(
    pages.map((p) => p.map((row) => row.map((r) => r.index))),
    [[[0], [1, 2], [3]], [[4, 5], [6], [7, 8]], [[9]]],
  )
  assert.ok(!validPlan([...makeFrames('grid', 1), ...makeFrames('grid', 1)]))
  assert.ok(!validPlan([frames[0], ...makeFrames('grid', 2)]))
  const input = {
    story: '雨来了。',
    style: '墨线',
    count: 10,
    template: 'free' as const,
    previous: '',
    topics: [],
    characters: [],
    scenes: [],
    frames,
  }
  const messages = storyboardRequest(input, 'local', 32768).messages
  const plan = JSON.parse(messages[1].content).plan
  assert.equal(plan[1].position, '右')
  assert.equal(plan[2].position, '左')
  assert.equal(plan[3].turn, true)
  assert.equal(plan[4].page, 2)
  assert.match(messages[0].content, /从右向左/)
})
test('合成参数只接受明确的范围与字面量，旧版画格拒绝日漫参数', () => {
  const frame = makeFrames('manga', 1)[0]
  assert.equal(mangaOptions().vertical, true)
  assert.ok(isFrame({ ...frame, manga: { vertical: false, split: 39, slant: -15, sfx: '咚！' } }))
  for (const manga of [
    null,
    false,
    [],
    { x: NaN },
    { split: 71 },
    { vertical: 'no' },
    { sfx: 'a'.repeat(9) },
    { effect: 'other' },
    { src: 'file' },
  ])
    assert.ok(!isFrame({ ...frame, manga }))
  assert.ok(!isFrame({ ...makeFrames('strip', 1)[0], manga: {} }))
})

test('修改页数和重新采纳时保留已有的气泡、斜切和已定画幅', () => {
  const frames = [...makeFrames('mangaFull', 1), ...makeFrames('mangaAction', 4)]
  frames[1].ratio = '4:3'
  frames[2].manga = { x: 64, vertical: true, slant: -5 }
  const extended = resizePlan(frames, 9)
  assert.ok(validPlan(extended))
  assert.deepEqual(resizePlan(extended, 5), frames)
  const panels = frames.map((frame) => ({ frame: { ...frame, manga: { vertical: false } } }))
  const updated = paginatePlan(panels, (i) => frames[i])
  assert.deepEqual(updated[2].frame.manga, { x: 64, vertical: false, slant: -5 })
  assert.equal(updated[1].frame.ratio, '4:3')
})

test('重新分镜允许半页后换页，采纳日漫新模板时保留已有图层', () => {
  const frames = [...makeFrames('mangaAction', 5), ...makeFrames('manga', 5)]
  assert.ok(validPlan(frames))
  assert.ok(!validPlan([...makeFrames('mangaAction', 1), { ...frames[5], start: false }]))
  assert.ok(!validPlan([...makeFrames('mangaAction', 4), { ...frames[4], start: false }]))
  const partial = [...makeFrames('manga', 2), ...makeFrames('manga', 5)]
  const additions = paginatePlan(
    partial.map((frame) => ({ frame })),
    () => undefined,
  )
  assert.deepEqual(
    comicPages(additions).map((page) => page.flat().length),
    [2, 5],
  )
  const original = { ...frames[5], manga: { x: 20, sfx: '沙沙', color: true, vertical: true } }
  const [changed] = paginatePlan([{ frame: { ...frames[0], manga: { color: false } } }], () => original)
  assert.deepEqual(changed.frame.manga, { x: 20, sfx: '沙沙', vertical: true, color: false })
  assert.equal(changed.frame.layout, 'mangaAction')
})
