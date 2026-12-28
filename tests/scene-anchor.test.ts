import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWork, saveChapter } from '../lib/comics'
import { pool } from '../lib/db'
import { migrate } from '../lib/ai/db'
import { prepareImage, writeCandidate } from '../lib/ai/assets'
import { emptySpec, storeSpecs } from '../lib/ai/panels'
import { findSceneAnchor, isSceneCut } from '../lib/ai/scene-anchor'
import { digest } from '../lib/ai/validate'
import type { Panel } from '../lib/types'

test('换景指令只识别画面和连续性开头', () => {
  for (const mark of ['换景至', ' 换景到', '换景：', '换景 :']) {
    assert.ok(isSceneCut(mark + '街角', ''))
    assert.ok(isSceneCut('小满回头', mark + '街角'))
  }
  assert.equal(isSceneCut('导演说下一格换景至街角', '不换景'), false)
})

test('同场景续拍只用当前仍绑定的原始定稿镜头', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/manhua_test')
  const schema = 'anchor_' + randomUUID().replaceAll('-', '')
  url.searchParams.set('options', '-c search_path=' + schema)
  process.env.DATABASE_URL = url.href
  const dir = await mkdtemp(join(process.env.STUDIO_DATA_DIR!, 'anchor-'))
  process.env.STUDIO_DATA_DIR = dir
  const db = await pool().connect()
  await db.query('CREATE SCHEMA ' + schema)
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    db.release()
    await pool().end()
    await rm(dir, { recursive: true, force: true })
  })
  await migrate()
  const draft = await createWork({ title: '街角', template: 'daily', mode: 'single', topics: [], story: '' })
  const cast = [randomUUID(), randomUUID()]
  const sceneKey = digest(['真人', cast])
  const panels: Panel[] = ['落座', '抬头', '回望', '微笑'].map((description, i) => ({
    id: 'p' + i,
    description,
    dialogue: '',
    image: null,
  }))
  const rows = panels.map((p) => ({
    instance: randomUUID(),
    spec: { ...emptySpec(p.id), characterRefs: cast },
  }))
  const specs = rows.map((r) => r.spec)
  const originals: { url: string; fingerprint: string }[] = []
  for (const i of [1, 0]) {
    const job = randomUUID()
    const result = randomUUID()
    const image = await readFile('assets/star-' + (i + 1) + '.jpg')
    const fingerprint = createHash('sha256').update(image).digest('hex')
    const sceneSource = digest({ description: panels[i].description, shot: '', continuity: '', ratio: '4:3' })
    const snapshot = { instance: rows[i].instance, image: { sceneKey, sceneSource } }
    await db.query(
      `INSERT INTO ai_jobs(id,chapter_id,kind,target,digest,snapshot,status)
       VALUES ($1,$2,'panel',$3,$4,$5,'ready')`,
      [job, draft.id, panels[i].id, job, snapshot],
    )
    await db.query('INSERT INTO ai_results(id,job_id,image_sha256) VALUES ($1,$2,$3)', [
      result,
      job,
      fingerprint,
    ])
    await writeCandidate(result, image)
    const file = await prepareImage(result)
    await db.query('UPDATE ai_files SET committed=true WHERE id=$1', [file])
    const url = '/api/images/' + file
    await db.query(
      'INSERT INTO ai_applications(key,result_id,digest,next_image,revision) VALUES ($1,$2,$3,$4,2)',
      [randomUUID(), result, job, url],
    )
    panels[i].image = url
    originals[i] = { url, fingerprint }
  }
  const ch = await saveChapter(draft.id, { ...draft, panels })
  await storeSpecs(db, ch.id, rows)
  const find = (index: number) => findSceneAnchor(db, ch, specs, specs[index], sceneKey)
  await t.test('按当前阅读顺序而非采纳时间选第一张，不读取当前或未来镜头', async () => {
    assert.equal(await find(0), undefined)
    assert.deepEqual(await find(1), originals[0])
    assert.deepEqual(await find(2), originals[0])
    assert.equal(await find(3), undefined)
    assert.equal(await findSceneAnchor(db, ch, specs, specs[1], digest('黑白')), undefined)
    assert.equal(await findSceneAnchor(db, { ...ch, id: randomUUID() }, specs, specs[1], sceneKey), undefined)
  })
  await t.test('来源格改动作、镜头、连续性或画幅失效，只改对白和发言人仍能复用', async () => {
    const changed = structuredClone(ch)
    changed.panels[0].description = '跑出门'
    assert.equal(await findSceneAnchor(db, changed, specs, specs[1], sceneKey), undefined)
    assert.deepEqual(await findSceneAnchor(db, changed, specs, specs[2], sceneKey), originals[1])
    for (const patch of [{ shot: '远景' }, { continuity: '换景至海边' }, { ratio: '1:1' }] as const) {
      const edited = structuredClone(specs)
      Object.assign(edited[0], patch)
      assert.equal(await findSceneAnchor(db, ch, edited, edited[1], sceneKey), undefined)
    }
    const textOnly = structuredClone(specs)
    textOnly[0].speakers = [cast[0]]
    changed.panels[0] = { ...ch.panels[0], dialogue: '好久不见' }
    assert.deepEqual(await findSceneAnchor(db, changed, textOnly, textOnly[1], sceneKey), originals[0])
  })
  await t.test('同场景单人只匹配该角色，缺少场景编号时不跨连续两格无共同角色的断点', async () => {
    const solo = specs.map((s) => ({ ...s, characterRefs: [cast[0]] }))
    const soloKey = digest(['真人', [cast[0]]])
    await db.query('BEGIN')
    try {
      await storeSpecs(
        db,
        ch.id,
        rows.map((row, i) => ({ ...row, spec: solo[i] })),
      )
      await db.query(
        "UPDATE ai_jobs SET snapshot=jsonb_set(snapshot,'{image,sceneKey}',to_jsonb($1::text))",
        [soloKey],
      )
      assert.deepEqual(await findSceneAnchor(db, ch, solo, solo[1], soloKey), originals[0])
      solo[0].characterRefs = cast
      assert.equal(await findSceneAnchor(db, ch, solo, solo[1], soloKey), undefined)
    } finally {
      await db.query('ROLLBACK')
    }
    const cut = structuredClone(specs)
    cut[1].characterRefs = [cast[0]]
    cut[2].characterRefs = [cast[1]]
    const panels = structuredClone(ch.panels)
    panels[2].image = '/api/images/star-3'
    assert.equal(await findSceneAnchor(db, { ...ch, panels }, cut, cut[3], sceneKey), undefined)
  })
  await t.test('换景首格可以作为新起点，不跨待确认、空白描述、不同场景或无关角色', async () => {
    specs[1].continuity = '换景到车站'
    assert.equal(await find(1), undefined)
    assert.equal(await find(2), undefined)
    await db.query('BEGIN')
    try {
      const source = digest({ description: '抬头', shot: '', continuity: '换景到车站', ratio: '4:3' })
      await db.query(
        "UPDATE ai_jobs SET snapshot=jsonb_set(snapshot,'{image,sceneSource}',to_jsonb($1::text)) WHERE target='p1'",
        [source],
      )
      assert.deepEqual(await find(2), originals[1])
    } finally {
      await db.query('ROLLBACK')
      specs[1].continuity = ''
    }
    const boundaries = [{ needsReview: true }, { characterRefs: [randomUUID()] }, { sceneRef: randomUUID() }]
    for (const patch of boundaries) {
      const current = specs[1]
      specs[1] = { ...current, ...patch }
      assert.equal(await find(2), undefined)
      specs[1] = current
    }
    ch.panels[1].description = ' '
    assert.equal(await find(2), undefined)
    ch.panels[1].description = '抬头'
    ch.panels[0].image = originals[1].url
    assert.equal(await find(1), undefined)
    ch.panels[0].image = originals[0].url
  })
  await t.test('拒绝衍生镜头、额外构图参考、复核异常、退役实例和失去采纳关系的图片', async () => {
    for (const sql of [
      `UPDATE ai_jobs SET snapshot=jsonb_set(snapshot,'{image,sceneAnchor}','{}')`,
      `UPDATE ai_jobs SET snapshot=jsonb_set(snapshot,'{reference}','"extra"')`,
      `UPDATE ai_jobs SET snapshot=jsonb_set(snapshot,'{rendered}','{"castCheck":"flagged"}')`,
      `UPDATE ai_jobs SET snapshot=snapshot-'instance'`,
      `UPDATE ai_jobs SET snapshot=snapshot #- '{image,sceneSource}'`,
      'UPDATE ai_panel_specs SET instance=gen_random_uuid()',
      'UPDATE ai_panel_specs SET retired=true',
      'UPDATE ai_files SET committed=false',
      'UPDATE ai_results SET image_sha256=NULL',
      'DELETE FROM ai_applications',
      `INSERT INTO ai_applications(key,result_id,digest,restore,revision)
        SELECT gen_random_uuid(),result_id,digest,true,3 FROM ai_applications`,
    ]) {
      await db.query('BEGIN')
      try {
        await db.query(sql)
        assert.equal(await find(1), undefined, sql)
      } finally {
        await db.query('ROLLBACK')
      }
    }
  })
  await t.test('正式副本被改动或删除时回退到角色定稿', async () => {
    const path = join(dir, 'images', originals[0].url.slice(12) + '.jpg')
    await writeFile(path, 'changed')
    assert.equal(await find(1), undefined)
    await rm(path)
    assert.equal(await find(1), undefined)
  })
})
