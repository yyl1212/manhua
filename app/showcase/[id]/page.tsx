import { notFound } from 'next/navigation'
import { getPublicReaderData } from '@/lib/showcase'
import Reader from '@/app/(private)/read/[id]/Reader'

export const dynamic = 'force-dynamic'

export default async function PublicReaderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const data = await getPublicReaderData(id)
  if (!data) notFound()
  return <Reader {...data} publicMode />
}
