import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { pool } from '../lib/db'
import { createWork, saveChapter } from '../lib/comics'
import { makeFrames } from '../lib/layout'
import { readImage } from '../lib/images'
import { getSettings, saveSettings } from '../lib/ai/settings'
import { enqueue, listJobs } from '../lib/ai/jobs'
import { snapshot } from '../lib/ai/visual'
import { applyResult } from '../lib/ai/apply'
import { writeCandidate } from '../lib/ai/assets'
import { migrate, transaction } from '../lib/ai/db'
import { storyboardRequest } from '../lib/ai/providers/storyboard'
import { prepareDrawingReferences, prepareReference } from '../lib/ai/providers/draw-things'
import type { JobSnapshot, JobRequest } from '../lib/ai/types'
import type { ArtStyle } from '../lib/ai/art-style'

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const available = async () => ({ enabled: true, online: true, storyboard: null, image: null })

test('工作台真人续拍只把前一现场送给绘图端，定稿和现场指纹分别验证', async () => {
  const actor = '/api/images/star-1',
    place = '/api/images/star-2'
  const sceneAnchor = { url: place, fingerprint: sha(await readImage(place)) }
  const job = {
    references: [actor],
    fingerprints: [sha(await readImage(actor))],
    ratio: '1:1' as const,
    sceneAnchor,
    prompt: 'photo',
    seed: 12,
  }
  const one = await prepareDrawingReferences(job, AbortSignal.timeout(2000))
  const two = await prepareDrawingReferences(
    { ...job, sceneAnchor: undefined, references: [place], fingerprints: [sceneAnchor.fingerprint] },
    AbortSignal.timeout(2000),
  )
  const first = await readImage('/api/images/star-3')
  assert.ok(
    (await prepareDrawingReferences(job, AbortSignal.timeout(2000), first))[0].equals(
      await prepareReference(first, job.ratio),
    ),
  )
  await assert.rejects(
    prepareDrawingReferences(
      { ...job, sceneAnchor: { ...sceneAnchor, fingerprint: '2'.repeat(64) } },
      AbortSignal.timeout(2000),
      first,
    ),
    { code: 'STALE' },
  )
  assert.equal(one.length, 1)
  assert.ok(one[0].equals(two[0]))
  await assert.rejects(
    prepareDrawingReferences(
      { ...job, sceneAnchor: { ...sceneAnchor, fingerprint: '3'.repeat(64) } },
      AbortSignal.timeout(2000),
    ),
    { code: 'STALE' },
  )
  await assert.rejects(
    prepareDrawingReferences({ ...job, fingerprints: ['0'.repeat(64)] }, AbortSignal.timeout(2000)),
    { code: 'STALE' },
  )
})

test(
  '画风贯穿分镜、定稿、手动画格与自动续拍，改画风或改变首镜都不能误采纳旧候选',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const schema = 'art_' + randomUUID().replaceAll('-', '')
    url.searchParams.set('options', '-c search_path=' + schema)
    process.env.DATABASE_URL = url.toString()
    process.env.STUDIO_AI = 'local'
    const db = pool()
    await db.query('CREATE SCHEMA ' + schema)
    t.after(async () => {
      await db.query('DROP SCHEMA ' + schema + ' CASCADE')
      await db.end()
    })
    const initial = await createWork({
      mode: 'single',
      title: '测试',
      story: '小凌观察纸船。',
      topics: [],
      template: 'free',
    })
    await migrate()
    const frames = makeFrames('mangaAction', 4).map((frame, i) => ({ ...frame, manga: { color: i !== 3 } }))
    let ch = await saveChapter(initial.id, {
      ...initial,
      panels: frames.map((frame, i) => ({
        frame,
        id: 'p' + i,
        image: null,
        description: '看纸船' + i,
        dialogue: '',
      })),
    })
    const actor = { id: randomUUID(), name: '小凌', image: '/api/images/star-1', description: '短发，白衬衫' }
    const set = async (artStyle: ArtStyle, style = '窗边侧光') => {
      const current = await getSettings(ch.id)
      ch = (
        await saveSettings(ch.id, {
          revision: ch.revision,
          settings: {
            ...current,
            characters: [actor],
            artStyle,
            style,
            specs: current.specs.map((v, i) => ({ ...v, characterRefs: i === 2 ? [] : [actor.id] })),
          },
        })
      ).chapter
    }
    const req = (kind: JobRequest['kind'], extra: Partial<JobRequest>): JobRequest => ({
      key: randomUUID(),
      kind,
      chapterId: ch.id,
      revision: ch.revision,
      ...extra,
    })
    const shot = (p: string, extra: Partial<JobRequest> = {}) =>
      transaction((db) =>
        snapshot(db, ch, req('panel', { identity: true, stable: true, target: p, ...extra })),
      )
    const job = async (p: string) => {
      const { id } = await enqueue(req('panel', { target: p, stable: true }), available)
      const result = randomUUID()
      const bytes = await readImage('/api/images/star-2')
      await db.query("UPDATE ai_jobs SET status='ready' WHERE id=$1", [id])
      await db.query('INSERT INTO ai_results(id,job_id,image_sha256) VALUES($1,$2,$3)', [
        result,
        id,
        sha(bytes),
      ])
      await writeCandidate(result, bytes)
      return {
        result,
        input: (await db.query('SELECT snapshot FROM ai_jobs WHERE id=$1', [id])).rows[0]
          .snapshot as JobSnapshot,
      }
    }
    const adopt = (rid: string) =>
      applyResult(rid, { key: randomUUID(), revision: ch.revision, confirmImage: null })
    await set('manga')
    const mono = await shot('p0', { autoDraw: { checkCast: true } })
    assert.equal(mono.compact?.mono, true)
    assert.doesNotMatch(mono.image!.prompt, /colors|color palette/i)
    await set('live')
    const board = await transaction((db) => snapshot(db, ch, req('storyboard', { frames, count: 4 })))
    assert.match(board.story!.style, /live.action/i)
    const system = storyboardRequest(board.story!, 'local', 32768).messages[0].content
    assert.match(system, /实拍/)
    const cast = await transaction((db) =>
      snapshot(db, ch, req('character', { identity: true, target: actor.id })),
    )
    for (const frame of [cast, await shot('p0'), await shot('p2'), await shot('p3')]) {
      assert.match(frame.image!.prompt, /live.action/i)
      assert.match(frame.image!.prompt, /窗边侧光/)
      assert.doesNotMatch(frame.image!.prompt, /manga|comic illustration|cel shading|ink values|screentone/i)
    }
    assert.match((await shot('p3')).image!.prompt, /black and white/i)
    const head = await job('p0')
    assert.ok(head.input.image!.sceneKey)
    assert.equal(head.input.image!.sceneAnchor, undefined)
    ch = (await adopt(head.result)).chapter
    const second = await job('p1')
    const continuity = await shot('p1', { autoDraw: { checkCast: true } })
    assert.equal(continuity.compact?.artStyle, 'live')
    assert.equal(continuity.image!.sceneAnchor?.url, ch.panels[0].image)
    assert.equal(second.input.image!.sceneAnchor?.url, ch.panels[0].image)
    const history = await listJobs(ch.id)
    assert.equal(history.find((j) => j.resultId === head.result)?.sceneReference, false)
    assert.equal(history.find((j) => j.resultId === second.result)?.sceneReference, true)
    assert.ok(!JSON.stringify(history).includes(ch.panels[0].image!))
    assert.equal((await shot('p1', { reference: '/api/images/star-3' })).image!.sceneAnchor, undefined)
    assert.equal((await shot('p1', { stable: false })).image!.sceneAnchor, undefined)
    assert.equal((await shot('p3')).image!.sceneAnchor, undefined)
    // 单人由建立镜头切近景时，旧照片的姿态不应锁住新构图。
    const reframe = async (shot: string) => {
      const current = await getSettings(ch.id)
      ch = (
        await saveSettings(ch.id, {
          revision: ch.revision,
          settings: {
            ...current,
            specs: current.specs.map((spec, i) => (i === 1 ? { ...spec, shot } : spec)),
          },
        })
      ).chapter
    }
    await reframe('中近景，平视')
    assert.equal((await shot('p1')).image!.sceneAnchor, undefined)
    await reframe('')
    assert.ok((await shot('p1')).image!.sceneAnchor)
    ch = await saveChapter(ch.id, {
      ...ch,
      panels: ch.panels.map((p, i) => (i === 0 ? { ...p, image: '/api/images/star-3' } : p)),
    })
    await assert.rejects(adopt(second.result), { code: 'STALE' })
    const solo = await job('p1')
    await set('ink')
    const ink = await shot('p1')
    assert.notEqual(ink.image!.seed, head.input.image!.seed)
    assert.equal(ink.image!.sceneAnchor, undefined)
    assert.match(ink.image!.prompt, /ink wash/i)
    await assert.rejects(adopt(solo.result), { code: 'STALE' })
    await set('custom', '铜版蚀刻')
    assert.match((await shot('p2')).image!.prompt, /铜版蚀刻/)
    assert.doesNotMatch((await shot('p2')).image!.prompt, /manga|cel shading/i)
    const friend = { ...actor, id: randomUUID(), name: '小海', image: '/api/images/star-3' }
    const settings = await getSettings(ch.id)
    ch = (
      await saveSettings(ch.id, {
        revision: ch.revision,
        settings: {
          ...settings,
          characters: [actor, friend],
          artStyle: 'live',
          specs: settings.specs.map((v) => ({ ...v, characterRefs: [actor.id, friend.id] })),
        },
      })
    ).chapter
    const pair = await job('p1')
    assert.match(pair.input.image!.prompt, /Left — 小凌/)
    ch = (await adopt(pair.result)).chapter
    const pairNext = await shot('p2')
    assert.ok(pairNext.image!.sceneAnchor)
    assert.doesNotMatch(pairNext.image!.prompt, /(Left|Right) —/)
    assert.match(pairNext.image!.prompt, /Subject B — 小海/)
    await set('auto')
    assert.match((await shot('p1')).image!.prompt, /Japanese manga/i)
  },
)
