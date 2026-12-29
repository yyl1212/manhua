import { handle, type Context } from '@/lib/ai/http'
import { resolveBibleSnapshot, type BibleSelection } from '@/lib/ai/bible'
import { check, object, uuid } from '@/lib/ai/validate'

function parseSelection(raw: unknown): BibleSelection {
  const data = object(raw)
  check(Array.isArray(data.characters), '请选择要导入的角色')
  const characters = data.characters.map((item) => {
    const row = object(item)
    return {
      id: uuid(row.id),
      outfitId: row.outfitId === undefined || row.outfitId === null ? null : uuid(row.outfitId),
    }
  })
  const sceneIds = data.sceneIds === undefined ? [] : data.sceneIds
  check(Array.isArray(sceneIds), '场景选择格式无效')
  const propIds = data.propIds === undefined ? [] : data.propIds
  check(Array.isArray(propIds), '道具选择格式无效')
  return {
    characters,
    sceneIds: sceneIds.map(uuid),
    propIds: propIds.map(uuid),
  }
}

export function POST(request: Request, { params }: Context) {
  return handle(request, async (body) => resolveBibleSnapshot((await params).id, parseSelection(body)))
}
