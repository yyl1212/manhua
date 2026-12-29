import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeBibleIntoSettings } from '../lib/ai/bible-merge'
import type { AiSettings } from '../lib/ai/types'

test('mergeBibleIntoSettings 按编号合并/覆盖角色服装，去重追加道具说明并遵守上限', () => {
  const base: AiSettings = {
    style: '真人电影质感。',
    characters: [
      { id: 'c1', name: '小岚', description: '旧描述', image: '/api/images/star-1' },
    ],
    scenes: [{ id: 's1', name: '教室', description: '晨光', image: null }],
    previous: '',
    specs: [],
    library: [],
  }

  const next = mergeBibleIntoSettings(base, {
    characters: [
      { id: 'c1', name: '小岚', description: '冬装大衣', image: '/api/images/star-2' },
      { id: 'c2', name: '阿明', description: '蓝色外套', image: null },
    ],
    scenes: [{ id: 's2', name: '和室', description: '暖光', image: null }],
    propNotes: '白瓷茶杯（两只）',
  })

  assert.equal(next.characters.length, 2)
  assert.equal(next.characters[0].description, '冬装大衣')
  assert.equal(next.characters[0].image, '/api/images/star-2')
  assert.equal(next.scenes.length, 2)
  assert.match(next.style, /常驻道具：白瓷茶杯（两只）/)

  // 重复导入同一道具说明不会重复追加
  const again = mergeBibleIntoSettings(next, {
    characters: [],
    scenes: [],
    propNotes: '白瓷茶杯（两只）',
  })
  assert.equal(again.style, next.style)

  // 超过 12 位角色上限时保持最多 12 位
  const many = Array.from({ length: 15 }, (_, i) => ({
    id: `m-${i}`,
    name: `角色${i}`,
    description: '',
    image: null,
  }))
  const capped = mergeBibleIntoSettings({ ...base, characters: [] }, {
    characters: many,
    scenes: [],
    propNotes: '',
  })
  assert.equal(capped.characters.length, 12)
})
