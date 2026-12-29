import { handle, type Context } from '@/lib/ai/http'
import { archiveBibleAsset, listBible, saveBibleAsset } from '@/lib/ai/bible'

export function GET(request: Request, { params }: Context) {
  return handle(request, async () => listBible((await params).id))
}

export function POST(request: Request, { params }: Context) {
  return handle(request, async (body) => saveBibleAsset((await params).id, body))
}

export function DELETE(request: Request, { params }: Context) {
  return handle(request, async (body) => {
    const assetId = (body as { id?: unknown } | null)?.id
    return archiveBibleAsset((await params).id, String(assetId ?? ''))
  })
}
