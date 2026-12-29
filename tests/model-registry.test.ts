import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  defaultImageModel,
  imageModels,
  isImageModel,
  modelDigestKey,
  parseImageModelConfig,
  resolveModelConfigSafe,
  type ImageModelConfig,
} from '../lib/ai/models'

const validateImageModelConfig = (raw: unknown) =>
  parseImageModelConfig(raw, (msg) => {
    throw new AiFailure('INVALID_INPUT', msg)
  })
const resolveModelConfig = (cfg?: ImageModelConfig) => resolveModelConfigSafe(cfg)
import { buildConfigOverride, drawArgs } from '../lib/ai/providers/draw-things'
import { AiFailure, type ImageInput } from '../lib/ai/types'
import { pool } from '../lib/db'
import { createWork, getChapter } from '../lib/comics'
import { getSettings, saveSettings } from '../lib/ai/settings'
import { snapshot } from '../lib/ai/visual'
import { migrate, transaction } from '../lib/ai/db'
import { queueJob } from '../lib/ai/jobs'
import { workerStatus } from '../lib/ai/status'

test('模型注册表包含 4B / 9B KV / Qwen 2.1 且默认值保持 4B', () => {
  assert.equal(defaultImageModel, 'flux4b')
  assert.deepEqual(Object.keys(imageModels), ['flux4b', 'flux9b_kv', 'qwen21'])
  assert.equal(isImageModel('flux4b'), true)
  assert.equal(isImageModel('flux9b_kv'), true)
  assert.equal(isImageModel('qwen21'), true)
  assert.equal(isImageModel('unknown'), false)
  assert.equal(imageModels.qwen21.commercialOk, false)
  assert.equal(imageModels.flux4b.commercialOk, true)
})

test('配置校验拒绝未知模型、越界参数与未知 LoRA', () => {
  assert.equal(validateImageModelConfig(undefined), undefined)
  assert.equal(validateImageModelConfig({ model: 'flux4b' }), undefined)
  assert.equal(
    validateImageModelConfig({ model: 'flux4b', steps: 4, cfg: 1, lora: null }),
    undefined,
  )
  assert.deepEqual(validateImageModelConfig({ model: 'flux9b_kv' }), { model: 'flux9b_kv' })
  assert.deepEqual(
    validateImageModelConfig({
      model: 'qwen21',
      steps: 40,
      cfg: 1,
      shift: 1,
      sampler: 16,
      resolutionDependentShift: true,
      lora: { id: 'chatrlabs-omni', weight: 0.8 },
    }),
    {
      model: 'qwen21',
      lora: { id: 'chatrlabs-omni', weight: 0.8 },
    },
  )

  for (const bad of [
    { model: 'evil' },
    { model: 'flux4b', steps: 0 },
    { model: 'flux4b', steps: 81 },
    { model: 'flux4b', steps: 4.5 },
    { model: 'flux4b', cfg: -1 },
    { model: 'flux4b', cfg: 21 },
    { model: 'qwen21', shift: 11 },
    { model: 'qwen21', sampler: 99 },
    { model: 'qwen21', lora: { id: 'not-registered', weight: 1 } },
    { model: 'qwen21', lora: { id: 'chatrlabs-omni', weight: 2.5 } },
    { model: 'flux4b', lora: { id: 'chatrlabs-omni', weight: 1 } },
    { model: 'flux4b', extra: true },
  ]) {
    assert.throws(() => validateImageModelConfig(bad), AiFailure)
  }
})

test('modelDigestKey 保证旧版/默认 4B 返回 undefined，非默认模型和 LoRA 生成稳定摘要键', () => {
  assert.equal(modelDigestKey(undefined), undefined)
  assert.equal(modelDigestKey({ model: 'flux4b' }), undefined)
  assert.equal(modelDigestKey({ model: 'flux4b', steps: 4, cfg: 1 }), undefined)
  assert.notEqual(modelDigestKey({ model: 'flux4b', steps: 8 }), undefined)
  assert.deepEqual(modelDigestKey({ model: 'flux9b_kv' }), { model: 'flux9b_kv' })
  assert.deepEqual(
    modelDigestKey({ model: 'qwen21', lora: { id: 'chatrlabs-omni', weight: 1 } }),
    { model: 'qwen21', lora: { id: 'chatrlabs-omni', weight: 1 } },
  )
})

test('drawArgs 对默认 4B 保持原参数不变，对 9B KV 与 Qwen 2.1 + LoRA 正确输出参数与 config-file', () => {
  const base: ImageInput = {
    prompt: 'A quiet room with two white ceramic cups.',
    ratio: '1:1',
    seed: 42,
    references: [],
  }
  const legacyArgs = drawArgs(base)
  assert.equal(legacyArgs[legacyArgs.indexOf('--model') + 1], 'flux_2_klein_4b_q6p.ckpt')
  assert.equal(legacyArgs[legacyArgs.indexOf('--steps') + 1], '4')
  assert.equal(legacyArgs[legacyArgs.indexOf('--cfg') + 1], '1')
  assert.equal(legacyArgs.includes('--config-file'), false)

  const kvArgs = drawArgs({ ...base, modelConfig: { model: 'flux9b_kv' } })
  assert.equal(kvArgs[kvArgs.indexOf('--model') + 1], 'flux_2_klein_9b_kv_i8x.ckpt')
  assert.equal(kvArgs[kvArgs.indexOf('--steps') + 1], '4')
  assert.equal(kvArgs.includes('--config-file'), false)

  const qwenConfig = resolveModelConfig({
    model: 'qwen21',
    lora: { id: 'chatrlabs-omni', weight: 1 },
  })
  const qwenArgs = drawArgs({ ...base, modelConfig: { model: 'qwen21', lora: { id: 'chatrlabs-omni', weight: 1 } } })
  assert.equal(qwenArgs[qwenArgs.indexOf('--model') + 1], imageModels.qwen21.file)
  assert.equal(qwenArgs[qwenArgs.indexOf('--steps') + 1], '40')
  assert.equal(qwenArgs[qwenArgs.indexOf('--cfg') + 1], '1')
  assert.equal(qwenArgs[qwenArgs.indexOf('--config-file') + 1], 'config.json')
  // 不得将用户提示词或内联 JSON 放入命令行参数
  assert.equal(qwenArgs.includes('--config-json'), false)
  assert.ok(!qwenArgs.some((a) => a.includes('white ceramic cups')))

  assert.deepEqual(buildConfigOverride(qwenConfig), {
    sampler: 16,
    steps: 40,
    guidanceScale: 1,
    shift: 1,
    resolutionDependentShift: true,
    loras: [{ file: 'chatrlabs_omni_lora_v0.1_bf16_lora_f16.ckpt', weight: 1, mode: 'all' }],
  })
  assert.deepEqual(buildConfigOverride(resolveModelConfig({ model: 'qwen21' })), {
    sampler: 16,
    steps: 40,
    guidanceScale: 1,
    shift: 1,
    resolutionDependentShift: true,
    loras: [],
  })
  assert.equal(buildConfigOverride(resolveModelConfig({ model: 'flux4b' })), null)
})

test('settings 与 snapshot 正确持久化并隔离不同模型的候选摘要', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  const schema = 'model_' + randomUUID().replaceAll('-', '')
  url.searchParams.set('options', '-c search_path=' + schema)
  process.env.DATABASE_URL = url.toString()
  const db = pool()
  await db.query('CREATE SCHEMA ' + schema)
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    await db.end()
  })
  await migrate()
  const ch = await createWork({
    title: '模型注册表测试',
    mode: 'single',
    template: 'daily',
    topics: [],
    story: '两人在和室对视。',
  })
  const initial = await getSettings(ch.id)

  // 1) 默认省略 imageModel 与显式 flux4b 产生的 visual 摘要完全一致
  const snapDefault = await transaction((db) =>
    snapshot(db, ch, {
      kind: 'panel',
      key: randomUUID(),
      chapterId: ch.id,
      revision: ch.revision,
      target: ch.panels[0].id,
      instruction: '',
      reference: null,
    }),
  )
  assert.equal(snapDefault.image?.modelConfig, undefined)

  // 2) 保存 flux9b_kv 到本话设定
  const updated = await saveSettings(ch.id, {
    revision: ch.revision,
    settings: { ...initial, imageModel: { model: 'flux9b_kv' } },
  })
  assert.deepEqual(updated.settings.imageModel, { model: 'flux9b_kv' })

  const snapKv = await transaction((db) =>
    snapshot(db, updated.chapter, {
      kind: 'panel',
      key: randomUUID(),
      chapterId: ch.id,
      revision: updated.chapter.revision,
      target: updated.chapter.panels[0].id,
      instruction: '',
      reference: null,
    }),
  )
  assert.deepEqual(snapKv.image?.modelConfig, { model: 'flux9b_kv' })
  assert.notEqual(snapKv.visual, snapDefault.visual)

  // 3) 非法模型配置被拒绝，不改动数据库修订号
  await assert.rejects(
    saveSettings(ch.id, {
      revision: updated.chapter.revision,
      settings: { ...updated.settings, imageModel: { model: 'bad-model' } },
    }),
    AiFailure,
  )
  const afterReject = (await getChapter(ch.id))!
  assert.equal(afterReject.revision, updated.chapter.revision)

  // 4) 切回默认 flux4b 时不写入冗余 imageModel 字段
  const reverted = await saveSettings(ch.id, {
    revision: afterReject.revision,
    settings: { ...updated.settings, imageModel: { model: 'flux4b' } },
  })
  assert.equal(reverted.settings.imageModel, undefined)
  const { rows } = await pool().query<{ content: Record<string, unknown> }>(
    `SELECT p.content FROM ai_chapter_settings s JOIN ai_profiles p ON s.profile_id=p.id WHERE s.chapter_id=$1`,
    [ch.id],
  )
  assert.equal(Object.hasOwn(rows[0].content, 'imageModel'), false)

  // 5) variant 1..4 批量抽卡可同时入队不触发去重冲突，且保持 visual 摘要稳定可采纳
  const panelId = reverted.chapter.panels[0].id
  const jobIds = await transaction(async (tx) => {
    const ids: string[] = []
    for (const variant of [1, 2, 3, 4]) {
      ids.push(
        await queueJob(tx, reverted.chapter, {
          kind: 'panel',
          key: randomUUID(),
          chapterId: ch.id,
          revision: reverted.chapter.revision,
          target: panelId,
          instruction: '',
          reference: null,
          variant,
        }),
      )
    }
    return ids
  })
  assert.equal(new Set(jobIds).size, 4)
  const { rows: queuedRows } = await db.query<{ visual: string; seed: string }>(
    `SELECT snapshot->>'visual' AS visual, snapshot->'image'->>'seed' AS seed
     FROM ai_jobs WHERE id = ANY($1::uuid[])`,
    [jobIds],
  )
  assert.equal(new Set(queuedRows.map((r) => r.visual)).size, 1)

  // 6) workerStatus 透传 available_models 按模型可用性
  await db.query(
    `UPDATE ai_worker
     SET heartbeat_at=clock_timestamp(), cast_heartbeat_at=clock_timestamp(),
         paused=false, available_models=$1::jsonb
     WHERE singleton`,
    [JSON.stringify({ flux4b: null, flux9b_kv: '缺少模型文件', qwen21: null })],
  )
  const st = await workerStatus()
  assert.equal(st.online, true)
  assert.equal(st.models?.flux4b, null)
  assert.equal(st.models?.flux9b_kv, '缺少模型文件')
  assert.equal(st.models?.qwen21, null)
})
