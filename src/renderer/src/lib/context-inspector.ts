import type { ContextUsage, ModelOption } from '../../../shared/types'
import type { TokenUsage, ToolBlock, UIMessage } from '../types'
import { findModel, summarizeUsage } from './usage'

export type ContextCategoryKey =
  | 'system'
  | 'files'
  | 'tools'
  | 'assistant'
  | 'user'

export interface ContextCategorySlice {
  key: ContextCategoryKey
  label: string
  tokens: number
  percentage: number
  count: number
}

export interface ContextHotspotItem {
  id: string
  messageId: string
  kind: 'file' | 'tool' | 'assistant' | 'user'
  title: string
  subtitle: string
  tokens: number
  sharePercent: number
}

export interface ContextInspectionReport {
  usedTokens: number
  maxTokens: number
  fillPercentage: number
  cacheReadTokens: number
  cacheCreationTokens: number
  cacheHitRate: number
  turnCount: number
  toolCallCount: number
  categories: ContextCategorySlice[]
  hotspots: ContextHotspotItem[]
}

/**
 * Rough token estimator for mixed CJK + ASCII/code content.
 * CJK characters average ~0.7 tokens/char, ASCII/code averages ~0.27 tokens/char.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0x2e80 && code <= 0x9fff) cjk += 1
  }
  const ascii = Math.max(0, text.length - cjk)
  return Math.max(1, Math.round(cjk * 0.7 + ascii * 0.27))
}

function stringField(input: Record<string, unknown>, key: string): string {
  const val = input[key]
  return typeof val === 'string' ? val : ''
}

function isFileTool(name: string): boolean {
  return (
    name === 'Read' ||
    name === 'Edit' ||
    name === 'MultiEdit' ||
    name === 'Write' ||
    name === 'NotebookEdit'
  )
}

function summarizeToolTarget(tool: ToolBlock): string {
  const { name, input } = tool
  if (isFileTool(name)) {
    return stringField(input, 'file_path') || stringField(input, 'path') || name
  }
  if (name === 'Bash') {
    return stringField(input, 'command').split('\n')[0] || 'Bash'
  }
  if (name === 'Grep' || name === 'Glob') {
    return stringField(input, 'pattern') || name
  }
  if (name === 'WebFetch') return stringField(input, 'url') || name
  if (name === 'WebSearch' || name === 'mcp__3pi-web-search__web_search') {
    return stringField(input, 'query') || 'web_search'
  }
  if (name === 'Agent' || name === 'Task') {
    return stringField(input, 'description') || stringField(input, 'subagent_type') || name
  }
  return name
}

export function inspectContext(options: {
  messages: UIMessage[]
  context?: ContextUsage
  usage?: Record<string, TokenUsage>
  modelId?: string
  models: ModelOption[]
}): ContextInspectionReport {
  const { messages, context, usage, modelId, models } = options
  const modelMeta = findModel(models, context?.model || modelId)
  const usageSummary = summarizeUsage(usage, models)

  let rawFilesTokens = 0
  let rawToolsTokens = 0
  let rawAssistantTokens = 0
  let rawUserTokens = 0

  let filesCount = 0
  let toolsCount = 0
  let assistantCount = 0
  let userCount = 0

  const rawHotspots: Array<Omit<ContextHotspotItem, 'sharePercent'>> = []

  for (const message of messages) {
    if (message.role === 'user') {
      userCount += 1
      let msgTokens = estimateTextTokens(message.text)
      if (message.attachments) {
        for (const attachment of message.attachments) {
          if (attachment.kind === 'text') {
            msgTokens += estimateTextTokens(attachment.text)
          } else if (attachment.kind === 'image') {
            msgTokens += 1100
          } else if (attachment.kind === 'document') {
            msgTokens += 1800
          }
        }
      }
      rawUserTokens += msgTokens
      if (msgTokens >= 120) {
        rawHotspots.push({
          id: `user-${message.id}`,
          messageId: message.id,
          kind: 'user',
          title: message.text.trim().slice(0, 64) || '（用户附件消息）',
          subtitle: message.attachments?.length
            ? `${message.attachments.length} 个附件`
            : '',
          tokens: msgTokens
        })
      }
      continue
    }

    if (message.role === 'assistant') {
      assistantCount += 1
      let replyTextTokens = 0
      let replyPreview = ''
      for (const block of message.blocks) {
        if (block.kind === 'text' || block.kind === 'thinking') {
          const t = estimateTextTokens(block.text)
          replyTextTokens += t
          if (!replyPreview && block.kind === 'text' && block.text.trim()) {
            replyPreview = block.text.trim().slice(0, 64)
          }
          continue
        }
        if (block.kind === 'tool') {
          const inputStr = block.inputJson || JSON.stringify(block.input || {})
          const resultStr = block.result || ''
          const imageBonus = (block.images?.length || 0) * 1100
          const blockTokens =
            estimateTextTokens(inputStr) + estimateTextTokens(resultStr) + imageBonus + 18

          if (isFileTool(block.name)) {
            rawFilesTokens += blockTokens
            filesCount += 1
            rawHotspots.push({
              id: `tool-${block.id}`,
              messageId: message.id,
              kind: 'file',
              title: summarizeToolTarget(block),
              subtitle: block.name,
              tokens: blockTokens
            })
          } else {
            rawToolsTokens += blockTokens
            toolsCount += 1
            rawHotspots.push({
              id: `tool-${block.id}`,
              messageId: message.id,
              kind: 'tool',
              title: summarizeToolTarget(block),
              subtitle: block.name,
              tokens: blockTokens
            })
          }
        }
      }
      rawAssistantTokens += replyTextTokens
      if (replyTextTokens >= 160) {
        rawHotspots.push({
          id: `assistant-${message.id}`,
          messageId: message.id,
          kind: 'assistant',
          title: replyPreview || 'AI 回复与思考',
          subtitle: '',
          tokens: replyTextTokens
        })
      }
    }
  }

  const rawTranscriptTotal =
    rawFilesTokens + rawToolsTokens + rawAssistantTokens + rawUserTokens

  // Never invent Claude Code's 200k unknown-model default here: if neither the
  // session nor the model catalog knows the window, report 0 so the UI can say
  // "unknown" instead of showing a wrong denominator for every model.
  const maxTokens = context?.max || modelMeta?.contextWindow || 0

  // Baseline system prompt + CLAUDE.md + MCP tool definitions overhead (~4,200 tokens when active)
  const defaultSystemBaseline = messages.length > 0 ? 4200 : 0

  const usedTokens =
    context?.used ||
    (rawTranscriptTotal > 0
      ? rawTranscriptTotal + defaultSystemBaseline
      : usageSummary.inputTokens > 0
        ? maxTokens > 0
          ? Math.min(maxTokens, usageSummary.inputTokens + usageSummary.outputTokens)
          : usageSummary.inputTokens + usageSummary.outputTokens
        : 0)

  let systemTokens = defaultSystemBaseline
  let scale = 1

  if (context?.used && context.used > 0) {
    if (context.used > rawTranscriptTotal) {
      systemTokens = Math.max(
        Math.min(18_000, Math.round(context.used * 0.45)),
        context.used - rawTranscriptTotal
      )
      const remainingForTranscript = Math.max(0, context.used - systemTokens)
      scale =
        rawTranscriptTotal > 0 ? remainingForTranscript / rawTranscriptTotal : 1
    } else if (rawTranscriptTotal > 0) {
      systemTokens = Math.round(context.used * 0.12)
      scale = (context.used - systemTokens) / rawTranscriptTotal
    }
  }

  const scaledFiles = Math.round(rawFilesTokens * scale)
  const scaledTools = Math.round(rawToolsTokens * scale)
  const scaledAssistant = Math.round(rawAssistantTokens * scale)
  const scaledUser = Math.round(rawUserTokens * scale)

  const totalCategorized =
    Math.max(1, systemTokens + scaledFiles + scaledTools + scaledAssistant + scaledUser)

  const categories: ContextCategorySlice[] = [
    {
      key: 'system' as const,
      label: '系统提示与工具定义',
      tokens: systemTokens,
      percentage: Math.round((systemTokens / totalCategorized) * 100),
      count: 1
    },
    {
      key: 'files' as const,
      label: '文件内容',
      tokens: scaledFiles,
      percentage: Math.round((scaledFiles / totalCategorized) * 100),
      count: filesCount
    },
    {
      key: 'tools' as const,
      label: '命令与工具输出',
      tokens: scaledTools,
      percentage: Math.round((scaledTools / totalCategorized) * 100),
      count: toolsCount
    },
    {
      key: 'assistant' as const,
      label: 'AI 回复与思考',
      tokens: scaledAssistant,
      percentage: Math.round((scaledAssistant / totalCategorized) * 100),
      count: assistantCount
    },
    {
      key: 'user' as const,
      label: '你的提问',
      tokens: scaledUser,
      percentage: Math.round((scaledUser / totalCategorized) * 100),
      count: userCount
    }
  ]

  const hotspots: ContextHotspotItem[] = rawHotspots
    .map((item) => {
      const scaled = Math.max(1, Math.round(item.tokens * scale))
      return {
        ...item,
        tokens: scaled,
        sharePercent: Math.min(
          100,
          Math.max(1, Math.round((scaled / totalCategorized) * 100))
        )
      }
    })
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 12)

  let cacheReadTokens = 0
  let cacheCreationTokens = 0
  let totalInputWithCache = 0
  if (usage) {
    for (const item of Object.values(usage)) {
      cacheReadTokens += item.cacheReadInputTokens || 0
      cacheCreationTokens += item.cacheCreationInputTokens || 0
      totalInputWithCache +=
        (item.inputTokens || 0) +
        (item.cacheReadInputTokens || 0) +
        (item.cacheCreationInputTokens || 0)
    }
  }

  const cacheHitRate =
    totalInputWithCache > 0
      ? Math.round((cacheReadTokens / totalInputWithCache) * 100)
      : 0

  const fillPercentage =
    context?.percentage !== undefined
      ? Math.round(context.percentage)
      : maxTokens > 0
        ? Math.min(100, Math.round((usedTokens / maxTokens) * 100))
        : 0

  return {
    usedTokens,
    maxTokens,
    fillPercentage,
    cacheReadTokens,
    cacheCreationTokens,
    cacheHitRate,
    turnCount: userCount,
    toolCallCount: filesCount + toolsCount,
    categories,
    hotspots
  }
}
