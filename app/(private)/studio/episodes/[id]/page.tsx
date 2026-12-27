import { requireAdmin } from '@/lib/auth-http'
import { getChapter } from '@/lib/comics'
import { notFound } from 'next/navigation'
import ChapterEditor from '@/components/ChapterEditor'
export default async function Edit({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const chapter = await getChapter((await params).id)
  if (!chapter) notFound()
  return <ChapterEditor initial={chapter} />
}
