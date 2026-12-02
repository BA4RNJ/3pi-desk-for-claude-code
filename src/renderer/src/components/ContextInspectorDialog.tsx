import {
  Activity,
  Bot,
  FileCode2,
  Gauge,
  GitBranch,
  Layers,
  Minimize2,
  Sparkles,
  Terminal,
  User,
  X,
  Zap
} from 'lucide-react'
import { useMemo } from 'react'
import type { ContextUsage, ModelOption } from '../../../shared/types'
import type { TokenUsage, UIMessage } from '../types'
import { formatCost, formatTokens, truncate } from '../lib/format'
import {
  inspectContext,
  type ContextCategoryKey
} from '../lib/context-inspector'
import { summarizeUsage } from '../lib/usage'

interface ContextInspectorDialogProps {
  title: string
  modelId: string
  models: ModelOption[]
  messages: UIMessage[]
  context?: ContextUsage
  usage?: Record<string, TokenUsage>
  running: boolean
  onCompactContext: () => void
  onForkFromMessage: (messageId: string) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenUsageSettings: () => void
  onClose: () => void
}

const CATEGORY_COLOR: Record<ContextCategoryKey, string> = {
  system: 'var(--ink-3)',
  files: 'var(--coral)',
  tools: 'var(--amber)',
  assistant: 'var(--green)',
  user: 'var(--syntax-function)'
}

export function ContextInspectorDialog({
  title,
  modelId,
  models,
  messages,
  context,
  usage,
  running,
  onCompactContext,
  onForkFromMessage,
  onJumpToMessage,
  onOpenUsageSettings,
  onClose
}: ContextInspectorDialogProps) {
  const report = useMemo(
    () =>
      inspectContext({
        messages,
        context,
        usage,
        modelId,
        models
      }),
    [context, messages, modelId, models, usage]
  )
  const usageSummary = useMemo(() => summarizeUsage(usage, models), [models, usage])

  const lastMessageWithTranscript = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].transcriptId) return messages[i]
    }
    return undefined
  }, [messages])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="dialog context-inspector-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="dialog-close"
          onClick={onClose}
          aria-label="关闭"
        >
          <X size={16} />
        </button>

        <div className="context-inspector-head">
          <div className="context-inspector-title-wrap">
            <span className="context-inspector-badge">
              <Gauge size={18} />
            </span>
            <div>
              <h2>上下文与内存透视台</h2>
              <p className="dialog-sub">
                <span data-i18n-skip={title !== '新对话' ? 'true' : undefined}>
                  {title}
                </span>{' '}
                · 实时剖析当前窗口 Token 构成与高消耗热点
              </p>
            </div>
          </div>
        </div>

        <div className="context-kpi-grid">
          <div className="context-kpi-card">
            <span className="context-kpi-label">
              <Layers size={13} /> 当前窗口占用
            </span>
            <strong className={report.fillPercentage > 85 ? 'stats-warn' : ''}>
              {formatTokens(report.usedTokens)} / {formatTokens(report.maxTokens)}
            </strong>
            <small>使用率 {report.fillPercentage}%</small>
          </div>

          <div className="context-kpi-card">
            <span className="context-kpi-label">
              <Zap size={13} /> 提示词缓存命中率
            </span>
            <strong>{report.cacheHitRate}%</strong>
            <small>已命中 {formatTokens(report.cacheReadTokens)} tokens</small>
          </div>

          <div className="context-kpi-card">
            <span className="context-kpi-label">
              <Activity size={13} /> 对话轮次与工具
            </span>
            <strong>
              {report.turnCount} 轮 · {report.toolCallCount} 次调用
            </strong>
            <small>
              本会话累计费用{' '}
              {usageSummary.costUsd > 0 ? formatCost(usageSummary.costUsd) : '$0.00'}
            </small>
          </div>
        </div>

        <div className="context-section">
          <div className="context-section-head">
            <strong>上下文窗口构成剖析</strong>
            <small>按类别统计当前上下文中的 Token 权重分布</small>
          </div>

          <div className="context-stack-bar" role="img" aria-label="上下文 Token 构成条形图">
            {report.categories
              .filter((cat) => cat.tokens > 0)
              .map((cat) => (
                <div
                  key={cat.key}
                  className="context-stack-segment"
                  style={{
                    width: `${Math.max(3, cat.percentage)}%`,
                    background: CATEGORY_COLOR[cat.key]
                  }}
                  title={`${cat.label}: ${formatTokens(cat.tokens)} (${cat.percentage}%)`}
                />
              ))}
          </div>

          <div className="context-category-list">
            {report.categories.map((cat) => (
              <div key={cat.key} className="context-category-row">
                <span
                  className="context-category-dot"
                  style={{ background: CATEGORY_COLOR[cat.key] }}
                />
                <span className="context-category-name">{cat.label}</span>
                <span className="context-category-meta">
                  {cat.key !== 'system' ? `${cat.count} 项` : '基准'}
                </span>
                <strong className="context-category-tokens">
                  {formatTokens(cat.tokens)}
                </strong>
                <span className="context-category-pct">{cat.percentage}%</span>
              </div>
            ))}
          </div>
        </div>

        <div className="context-section">
          <div className="context-section-head">
            <strong>高消耗上下文热点排行（Top Token 占用）</strong>
            <small>点击任意条目可直接定位到对应对话位置或从该处创建精简分支</small>
          </div>

          {report.hotspots.length === 0 ? (
            <div className="context-empty">
              当前对话还没有明显的上下文占用热点。发送消息或调用工具后将在此实时列出。
            </div>
          ) : (
            <div className="context-hotspot-list">
              {report.hotspots.map((item) => {
                const Icon =
                  item.kind === 'file'
                    ? FileCode2
                    : item.kind === 'tool'
                      ? Terminal
                      : item.kind === 'assistant'
                        ? Bot
                        : User
                return (
                  <div key={item.id} className="context-hotspot-row">
                    <span className={`context-hotspot-icon is-${item.kind}`}>
                      <Icon size={14} />
                    </span>
                    <div className="context-hotspot-copy">
                      <strong title={item.title}>{truncate(item.title, 68)}</strong>
                      <small>{item.subtitle}</small>
                    </div>
                    <div className="context-hotspot-stats">
                      <strong>~{formatTokens(item.tokens)} tok</strong>
                      <small>占 {item.sharePercent}%</small>
                    </div>
                    {onJumpToMessage && (
                      <button
                        type="button"
                        className="mini-button"
                        onClick={() => {
                          onJumpToMessage(item.messageId)
                          onClose()
                        }}
                      >
                        定位
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="context-inspector-footer">
          <div className="context-inspector-actions-left">
            <button
              type="button"
              className="button ghost"
              onClick={() => {
                onClose()
                onOpenUsageSettings()
              }}
            >
              查看全局用量看板
            </button>
          </div>
          <div className="context-inspector-actions-right">
            {lastMessageWithTranscript?.transcriptId && (
              <button
                type="button"
                className="button secondary"
                disabled={running}
                onClick={() => {
                  onForkFromMessage(lastMessageWithTranscript.id)
                  onClose()
                }}
                title="从当前节点衍生一个全新分支会话"
              >
                <GitBranch size={14} /> 衍生新分支会话
              </button>
            )}
            <button
              type="button"
              className="button primary"
              disabled={running || messages.length === 0}
              onClick={() => {
                onCompactContext()
                onClose()
              }}
              title="向 Claude Code 发送 /compact 立即压缩历史上下文以释放窗口空间"
            >
              <Minimize2 size={14} />
              <Sparkles size={13} /> 一键压缩上下文 (/compact)
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
