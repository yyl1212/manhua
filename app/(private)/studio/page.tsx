import { requireAdmin } from '@/lib/auth-http'
import { listChapters } from '@/lib/comics'
import Library from '@/components/Library'
import { toSummary } from '@/lib/summary'
export default async function Studio() {
  await requireAdmin()
  return <Library edit chapters={(await listChapters()).map(toSummary)} />
}
