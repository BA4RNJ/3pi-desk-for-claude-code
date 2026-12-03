import test from 'node:test'
import assert from 'node:assert/strict'
import {
  UNKNOWN_MODEL_CONTEXT_WINDOW,
  applyContextWindowOverride,
  findModelOption,
  hasContextWindows,
  mergeModelCatalogs,
  normalizeContextWindow,
  normalizeModelKey,
  readModelContextWindow
} from '../src/shared/model-context.ts'

test('reads context windows from common catalog shapes', () => {
  assert.equal(readModelContextWindow({ limit: { context: 1_000_000 } }), 1_000_000)
  assert.equal(readModelContextWindow({ context_length: 131_072 }), 131_072)
  assert.equal(readModelContextWindow({ max_model_len: '262144' }), 262_144)
  assert.equal(readModelContextWindow({ top_provider: { context_length: 200_000 } }), 200_000)
  assert.equal(
    readModelContextWindow({ model_info: { max_context_length: 1_048_576 } }),
    1_048_576
  )
  assert.equal(readModelContextWindow({ metadata: { context_window: '128K' } }), 128_000)
  assert.equal(readModelContextWindow({ extra: { nested: { context_window: '1M' } } }), 1_000_000)
})

test('never mistakes the output limit for the context window', () => {
  assert.equal(readModelContextWindow({ max_tokens: 8_192, limit: {} }), undefined)
  assert.equal(
    readModelContextWindow({ max_tokens: 8_192, limit: { output: 4_096 } }),
    undefined
  )
})

test('normalizes numbers, separators and shorthand', () => {
  assert.equal(normalizeContextWindow(1_000_000), 1_000_000)
  assert.equal(normalizeContextWindow('1,000,000'), 1_000_000)
  assert.equal(normalizeContextWindow('128K'), 128_000)
  assert.equal(normalizeContextWindow('1.5M'), 1_500_000)
  assert.equal(normalizeContextWindow('  '), undefined)
  assert.equal(normalizeContextWindow(12), undefined)
})

test('matches model ids across provider prefixes and [1m] suffixes', () => {
  const models = [
    { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', contextWindow: 1_000_000 }
  ]
  assert.equal(findModelOption(models, 'deepseek-v4.1-flash')?.contextWindow, 1_000_000)
  assert.equal(findModelOption(models, 'deepseek-v4.1-flash[1m]')?.contextWindow, 1_000_000)
  assert.equal(normalizeModelKey('anthropic/claude-sonnet-5'), 'claude-sonnet-5')
})

test('merges sparse and rich catalogs without losing metadata', () => {
  const sparse = [{ id: 'glm-5.3', name: 'GLM-5.3' }]
  const rich = [{ id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 200_000, maxOutput: 64_000 }]
  const onlyRich = [{ id: 'gpt-6-luna', name: 'GPT-6 Luna', contextWindow: 400_000 }]
  const merged = mergeModelCatalogs(sparse, [...rich, ...onlyRich])
  assert.equal(merged.length, 2)
  assert.equal(merged[0].contextWindow, 200_000)
  assert.equal(merged[0].maxOutput, 64_000)
  assert.equal(merged[1].id, 'gpt-6-luna')
  assert.equal(hasContextWindows(merged), true)
  assert.equal(hasContextWindows(sparse), false)
})

test('corrects the CLI 200k assumption with a known provider window', () => {
  const reported = {
    used: 50_000,
    max: UNKNOWN_MODEL_CONTEXT_WINDOW,
    percentage: 25,
    model: 'deepseek-v4.1-flash'
  }
  const corrected = applyContextWindowOverride(reported, {
    window: 1_000_000,
    source: 'catalog'
  })
  assert.equal(corrected.max, 1_000_000)
  assert.equal(corrected.percentage, 5)
})

test('user overrides always win, including smaller windows', () => {
  const corrected = applyContextWindowOverride(
    { used: 64_000, max: 1_000_000, percentage: 6 },
    { window: 128_000, source: 'user' }
  )
  assert.equal(corrected.max, 128_000)
  assert.equal(corrected.percentage, 50)
})

test('keeps a window the CLI actually recognized', () => {
  const reported = { used: 10_000, max: 400_000, percentage: 3 }
  const corrected = applyContextWindowOverride(reported, { window: 200_000, source: 'catalog' })
  assert.equal(corrected.max, 400_000)
  assert.equal(corrected.percentage, 3)

  const recognizedLong = applyContextWindowOverride(
    { used: 10_000, max: 1_000_000, percentage: 1 },
    { window: 200_000, source: 'catalog' }
  )
  assert.equal(recognizedLong.max, 1_000_000)
})

test('corrects the 200k assumption downward too', () => {
  const corrected = applyContextWindowOverride(
    { used: 64_000, max: UNKNOWN_MODEL_CONTEXT_WINDOW, percentage: 32 },
    { window: 128_000, source: 'catalog' }
  )
  assert.equal(corrected.max, 128_000)
  assert.equal(corrected.percentage, 50)
})

test('leaves the report untouched when no window is known', () => {
  const reported = { used: 10_000, max: UNKNOWN_MODEL_CONTEXT_WINDOW, percentage: 5 }
  assert.deepEqual(applyContextWindowOverride(reported, undefined), reported)
})
