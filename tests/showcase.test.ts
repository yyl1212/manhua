import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createChapter, createWork, unpublishChapter } from '../lib/comics'
import { pool } from '../lib/db'
import { migrate } from '../lib/ai/db'
import { AiFailure } from '../lib/ai/types'
import {
  getChapterVisibilityState,
  getPublicChapter,
  getPublicReaderData,
  groupPublicWorks,
  listPublicWorks,
  recordPublicationVersion,
  rollbackPublicationVersion,
  setChapterVisibility,
  toPublicCard,
} from '../lib/showcase'
import { preparePublication, discardPublication } from '../lib/publication'

test(
  '公开展示平台可见性默认私密，未上架禁止公开，公开/凭链接/私密隔离准确',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const schema = 'showcase_' + randomUUID().replaceAll('-', '')
    url.searchParams.set('options', '-c search_path=' + schema)
    process.env.DATABASE_URL = url.toString()
    const db = pool()
    await db.query('CREATE SCHEMA ' + schema)
    t.after(async () => {
      await db.query('DROP SCHEMA ' + schema + ' CASCADE')
      await db.end()
    })
    await migrate()

    const draft = await createWork({
      title: '私密草稿',
      mode: 'single',
      template: 'daily',
      topics: ['日常'],
      story: '只有作者能看。',
    })

    // 默认可见性必须是 private
    const state = await getChapterVisibilityState(draft.id)
    assert.equal(state.visibility, 'private')
    assert.equal(state.published, false)

    // 未上架章节不允许设为 public 或 unlisted
    await assert.rejects(setChapterVisibility(draft.id, { visibility: 'public' }), AiFailure)
    await assert.rejects(setChapterVisibility(draft.id, { visibility: 'unlisted' }), AiFailure)
    await assert.rejects(setChapterVisibility(draft.id, { visibility: 'invalid' }), AiFailure)

    // 模拟已上架快照并记录两个版本
    const pubId1 = randomUUID()
    const pubId2 = randomUUID()
    await db.query('UPDATE comic_chapters SET publication=$2::jsonb WHERE id=$1', [
      draft.id,
      JSON.stringify({ ...draft, publicationId: pubId2 }),
    ])
    const v1 = await recordPublicationVersion(db, draft.id, pubId1, '初版')
    const v2 = await recordPublicationVersion(db, draft.id, pubId2, '修订版')
    assert.equal(v1.versionNumber, 1)
    assert.equal(v2.versionNumber, 2)

    // 已上架但仍为 private 时，不得出现在公开列表或公开查询中
    assert.equal((await listPublicWorks()).length, 0)
    assert.equal(await getPublicChapter(draft.id), null)

    // 设为 unlisted：可凭链接查到，但不出现在公开列表
    await setChapterVisibility(draft.id, { visibility: 'unlisted' })
    assert.equal((await listPublicWorks()).length, 0)
    assert.equal((await getPublicChapter(draft.id))?.id, draft.id)

    // 设为 public：公开列表与单章均可查到
    await setChapterVisibility(draft.id, { visibility: 'public' })
    const works = await listPublicWorks()
    assert.equal(works.length, 1)
    assert.equal(works[0].title, '私密草稿')
    assert.equal((await getPublicChapter(draft.id))?.publicationId, pubId2)

    // 退回 private：立即从公开列表消失，版本记录仍保留
    await setChapterVisibility(draft.id, { visibility: 'private' })
    assert.equal((await listPublicWorks()).length, 0)
    assert.equal(await getPublicChapter(draft.id), null)
    const afterState = await getChapterVisibilityState(draft.id)
    assert.equal(afterState.versions.length, 2)
    assert.equal(afterState.versions[0].versionNumber, 2)

    // 下架必须把 visibility 自动重置为 private，防止下次重新上架悄然公开
    await setChapterVisibility(draft.id, { visibility: 'public' })
    const latestDraft = (await db.query<{ revision: number }>(
      'SELECT revision FROM comic_chapters WHERE id=$1',
      [draft.id],
    )).rows[0]
    await unpublishChapter(draft.id, { revision: latestDraft.revision })
    const afterUnpub = await getChapterVisibilityState(draft.id)
    assert.equal(afterUnpub.published, false)
    assert.equal(afterUnpub.visibility, 'private')

    // 公开连载章节的上一话 / 下一话绝不能泄露相邻的 unlisted 章节
    const serial1 = await createWork({
      title: '第一话',
      mode: 'serial',
      template: 'drama',
      topics: ['故事'],
      story: '公开的第一话。',
    })
    const serial2 = await createChapter({
      workId: serial1.workId,
      title: '第二话（仅凭链接）',
      template: 'drama',
      story: '未公开的第二话。',
    })
    const serial3 = await createChapter({
      workId: serial1.workId,
      title: '第三话（公开）',
      template: 'drama',
      story: '公开的第三话。',
    })
    for (const ep of [serial1, serial3]) {
      await db.query(
        "UPDATE comic_chapters SET publication=$2::jsonb, visibility='public' WHERE id=$1",
        [ep.id, JSON.stringify({ ...ep, publicationId: randomUUID() })],
      )
    }
    await db.query(
      "UPDATE comic_chapters SET publication=$2::jsonb, visibility='unlisted' WHERE id=$1",
      [serial2.id, JSON.stringify({ ...serial2, publicationId: randomUUID() })],
    )
    const r1 = await getPublicReaderData(serial1.id)
    assert.equal(r1?.nextId, serial3.id)
    const r3 = await getPublicReaderData(serial3.id)
    assert.equal(r3?.previousId, serial1.id)

    // 普通单格与日漫分页应分别输出 '格' 和 '页'
    const normalCard = toPublicCard({
      id: draft.id,
      work_id: draft.workId,
      work_title: draft.workTitle,
      title: draft.title,
      number: 1,
      mode: 'single',
      topics: [],
      publication: {
        ...draft,
        publicationId: randomUUID(),
        panels: [
          { id: 'a', description: '一', dialogue: '', image: null },
          { id: 'b', description: '二', dialogue: '', image: null },
        ],
      },
      updated_at: new Date(),
    })
    assert.equal(normalCard.unit, '格')
    const mangaCard = toPublicCard({
      id: draft.id,
      work_id: draft.workId,
      work_title: draft.workTitle,
      title: draft.title,
      number: 1,
      mode: 'single',
      topics: [],
      publication: {
        ...draft,
        publicationId: randomUUID(),
        panels: [
          {
            id: 'a',
            description: '一',
            dialogue: '',
            image: null,
            frame: { layout: 'manga', ratio: '1:1', start: true },
          },
          {
            id: 'b',
            description: '二',
            dialogue: '',
            image: null,
            frame: { layout: 'manga', ratio: '1:1', start: false },
          },
        ],
      },
      updated_at: new Date(),
    })
    assert.equal(mangaCard.unit, '页')

    // groupPublicWorks 将连载的多话聚合为一张作品卡片，单篇各自独立
    const groups = groupPublicWorks([
      toPublicCard({
        id: serial1.id,
        work_id: serial1.workId,
        work_title: serial1.workTitle,
        title: serial1.title,
        number: 1,
        mode: 'serial',
        topics: ['故事'],
        publication: { ...serial1, publicationId: randomUUID() },
        updated_at: new Date('2026-12-28T00:00:00Z'),
      }),
      toPublicCard({
        id: serial3.id,
        work_id: serial1.workId,
        work_title: serial1.workTitle,
        title: serial3.title,
        number: 3,
        mode: 'serial',
        topics: ['故事'],
        publication: { ...serial3, publicationId: randomUUID() },
        updated_at: new Date('2026-12-29T00:00:00Z'),
      }),
      normalCard,
    ])
    assert.equal(groups.length, 2)
    const serialGroup = groups.find((g) => g.mode === 'serial')!
    assert.equal(serialGroup.episodeCount, 2)
    assert.equal(serialGroup.firstChapter.id, serial1.id)
    assert.equal(serialGroup.latestChapter.id, serial3.id)

    // publishChapter 自动写入 snapshot，rollbackPublicationVersion 可回滚且不丢失旧快照
    const snapId1 = randomUUID()
    const snapId2 = randomUUID()
    await preparePublication(snapId1, [{ id: 'p1', description: '初版', dialogue: '', image: '/api/images/star-1' }])
    await preparePublication(snapId2, [{ id: 'p1', description: '二版', dialogue: '', image: '/api/images/star-2' }])
    t.after(async () => {
      await discardPublication(snapId1)
      await discardPublication(snapId2)
    })
    const rbWork = await createWork({
      title: '回滚测试',
      mode: 'single',
      template: 'daily',
      topics: [],
      story: '测试版本回滚。',
    })
    const snap1: typeof rbWork = {
      ...rbWork,
      publicationId: snapId1,
      panels: [{ id: 'p1', description: '初版', dialogue: '', image: '/api/images/star-1' }],
    }
    const snap2: typeof rbWork = {
      ...rbWork,
      publicationId: snapId2,
      panels: [{ id: 'p1', description: '二版', dialogue: '', image: '/api/images/star-2' }],
    }
    const rv1 = await recordPublicationVersion(db, rbWork.id, snapId1, '初版', snap1)
    await recordPublicationVersion(db, rbWork.id, snapId2, '二版', snap2)
    await db.query('UPDATE comic_chapters SET publication=$2::jsonb WHERE id=$1', [
      rbWork.id,
      JSON.stringify(snap2),
    ])
    const rolled = await rollbackPublicationVersion(rbWork.id, rv1.id)
    assert.equal(rolled.publicationId, snapId1)
    assert.equal(rolled.versionNumber, 1)
    const afterRollback = await getChapterVisibilityState(rbWork.id)
    assert.equal(afterRollback.currentPublicationId, snapId1)
    assert.equal(afterRollback.versions.length, 2)
  },
)
