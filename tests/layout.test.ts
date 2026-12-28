import test from 'node:test'
import assert from 'node:assert/strict'
import { paginatePlan, comicPages, makeFrames, imageSizes, isFrame, layouts } from '../lib/layout'
import { ratios } from '../lib/ai/types'
import { validatePanels } from '../lib/comics'
import { applyStoryboard } from '../lib/split'

test('各版式可分页，零头、混合稿与旧稿保持阅读顺序', () => {
  for (const layout of layouts)
    for (let count = 1; count <= 48; count++) {
      const frames = makeFrames(layout, count)
      assert.equal(frames.length, count)
      const panels = frames.map((frame, i) => ({ frame, i }))
      const pages = comicPages(panels)
      assert.deepEqual(pages.flat(2), panels)
      const size = {
        strip: 1,
        grid: 4,
        duo: 2,
        cinema: 4,
        manga: 5,
        mangaAction: 4,
        mangaFull: 1,
        mangaSpread: 1,
      }[layout]
      assert.equal(pages.length, Math.ceil(count / size))
      for (const p of pages)
        assert.ok(p.flat().length <= size && p.every((row) => row.length >= 1 && row.length <= 2))
    }
  const shape = (frames: ReturnType<typeof makeFrames>) =>
    comicPages(frames.map((frame) => ({ frame }))).map((p) => p.map((r) => r.length))
  assert.deepEqual(shape(makeFrames('grid', 7)), [
    [2, 2],
    [2, 1],
  ])
  assert.deepEqual(shape(makeFrames('cinema', 4)), [[1, 2, 1]])
  assert.deepEqual(shape([...makeFrames('duo', 1), ...makeFrames('duo', 2)]), [[1], [2]])
  const pair = makeFrames('grid', 2).map((frame) => ({ frame }))
  assert.deepEqual(
    comicPages([{}, ...pair, {}, ...pair]).map((page) => page.flat().length),
    [1, 2, 1, 2],
  )
})

test('尺寸与 Draw Things 精确对应，重拆保留版式，拒绝非法字段', () => {
  for (const r of ratios) {
    const [w, h] = imageSizes[r]
    const [a, b] = r.split(':').map(Number)
    assert.equal(w * b, h * a)
  }
  const frame = makeFrames('grid', 1)[0]
  const panel = { id: 'a', description: 'a', dialogue: '', image: null, frame }
  assert.deepEqual(validatePanels([panel]), [panel])
  assert.deepEqual(applyStoryboard([panel], [{ description: 'b', dialogue: '' }])[0].frame, frame)
  for (const f of [
    null,
    [],
    {},
    { ...frame, ratio: '5:4' },
    { ...frame, layout: 'bad' },
    { ...frame, start: 1 },
    { ...frame, uri: 'extra' },
  ]) {
    assert.equal(isFrame(f), false)
    assert.throws(() => validatePanels([{ ...panel, frame: f }]), { status: 400 })
  }
})

test('采纳前调整首格位置和跳过提案后，不拆散同一页', () => {
  const plan = makeFrames('grid', 5).map((frame, index) => ({ frame, index }))
  const changes = [plan[2], plan[0], plan[4], plan[1]]
  const pages = comicPages(paginatePlan(changes, () => undefined))
  assert.deepEqual(
    pages.map((p) => p.map((row) => row.map((cell) => cell.index))),
    [
      [
        [2, 0],
        [4, 1],
      ],
    ],
  )
  const mixed = paginatePlan([plan[0], ...changes], (i) => (i === 0 ? plan[0].frame : undefined))
  assert.deepEqual(
    comicPages(mixed).map((p) => p.flat().length),
    [1, 4],
  )
})

test('只更新同版式第二格时，保留分页与其余三格', () => {
  const original = makeFrames('grid', 4)
  const items = original.map((frame, i) => ({
    frame: i === 1 ? { ...frame, start: true, ratio: '3:4' as const } : frame,
  }))
  const updated = paginatePlan(items, (i) => original[i])
  assert.equal(updated[1].frame.ratio, '3:4')
  assert.equal(updated[1].frame.start, false)
  assert.equal(comicPages(updated).length, 1)
})
