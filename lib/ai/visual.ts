import { createHash, randomInt } from 'node:crypto'
import type { PoolClient } from 'pg'
import { readImage } from '../images'
import type { Chapter, Panel } from '../types'
import { isManga } from '../layout'
import {
  AiFailure,
  type JobRequest,
  type JobSnapshot,
  type PanelSpec,
  type Profile,
  type Ratio,
  type StoryInput,
} from './types'
import { checkFormalImages } from './assets'
import { defaultStyle, loadSettings } from './settings'
import { readSpecs, storeSpecs } from './panels'
import { check, digest, stale } from './validate'
import { styleDirection, styleNotes, type ArtStyle } from './art-style'
import { modelDigestKey } from './models'
import { findSceneAnchor, isSceneCut, sceneSource } from './scene-anchor'

const roleText = ({ name, description }: Profile) => name + (description ? '，' + description : '')
const storyRole = ({ id, name, description }: Profile) => ({ id, name, description })

function mangaMedium(color: boolean) {
  return color
    ? 'Full color Japanese manga, clean ink contours and cel shading.'
    : 'Black and white Japanese manga, confident variable-weight ink lines, solid blacks and delicate screentones on white paper. Monochrome only.'
}

export function mangaDirection(color: boolean, spread: boolean) {
  return (
    mangaMedium(color) +
    ' One unframed scene, keep the focal point clear of the upper right corner.' +
    (spread ? ' Keep important faces away from the centre fold.' : '')
  )
}

// 主角的外观、定稿内容和画风相同，跨格、跨话、换配角也沿用相同的起始噪声种子。
export function characterSeed(actor: Profile, style: string, fingerprint?: string, artStyle?: ArtStyle) {
  const medium =
    artStyle && artStyle !== 'auto' ? JSON.stringify([artStyle, styleNotes(artStyle, style)]) : style
  return Number.parseInt(digest([actor.name, actor.description, medium, fingerprint]).slice(0, 8), 16)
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

function subjectGuide(actors: Profile[], mono: boolean, explicit: boolean) {
  const count =
    actors.length === 1
      ? 'One subject only. Show this character exactly once.'
      : 'Two separate subjects, one of each. Keep faces, hair, markings, clothing and limbs distinct. Each reference belongs only to its named subject. No duplicates, bystanders or background figures.'
  const palette = mono ? (explicit ? 'tonal values' : 'ink values') : 'color palette'
  return (
    count +
    ' Match each face, silhouette, body proportions, ' +
    palette +
    ', markings and outfit exactly. Keep the original hair length, hairstyle, headwear and accessories in the same place in every view. Change only pose, expression and camera angle for the action.'
  )
}

// readSpecs 与画格同序。只继承连续的已确认文字，换景首格属于新场景。
export function sceneHistory(panels: Panel[], specs: PanelSpec[], target: PanelSpec) {
  const start = panels.findIndex((p) => p.id === target.panelId)
  const prior: string[] = []
  for (let i = start - 1; i >= 0 && prior.length < 4; i--) {
    if (isSceneCut(panels[i + 1].description, specs[i + 1].continuity)) break
    const panel = panels[i]
    const spec = specs[i]
    if (
      spec.needsReview ||
      !panel.description.trim() ||
      spec.sceneRef !== target.sceneRef ||
      (!target.sceneRef && !spec.characterRefs.some((id) => target.characterRefs.includes(id)))
    )
      break
    // 每格最多 240 字，长动作也要给道具状态留出空间。按码点切分，避免截断代理对。
    const state = Array.from(spec.continuity.trim())
    const action = Array.from(panel.description.trim()).slice(0, Math.max(120, 239 - state.length))
    prior.push([action.join(''), state.slice(0, 239 - action.length).join('')].filter(Boolean).join('\n'))
  }
  return prior.reverse()
}

async function referenceFingerprints(db: PoolClient, references: string[]) {
  await checkFormalImages(db, references)
  const fingerprints: string[] = []
  for (const url of references) {
    const bytes = await readImage(url).catch(() => {
      throw new AiFailure('REFERENCE', '缺少参考图，请重新选择。', 422)
    })
    fingerprints.push(createHash('sha256').update(bytes).digest('hex'))
  }
  return fingerprints
}

// 生成与采纳共用同一个输入构造器。对白与普通换图不参与画面匹配。
export async function snapshot(
  db: PoolClient,
  ch: Chapter,
  req: JobRequest,
  reviewing = false,
): Promise<JobSnapshot> {
  const s = await loadSettings(db, ch)
  // 旧稿不加默认编号，保留原提示、种子、任务合并和候选校验。
  const mode = s.artStyle === 'auto' ? undefined : s.artStyle
  const live = mode === 'live'
  const notes = mode ? styleNotes(mode, s.style) : s.style
  if (req.kind === 'storyboard') {
    if (req.bind) {
      const story: StoryInput = {
        ...(mode ? { artStyle: mode } : {}),
        bind: ch.panels.map((panel) => panel.description),
        ...(!s.characters.length ? { discover: true } : {}),
        characters: s.characters.map(storyRole),
        count: ch.panels.length,
        template: ch.template,
        story: '',
        style: '',
        topics: [],
        previous: '',
        scenes: [],
      }
      // 只在本机比对原有画格与顺序，模型无需接触编号或素材。
      const recipe = 'bind-v1'
      return { story, recipe, visual: digest({ recipe, story, order: ch.panels.map((panel) => panel.id) }) }
    }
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
    const discover = req.discover && !s.characters.length
    let style = s.style
    if (mode)
      style = styleDirection(mode, s.style, !!req.frames?.every((f) => isManga(f.layout) && !f.manga?.color))
    else if (req.frames && isManga(req.frames[0].layout) && s.style === defaultStyle) {
      if (!req.frames.some((f) => f.manga?.color))
        style = '黑白日式漫画，墨线与网点，清晰构图，统一角色造型。'
      else if (discover) style = '日式漫画，按各格指定颜色作画，保持人物造型和原文配色。'
    }
    const story: StoryInput = {
      ...(mode ? { artStyle: mode } : {}),
      ...(discover ? { discover: true } : {}),
      frames: req.frames,
      lead: req.lead,
      story: excerpt,
      template: ch.template,
      topics: ch.topics,
      count: req.count!,
      previous: s.previous,
      style,
      characters: s.characters.map(storyRole),
      scenes: s.scenes.map(storyRole),
    }
    const recipe = 'story-v1'
    return { story, range, recipe, visual: digest({ story, range, fullStory: ch.story, recipe }) }
  }
  const targetPanel = req.kind === 'panel' ? ch.panels.find((p) => p.id === req.target) : undefined
  // 自动定稿优先采用角色首次出镜画格的画风。旧候选在复核时保留原配方。
  const portraitFrame =
    req.kind === 'character' && req.identity
      ? (ch.panels.find((_, i) => s.specs[i]?.characterRefs.includes(req.target!)) ?? ch.panels[0])?.frame
      : undefined
  const frame = targetPanel?.frame ?? portraitFrame
  const mono = mode === 'manga' || (isManga(frame?.layout) && !frame?.manga?.color)
  const base = mode
    ? [
        'One wordless scene. No captions, lettering, speech bubbles or split panels.',
        styleDirection(mode, s.style, mono),
      ]
    : [
        'A single wordless comic illustration. No captions, lettering, speech bubbles or split panels.',
        isManga(frame?.layout) && (mono || req.identity) && s.style === defaultStyle ? '' : s.style,
      ]
  let ratio: Ratio = '1:1'
  let original: string | null = null
  let instance: string | undefined
  let targetState: unknown
  const references: string[] = []
  let compact: JobSnapshot['compact']
  let castSheet = false
  let lead: Profile | undefined
  let sceneKey: string | undefined
  let sceneAnchor: Awaited<ReturnType<typeof findSceneAnchor>>
  let source: string | undefined
  let fingerprints: string[] | undefined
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
    if (!mode && isManga(portraitFrame?.layout)) base.push(mangaMedium(!mono))
    if (live)
      base.push(
        'Studio casting photograph. Portray a human as a fictional actor with natural skin and hair. Portray a fantasy creature as a physical puppet with tactile fabric or a practical model. Show only the specified subject.',
      )
    base.push(
      'One character only. Full body, ' + view + ', clear silhouette against a plain light background.',
      roleText(actor),
    )
    if (req.identity)
      base.push(
        'Single centered full-length character. Keep the specified hairstyle, accessories and distinctive markings clearly visible. ' +
          (req.view === 'side' ? 'Show a true side profile.' : 'Face towards the viewer.') +
          ' Head to feet fully visible. Neutral pose, plain white background. No props, duplicates or extra views.',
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
    if (mode && isManga(panel.frame?.layout)) {
      base.push(
        'One unframed scene, keep the focal point clear of the upper right corner.' +
          (panel.frame?.layout === 'mangaSpread' ? ' Keep important faces away from the centre fold.' : ''),
      )
    } else if (isManga(panel.frame?.layout)) {
      base.push(mangaDirection(!!panel.frame?.manga?.color, panel.frame?.layout === 'mangaSpread'))
    }
    const scene = s.scenes.find((p) => p.id === spec.sceneRef)
    const actors = spec.characterRefs.map((id) => s.characters.find((p) => p.id === id)!)
    for (const actor of actors) if (actor.image) references.push(actor.image)
    if (live && actors.length) {
      base.push(
        'Use the same fictional cast, physical materials, wardrobe and set. Follow the new camera angle, expressions and gestures.',
      )
      if (stable && !req.reference && actors.every((a) => a.image)) {
        fingerprints = await referenceFingerprints(db, references)
        sceneKey = digest({ mode, style: notes, mono, scene, cast: actors, fingerprints })
        source = sceneSource(panel, spec)
        sceneAnchor = await findSceneAnchor(db, ch, s.specs, spec, sceneKey)
      }
    }
    const { speakers, ...visualSpec } = spec
    targetState = { spec: visualSpec, scene, actors, description: panel.description }
    // 保留原视觉摘要，继续与手动任务去重。新版自动绘制的前格输入另行复核。
    if (req.autoDraw && actors.length && actors.every((a) => a.image)) {
      compact = {
        version: 2,
        ...(mode ? { artStyle: mode } : {}),
        prior: sceneHistory(ch.panels, s.specs, spec),
        checkCast: req.autoDraw.checkCast,
        actors: actors.map(({ name, description }) => ({ name, description })),
        action: panel.description,
        shot: spec.shot,
        continuity: spec.continuity,
        scene: scene ? roleText(scene) : '',
        style: mode ? notes : base[1],
        manga: isManga(frame?.layout),
        mono,
        spread: frame?.layout === 'mangaSpread',
      }
    }
    castSheet = !!req.identity && actors.length === 2 && actors.every((actor) => !!actor.image)
    if (castSheet)
      base.push(
        'Use exactly the two separate characters in the reference. Keep their individual features and ' +
          (mono ? (mode ? 'tonal values.' : 'ink values.') : 'colors.'),
      )
    let refIndex = 0
    for (const [i, actor] of actors.entries()) {
      if (sceneAnchor) {
        base.push((i ? 'Subject B' : 'Subject A') + ' — ' + roleText(actor))
        continue
      }
      if (castSheet) {
        base.push((i ? 'Right' : 'Left') + ' — ' + roleText(actor))
        continue
      }
      const binding = req.identity ? 'Subject ' + (i === 0 ? 'A' : 'B') + ' — ' : ''
      base.push(
        binding + (actor.image ? 'Reference ' + ++refIndex + ' — ' : 'Character — ') + roleText(actor),
      )
    }
    if (actors.length && stable !== undefined) {
      lead = actors[0]
      if (!castSheet)
        base.push(req.identity || mode ? subjectGuide(actors, mono, !!mode) : identityGuide(actors))
    }
    if (scene) base.push('场景：' + roleText(scene))
    if (castSheet) base.push('本格动作：' + panel.description)
    if (spec.shot) base.push('镜头：' + (castSheet ? spec.shot.replaceAll('排气泡', '') : spec.shot))
    if (!castSheet) base.push('本格动作：' + panel.description)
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
  fingerprints ??= await referenceFingerprints(db, references)
  if (sceneAnchor)
    base.push(
      'Next shot in the same location. Preserve the actors, wardrobe, set and lighting from the reference. Follow this shot’s new expressions and action.',
    )
  const prompt = base.filter(Boolean).join('\n')
  check(prompt.length <= 6000, '请精简角色、镜头与场景描述')
  const modelConfig = modelDigestKey(s.imageModel)
  const recipe = modelConfig
    ? 'draw-things-26.1128.0-' + modelConfig.model + '-v2'
    : 'draw-things-26.1128.0-klein4b-q6p-4steps-cfg1-v1'
  const image = {
    prompt,
    ratio,
    references,
    fingerprints,
    ...(modelConfig ? { modelConfig } : {}),
    ...(sceneKey ? { sceneKey, sceneSource: source } : {}),
    ...(sceneAnchor ? { sceneAnchor } : {}),
    ...(castSheet ? { castSheet: true as const } : {}),
  }
  const visual = digest({ recipe, instance, targetState, image, stable, ...(mode ? { artStyle: mode } : {}) })
  const seed =
    stable && lead && !(req.variant && req.variant > 1)
      ? characterSeed(lead, s.style, lead.image ? fingerprints[0] : undefined, mode)
      : randomInt(0x100000000)
  return {
    ...(compact ? { compact } : {}),
    ...(req.identity ? { identity: true } : {}),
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
