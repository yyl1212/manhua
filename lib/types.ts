export type Panel = { id: string; description: string; dialogue: string; image: string | null }
export type Chapter = {
  id: string
  title: string
  workId: string
  workTitle: string
  mode: 'single' | 'serial'
  topics: string[]
  template: 'explain' | 'daily' | 'drama' | 'free'
  number: number
  story: string
  panels: Panel[]
  revision: number
  publicationId: string | null
  updatedAt: string
}
