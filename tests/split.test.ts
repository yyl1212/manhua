import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitStory, applyStoryboard } from '../lib/split'

test('按句末和换行切分，保留同一句对白内的问号和后半句', () => {
  assert.deepEqual(
    splitStory('  门廊下起了雨。小满问：“咦？你还没走呀！”\n\n阿点：\u300c天黑了。\u300d\r\n灯亮了  '),
    [
      { description: '门廊下起了雨。', dialogue: '' },
      { description: '小满问', dialogue: '咦？你还没走呀！' },
      { description: '阿点', dialogue: '天黑了。' },
      { description: '灯亮了', dialogue: '' },
    ],
  )
})

test('空白不产生分镜，数字小数点不会断句，未成对引号保留原文', () => {
  assert.deepEqual(splitStory(' \n  '), [])
  assert.deepEqual(splitStory('一块饼是 3.5 元。\n“真的？！\n她点头。'), [
    { description: '一块饼是 3.5 元。', dialogue: '' },
    { description: '“真的？！', dialogue: '' },
    { description: '她点头。', dialogue: '' },
  ])
})

test('遇到超过服务端限制的超长文本或密集短句，保留内容与顺序', () => {
  for (const story of [
    '🌕'.repeat(5000),
    '甲。乙？丙！'.repeat(1000),
    '阿点：“' + '好'.repeat(260) + '”',
  ]) {
    const parts = splitStory(story)
    assert.ok(parts.length <= 48)
    assert.ok(parts.every((p) => p.description.length <= 1000 && p.dialogue.length <= 256))
    assert.ok(parts.every((p) => p.description.isWellFormed()))
    assert.equal(
      parts
        .map((p) => p.description)
        .join('')
        .replaceAll('\n', ''),
      story,
    )
  }
})

test('重新拆分只更新文字，保留每格 ID、插画与多出的已配图画格', () => {
  const panels = [
    { id: 'p1', description: '旧画面', dialogue: '旧台词', image: '/a' },
    { id: 'p2', description: '舍弃空画格', dialogue: '', image: null },
    { id: 'p3', description: '开门', dialogue: '你好', image: '/b' },
  ]
  const result = applyStoryboard(panels, [{ description: '新画面', dialogue: '' }])
  assert.deepEqual(result, [{ id: 'p1', description: '新画面', dialogue: '', image: '/a' }, panels[2]])
  assert.equal(panels[0].description, '旧画面')
})
