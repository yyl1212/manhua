import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createWork } from '../lib/comics'
import { pool } from '../lib/db'
import { migrate } from '../lib/ai/db'
import { AiFailure } from '../lib/ai/types'
import {
  getChapterVisibilityState,
  getPublicChapter,
  listPublicWorks,
  recordPublicationVersion,
  setChapterVisibility,
} from '../lib/showcase'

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
  },
)
