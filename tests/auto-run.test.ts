import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createWork, getChapter, saveChapter } from '../lib/comics'
import { pool } from '../lib/db'
import { makeFrames } from '../lib/layout'
import { migrate } from '../lib/ai/db'
import { getSettings, saveSettings } from '../lib/ai/settings'
import { enqueue } from '../lib/ai/jobs'
import { applyResult } from '../lib/ai/apply'
import { writeCandidate } from '../lib/ai/assets'
import { startRun, readRun, stopRun, advanceRun } from '../lib/ai/auto-run'
import type { JobSnapshot, Proposal } from '../lib/ai/types'

const online = async () => ({ enabled: true, online: true, storyboard: null, image: null })
test(
  '自动漫画串行生成，角色先定稿，取消、失败和过期修订都不覆盖已有图片',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const schema = 'auto_' + randomUUID().replaceAll('-', '')
    url.searchParams.set('options', '-c search_path=' + schema)
    process.env.DATABASE_URL = url.href
    process.env.STUDIO_DATA_DIR = await mkdtemp(join(process.env.STUDIO_DATA_DIR!, 'auto-'))
    process.env.STUDIO_AI = 'local'
    const db = pool()
    await db.query('CREATE SCHEMA ' + schema)
    t.after(async () => {
      await db.query('DROP SCHEMA ' + schema + ' CASCADE')
      await db.end()
    })
    await migrate()
    await migrate()
    const work = await createWork({
      title: '拾光',
      template: 'daily',
      mode: 'single',
      topics: [],
      story: '小枫戴着贝雷帽，在月台等车。小枫上车了。',
    })
    const chapterId = work.id
    const frames = makeFrames('mangaAction', 2)
    const start = { key: randomUUID(), chapterId, revision: work.revision, mode: 'story', frames, count: 2 }
    const actor = { id: randomUUID(), name: '小枫', description: '短发，戴黑色贝雷帽。', image: null }
    const proposal: Proposal = {
      schemaVersion: 1,
      discovered: [actor],
      panels: frames.map((frame, i) => ({
        frame,
        characterRefs: [actor.id],
        sceneRef: null,
        ratio: frame.ratio,
        shot: '中景',
        action: i ? '小枫上车' : '小枫候车',
        continuity: '贝雷帽',
        dialogue: [],
      })),
    }
    const queued = async () => {
      const { rows } = await db.query<{ id: string; kind: string; target: string; snapshot: JobSnapshot }>(
        "SELECT * FROM ai_jobs WHERE status='queued'",
      )
      assert.equal(rows.length, 1)
      return rows[0]
    }
    async function deliver(body?: Proposal) {
      const job = await queued()
      const id = randomUUID()
      const jpeg = await readFile('assets/star-1.jpg')
      if (!body) await writeCandidate(id, jpeg)
      await db.query("UPDATE ai_jobs SET status='ready' WHERE id=$1", [job.id])
      await db.query('INSERT INTO ai_results(id,job_id,proposal,image_sha256) VALUES($1,$2,$3,$4)', [
        id,
        job.id,
        body ?? null,
        body ? null : createHash('sha256').update(jpeg).digest('hex'),
      ])
      return id
    }
    async function step() {
      await advanceRun()
      await advanceRun()
    }
    await assert.rejects(startRun({ ...start, frames: [] }, online))
    await assert.rejects(
      startRun(start, async () => ({ ...(await online()), image: '离线' })),
      { status: 503 },
    )
    const initial = await startRun(start, online)
    assert.equal(initial.run?.phase, 'storyboard')
    assert.equal((await startRun(start, online)).run?.id, initial.run!.id)
    await assert.rejects(startRun({ ...start, key: randomUUID() }, online), { status: 409 })
    await assert.rejects(
      enqueue(
        {
          key: randomUUID(),
          kind: 'storyboard',
          chapterId,
          revision: work.revision,
          count: 2,
          frames,
          discover: true,
        },
        online,
      ),
      { code: 'ACTIVE_RUN' },
    )
    assert.ok((await queued()).snapshot.story?.discover)
    await deliver(proposal)
    await step()
    const portrait = await queued()
    assert.equal(portrait.kind, 'character')
    assert.equal(portrait.snapshot.compact, undefined)
    assert.equal(portrait.target, actor.id)
    assert.equal((await getSettings(chapterId)).characters[0].image, null)
    await deliver()
    await step()
    const reference = (await getSettings(chapterId)).characters[0].image
    assert.ok(reference?.startsWith('/api/images/'))
    const first = await queued()
    assert.equal(first.kind, 'panel')
    assert.equal(first.snapshot.compact?.version, 2)
    assert.deepEqual(first.snapshot.compact?.prior, [])
    assert.equal(first.snapshot.compact?.checkCast, false)
    assert.equal(first.snapshot.compact?.action, '小枫候车')
    assert.deepEqual(first.snapshot.compact?.actors, [{ name: '小枫', description: actor.description }])
    assert.ok(!JSON.stringify(first.snapshot.compact).includes(actor.id))
    assert.deepEqual(first.snapshot.image!.references, [reference])
    await deliver()
    await step()
    const second = await queued()
    assert.equal(first.snapshot.image!.seed, second.snapshot.image!.seed)
    assert.deepEqual(second.snapshot.compact?.prior, ['小枫候车\n贝雷帽'])
    assert.deepEqual(second.snapshot.image!.references, [reference])
    const state = await readRun(chapterId, 0)
    assert.equal(state.run?.done, 1)
    assert.equal(state.run?.position, 2)
    assert.equal(state.update?.chapter.publicationId, null)
    const kept = state.update!.chapter.panels[0].image
    assert.ok(kept)
    assert.equal((await readRun(chapterId, state.run!.revision)).update, undefined)
    await stopRun({ id: state.run!.id })
    assert.equal((await readRun(chapterId, 0)).run?.status, 'canceled')
    assert.equal(
      (await db.query('SELECT status FROM ai_jobs WHERE id=$1', [second.id])).rows[0].status,
      'canceled',
    )
    const resume = {
      key: randomUUID(),
      chapterId,
      revision: state.run!.revision,
      mode: 'fill',
      checkCast: true,
    }
    await assert.rejects(startRun({ ...start, revision: resume.revision, key: randomUUID() }, online))
    await enqueue(
      {
        chapterId,
        revision: resume.revision,
        key: randomUUID(),
        kind: 'panel',
        target: second.target,
        stable: true,
      },
      online,
    )
    const pendingManual = await queued()
    assert.equal(pendingManual.snapshot.compact, undefined)
    assert.equal(pendingManual.snapshot.visual, second.snapshot.visual)
    await assert.rejects(startRun(resume, online), { code: 'BUSY' })
    await deliver()
    await startRun(resume, online)
    assert.equal((await startRun(start, online)).run?.id, initial.run!.id)
    await step()
    assert.equal((await queued()).target, second.target)
    assert.equal((await queued()).snapshot.compact?.checkCast, true)
    await assert.rejects(startRun({ ...resume, checkCast: false }, online), { status: 409 })
    await db.query("UPDATE ai_jobs SET status='failed',error='模型错误' WHERE status='queued'")
    await step()
    assert.equal((await readRun(chapterId, 0)).run?.status, 'failed')
    await startRun({ ...resume, key: randomUUID() }, online)
    await step()
    const previousResult = await deliver()
    const changed = await saveChapter(chapterId, { ...state.update!.chapter, title: '修改后的标题' })
    await step()
    const stale = await readRun(chapterId, 0)
    assert.equal(stale.run!.status, 'failed')
    assert.equal(stale.update, undefined)
    assert.equal((await getChapter(chapterId))!.panels[1].image, null)
    // 只改前格的物件状态，本格和原视觉摘要都不变。即使按最新修订手动采纳，也要核对历史。
    const settings = await getSettings(chapterId)
    settings.specs[0].continuity = '贝雷帽已放进包里'
    const edited = await saveSettings(chapterId, { revision: changed.revision, settings })
    const retry = { key: randomUUID(), revision: edited.chapter.revision, confirmImage: null }
    await assert.rejects(applyResult(previousResult, retry), { code: 'STALE' })
    await startRun({ ...resume, key: randomUUID(), revision: edited.chapter.revision }, online)
    await step()
    const regenerated = await queued()
    assert.equal(regenerated.snapshot.visual, second.snapshot.visual)
    assert.deepEqual(regenerated.snapshot.compact?.prior, ['小枫候车\n贝雷帽已放进包里'])
    await deliver()
    await step()
    const complete = await readRun(chapterId, 0)
    assert.equal(complete.run!.status, 'ready')
    assert.equal(complete.run!.total, 1)
    assert.equal(complete.run!.done, 1)
    assert.equal(complete.update!.chapter.title, changed.title)
    assert.equal(complete.update!.chapter.panels[0].image, kept)
    assert.ok(complete.update!.chapter.panels[1].image)
    assert.equal(complete.update!.chapter.publicationId, null)

    // 升级前生成的候选没有前格输入，仍按原配方采纳。
    await db.query(
      `UPDATE ai_jobs SET snapshot=jsonb_set(snapshot #- '{compact,prior}', '{compact,version}', '1')
       WHERE id=(SELECT job_id FROM ai_results WHERE id=$1)`,
      [previousResult],
    )
    await applyResult(previousResult, {
      key: randomUUID(),
      revision: complete.run!.revision,
      confirmImage: complete.update!.chapter.panels[1].image,
    })

    // 旧稿只补出场绑定，不用模型输出覆盖文字、格子与已有画面。
    const old = await createWork({
      title: '旧稿',
      template: 'daily',
      mode: 'single',
      topics: [],
      story: '小枫候车。小枫上车。',
    })
    old.panels[0].image = '/api/images/star-2'
    old.panels[1].dialogue = '慢一点！'
    old.panels[1].frame = { ...frames[1], manga: { x: 64, y: 33, tail: 'right' } }
    const manual = await saveChapter(old.id, old)
    const oldRun = await startRun(
      { key: randomUUID(), chapterId: old.id, revision: manual.revision, mode: 'fill' },
      online,
    )
    assert.equal(oldRun.run?.total, 1)
    assert.deepEqual(
      (await queued()).snapshot.story?.bind,
      manual.panels.map((p) => p.description),
    )
    const castId = await deliver(proposal)
    await assert.rejects(
      applyResult(castId, { key: randomUUID(), revision: manual.revision, rows: [], remove: [] }),
    )
    await step()
    assert.deepEqual((await getChapter(old.id))!.panels, manual.panels)
    assert.equal((await queued()).kind, 'character')
    await deliver()
    await step()
    assert.equal((await queued()).target, manual.panels[1].id)
    await deliver()
    await step()
    const oldDone = await readRun(old.id, 0)
    assert.equal(oldDone.run?.status, 'ready')
    assert.deepEqual(oldDone.update?.chapter.panels[0], manual.panels[0])
    assert.deepEqual({ ...oldDone.update?.chapter.panels[1], image: null }, manual.panels[1])

    // 审核后生成只导入已采纳的角色，保留作者改过的文字。
    const reviewed = await createWork({
      title: '审核稿',
      template: 'daily',
      mode: 'single',
      topics: [],
      story: '拾光',
    })
    const original = { chapterId: reviewed.id, key: randomUUID(), revision: reviewed.revision }
    await enqueue({ ...original, count: 2, frames, kind: 'storyboard', discover: true }, online)
    const skipped = { ...actor, id: randomUUID(), name: '阿亮' }
    const resultId = await deliver({
      ...proposal,
      discovered: [actor, skipped],
      panels: [proposal.panels[0], { ...proposal.panels[1], characterRefs: [skipped.id] }],
    })
    const request = {
      ...original,
      key: randomUUID(),
      mode: 'proposal',
      resultId,
      checkCast: true,
      rows: [{ panelId: null, proposalIndex: 0, dialogue: '下一站。' }],
      remove: reviewed.panels.map((p) => p.id),
    }
    const reviewedRun = await startRun(request, online)
    assert.equal(reviewedRun.update?.chapter.panels[0].dialogue, '下一站。')
    assert.deepEqual(reviewedRun.update?.settings.characters, [actor])
    assert.equal((await startRun(request, online)).run?.id, reviewedRun.run?.id)
    assert.equal((await queued()).kind, 'character')
    await deliver()
    await step()
    assert.equal((await queued()).snapshot.compact?.checkCast, true)
    await stopRun({ id: reviewedRun.run!.id })

    // 升级前已生成但尚未采纳的分镜也能先提取人物。
    const legacy = await createWork({
      title: '旧提案',
      template: 'daily',
      mode: 'single',
      topics: [],
      story: '小枫等车。',
    })
    const oldInput = { chapterId: legacy.id, key: randomUUID(), revision: legacy.revision }
    await enqueue({ ...oldInput, count: 2, frames, kind: 'storyboard' }, online)
    const pending = await deliver({
      schemaVersion: 1,
      panels: proposal.panels.map((panel) => ({ ...panel, characterRefs: [] })),
    })
    const fromLegacy = await startRun(
      {
        ...request,
        ...oldInput,
        key: randomUUID(),
        resultId: pending,
        remove: legacy.panels.map((p) => p.id),
      },
      online,
    )
    assert.deepEqual((await queued()).snapshot.story?.bind, ['小枫候车'])
    await stopRun({ id: fromLegacy.run!.id })

    // 同框两人分别定稿，单人镜头恢复单图参考，主角种子不随配角进出变化。
    const duo = await createWork({
      title: '会合',
      template: 'daily',
      mode: 'single',
      topics: [],
      story: '小枫遇到阿亮。小枫独自上车。',
    })
    const pairRun = { ...start, key: randomUUID(), chapterId: duo.id, revision: duo.revision }
    await assert.rejects(startRun({ ...pairRun, checkCast: 'yes' }, online), { code: 'INVALID_INPUT' })
    await startRun({ ...pairRun, checkCast: true }, online)
    await deliver({
      ...proposal,
      discovered: [actor, skipped],
      panels: [{ ...proposal.panels[0], characterRefs: [actor.id, skipped.id] }, proposal.panels[1]],
    })
    await step()
    for (const role of [actor, skipped]) {
      assert.equal((await queued()).target, role.id)
      await deliver()
      await step()
    }
    const duoJob = await queued()
    assert.equal(duoJob.snapshot.compact?.checkCast, true)
    assert.equal(duoJob.snapshot.compact?.actors.length, 2)
    const duoShot = duoJob.snapshot.image!
    assert.equal(duoShot.castSheet, true)
    assert.deepEqual(
      duoShot.references,
      (await getSettings(duo.id)).characters.map((c) => c.image),
    )
    await deliver()
    await step()
    assert.equal((await queued()).snapshot.compact?.checkCast, true)
    const solo = (await queued()).snapshot.image!
    assert.equal(solo.castSheet, undefined)
    assert.deepEqual(solo.references, [duoShot.references[0]])
    assert.equal(solo.seed, duoShot.seed)
    await deliver()
    await step()
    assert.equal((await readRun(duo.id, 0)).run?.status, 'ready')
  },
)
