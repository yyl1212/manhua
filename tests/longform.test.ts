import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEpisodeRecap, buildSeriesRecap } from '../lib/ai/recap'
import { chunkStory } from '../lib/ai/story-chunks'

test('chunkStory 在段落和句末安全切分长故事且不丢失内容', () => {
  assert.deepEqual(chunkStory('   \n  '), [])

  const short = '今天下雨了。\n他们撑起同一把伞。'
  const one = chunkStory(short, 1500)
  assert.equal(one.length, 1)
  assert.equal(one[0].text, short)
  assert.equal(short.slice(one[0].start, one[0].end), one[0].text)

  const paraA = '第一段。'.repeat(100)
  const paraB = '第二段发生转折。'.repeat(80)
  const paraC = '第三段揭晓真相。'.repeat(80)
  const full = `${paraA}\n${paraB}\n${paraC}`
  const chunks = chunkStory(full, 600)
  assert.ok(chunks.length >= 3)
  for (const ch of chunks) {
    assert.ok(ch.text.length <= 600)
    assert.equal(full.slice(ch.start, ch.end), ch.text)
  }
  assert.ok(chunks.at(-1)!.text.endsWith('真相。'))

  // CRLF 统一按 LF 计算偏移
  const crlf = '第一句。\r\n第二句。'
  const normChunks = chunkStory(crlf, 1500)
  assert.equal(normChunks[0].text, '第一句。\n第二句。')
})

test('buildEpisodeRecap 与 buildSeriesRecap 提取角色、场景、道具状态并严守 2000 字预算', () => {
  const mk = (number: number, title: string, continuity: string, desc: string, dialogue: string) => ({
    chapter: {
      id: `ch-${number}`,
      number,
      title,
      story: desc,
      panels: [
        { id: 'p1', description: desc, dialogue, image: null },
        { id: 'p2', description: desc, dialogue: '', image: null },
      ],
    },
    settings: {
      characters: [{ id: 'c1', name: '小岚', description: '短发', image: null }],
      scenes: [{ id: 's1', name: '和室', description: '午后', image: null }],
      specs: [
        {
          panelId: 'p1',
          shot: '中景',
          continuity,
          ratio: '1:1' as const,
          characterRefs: ['c1'],
          sceneRef: 's1',
          needsReview: false,
        },
        {
          panelId: 'p2',
          shot: '近景',
          continuity,
          ratio: '1:1' as const,
          characterRefs: ['c1'],
          sceneRef: 's1',
          needsReview: false,
        },
      ],
    },
  })

  const recap = buildSeriesRecap([
    mk(1, '相遇', '白瓷茶杯两只', '两人在和室对坐。', '别先笑！'),
    mk(2, '打赌', '小岚外套沾水，茶杯仍在桌上', '小岚捂嘴忍笑。', '我才没笑。'),
  ])

  assert.match(recap, /第 1 话《相遇》/)
  assert.match(recap, /第 2 话《打赌》/)
  assert.match(recap, /角色：小岚/)
  assert.match(recap, /场景：和室/)
  assert.match(recap, /白瓷茶杯两只/)
  assert.match(recap, /尾句：「我才没笑。」/)
  // 同一话重复的 continuity 应去重
  assert.equal((recap.match(/白瓷茶杯两只/g) ?? []).length, 1)

  const huge = Array.from({ length: 10 }, (_, i) =>
    mk(i + 1, `第${i + 1}话`, '道具'.repeat(200), '剧情'.repeat(200), '台词'.repeat(100)),
  )
  const bounded = buildSeriesRecap(huge, 2000)
  assert.ok(Array.from(bounded).length <= 2000)
  assert.match(bounded, /第 10 话/)
})
