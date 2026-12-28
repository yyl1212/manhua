import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PanelSpec, StoryInput } from '../lib/ai/types'
import { storyboardRequest } from '../lib/ai/providers/storyboard'
import { sceneHistory } from '../lib/ai/visual'

function sequence() {
  const panels = Array.from({ length: 7 }, (_, i) => ({
    id: 'private-panel-' + i,
    description: '动作' + i,
    dialogue: 'private-dialogue',
    image: '/api/images/private-image',
  }))
  const specs: PanelSpec[] = panels.map(({ id }, i) => ({
    panelId: id,
    shot: 'private-shot',
    ratio: '4:3',
    characterRefs: ['private-a'],
    sceneRef: null,
    continuity: '状态' + i,
    needsReview: false,
  }))
  return { panels, specs, prior: () => sceneHistory(panels, specs, specs[5]) }
}

test('只取当前格之前最近四格的动作和连续性，按阅读顺序排列，长动作仍为道具状态留出空间', () => {
  const { panels, specs, prior } = sequence()
  assert.deepEqual(
    prior(),
    [1, 2, 3, 4].map((i) => '动作' + i + '\n状态' + i),
  )
  panels[4].description = '🎨'.repeat(300)
  specs[4].continuity = '阿亮接到两只杯子'
  const last = prior().at(-1)!
  assert.ok(Array.from(last).length <= 240 && last.isWellFormed())
  assert.match(last, /阿亮接到两只杯子/)
})

test('遇到待确认、空白描述、不同场景或无场景的无关角色即截断，不跨格寻找旧状态', () => {
  const { panels, specs, prior } = sequence()
  const recent = ['动作4\n状态4']
  specs[3].needsReview = true
  assert.deepEqual(prior(), recent)
  specs[3].needsReview = false
  panels[3].description = '  '
  assert.deepEqual(prior(), recent)
  panels[3].description = '交出两只杯子'
  specs[3].characterRefs = ['private-b']
  assert.deepEqual(prior(), recent)
  specs[3].sceneRef = '厨房'
  assert.deepEqual(prior(), recent)
  specs[4].sceneRef = '厨房'
  assert.deepEqual(prior(), [])
  specs[5].sceneRef = '厨房'
  assert.deepEqual(prior(), ['交出两只杯子\n状态3', ...recent])
  specs[3].sceneRef = '书房'
  assert.deepEqual(prior(), recent)
})

test('无场景表时识别分镜的换景标记，新场景的首格只影响后续画格', () => {
  const { specs, prior } = sequence()
  specs[4].continuity = '换景至厨房，两只杯子留在客厅'
  assert.deepEqual(prior(), ['动作4\n换景至厨房，两只杯子留在客厅'])
  specs[5].continuity = '换景至客厅'
  assert.deepEqual(prior(), [])
})

test('新分镜强调表情时点、道具数量与转移，补绑旧稿只识别出场角色', () => {
  const story: StoryInput = {
    template: 'daily',
    story: '小枫忍住笑。',
    count: 1,
    characters: [],
    scenes: [],
    previous: '',
    style: '',
    topics: [],
  }
  const request = (input: StoryInput) => storyboardRequest(input, 'local', 8192).messages[0].content
  const instructions = request(story)
  for (const word of ['表情', '提前', '道具', '数量不变', '转移', '换景至'])
    assert.ok(instructions.includes(word), word)
  assert.doesNotMatch(request({ ...story, bind: ['小枫忍住笑'] }), /换景至/)
})

test('作者在画面或连续性开头手动换景，当前格和下一格都不会继承旧道具', () => {
  const { panels, specs, prior } = sequence()
  panels[3].description = '食堂里，小甲捧两杯茶'
  panels[4].description = '  换景至操场，小甲拍皮球'
  assert.deepEqual(sceneHistory(panels, specs, specs[4]), [])
  assert.deepEqual(prior(), ['换景至操场，小甲拍皮球\n状态4'])
  specs[5].continuity = '换景：教室'
  assert.deepEqual(prior(), [])
})
