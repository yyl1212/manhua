import { handle } from '@/lib/ai/http'
import { rollbackPublicationVersion } from '@/lib/showcase'

export function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; versionId: string }> },
) {
  return handle(request, async () => {
    const { id, versionId } = await params
    return rollbackPublicationVersion(id, versionId)
  })
}
