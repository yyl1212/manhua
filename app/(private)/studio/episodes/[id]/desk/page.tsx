import { notFound } from 'next/navigation'
import { requireAdmin } from '@/lib/auth-http'
import { getChapter } from '@/lib/comics'
import { getSettings } from '@/lib/ai/settings'
import StudioDesk from '@/components/desk/StudioDesk'

export default async function EpisodeDeskPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const { id } = await params
  const chapter = await getChapter(id)
  if (!chapter) notFound()
  const settings = await getSettings(id)
  return <StudioDesk initialChapter={chapter} initialSettings={settings} />
}
