import { publishChapter, unpublishChapter } from '@/lib/comics'
import { command, type ChapterRequest } from '../../command'

export function POST(request: Request, { params }: ChapterRequest) {
  return command(request, async (data) => publishChapter((await params).id, data))
}

export function DELETE(request: Request, { params }: ChapterRequest) {
  return command(request, async (data) => unpublishChapter((await params).id, data))
}
