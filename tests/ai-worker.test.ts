import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Pool } from 'pg'
import http from 'node:http'
import { getJob, listJobs } from '../lib/ai/jobs'
import sharp from 'sharp'
import { createWork, getChapter } from '../lib/comics'
import { pool } from '../lib/db'
import { AiFailure, type JobSnapshot, type Proposal } from '../lib/ai/types'

const answer: Proposal = {
  schemaVersion: 1,
  panels: [
    {
      shot: '全景',
      action: '星星',
      dialogue: [],
      continuity: '',
      ratio: '4:3',
      sceneRef: null,
      characterRefs: [],
    },
  ],
}

async function eventually(check: () => Promise<boolean>) {
  const until = Date.now() + 6_000
  while (!(await check())) {
    assert.ok(Date.now() < until, '任务未在期限内达到预期状态')
    await delay(30)
  }
}

test('本机串行任务、取消和中断恢复', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.equal(url.pathname, '/manhua_test')
  assert.equal(url.hostname, '127.0.0.1')
  assert.ok(process.env.STUDIO_DATA_DIR)
  const server = new Pool({ connectionString: url.href })
  const name = 'manhua_worker_test_' + randomUUID().replaceAll('-', '')
  await server.query('CREATE DATABASE ' + name)
  url.pathname = '/' + name
  process.env.DATABASE_URL = url.href
  process.env.STUDIO_AI = 'local'
  const dir = await mkdtemp(join(process.env.STUDIO_DATA_DIR, 'worker-'))
  process.env.STUDIO_DATA_DIR = dir
  const db = pool()
  let controller = new AbortController()
  let running: Promise<void> | undefined
  t.after(async () => {
    controller.abort()
    await running?.catch(() => {})
    await db.end()
    await server.query('DROP DATABASE ' + name)
    await server.end()
    await rm(dir, { recursive: true, force: true })
  })
  const chapter = await createWork({
    title: '夜空',
    story: '星星',
    topics: [],
    mode: 'single',
    template: 'free',
  })
  const { migrate } = await import('../lib/ai/db')
  const { cancelJob, runWorker, workerStatus } = await import('../lib/ai/worker')
  const { readCandidate } = await import('../lib/ai/assets')
  await assert.rejects(runWorker(controller.signal), { code: 'SCHEMA' })
  await migrate()

  async function enqueue(image = false) {
    const id = randomUUID()
    const input = image
      ? { image: { prompt: '星', ratio: '4:3' as const, seed: 2, references: [] } }
      : {
          story: {
            story: '星',
            topics: [],
            template: 'free' as const,
            count: 1,
            style: '',
            previous: '',
            characters: [],
            scenes: [],
          },
        }
    const snapshot: JobSnapshot = { ...input, recipe: 'test', visual: 'test' }
    await db.query(
      'INSERT INTO ai_jobs(id,chapter_id,kind,target,snapshot,digest) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, chapter.id, image ? 'panel' : 'storyboard', image ? chapter.panels[0].id : '', snapshot, id],
    )
    return id
  }
  async function state(id: string) {
    const { rows } = await db.query(
      'SELECT j.status,j.error,r.* FROM ai_jobs j LEFT JOIN ai_results r ON r.job_id=j.id WHERE j.id=$1',
      [id],
    )
    assert.equal(rows.length, 1)
    return rows[0]
  }
  const waitFor = (id: string, status: string) => eventually(async () => (await state(id)).status === status)

  const jpg = await sharp({ create: { width: 1024, height: 768, channels: 3, background: 'navy' } })
    .jpeg()
    .toBuffer()
  const providers = {
    inspectProviders: async () => ({ storyboard: null, image: null }),
    generateImage: async () => jpg,
    generateStory: async (_input: unknown, _signal: AbortSignal) => answer,
  }

  await t.test('缺少候选文件摘要列的旧库必须先升级', async () => {
    await db.query('ALTER TABLE ai_results DROP COLUMN image_sha256')
    try {
      await assert.rejects(runWorker(AbortSignal.abort(), { providers }), { code: 'SCHEMA' })
    } finally {
      await migrate()
    }
  })

  await t.test('升级后旧进程仍刷新 004 心跳时，不能把它当成支持角色复核的新版进程', async () => {
    await db.query('ALTER TABLE ai_worker DROP COLUMN cast_heartbeat_at')
    try {
      await assert.rejects(runWorker(AbortSignal.abort(), { providers }), { code: 'SCHEMA' })
    } finally {
      await migrate()
    }
    for (const last of [null, new Date(Date.now() - 1000)]) {
      await db.query('UPDATE ai_worker SET cast_heartbeat_at=$1', [last])
      await db.query(
        'UPDATE ai_worker SET heartbeat_at=clock_timestamp(), auto_heartbeat_at=clock_timestamp()',
      )
      const status = await workerStatus()
      assert.equal(status.online, false)
      assert.match(status.image!, /重启/)
    }
    await db.query('UPDATE ai_worker SET heartbeat_at=NULL, cast_heartbeat_at=NULL')
  })

  await t.test('工作进程重启会同步结束失败、已中断和已取消的自动批次', async () => {
    for (const end of ['failed', 'interrupted', 'canceled']) {
      const job = await enqueue()
      await db.query('UPDATE ai_jobs SET status=$1 WHERE id=$2', [end, job])
      const id = randomUUID()
      await db.query(
        `INSERT INTO ai_comic_runs(id, chapter_id, digest, revision, status, phase, job_id, total)
         VALUES ($1,$2,'test',1,'running','storyboard',$3,1)`,
        [id, chapter.id, job],
      )
      await runWorker(AbortSignal.abort(), { providers })
      const { rows } = await db.query('SELECT status FROM ai_comic_runs WHERE id=$1', [id])
      assert.equal(rows[0].status, end === 'canceled' ? 'canceled' : 'failed')
    }
  })

  await t.test('任务列表与详情只公开复核分类，旧记录及未知分类不泄露快照', async () => {
    const id = await enqueue(true)
    await cancelJob(id)
    for (const castIssue of ['props', 'expression', undefined, '私有复核文字']) {
      const invalid = castIssue === '私有复核文字'
      const rendered = {
        prompt: '私有绘图提示',
        source: 'local',
        castCheck: invalid ? '私有说明' : 'flagged',
        castIssue,
      }
      await db.query("UPDATE ai_jobs SET snapshot=jsonb_set(snapshot, '{rendered}', $1) WHERE id=$2", [
        rendered,
        id,
      ])
      const listed = (await listJobs(chapter.id)).find((j) => j.id === id)
      assert.ok(listed)
      assert.deepEqual(listed, await getJob(id))
      assert.equal(listed.castCheck, invalid ? null : 'flagged')
      assert.equal(listed.castIssue ?? null, castIssue === '私有复核文字' ? null : (castIssue ?? null))
      assert.doesNotMatch(JSON.stringify(listed), /私有|snapshot|rendered|prompt/)
    }
  })

  await t.test('排队时取消，不产生结果，也不影响下一任务', async () => {
    const skipped = await enqueue()
    const next = await enqueue()
    await cancelJob(skipped)
    await cancelJob(skipped)
    assert.equal((await state(skipped)).status, 'canceled')
    assert.equal((await state(next)).status, 'queued')
    assert.equal((await workerStatus()).online, false)
    running = runWorker(controller.signal, { providers })
    await waitFor(next, 'ready')
    assert.equal((await workerStatus()).online, true)
    assert.equal((await state(skipped)).id, null)
    // 完成先到，随后的取消不会撤回已交付结果。
    await cancelJob(next)
    assert.equal((await state(next)).status, 'ready')
    assert.deepEqual((await state(next)).proposal, answer)
    assert.equal((await state(next)).image_sha256, null)
    await assert.rejects(runWorker(controller.signal, { providers }), { code: 'WORKER_BUSY' })
  })

  await t.test('自动画格离线降级后只在私有快照记录实际绘图提示，手动任务仍用旧输入', async (t) => {
    const calls = t.mock.method(http, 'request', () => {
      throw new AiFailure('LM_OFFLINE', '测试本机离线')
    })
    const captured: string[] = []
    t.mock.method(providers, 'generateImage', async (input: { prompt: string }) => {
      captured.push(input.prompt)
      return jpg
    })
    const snapshot: JobSnapshot = {
      recipe: 'test',
      visual: 'test',
      image: { prompt: '完整输入', seed: 34, ratio: '4:3', references: ['/api/images/star-1'] },
      compact: {
        version: 1,
        checkCast: false,
        actors: [{ name: '小星', description: '金色小星星' }],
        action: '小星飞回了夜空',
        shot: '全景',
        scene: '',
        style: '',
        continuity: '',
        manga: false,
        spread: false,
        mono: false,
      },
    }
    const id = randomUUID()
    await db.query(
      "INSERT INTO ai_jobs(id,chapter_id,kind,target,snapshot,digest) VALUES ($1,$2,'panel',$3,$4,$5)",
      [id, chapter.id, chapter.panels[0].id, snapshot, id],
    )
    await waitFor(id, 'ready')
    const old = await enqueue(true)
    await waitFor(old, 'ready')
    assert.match(captured[0], /小星飞回了夜空/)
    assert.equal(captured[1], '星')
    assert.equal(calls.mock.callCount(), 1)
    const saved = (await db.query('SELECT snapshot FROM ai_jobs WHERE id=$1', [id])).rows[0].snapshot
    assert.equal(saved.image.prompt, '完整输入')
    assert.equal(saved.rendered.prompt, captured[0])
    const visible = await getJob(id)
    assert.equal(visible.compact, true)
    assert.doesNotMatch(JSON.stringify(visible), /小星飞回了夜空|完整输入/)
  })

  await t.test('运行中取消后先等模型停止，再调度下一格，迟到结果不落库', async () => {
    const stopped = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    providers.generateStory = async (_, signal) => {
      signal.addEventListener('abort', () => stopped.resolve(), { once: true })
      await release.promise
      return answer
    }
    const current = await enqueue()
    const next = await enqueue(true)
    try {
      await waitFor(current, 'running')
      await cancelJob(current)
      await eventually(async () => (await state(current)).status === 'canceling')
      await Promise.race([
        stopped.promise,
        delay(3000, null, { ref: false }).then(() => assert.fail('未通知推理停止')),
      ])
      assert.equal((await state(next)).status, 'queued')
    } finally {
      release.resolve()
    }
    await waitFor(next, 'ready')
    assert.equal((await state(current)).status, 'canceled')
    assert.equal((await state(current)).id, null)
    assert.deepEqual(await readCandidate((await state(next)).id), jpg)
    assert.equal((await state(next)).image_sha256, createHash('sha256').update(jpg).digest('hex'))
    assert.equal((await state(next)).proposal, null)
    assert.deepEqual(await getChapter(chapter.id), chapter)
  })

  await t.test('候选落盘前收到取消，不能交付或残留候选文件', async () => {
    const output = join(dir, 'ai-candidates')
    const before = await readdir(output)
    providers.generateImage = async () => {
      const { rows } = await db.query("SELECT id FROM ai_jobs WHERE status='running'")
      await cancelJob(rows[0].id)
      return jpg
    }
    const canceled = await enqueue(true)
    await waitFor(canceled, 'canceled')
    assert.equal((await state(canceled)).id, null)
    assert.deepEqual(await readdir(output), before)
    providers.generateImage = async () => jpg
  })

  await t.test('候选目录不可写，任务失败且不交付图片', async () => {
    const unwritable = join(dir, 'unwritable')
    await writeFile(unwritable, 'placeholder')
    process.env.STUDIO_DATA_DIR = unwritable
    try {
      const failed = await enqueue(true)
      await waitFor(failed, 'failed')
      assert.equal((await state(failed)).id, null)
    } finally {
      process.env.STUDIO_DATA_DIR = dir
    }
  })

  await t.test('任务返回前租约失效，不会发布过期提案', async () => {
    providers.generateStory = async () => {
      await db.query("UPDATE ai_jobs SET lease_until=now()-interval '1 minute' WHERE status='running'")
      return answer
    }
    const id = await enqueue()
    await waitFor(id, 'interrupted')
    assert.equal((await state(id)).id, null)
  })

  await t.test('异常信息不带出路径或提示词，失败不给草稿写入数据', async () => {
    providers.generateStory = async () => {
      throw Error('private-test-marker')
    }
    const failed = await enqueue()
    await waitFor(failed, 'failed')
    assert.doesNotMatch((await state(failed)).error, /private-test-marker/)
    assert.equal((await state(failed)).id, null)
    assert.deepEqual(await getChapter(chapter.id), chapter)
  })

  await t.test('无法确认模型停止时暂停派发，人工检查后才可恢复', async () => {
    providers.generateStory = async () => {
      throw new AiFailure('STOP_UNCERTAIN', '推理进程未确认退出')
    }
    const paused = assert.rejects(running!, { code: 'STOP_UNCERTAIN' })
    const unsafe = await enqueue()
    const pending = await enqueue(true)
    await paused
    running = undefined
    assert.equal((await state(unsafe)).id, null)
    assert.equal((await workerStatus()).online, false)
    assert.equal((await state(pending)).status, 'queued')
    await assert.rejects(runWorker(controller.signal, { providers }), { code: 'RECOVERY_REQUIRED' })
    controller = new AbortController()
    running = runWorker(controller.signal, { providers, recover: true })
    await waitFor(pending, 'ready')
    controller.abort()
    await running
    assert.equal((await workerStatus()).online, false)
  })

  await t.test('启动只清理超过一天的孤图、临时目录和未转正副本', async () => {
    const {
      rows: [result],
    } = await db.query('SELECT id FROM ai_results WHERE proposal IS NULL LIMIT 1')
    const old = new Date(Date.now() - 26 * 60 * 60 * 1000)
    const candidate = (id: string) => join(dir, 'ai-candidates', id + '.jpg')
    const stale = candidate(randomUUID())
    const current = candidate(randomUUID())
    const scratch = join(dir, 'ai', 'tmp', 'draw-123abc')
    const unrelated = join(dir, 'ai', 'tmp', 'other')
    await mkdir(scratch, { recursive: true })
    await mkdir(unrelated)
    await mkdir(join(dir, 'images'), { recursive: true })
    await writeFile(stale, jpg)
    await writeFile(current, jpg)
    for (const item of [candidate(result.id), stale, scratch, unrelated]) await utimes(item, old, old)
    async function copy(committed: boolean, created: Date) {
      const id = randomUUID()
      await db.query('INSERT INTO ai_files(id,result_id,committed,created_at) VALUES ($1,$2,$3,$4)', [
        id,
        result.id,
        committed,
        created,
      ])
      const file = join(dir, 'images', id + '.jpg')
      await writeFile(file, jpg)
      return file
    }
    const pending = await copy(false, old)
    const recent = await copy(false, new Date())
    const published = await copy(true, old)
    controller = new AbortController()
    running = runWorker(controller.signal, { providers })
    await eventually(async () => (await workerStatus()).online)
    controller.abort()
    await running
    for (const file of [stale, scratch, pending]) await assert.rejects(access(file), { code: 'ENOENT' })
    for (const file of [candidate(result.id), unrelated, current, recent, published]) await access(file)
    assert.equal((await db.query('SELECT * FROM ai_files')).rowCount, 2)
  })

  await t.test('重新启动发现失联任务，保留未开始的任务并等待确认', async () => {
    const first = await enqueue()
    const second = await enqueue()
    const next = await enqueue(true)
    await db.query(
      `UPDATE ai_jobs SET status=CASE WHEN id=$1 THEN 'running' ELSE 'canceling' END,
      lease_until=clock_timestamp()+interval '20 seconds' WHERE id IN ($1,$2)`,
      [first, second],
    )
    await db.query("UPDATE ai_worker SET heartbeat_at=clock_timestamp()-interval '40 seconds'")
    assert.equal((await workerStatus()).online, false)
    controller = new AbortController()
    await assert.rejects(runWorker(controller.signal, { providers }), { code: 'RECOVERY_REQUIRED' })
    assert.equal((await state(first)).status, 'interrupted')
    assert.equal((await state(second)).status, 'canceled')
    assert.equal((await state(next)).status, 'queued')
    await assert.rejects(cancelJob(randomUUID()), { status: 404 })
    assert.deepEqual(await getChapter(chapter.id), chapter)
    await cancelJob(next)
  })

  await t.test('代次改变后旧执行器不交付，也不再领取任务', async () => {
    const current = await enqueue()
    const next = await enqueue(true)
    providers.generateStory = async () => {
      await db.query('UPDATE ai_jobs SET generation=generation+1 WHERE id=$1', [current])
      return answer
    }
    controller = new AbortController()
    const expiry = setTimeout(() => controller.abort(), 2000)
    try {
      running = runWorker(controller.signal, { providers, recover: true })
      await assert.rejects(running, { code: 'WORKER_LOST' })
    } finally {
      clearTimeout(expiry)
    }
    assert.equal((await state(current)).id, null)
    assert.equal((await state(current)).status, 'running')
    assert.equal((await state(next)).status, 'queued')
  })
})
