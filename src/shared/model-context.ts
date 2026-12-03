import type { ContextUsage, ModelOption } from './types'

/**
 * Claude Code assumes this window for model IDs it does not recognize. A
 * session that has no better information therefore reports 200k for every
 * third-party model, even when the provider serves 1M tokens.
 */
export const UNKNOWN_MODEL_CONTEXT_WINDOW = 200_000

export type ContextWindowSource = 'user' | 'catalog' | 'preset'

export interface ResolvedContextWindow {
  window: number
  /**
   * `user`   - explicitly configured in 3PI Desk (always authoritative).
   * `catalog` - discovered from the provider's model list.
   * `preset` - shipped defaults for a known provider/model.
   */
  source: ContextWindowSource
}

export function normalizeContextWindow(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 1024 ? Math.round(value) : undefined
  }
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const shorthand = /^([\d.]+)\s*([kKmM])$/.exec(trimmed)
  if (shorthand) {
    const multiplier = shorthand[2].toLowerCase() === 'm' ? 1_000_000 : 1_000
    const parsed = Number(shorthand[1]) * multiplier
    return Number.isFinite(parsed) && parsed >= 1024 ? Math.round(parsed) : undefined
  }
  const parsed = Number(trimmed.replace(/[,_\s]/g, ''))
  return Number.isFinite(parsed) && parsed >= 1024 ? Math.round(parsed) : undefined
}

const CONTEXT_KEYS = new Set([
  'context_length',
  'context_window',
  'context_size',
  'context_window_size',
  'max_context_length',
  'max_context_window',
  'max_model_len',
  'max_input_tokens',
  'input_token_limit',
  'max_sequence_length',
  'max_seq_len',
  'n_ctx',
  'n_ctx_train',
  'contextlength',
  'contextwindow'
])

const CONTEXT_PATHS = [
  ['limit', 'context'],
  ['limit', 'context_window'],
  ['limit', 'max_context_length'],
  ['limits', 'context'],
  ['limits', 'context_window'],
  ['top_provider', 'context_length'],
  ['top_provider', 'max_context_length'],
  ['model_info', 'context_length'],
  ['model_info', 'max_context_length'],
  ['metadata', 'context_length'],
  ['metadata', 'context_window'],
  ['capabilities', 'context_window'],
  ['spec', 'context_window'],
  ['config', 'context_length'],
  ['architecture', 'context_length']
]

const SKIPPED_BRANCHES = new Set([
  'cost',
  'pricing',
  'price',
  'usage',
  'tokenizer',
  'parameters'
])

function readPath(raw: Record<string, unknown>, path: string[]): unknown {
  let current: unknown = raw
  for (const key of path) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return current
}

function scanForContextWindow(
  value: unknown,
  depth: number
): number | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 3) {
    return undefined
  }
  const record = value as Record<string, unknown>
  for (const [key, child] of Object.entries(record)) {
    const normalizedKey = key.toLowerCase()
    if (SKIPPED_BRANCHES.has(normalizedKey)) continue
    if (CONTEXT_KEYS.has(normalizedKey)) {
      const parsed = normalizeContextWindow(child)
      if (parsed !== undefined) return parsed
    }
    if (child && typeof child === 'object' && !Array.isArray(child)) {
      const nested = scanForContextWindow(child, depth + 1)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

/**
 * Reads a context window from the many shapes model catalogs use. Providers
 * expose `limit.context`, `context_length`, `max_model_len`, nested
 * `model_info` blocks, and shorthand strings such as `"1M"`.
 */
export function readModelContextWindow(raw: Record<string, unknown>): number | undefined {
  for (const path of CONTEXT_PATHS) {
    const parsed = normalizeContextWindow(readPath(raw, path))
    if (parsed !== undefined) return parsed
  }
  for (const key of CONTEXT_KEYS) {
    const parsed = normalizeContextWindow(raw[key])
    if (parsed !== undefined) return parsed
  }
  return scanForContextWindow(raw, 0)
}

export function normalizeModelKey(id: string): string {
  const trimmed = id.trim().toLowerCase().replace(/\[(1|2)m\]$/, '')
  const slash = trimmed.lastIndexOf('/')
  return slash === -1 ? trimmed : trimmed.slice(slash + 1)
}

export function findModelOption(
  models: ModelOption[],
  id?: string
): ModelOption | undefined {
  if (!id) return undefined
  const needle = id.trim()
  if (!needle) return undefined
  const normalized = normalizeModelKey(needle)
  return models.find(
    (model) =>
      model.id === needle ||
      model.name === needle ||
      model.id === needle.split('/').at(-1) ||
      normalizeModelKey(model.id) === normalized
  )
}

function fillModelOption(target: ModelOption, source: ModelOption): void {
  if ((!target.name || target.name === target.id) && source.name) {
    target.name = source.name
  }
  if (!target.description && source.description) target.description = source.description
  if (target.contextWindow === undefined && source.contextWindow !== undefined) {
    target.contextWindow = source.contextWindow
  }
  if (target.maxOutput === undefined && source.maxOutput !== undefined) {
    target.maxOutput = source.maxOutput
  }
  if (target.effortLevels === undefined && source.effortLevels !== undefined) {
    target.effortLevels = source.effortLevels
  }
  if (target.supportsImages === undefined && source.supportsImages !== undefined) {
    target.supportsImages = source.supportsImages
  }
  if (target.pricing === undefined && source.pricing !== undefined) {
    target.pricing = source.pricing
  }
}

/**
 * Union two catalogs, filling gaps in the primary entries instead of letting
 * an endpoint that omits context metadata hide what another endpoint knows.
 */
export function mergeModelCatalogs(
  primary: ModelOption[],
  secondary: ModelOption[]
): ModelOption[] {
  const merged = primary.map((model) => ({ ...model }))
  const byKey = new Map<string, ModelOption>()
  for (const model of merged) byKey.set(normalizeModelKey(model.id), model)
  for (const model of secondary) {
    const key = normalizeModelKey(model.id)
    const existing = byKey.get(key)
    if (existing) {
      fillModelOption(existing, model)
      continue
    }
    const copy = { ...model }
    merged.push(copy)
    byKey.set(key, copy)
  }
  return merged
}

export function hasContextWindows(models: ModelOption[]): boolean {
  return models.length > 0 && models.every((model) => model.contextWindow !== undefined)
}

/**
 * Corrects the window reported by Claude Code. The CLI's 200k is an
 * unknown-model assumption, not a measurement, so a provider/catalog value
 * replaces it. Values the CLI recognizes are left alone unless the user
 * explicitly configured a window for that model.
 */
export function applyContextWindowOverride(
  reported: ContextUsage,
  resolved?: ResolvedContextWindow
): ContextUsage {
  if (!resolved || !(resolved.window > 0)) return reported
  const shouldOverride =
    resolved.source === 'user' ||
    !(reported.max > 0) ||
    reported.max === UNKNOWN_MODEL_CONTEXT_WINDOW
  const max = shouldOverride ? resolved.window : reported.max
  const percentage =
    max > 0 ? Math.min(100, Math.round((reported.used / max) * 100)) : reported.percentage
  return { ...reported, max, percentage }
}
