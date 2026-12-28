import type { AiUpdate, JobKind } from './types'

export type AutoRun = {
  id: string
  chapterId: string
  status: 'running' | 'ready' | 'canceled' | 'failed'
  phase: JobKind
  total: number
  done: number
  position: number
  revision: number
  error: string | null
}

export type AutoState = { run: AutoRun | null; update?: AiUpdate }
