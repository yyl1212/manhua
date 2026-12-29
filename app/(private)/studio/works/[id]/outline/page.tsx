import { notFound } from 'next/navigation'
import { requireAdmin } from '@/lib/auth-http'
import { listChapters } from '@/lib/comics'
import { pool } from '@/lib/db'
import { uuidPattern } from '@/lib/ai/validate'
import OutlineView from '@/components/outline/OutlineView'

export default async function WorkOutlinePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const { id } = await params
  if (!uuidPattern.test(id)) notFound()
  const { rows } = await pool().query<{ title: string; mode: 'single' | 'serial' }>(
    'SELECT title, mode FROM comic_works WHERE id=$1',
    [id],
  )
  if (!rows[0]) notFound()
  const all = await listChapters()
  const chapters = all
    .filter((c) => c.workId === id)
    .sort((a, b) => a.number - b.number)
  return <OutlineView workId={id} workTitle={rows[0].title} mode={rows[0].mode} chapters={chapters} />
}
