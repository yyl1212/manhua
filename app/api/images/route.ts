import { currentAdmin, isSameOrigin } from '@/lib/auth-http'
import { MAX_BYTES, storeImage } from '@/lib/images'

export async function POST(req: Request) {
  if (!(await currentAdmin())) return Response.json({ error: '请先登录' }, { status: 401 })
  if (!isSameOrigin(req)) return Response.json({ error: '请求来源无效' }, { status: 403 })
  if (Number(req.headers.get('content-length')) > MAX_BYTES + 64 * 1024)
    return Response.json({ error: '请使用不超过 8 MB 的图片' }, { status: 413 })
  try {
    const file = (await req.formData()).get('file')
    if (!(file instanceof File)) throw Error()
    return Response.json(
      { url: await storeImage(file) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return Response.json({ error: '请上传 8 MB 以内的 JPG、PNG 或 WebP 图片' }, { status: 400 })
  }
}
