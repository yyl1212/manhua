import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'
import {
  createChapter,
  createWork,
  getChapter,
  getPublication,
  getPublished,
  listChapters,
  listPublished,
  publishChapter,
  saveChapter,
  seedSample,
  unpublishChapter,
  validatePanels,
} from '../lib/comics'
import { readPage } from '../lib/publication'
import { pool } from '../lib/db'
import { storeImage } from '../lib/images'

const panel = { id: 'p01', description: '雨夜', dialogue: '你好', image: '/api/images/star-2' }

test('画格只允许本地素材，不能重复 ID 或超过限制', () => {
  const local = { ...panel, id: 'p02', image: '/api/images/' + randomUUID() }
  assert.deepEqual(validatePanels([panel, local]), [panel, local])
  for (const bad of [
    [],
    [panel, panel],
    Array.from({ length: 49 }, (_, n) => ({ ...panel, id: String(n) })),
    [{ ...panel, dialogue: '长'.repeat(257) }],
    [{ ...panel, description: '字'.repeat(1001) }],
    ...[
      'https://example.org/c.jpg',
      '/api/images/star-0',
      '/api/images/star-1?a',
      '/api/images/star-7',
      '/api/images/../file',
      '/api/images/fake',
    ].map((image) => [{ ...panel, image }]),
  ])
    assert.throws(() => validatePanels(bad), { status: 400 })
})

test('作品、章节、私有书架和并发写入', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  const schema = 'comic_test_' + randomUUID().replaceAll('-', '')
  url.searchParams.set('options', '-c search_path=' + schema)
  process.env.DATABASE_URL = url.toString()
  const db = pool()
  await db.query('CREATE SCHEMA ' + schema)
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    await db.end()
  })
  await seedSample()
  const [sample] = await listPublished()
  assert.equal(sample.workTitle, '借一颗星')
  assert.equal(sample.panels.length, 6)
  assert.equal(sample.panels[0].image, '/api/images/star-1')
  await unpublishChapter(sample.id, { revision: sample.revision })
  await seedSample()
  assert.equal((await listChapters()).length, 1)
  assert.equal((await listPublished()).length, 0)

  const work = { mode: 'single', title: '日常', topics: ['生活'], template: 'daily', story: '' }
  const first = await createWork(work)
  assert.equal(first.panels.length, 1)
  assert.equal(first.panels[0].image, null)
  assert.equal(await getPublished(first.id), null)
  await assert.rejects(createChapter({ ...work, workId: first.workId }), { status: 409 })
  const serial = await createWork({ ...work, mode: 'serial', story: '第一天。\n第二天。' })
  assert.ok(serial.panels.some((p) => p.description))
  const episodes = await Promise.all(
    ['新话一', '新话二'].map((title) =>
      createChapter({ workId: serial.workId, title, story: '', template: 'free' }),
    ),
  )
  assert.deepEqual(episodes.map((c) => c.number).sort(), [2, 3])
  assert.deepEqual(episodes[0].topics, ['生活'])

  await assert.rejects(publishChapter(first.id, { revision: first.revision }), { status: 400 })
  await assert.rejects(createWork({ ...work, title: '字'.repeat(81) }), { status: 400 })
  await assert.rejects(createWork({ ...work, topics: ['字'.repeat(21)] }), { status: 400 })
  await assert.rejects(createWork({ ...work, story: '字'.repeat(10_001) }), { status: 400 })
  await assert.rejects(createWork({ ...work, template: 'unknown' }), { status: 400 })
  await assert.rejects(saveChapter(first.id, { ...first, panels: [{ ...panel, image: '/other' }] }), {
    status: 400,
  })

  assert.ok(process.env.STUDIO_DATA_DIR, '测试需要隔离的素材目录')
  const pixel = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#1540ac' } })
    .png()
    .toBuffer()
  const image = await storeImage(new File([new Uint8Array(pixel)], '画面.png', { type: 'image/png' }))
  const ready = await saveChapter(first.id, { ...first, panels: [{ ...panel, image }] })
  const live = await publishChapter(first.id, { revision: ready.revision })
  assert.ok(live.publicationId)
  assert.equal(live.revision, ready.revision + 1)
  const saved = await saveChapter(first.id, { ...live, title: '修改稿' })
  assert.equal((await getChapter(first.id))?.title, '修改稿')
  assert.deepEqual(await getPublished(first.id), live)
  assert.deepEqual(await getPublication(live.publicationId), live)
  const originalPath = join(process.env.STUDIO_DATA_DIR, 'images', image.slice(12) + '.jpg')
  const old = await readFile(originalPath)
  await writeFile(originalPath, '不可解码的图像')
  await assert.rejects(publishChapter(first.id, { revision: saved.revision }), { status: 422 })
  assert.deepEqual(await getPublished(first.id), live)
  const info = await sharp(await readPage(live.publicationId!, 0)).metadata()
  assert.equal(info.format, 'jpeg')
  await writeFile(originalPath, old)
  const updated = await publishChapter(first.id, { revision: saved.revision })
  assert.notEqual(updated.publicationId, live.publicationId)
  assert.equal(await getPublication(live.publicationId), null)
  const conflict = await Promise.allSettled([
    saveChapter(first.id, { ...updated, title: '草稿甲' }),
    saveChapter(first.id, { ...updated, title: '草稿乙' }),
  ])
  assert.equal(conflict.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(conflict.find((r) => r.status === 'rejected')?.reason.status, 409)
  const latest = (await getChapter(first.id))!
  const shelf = await Promise.allSettled([
    unpublishChapter(first.id, { revision: latest.revision }),
    publishChapter(first.id, { revision: latest.revision }),
  ])
  assert.equal(shelf.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(shelf.find((r) => r.status === 'rejected')?.reason.status, 409)
  const winner = (await getChapter(first.id))!
  assert.equal(winner.revision, latest.revision + 1)
  const offline = winner.publicationId
    ? await unpublishChapter(first.id, { revision: winner.revision })
    : winner
  assert.equal(offline.publicationId, null)
  await assert.rejects(publishChapter(first.id, { revision: latest.revision }), { status: 409 })
  assert.equal(await getPublished(first.id), null)
  assert.equal(await getPublication(updated.publicationId!), null)
  const missing = await saveChapter(first.id, {
    ...offline,
    panels: [{ ...panel, image: '/api/images/' + randomUUID() }],
  })
  await assert.rejects(publishChapter(first.id, { revision: missing.revision }), { status: 400 })
  assert.equal(await getPublished(first.id), null)
})
