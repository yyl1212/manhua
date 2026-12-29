import { notFound } from 'next/navigation'
import { requireAdmin } from '@/lib/auth-http'
import { listBible } from '@/lib/ai/bible'
import { AiFailure } from '@/lib/ai/types'
import { pool } from '@/lib/db'
import BibleManager from '@/components/bible/BibleManager'

export default async function WorkBiblePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const { id } = await params
  try {
    const bible = await listBible(id)
    const { rows } = await pool().query<{ title: string }>('SELECT title FROM comic_works WHERE id=$1', [
      id,
    ])
    if (!rows[0]) notFound()
    return <BibleManager workTitle={rows[0].title} initial={bible} />
  } catch (error) {
    if (error instanceof AiFailure && (error.status === 404 || error.code === 'INVALID_INPUT')) {
      notFound()
    }
    throw error
  }
}
