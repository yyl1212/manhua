import { handle, status } from '@/lib/ai/http'
export function GET(request: Request) {
  return handle(request, status, 'status')
}
