import { createHash, randomInt } from 'node:crypto'
import type { PoolClient } from 'pg'
import { readImage } from '../images'
import type { Chapter } from '../types'
import {
  AiFailure,
  type JobRequest,
  type JobSnapshot,
  type Profile,
  type Ratio,
  type StoryInput,
} from './types'
import { checkFormalImages } from './assets'
import { loadSettings } from './settings'
import { readSpecs, storeSpecs } from './panels'
import { check, digest, stale } from './validate'

const roleText = ({ name, description }: Profile) => name + (description ? '，' + description : '')
const storyRole = ({ id, name, description }: Profile) => ({ id, name, description })

// 生成与采纳共用同一个输入构造器。顺序、对白与普通换图不参与画面匹配。
export async function snapshot(
  db: PoolClient,
  ch: Chapter,
  req: JobRequest,
  reviewing = false,
): Promise<JobSnapshot> {
  const s = await loadSettings(db, ch)
  if (req.kind === 'storyboard') {
    if (!ch.story.trim() && reviewing) stale()
    check(ch.story.trim(), '请填写故事并保存')
    const normalized = ch.story.replace(/\r\n?/g, '\n')
    const range = req.range
    if (range && range[1] > normalized.length && reviewing) stale()
    const excerpt = range ? normalized.slice(range[0], range[1]) : ch.story
    check(
      excerpt.isWellFormed() && excerpt.trim() && (!range || range[1] <= normalized.length),
      '请重新选择故事片段',
    )
    const story: StoryInput = {
      story: excerpt,
      template: ch.template,
      topics: ch.topics,
      count: req.count!,
      previous: s.previous,
      style: s.style,
      characters: s.characters.map(storyRole),
      scenes: s.scenes.map(storyRole),
    }
    const recipe = 'story-v1'
    return { story, range, recipe, visual: digest({ story, range, fullStory: ch.story, recipe }) }
  }
  const base = [
    'A single wordless comic illustration. No captions, lettering, speech bubbles or split panels.',
    s.style,
  ]
  let ratio: Ratio = '1:1'
  let original: string | null = null
  let instance: string | undefined
  let targetState: unknown
  const references: string[] = []
  if (req.kind === 'character') {
    const actor = s.characters.find((c) => c.id === req.target)
    if (!actor) stale()
    original = actor.image
    base.push(
      'One character only. Full body, three-quarter view, clear silhouette against a plain light background.',
      roleText(actor),
    )
    targetState = storyRole(actor)
  } else {
    const panel = ch.panels.find((p) => p.id === req.target)
    if (!panel) stale()
    const specs = await readSpecs(db, ch)
    const row = specs.find((r) => r.spec.panelId === panel.id)!
    const spec = row.spec
    if (spec.needsReview) {
      if (reviewing) stale()
      throw new AiFailure('REVIEW', '画面描述已改变，请在本格设置中确认角色和镜头。', 409)
    }
    check(panel.description.trim(), '请填写本格画面描述')
    if (!reviewing) await storeSpecs(db, ch.id, specs)
    instance = row.instance
    ratio = spec.ratio
    original = panel.image
    const scene = s.scenes.find((p) => p.id === spec.sceneRef)
    const actors = spec.characterRefs.map((id) => s.characters.find((p) => p.id === id)!)
    const { speakers, ...visualSpec } = spec
    targetState = { spec: visualSpec, scene, actors, description: panel.description }
    for (const actor of actors) {
      if (actor.image) references.push(actor.image)
      base.push((actor.image ? 'Reference ' + references.length + ' — ' : 'Character — ') + roleText(actor))
    }
    if (scene) base.push('场景：' + roleText(scene))
    if (spec.shot) base.push('镜头：' + spec.shot)
    base.push('本格动作：' + panel.description)
    if (spec.continuity) base.push('连续性：' + spec.continuity)
  }
  if (req.reference && !references.includes(req.reference)) {
    references.push(req.reference)
    base.push('Reference ' + references.length + ' — additional visual reference.')
  }
  check(references.length <= 2, '最多使用两张参考图，请减少角色参考或附加图片')
  if (req.instruction) base.push(req.instruction)
  const prompt = base.filter(Boolean).join('\n')
  check(prompt.length <= 6000, '请精简角色、镜头与场景描述')
  await checkFormalImages(db, references)
  const fingerprints: string[] = []
  for (const url of references) {
    const bytes = await readImage(url).catch(() => {
      throw new AiFailure('REFERENCE', '缺少参考图，请重新选择。', 422)
    })
    fingerprints.push(createHash('sha256').update(bytes).digest('hex'))
  }
  const recipe = 'draw-things-26.1128.0-klein4b-q6p-4steps-cfg1-v1'
  const image = { prompt, ratio, references, fingerprints }
  const visual = digest({ recipe, instance, targetState, image })
  return {
    recipe,
    instance,
    visual,
    original,
    reference: req.reference,
    instruction: req.instruction,
    image: { ...image, seed: randomInt(0x100000000) },
  }
}
