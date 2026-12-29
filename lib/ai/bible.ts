import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { imageExists } from '../images'
import { checkFormalImages } from './assets'
import { transaction } from './db'
import { AiFailure, type Profile } from './types'
import { check, imageUrl, object, text, uuid } from './validate'

export const assetKinds = ['character', 'outfit', 'scene', 'prop'] as const
export type AssetKind = (typeof assetKinds)[number]

export type BibleAsset = {
  id: string
  workId: string
  kind: AssetKind
  parentId: string | null
  name: string
  description: string
  image: string | null
  sortOrder: number
  updatedAt: string
}

export type BibleCharacter = BibleAsset & { kind: 'character'; outfits: BibleAsset[] }

export type SeriesBible = {
  workId: string
  characters: BibleCharacter[]
  scenes: BibleAsset[]
  props: BibleAsset[]
}

const limits: Record<AssetKind, number> = {
  character: 48,
  outfit: 12,
  scene: 48,
  prop: 48,
}

type AssetRow = {
  id: string
  work_id: string
  kind: AssetKind
  parent_id: string | null
  name: string
  description: string
  image: string | null
  sort_order: number
  updated_at: Date
}

function toAsset(row: AssetRow): BibleAsset {
  return {
    id: row.id,
    workId: row.work_id,
    kind: row.kind,
    parentId: row.parent_id,
    name: row.name,
    description: row.description,
    image: row.image,
    sortOrder: row.sort_order,
    updatedAt: row.updated_at.toISOString(),
  }
}

async function ensureWork(db: PoolClient, workId: string) {
  const { rowCount } = await db.query('SELECT 1 FROM comic_works WHERE id=$1', [workId])
  if (!rowCount) throw new AiFailure('NOT_FOUND', '作品不存在', 404)
}

async function readBible(db: PoolClient, workId: string): Promise<SeriesBible> {
  await ensureWork(db, workId)
  const { rows } = await db.query<AssetRow>(
    `SELECT id, work_id, kind, parent_id, name, description, image, sort_order, updated_at
     FROM series_assets
     WHERE work_id=$1 AND NOT archived
     ORDER BY sort_order ASC, created_at ASC`,
    [workId],
  )
  const assets = rows.map(toAsset)
  const outfitsByParent = new Map<string, BibleAsset[]>()
  for (const asset of assets) {
    if (asset.kind === 'outfit' && asset.parentId) {
      const list = outfitsByParent.get(asset.parentId) ?? []
      list.push(asset)
      outfitsByParent.set(asset.parentId, list)
    }
  }
  return {
    workId,
    characters: assets
      .filter((a): a is BibleAsset & { kind: 'character' } => a.kind === 'character')
      .map((c) => ({ ...c, outfits: outfitsByParent.get(c.id) ?? [] })),
    scenes: assets.filter((a) => a.kind === 'scene'),
    props: assets.filter((a) => a.kind === 'prop'),
  }
}

export async function listBible(workId: string) {
  return transaction((db) => readBible(db, uuid(workId)))
}

export async function saveBibleAsset(workIdRaw: string, raw: unknown) {
  const workId = uuid(workIdRaw)
  const data = object(raw)
  const kind = data.kind
  check(typeof kind === 'string' && assetKinds.includes(kind as AssetKind), '请选择有效的设定类别')
  const typedKind = kind as AssetKind
  const id = data.id === undefined || data.id === null ? randomUUID() : uuid(data.id)
  const parentId =
    data.parentId === undefined || data.parentId === null ? null : uuid(data.parentId)
  check(typedKind === 'outfit' ? parentId !== null : parentId === null, '仅服装需要绑定所属角色')
  const name = text(data.name, 40, true)
  const description = text(data.description ?? '', 500)
  const image = imageUrl(data.image ?? null)
  const sortOrder = data.sortOrder === undefined ? 0 : Number(data.sortOrder)
  check(Number.isInteger(sortOrder) && sortOrder >= 0 && sortOrder <= 9999, '排序值无效')

  return transaction(async (db) => {
    await ensureWork(db, workId)
    if (image) {
      await checkFormalImages(db, [image])
      check(await imageExists(image), '参考图缺失，请重新选择')
    }
    if (parentId) {
      const parent = await db.query<{ work_id: string; kind: string; archived: boolean }>(
        'SELECT work_id, kind, archived FROM series_assets WHERE id=$1',
        [parentId],
      )
      check(
        parent.rowCount &&
          parent.rows[0].work_id === workId &&
          parent.rows[0].kind === 'character' &&
          !parent.rows[0].archived,
        '所属角色不存在或已归档',
      )
    }
    const existing = await db.query<{ work_id: string; kind: string; parent_id: string | null }>(
      'SELECT work_id, kind, parent_id FROM series_assets WHERE id=$1',
      [id],
    )
    if (existing.rowCount) {
      check(
        existing.rows[0].work_id === workId &&
          existing.rows[0].kind === typedKind &&
          existing.rows[0].parent_id === parentId,
        '不能修改资产所属作品、类别或角色',
      )
      const { rows } = await db.query<AssetRow>(
        `UPDATE series_assets
         SET name=$2, description=$3, image=$4, sort_order=$5, archived=false, updated_at=clock_timestamp()
         WHERE id=$1
         RETURNING id, work_id, kind, parent_id, name, description, image, sort_order, updated_at`,
        [id, name, description, image, sortOrder],
      )
      return toAsset(rows[0])
    }
    const countQuery = parentId
      ? await db.query<{ n: string }>(
          'SELECT count(*) AS n FROM series_assets WHERE work_id=$1 AND kind=$2 AND parent_id=$3 AND NOT archived',
          [workId, typedKind, parentId],
        )
      : await db.query<{ n: string }>(
          'SELECT count(*) AS n FROM series_assets WHERE work_id=$1 AND kind=$2 AND NOT archived',
          [workId, typedKind],
        )
    check(Number(countQuery.rows[0].n) < limits[typedKind], '该类别资产已达到上限')
    const { rows } = await db.query<AssetRow>(
      `INSERT INTO series_assets(id, work_id, kind, parent_id, name, description, image, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id, work_id, kind, parent_id, name, description, image, sort_order, updated_at`,
      [id, workId, typedKind, parentId, name, description, image, sortOrder],
    )
    return toAsset(rows[0])
  })
}

export async function archiveBibleAsset(workIdRaw: string, assetIdRaw: string) {
  const workId = uuid(workIdRaw)
  const assetId = uuid(assetIdRaw)
  return transaction(async (db) => {
    await ensureWork(db, workId)
    const { rowCount } = await db.query(
      `UPDATE series_assets
       SET archived=true, updated_at=clock_timestamp()
       WHERE work_id=$1 AND (id=$2 OR parent_id=$2) AND NOT archived`,
      [workId, assetId],
    )
    if (!rowCount) throw new AiFailure('NOT_FOUND', '资产不存在或已归档', 404)
    return readBible(db, workId)
  })
}

export type BibleSelection = {
  characters: { id: string; outfitId?: string | null }[]
  sceneIds?: string[]
  propIds?: string[]
}

// 将作品级设定集快照为兼容单话 ai_profiles 的角色/场景/道具说明。
// 后续更新或归档作品设定集不会影响已生成的历史话次。
export async function resolveBibleSnapshot(
  workIdRaw: string,
  selection: BibleSelection,
): Promise<{ characters: Profile[]; scenes: Profile[]; propNotes: string }> {
  const bible = await listBible(workIdRaw)
  check(selection.characters.length <= 12, '单话最多引入 12 位角色')
  const characters: Profile[] = selection.characters.map(({ id, outfitId }) => {
    const actor = bible.characters.find((c) => c.id === id)
    check(actor, '所选角色不存在或已归档')
    if (!outfitId) {
      return { id: actor.id, name: actor.name, description: actor.description, image: actor.image }
    }
    const outfit = actor.outfits.find((o) => o.id === outfitId)
    check(outfit, '所选服装不属于该角色或已归档')
    const description = [actor.description, `服装（${outfit.name}）：${outfit.description}`]
      .filter(Boolean)
      .join('；')
      .slice(0, 500)
    return {
      id: actor.id,
      name: actor.name,
      description,
      image: outfit.image ?? actor.image,
    }
  })
  const scenes: Profile[] = (selection.sceneIds ?? []).slice(0, 12).map((id) => {
    const scene = bible.scenes.find((s) => s.id === id)
    check(scene, '所选场景不存在或已归档')
    // 兼容现有 ai_profiles 场景纯文字约束；场景参考图保留在 series_assets 中供后续绘图接入。
    return { id: scene.id, name: scene.name, description: scene.description, image: null }
  })
  const propNotes = (selection.propIds ?? [])
    .slice(0, 12)
    .map((id) => {
      const prop = bible.props.find((p) => p.id === id)
      check(prop, '所选道具不存在或已归档')
      return `${prop.name}${prop.description ? `（${prop.description}）` : ''}`
    })
    .join('；')
  return { characters, scenes, propNotes }
}
