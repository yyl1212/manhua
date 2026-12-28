import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createWork, saveChapter } from '../lib/comics'
import { pool } from '../lib/db'
import { makeFrames, comicPages } from '../lib/layout'
import { enqueue } from '../lib/ai/jobs'
import { applyResult } from '../lib/ai/apply'
import { saveSettings, getSettings } from '../lib/ai/settings'
import { migrate, transaction } from '../lib/ai/db'
import { characterSeed, snapshot as visualSnapshot } from '../lib/ai/visual'
import type { JobSnapshot, Proposal, Profile } from '../lib/ai/types'

test('同一角色种子跟随定稿内容和画风，换话和更换文件名不变', () => {
  const actor: Profile = { id: 'a', name: '栗子', description: '青色领巾', image: 'a' }
  const seed = characterSeed(actor, '水彩', '原图')
  assert.equal(seed, characterSeed({ ...actor, id: 'b', image: 'b' }, '水彩', '原图'))
  assert.notEqual(seed, characterSeed(actor, '速写', '原图'))
  assert.notEqual(seed, characterSeed(actor, '水彩', '新版'))
  assert.notEqual(seed, characterSeed({ ...actor, description: '红领巾' }, '水彩', '原图'))
})

test(
  '分镜预定尺寸、采纳修改、画幅双向同步、定稿传递和候选失效',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const schema = 'layout_' + randomUUID().replaceAll('-', '')
    url.searchParams.set('options', '-c search_path=' + schema)
    process.env.DATABASE_URL = url.toString()
    process.env.STUDIO_AI = 'local'
    const db = pool()
    await db.query('CREATE SCHEMA ' + schema)
    t.after(async () => {
      await db.query('DROP SCHEMA ' + schema + ' CASCADE')
      await db.end()
    })
    await migrate()
    const start = await createWork({
      title: '纸飞机',
      template: 'daily',
      mode: 'single',
      topics: [],
      story: '栗子抬头。栗子奔跑。',
    })
    const role = { id: randomUUID(), name: '栗子', description: '青色领巾', image: '/api/images/star-1' }
    const other = { ...role, id: randomUUID(), name: '阿点', image: '/api/images/star-2' }
    const { chapter } = await saveSettings(start.id, {
      revision: start.revision,
      settings: { ...(await getSettings(start.id)), characters: [role, other] },
    })
    const submit = (extra: object) =>
      enqueue({ key: randomUUID(), chapterId: start.id, revision: chapter.revision, ...extra }, async () => ({
        enabled: true,
        online: true,
        storyboard: null,
        image: null,
      }))
    const snapshot = async (id: string): Promise<JobSnapshot> =>
      (await db.query('SELECT snapshot FROM ai_jobs WHERE id=$1', [id])).rows[0].snapshot
    const finish = async (id: string, proposal: Proposal) => {
      const rid = randomUUID()
      await db.query("UPDATE ai_jobs SET status='ready' WHERE id=$1", [id])
      await db.query('INSERT INTO ai_results(id,job_id,proposal) VALUES($1,$2,$3)', [rid, id, proposal])
      return rid
    }
    const frames = makeFrames('grid', 2)
    const plan = { kind: 'storyboard', count: 2, frames, lead: role.id }
    for (const patch of [
      { lead: randomUUID() },
      { frames: frames.slice(1) },
      { frames: [frames[0], frames[0]] },
      { stable: true },
    ]) {
      await assert.rejects(submit({ ...plan, ...patch }), { status: 400 })
    }
    const side = await submit({ kind: 'character', target: role.id, view: 'side' })
    assert.match((await snapshot(side.id)).image!.prompt, /side profile/)
    const job = await submit(plan)
    assert.deepEqual((await snapshot(job.id)).story?.frames, frames)
    assert.notEqual(job.id, (await submit({ ...plan, frames: makeFrames('duo', 2) })).id)
    const proposed: Proposal = {
      schemaVersion: 1,
      panels: frames.map((frame, i) => ({
        frame,
        ratio: frame.ratio,
        characterRefs: i ? [role.id, other.id] : [role.id],
        sceneRef: null,
        action: i ? '栗子奔跑' : '栗子抬头',
        shot: '侧面',
        continuity: '',
        dialogue: [],
      })),
    }
    const rows = [
      { panelId: null, proposalIndex: 1, ratio: '2:1', shot: '近景', continuity: '白尾尖' },
      { panelId: null, proposalIndex: 0 },
    ]
    const data = {
      revision: chapter.revision,
      rows,
      remove: chapter.panels.map((p) => p.id),
      key: randomUUID(),
    }
    const bad = await finish(job.id, {
      schemaVersion: 1,
      panels: proposed.panels.map((p) => ({ ...p, frame: undefined })),
    })
    await assert.rejects(applyResult(bad, data), { code: 'STALE' })
    const result = await finish((await submit(plan)).id, proposed)
    await assert.rejects(applyResult(result, { ...data, rows: [{ ...rows[0], ratio: '10:1' }] }), {
      status: 400,
    })
    const adopted = await applyResult(result, data)
    assert.deepEqual(
      adopted.settings.specs.map((s) => s.ratio),
      ['2:1', '1:1'],
    )
    assert.deepEqual(
      adopted.chapter.panels.map((p) => p.frame?.start),
      [true, false],
    )
    assert.equal(comicPages(adopted.chapter.panels).length, 1)
    const draw = { kind: 'panel', revision: adopted.chapter.revision, target: adopted.chapter.panels[0].id }
    const first = await submit(draw)
    const second = await submit({ ...draw, target: adopted.chapter.panels[1].id })
    assert.equal(first.seed, second.seed)
    const image = (await snapshot(first.id)).image!
    assert.equal(image.ratio, '2:1')
    assert.match(image.prompt, /镜头：近景/)
    assert.match(image.prompt, /连续性：白尾尖/)
    assert.deepEqual(image.references, [role.image, other.image])
    assert.equal(image.fingerprints!.length, 2)
    assert.notEqual(first.id, (await submit({ ...draw, stable: false })).id)
    await assert.rejects(submit({ ...draw, stable: 'yes' }), { status: 400 })
    const edited = await saveSettings(start.id, {
      revision: draw.revision,
      settings: { ...adopted.settings, specs: adopted.settings.specs.map((s) => ({ ...s, ratio: '3:2' })) },
    })
    assert.equal(edited.chapter.panels[0].frame?.ratio, '3:2')
    const changed = await submit({ ...draw, revision: edited.chapter.revision })
    assert.notEqual(changed.id, first.id)
    assert.equal(changed.seed, first.seed)
    const legacy = await saveChapter(start.id, {
      ...edited.chapter,
      panels: edited.chapter.panels.map(({ frame, ...rest }) => rest),
    })
    assert.equal(legacy.panels[0].frame?.ratio, '3:2')
    legacy.panels[0].frame!.ratio = '3:4'
    const saved = await saveChapter(start.id, legacy)
    assert.equal((await getSettings(saved.id)).specs[0].ratio, '3:4')
    // 沿用当前角色和定稿，调整排版不作废生图，改颜色需重新生成。
    const drawManga = () =>
      transaction((client) =>
        visualSnapshot(
          client,
          saved,
          {
            kind: 'panel',
            key: randomUUID(),
            chapterId: saved.id,
            target: saved.panels[0].id,
            revision: saved.revision,
            stable: true,
          },
          true,
        ),
      )
    const frame = makeFrames('mangaSpread', 1)[0]
    saved.panels[0].frame = frame
    const mono = await drawManga()
    assert.match(mono.image!.prompt, /Monochrome only/)
    assert.match(mono.image!.prompt, /centre fold/)
    assert.doesNotMatch(mono.image!.prompt, /纸本水粉/)
    frame.manga = { x: 31, slant: 7, sfx: '飒' }
    assert.equal((await drawManga()).visual, mono.visual)
    frame.manga.color = true
    const color = await drawManga()
    assert.notEqual(color.visual, mono.visual)
    assert.match(color.image!.prompt, /Full color Japanese manga/)
    assert.equal(color.image!.seed, mono.image!.seed)
  },
)
