import { notFound } from 'next/navigation'
import { requireAdmin } from '@/lib/auth-http'
import { getChapter } from '@/lib/comics'
import { getSettings } from '@/lib/ai/settings'
import RefineCanvas from '@/components/refine/RefineCanvas'

export default async function EpisodeRefinePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ panel?: string }>
}) {
  await requireAdmin()
  const { id } = await params
  const { panel } = await searchParams
  const chapter = await getChapter(id)
  if (!chapter) notFound()
  const settings = await getSettings(id)
  const panelIndex = panel ? Math.max(0, chapter.panels.findIndex((p) => p.id === panel)) : 0
  return (
    <RefineCanvas
      initialChapter={chapter}
      initialSettings={settings}
      initialIndex={panelIndex}
    />
  )
}
