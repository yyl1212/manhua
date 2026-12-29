import { notFound } from 'next/navigation'
import { requireAdmin } from '@/lib/auth-http'
import { getChapter } from '@/lib/comics'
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
  const panelIndex = panel ? Math.max(0, chapter.panels.findIndex((p) => p.id === panel)) : 0
  return <RefineCanvas chapter={chapter} initialIndex={panelIndex} />
}
