import { requireAdmin } from '@/lib/auth-http'
import { listPublished } from '@/lib/comics'
import Library from '@/components/Library'
import { toSummary } from '@/lib/summary'
export default async function Shelf() {
  await requireAdmin()
  return <Library edit={false} chapters={(await listPublished()).map(toSummary)} />
}
