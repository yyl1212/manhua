import test from 'node:test'
import assert from 'node:assert/strict'
import { applyQuickFix, modelLabel, modelSummaryText, quickFixes } from '../lib/ai/quick-fix'

test('快捷修复覆盖全部 8 类 CastIssue 且不重复拼接或超长', () => {
  assert.equal(quickFixes.length, 8)
  const action = quickFixes.find((f) => f.issue === 'action')!
  const first = applyQuickFix('', action)
  assert.equal(first, action.instruction)
  assert.equal(applyQuickFix(first, action), first)

  const props = quickFixes.find((f) => f.issue === 'props')!
  const combined = applyQuickFix('只画背影。', props)
  assert.equal(combined, `只画背影。 ${props.instruction}`)

  const long = '字'.repeat(495)
  assert.equal(applyQuickFix(long, action), long)
})

test('模型摘要与短名称符合默认值及 LoRA 开关状态', () => {
  assert.equal(modelSummaryText(undefined), '4 步 · CFG 1')
  assert.equal(modelSummaryText({ model: 'flux9b_kv' }), '4 步 · CFG 1')
  assert.equal(modelSummaryText({ model: 'qwen21' }), '40 步 · CFG 1 · Shift 1 · LoRA 关')
  assert.equal(
    modelSummaryText({ model: 'qwen21', lora: { id: 'chatrlabs-omni', weight: 0.8 } }),
    '40 步 · CFG 1 · Shift 1 · LoRA 0.80',
  )
  assert.equal(modelLabel(undefined), '4B 快稿')
  assert.equal(modelLabel('flux9b_kv'), '9B KV')
  assert.equal(modelLabel('qwen21'), 'Qwen 2.1')
})
