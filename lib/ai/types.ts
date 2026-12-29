import type { ArtStyle } from './art-style'
import type { ImageModelConfig, ImageModelId } from './models'
import type { PanelFrame } from '../layout'
import type { Chapter } from '../types'

export class AiFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

export const ratios = ['1:1', '4:3', '3:4', '3:2', '2:1'] as const
export type Ratio = (typeof ratios)[number]
export type Profile = { id: string; name: string; description: string; image: string | null }
export type World = {
  artStyle?: ArtStyle
  imageModel?: ImageModelConfig
  style: string
  characters: Profile[]
  scenes: Profile[]
}
export type PanelSpec = {
  panelId: string
  shot: string
  continuity: string
  ratio: Ratio
  characterRefs: string[]
  sceneRef: string | null
  needsReview: boolean
  speakers?: (string | null)[]
}
export type AiSettings = World & {
  previous: string
  specs: PanelSpec[]
  library: (World & { chapterTitle: string; number: number; version: string })[]
}
export type AiUpdate = { chapter: Chapter; settings: AiSettings }
export type StoryInput = {
  artStyle?: ArtStyle
  bind?: string[]
  discover?: boolean
  frames?: PanelFrame[]
  lead?: string
  story: string
  template: Chapter['template']
  topics: string[]
  count: number
  previous: string
  style: string
  characters: Omit<Profile, 'image'>[]
  scenes: Omit<Profile, 'image'>[]
}
export type ProposalPanel = Omit<PanelSpec, 'panelId' | 'needsReview' | 'speakers'> & {
  frame?: PanelFrame
  action: string
  dialogue: { speakerRef: string | null; text: string }[]
}
export type Proposal = { schemaVersion: 1; panels: ProposalPanel[]; discovered?: Profile[] }
export type ImageInput = {
  modelConfig?: ImageModelConfig
  sceneKey?: string
  sceneSource?: string
  sceneAnchor?: { url: string; fingerprint: string }
  castSheet?: true
  prompt: string
  ratio: Ratio
  seed: number
  references: string[]
  fingerprints?: string[]
}
export type AiStatus = {
  enabled: boolean
  online: boolean
  storyboard: string | null
  image: string | null
  models?: Partial<Record<ImageModelId, string | null>>
}
export type JobKind = 'storyboard' | 'character' | 'panel'
export type JobState = 'queued' | 'running' | 'ready' | 'canceling' | 'canceled' | 'failed' | 'interrupted'
export const portraitViews = { angle: '斜侧面', front: '正面', side: '侧面' } as const
export type PortraitView = keyof typeof portraitViews
export type CompactInput = {
  artStyle?: ArtStyle
  version: 1 | 2
  prior?: string[]
  checkCast: boolean
  actors: Pick<Profile, 'name' | 'description'>[]
  action: string
  shot: string
  continuity: string
  style: string
  scene: string
  manga: boolean
  mono: boolean
  spread: boolean
}
export type CastIssue =
  'duplicate' | 'missing' | 'mixed' | 'deformed' | 'appearance' | 'expression' | 'action' | 'props'
export type RenderInfo = {
  prompt: string
  source: 'model' | 'local'
  castCheck?: 'ok' | 'replaced' | 'flagged' | 'skipped'
  castIssue?: CastIssue
}
export type JobRequest = {
  // 仅供队列内部使用，手动请求不接受此字段。
  autoDraw?: { checkCast: boolean }
  bind?: true
  discover?: boolean
  identity?: boolean
  key: string
  chapterId: string
  revision: number
  kind: JobKind
  target?: string
  count?: number
  frames?: PanelFrame[]
  lead?: string
  range?: number[]
  view?: PortraitView
  stable?: boolean
  variant?: number
  instruction?: string
  reference?: string | null
}
export type AiJob = {
  modelId?: ImageModelId
  castIssue?: CastIssue
  compact?: boolean
  sceneReference?: boolean
  castCheck?: RenderInfo['castCheck']
  id: string
  chapterId: string
  kind: JobKind
  target: string
  status: JobState
  createdAt: string
  error: string | null
  resultId: string | null
  proposal: Proposal | null
  applied: boolean
  canRestore: boolean
  seed: number | null
}
export type JobSnapshot = {
  compact?: CompactInput
  rendered?: RenderInfo
  identity?: boolean
  range?: number[]
  story?: StoryInput
  image?: ImageInput
  instance?: string
  original?: string | null
  view?: PortraitView
  stable?: boolean
  variant?: number
  instruction?: string
  reference?: string | null
  recipe: string
  visual: string
}
export type PlanRow = {
  panelId: string | null
  proposalIndex: number | null
  ratio?: Ratio
  shot?: string
  continuity?: string
  description?: string
  dialogue?: string
}
export type ApplyRequest = {
  key: string
  revision: number
  rows?: PlanRow[]
  remove?: string[]
  confirmImage?: string | null
  restore?: boolean
}
