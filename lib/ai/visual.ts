import { createHash, randomInt } from 'node:crypto'
import type { PoolClient } from 'pg'
import { readImage } from '../images'
import type { Chapter } from '../types'
import { isManga } from '../layout'
import {
  AiFailure,
  type JobRequest,
  type JobSnapshot,
  type Profile,
  type Ratio,
  type StoryInput,
} from './types'
import { checkFormalImages } from './assets'
import { defaultStyle, loadSettings } from './settings'
import { readSpecs, storeSpecs } from './panels'
import { check, digest, stale } from './validate'

const roleText = ({ name, description }: Profile) => name + (description ? '，' + description : '')
const storyRole = ({ id, name, description }: Profile) => ({ id, name, description })

export function mangaDirection(color: boolean, spread: boolean) {
  const medium = color
    ? 'Full color Japanese manga, clean ink contours and cel shading.'
    : 'Black and white Japanese manga, confident variable-weight ink lines, solid blacks and delicate screentones on white paper. Monochrome only.'
  return (
    medium +
    ' One unframed scene, keep the focal point clear of the upper right corner.' +
    (spread ? ' Keep important faces away from the centre fold.' : '')
  )
}

// 主角的外观、定稿内容和画风相同，跨格、跨话、换配角也沿用相同的起始噪声种子。
export function characterSeed(actor: Profile, style: string, fingerprint?: string) {
  return Number.parseInt(digest([actor.name, actor.description, style, fingerprint]).slice(0, 8), 16)
}

export function identityGuide(actors: Profile[]) {
  const cast =
    actors.length === 1
      ? 'Draw this character exactly once.'
      : 'Draw each of these two characters once, with distinct features.'
  const lock = actors.some((a) => a.image)
    ? 'Match the character reference exactly: same face, silhouette, proportions, colors, markings and clothing. Change pose and expression to show the new action.'
    : 'Keep the specified face, silhouette, proportions, colors and clothing consistent.'
  return cast + ' ' + lock
}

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
    if (req.lead && !s.characters.some((c) => c.id === req.lead)) {
      if (reviewing) stale()
      throw new AiFailure('INVALID_INPUT', '请选择当前设定中的主角')
    }
    const story: StoryInput = {
      frames: req.frames,
      lead: req.lead,
      story: excerpt,
      template: ch.template,
      topics: ch.topics,
      count: req.count!,
      previous: s.previous,
      style:
        req.frames &&
        isManga(req.frames[0].layout) &&
        !req.frames.some((f) => f.manga?.color) &&
        s.style === defaultStyle
          ? '黑白日式漫画，墨线与网点，清晰构图，统一角色造型。'
          : s.style,
      characters: s.characters.map(storyRole),
      scenes: s.scenes.map(storyRole),
    }
    const recipe = 'story-v1'
    return { story, range, recipe, visual: digest({ story, range, fullStory: ch.story, recipe }) }
  }
  const targetPanel = req.kind === 'panel' ? ch.panels.find((p) => p.id === req.target) : undefined
  const mono = isManga(targetPanel?.frame?.layout) && !targetPanel?.frame?.manga?.color
  const base = [
    'A single wordless comic illustration. No captions, lettering, speech bubbles or split panels.',
    mono && s.style === defaultStyle ? '' : s.style,
  ]
  let ratio: Ratio = '1:1'
  let original: string | null = null
  let instance: string | undefined
  let targetState: unknown
  const references: string[] = []
  let lead: Profile | undefined
  // 旧任务没有 stable，复核时仍按原配方还原。
  const stable = req.kind === 'panel' && !reviewing ? (req.stable ?? true) : req.stable
  if (req.kind === 'character') {
    const actor = s.characters.find((c) => c.id === req.target)
    if (!actor) stale()
    original = actor.image
    const view = {
      angle: 'three-quarter view',
      front: 'front view facing the camera',
      side: 'side profile facing right',
    }[req.view ?? 'angle']
    base.push(
      'One character only. Full body, ' + view + ', clear silhouette against a plain light background.',
      roleText(actor),
    )
    targetState = storyRole(actor)
  } else {
    const panel = targetPanel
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
    if (isManga(panel.frame?.layout)) {
      base.push(mangaDirection(!!panel.frame?.manga?.color, panel.frame?.layout === 'mangaSpread'))
    }
    const scene = s.scenes.find((p) => p.id === spec.sceneRef)
    const actors = spec.characterRefs.map((id) => s.characters.find((p) => p.id === id)!)
    const { speakers, ...visualSpec } = spec
    targetState = { spec: visualSpec, scene, actors, description: panel.description }
    for (const actor of actors) {
      if (actor.image) references.push(actor.image)
      base.push((actor.image ? 'Reference ' + references.length + ' — ' : 'Character — ') + roleText(actor))
    }
    if (actors.length && stable !== undefined) {
      lead = actors[0]
      base.push(identityGuide(actors))
    }
    if (scene) base.push('场景：' + roleText(scene))
    if (spec.shot) base.push('镜头：' + spec.shot)
    base.push('本格动作：' + panel.description)
    if (spec.continuity) base.push('连续性：' + spec.continuity)
  }
  if (req.reference && !references.includes(req.reference)) {
    references.push(req.reference)
    base.push(
      'Reference ' +
        references.length +
        (lead
          ? ' — use only for pose and composition. Keep the original character design.'
          : ' — additional visual reference.'),
    )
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
  const visual = digest({ recipe, instance, targetState, image, stable })
  const seed =
    stable && lead
      ? characterSeed(lead, s.style, lead.image ? fingerprints[0] : undefined)
      : randomInt(0x100000000)
  return {
    recipe,
    instance,
    stable,
    visual,
    original,
    view: req.view,
    reference: req.reference,
    instruction: req.instruction,
    image: { ...image, seed },
  }
}
