import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import {
  createChapter,
  createWork,
  saveChapter,
  getChapter,
  publishChapter,
  getPublished,
} from '../lib/comics'
import { pool } from '../lib/db'
import { readImage } from '../lib/images'
import type { Proposal, JobRequest } from '../lib/ai/types'

test(
  '本机 AI 任务只生成提案，采纳按最新画格实例核对',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const schema = 'ai_test_' + randomUUID().replaceAll('-', '')
    url.searchParams.set('options', '-c search_path=' + schema)
    process.env.DATABASE_URL = url.toString()
    process.env.STUDIO_AI = 'local'
    const db = pool()
    await db.query('CREATE SCHEMA ' + schema)
    t.after(async () => {
      await db.query('DROP SCHEMA ' + schema + ' CASCADE')
      await db.end()
    })
    const first = await createWork({
      mode: 'serial',
      title: '雨夜',
      template: 'free',
      topics: ['知识'],
      story: '走进星空。',
    })
    const migration = await import('../lib/ai/db')
    assert.equal(await migration.migrated(), false)
    await migration.migrate()
    await migration.migrate()
    assert.equal(await migration.migrated(), true)
    const { getSettings, saveSettings } = await import('../lib/ai/settings')
    const { enqueue, listJobs } = await import('../lib/ai/jobs')
    const { applyResult } = await import('../lib/ai/apply')
    const { writeCandidate } = await import('../lib/ai/assets')
    const available = async () => ({ enabled: true, online: true, storyboard: null, image: null })
    const send = (data: JobRequest) => enqueue(data, available)
    const finish = async (id: string, proposal: Proposal | null = null) => {
      const rid = randomUUID()
      await db.query("UPDATE ai_jobs SET status='ready' WHERE id=$1", [id])
      const sha = proposal
        ? null
        : createHash('sha256')
            .update(await readFile('assets/star-1.jpg'))
            .digest('hex')
      await db.query('INSERT INTO ai_results(id,job_id,proposal,image_sha256) VALUES($1,$2,$3,$4)', [
        rid,
        id,
        proposal,
        sha,
      ])
      if (!proposal) await writeCandidate(rid, await readFile('assets/star-1.jpg'))
      return rid
    }
    const panel = { ...first.panels[0], id: 'p01', image: '/api/images/star-2' }
    const ch = await saveChapter(first.id, { ...first, panels: [panel] })
    const current = await getSettings(ch.id)
    assert.equal(current.specs[0].panelId, 'p01')
    const role = { id: randomUUID(), name: '小夜', description: '黄雨衣', image: null }
    const config = await saveSettings(ch.id, {
      revision: ch.revision,
      settings: { ...current, characters: [role], style: '水粉' },
    })
    assert.equal(config.chapter.revision, ch.revision + 1)
    const next = await createChapter({ workId: ch.workId, title: '次日', template: 'daily', story: '' })
    const nextSettings = await getSettings(next.id)
    assert.equal(nextSettings.characters.length, 0)
    assert.equal(nextSettings.library[0].characters[0].name, '小夜')
    const req = {
      chapterId: ch.id,
      kind: 'storyboard' as const,
      count: 1,
      revision: config.chapter.revision,
      key: randomUUID(),
    }
    const part = await send({ ...req, key: randomUUID(), range: [2, 4] })
    await assert.rejects(enqueue({ ...req, model: 'external', endpoint: 'https://example.org' }, available), {
      status: 400,
    })
    await assert.rejects(send({ ...req, kind: 'panel', target: 'p01', reference: '/tmp/secret' }), {
      status: 400,
    })
    const piece = (await db.query('SELECT snapshot FROM ai_jobs WHERE id=$1', [part.id])).rows[0].snapshot
    assert.equal(piece.story.story, '星空')
    await assert.rejects(send({ ...req, key: randomUUID(), range: [0, 80] }), { status: 400 })
    const other = { ...req, key: randomUUID() }
    const [a, b] = await Promise.all([send(req), send(other)])
    assert.equal(a.id, b.id)
    await assert.rejects(send({ ...req, count: 2 }), { code: 'KEY_REUSED' })
    const proposal: Proposal = {
      schemaVersion: 1,
      panels: [
        {
          action: '望向晴空',
          sceneRef: null,
          characterRefs: [role.id],
          ratio: '4:3',
          continuity: '雨停',
          shot: '全景',
          dialogue: [{ speakerRef: role.id, text: '晴天' }],
        },
      ],
    }
    const rid = await finish(a.id, proposal)
    assert.equal((await getChapter(ch.id))?.panels[0].image, panel.image)
    const bad = {
      key: randomUUID(),
      revision: req.revision,
      rows: [{ panelId: null, proposalIndex: 0 }],
      remove: [],
    }
    await assert.rejects(applyResult(rid, bad), { status: 400 })
    const apply = { ...bad, remove: ['p01'], key: randomUUID() }
    const updated = await applyResult(rid, apply)
    assert.equal(updated.chapter.panels.length, 1)
    const target = updated.chapter.panels[0]
    assert.deepEqual(updated.settings.specs[0].speakers, [role.id])
    assert.equal(target.dialogue, '晴天')
    assert.equal(target.image, null)
    assert.notEqual(target.id, 'p01')
    assert.equal((await applyResult(rid, apply)).chapter.revision, updated.chapter.revision)
    assert.equal((await send(other)).id, a.id)
    assert.equal((await listJobs(ch.id))[0].applied, true)
    const draw = {
      kind: 'panel' as const,
      chapterId: ch.id,
      revision: updated.chapter.revision,
      key: randomUUID(),
      target: target.id,
    }
    const image = await send(draw)
    const result = await finish(image.id)
    const alter = { ...target, dialogue: '新对白', image: panel.image }
    const saved = await saveChapter(ch.id, { ...updated.chapter, panels: [alter] })
    assert.deepEqual((await getSettings(ch.id)).specs[0].speakers, undefined)
    const approve = { revision: saved.revision, key: randomUUID(), confirmImage: null }
    await assert.rejects(applyResult(result, approve), { code: 'IMAGE_CHANGED' })
    await assert.rejects(
      saveChapter(ch.id, { ...saved, panels: [{ ...alter, image: '/api/images/' + result }] }),
      { status: 400 },
    )
    const confirmed = { ...approve, confirmImage: panel.image, key: randomUUID() }
    const path = process.env.STUDIO_DATA_DIR + '/ai-candidates/' + result + '.jpg'
    await writeFile(path, await readFile('assets/star-3.jpg'))
    await assert.rejects(applyResult(result, confirmed), { code: 'DAMAGED' })
    assert.equal((await getChapter(ch.id))?.panels[0].image, panel.image)
    await writeFile(path, await readFile('assets/star-1.jpg'))
    const [one, two] = await Promise.all([applyResult(result, confirmed), applyResult(result, confirmed)])
    assert.equal(one.chapter.revision, two.chapter.revision)
    assert.equal(one.chapter.panels[0].dialogue, '新对白')
    const url1 = one.chapter.panels[0].image!
    assert.notEqual(url1, panel.image)
    assert.ok((await readImage(url1)).length > 0)
    const live = await publishChapter(ch.id, { revision: one.chapter.revision })
    const undo = await applyResult(result, {
      key: randomUUID(),
      revision: live.revision,
      confirmImage: url1,
      restore: true,
    })
    assert.equal(undo.chapter.panels[0].image, panel.image)
    assert.equal((await getPublished(ch.id))?.panels[0].image, url1)
    const again = await send({ ...draw, revision: undo.chapter.revision, key: randomUUID() })
    const late = await finish(again.id)
    const without = await saveChapter(ch.id, { ...undo.chapter, panels: [panel] })
    const recreated = await saveChapter(ch.id, { ...without, panels: [alter] })
    await assert.rejects(
      applyResult(late, { key: randomUUID(), revision: recreated.revision, confirmImage: panel.image }),
      { code: 'STALE' },
    )
    const changed = await saveChapter(ch.id, { ...recreated, panels: [{ ...alter, description: '新场景' }] })
    assert.equal((await getSettings(ch.id)).specs[0].needsReview, true)
    await assert.rejects(send({ ...draw, key: randomUUID(), revision: changed.revision }), { code: 'REVIEW' })
    const reset = await saveChapter(ch.id, { ...changed, resplit: true })
    assert.equal((await getSettings(ch.id)).specs[0].characterRefs.length, 0)
    const actor = await send({
      key: randomUUID(),
      chapterId: ch.id,
      kind: 'character',
      target: role.id,
      revision: reset.revision,
    })
    const portrait = await finish(actor.id)
    const own = await applyResult(portrait, {
      key: randomUUID(),
      revision: reset.revision,
      confirmImage: null,
    })
    assert.ok(own.settings.characters[0].image)
    assert.equal(own.chapter.panels[0].image, panel.image)
    const story = await send({ ...req, revision: own.chapter.revision, key: randomUUID() })
    const obsolete = await finish(story.id, proposal)
    const revised = await saveChapter(ch.id, { ...own.chapter, story: '已经改写' })
    await assert.rejects(applyResult(obsolete, { ...apply, key: randomUUID(), revision: revised.revision }), {
      code: 'STALE',
    })
    process.env.STUDIO_AI = 'off'
    await assert.rejects(migration.requireLocal(), { code: 'DISABLED' })
    assert.ok(await saveChapter(ch.id, { ...revised, title: '仍可手工保存' }))
  },
)
