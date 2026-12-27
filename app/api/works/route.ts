import { createWork } from '@/lib/comics'
import { command } from '../chapters/command'

export function POST(request: Request) {
  return command(request, createWork)
}
