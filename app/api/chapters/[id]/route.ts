import { saveChapter } from '@/lib/comics'
import { command, type ChapterRequest } from '../command'

export function PUT(request: Request, { params }: ChapterRequest) {
  return command(request, async (data) => saveChapter((await params).id, data))
}
