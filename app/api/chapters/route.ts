import { createChapter } from '@/lib/comics'
import { command } from './command'

export function POST(request: Request) {
  return command(request, createChapter)
}
