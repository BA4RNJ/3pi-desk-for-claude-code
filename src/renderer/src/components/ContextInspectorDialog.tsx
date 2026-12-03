import {
  Activity,
  Bot,
  FileCode2,
  Gauge,
  GitBranch,
  Layers,
  Minimize2,
  Terminal,
  User,
  X,
  Zap
} from 'lucide-react'
import { useMemo, type CSSProperties } from 'react'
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

const HOTSPOT_LABEL: Record<string, string> = {
  file: '文件',
  tool: '工具输出',
  assistant: '回复',
  user: '提问'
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

  const hasWindow = report.maxTokens > 0
  const fill = hasWindow ? Math.min(100, Math.max(0, report.fillPercentage)) : 0
  const remaining = hasWindow
    ? Math.max(0, report.maxTokens - report.usedTokens)
    : 0
  const categories = report.categories.filter((category) => category.tokens > 0)

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="dialog context-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="上下文用量"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="context-head">
          <div className="context-heading">
            <span className="context-badge">
              <Gauge size={20} />
            </span>
            <div className="context-heading-copy">
              <h2>上下文用量</h2>
              <p className="context-sub">
                <span data-i18n-skip={title !== '新对话' ? 'true' : undefined}>
                  {title}
                </span>
                <span className="context-dot">·</span>
                看清当前对话用了多少空间，以及哪些内容最占地方
              </p>
            </div>
          </div>
          <button
            type="button"
            className="dialog-close context-close"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </header>

        <div className="context-body">
          <section className="context-hero">
            <div
              className={`context-ring ${fill > 85 ? 'is-warn' : ''}`}
              style={
                {
                  '--context-fill': `${fill * 3.6}deg`
                } as CSSProperties
              }
              role="img"
              aria-label={hasWindow ? `已使用 ${fill}%` : '上下文窗口未知'}
            >
              <div className="context-ring-inner">
                <strong>{hasWindow ? `${fill}%` : '—'}</strong>
                <small>{hasWindow ? '已使用' : '窗口未知'}</small>
              </div>
            </div>

            <div className="context-hero-copy">
              <strong className={fill > 85 ? 'stats-warn' : ''}>
                {formatTokens(report.usedTokens)} tokens
              </strong>
              <p>
                {hasWindow
                  ? `上限 ${formatTokens(report.maxTokens)} tokens，还可容纳约 ${formatTokens(
                      remaining
                    )} tokens。`
                  : '供应商没有返回上下文窗口大小，这里只能显示已用量。'}
              </p>
              <div className="context-hero-foot">
                <span>
                  <Layers size={12} /> {`${messages.length} 条消息`}
                </span>
                <span>
                  <Bot size={12} /> {`${report.turnCount} 轮对话`}
                </span>
                <span>
                  <Terminal size={12} /> {`${report.toolCallCount} 次工具调用`}
                </span>
              </div>
            </div>
          </section>

          <div className="context-stat-row">
            <div className="context-stat">
              <span className="context-stat-label">
                <Zap size={12} /> 缓存命中
              </span>
              <strong>
                {report.cacheHitRate > 0 ? `${report.cacheHitRate}%` : '—'}
              </strong>
              <small>重复内容直接复用，费用更低</small>
            </div>
            <div className="context-stat">
              <span className="context-stat-label">
                <Activity size={12} /> 本次费用
              </span>
              <strong>
                {usageSummary.costUsd > 0
                  ? formatCost(usageSummary.costUsd)
                  : '$0.00'}
              </strong>
              <small>当前对话累计消耗</small>
            </div>
            <div className="context-stat">
              <span className="context-stat-label">
                <Gauge size={12} /> 空间状态
              </span>
              <strong className={fill > 85 ? 'stats-warn' : ''}>
                {hasWindow ? (fill > 85 ? '偏满' : fill > 60 ? '适中' : '充足') : '未知'}
              </strong>
              <small>
                {hasWindow
                  ? '超过 85% 建议压缩上下文'
                  : '可手动设置模型上下文窗口'}
              </small>
            </div>
          </div>

          <section className="context-block">
            <div className="context-block-head">
              <strong>空间都用在哪了</strong>
              <small>按内容类型估算，系统提示与工具定义为近似值。</small>
            </div>

            {categories.length === 0 ? (
              <div className="context-empty">还没有可统计的内容。</div>
            ) : (
              <>
                <div
                  className="context-bar"
                  role="img"
                  aria-label="上下文构成条形图"
                >
                  {categories.map((category) => (
                    <div
                      key={category.key}
                      className="context-bar-segment"
                      style={{
                        width: `${Math.max(2, category.percentage)}%`,
                        background: CATEGORY_COLOR[category.key]
                      }}
                      title={`${category.label}: ${formatTokens(
                        category.tokens
                      )} tokens`}
                    />
                  ))}
                </div>

                <ul className="context-legend">
                  {categories.map((category) => (
                    <li key={category.key} className="context-legend-row">
                      <span
                        className="context-legend-dot"
                        style={{ background: CATEGORY_COLOR[category.key] }}
                      />
                      <div className="context-legend-copy">
                        <strong>{category.label}</strong>
                        <small>
                          {category.key === 'system'
                            ? '固定开销'
                            : `${category.count} 项`}
                        </small>
                      </div>
                      <span className="context-legend-tokens">
                        {formatTokens(category.tokens)}
                      </span>
                      <span className="context-legend-pct">
                        {category.percentage}%
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="context-block">
            <div className="context-block-head">
              <strong>最占空间的内容</strong>
              <small>点击「定位」跳到对话中的位置，方便决定压缩还是分支。</small>
            </div>

            {report.hotspots.length === 0 ? (
              <div className="context-empty">
                还没有明显占用。发送消息或调用工具后会在这里实时列出。
              </div>
            ) : (
              <ul className="context-hotspots">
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
                    <li key={item.id} className="context-hotspot-row">
                      <span className={`context-hotspot-icon is-${item.kind}`}>
                        <Icon size={14} />
                      </span>
                      <div className="context-hotspot-copy">
                        <strong title={item.title} data-i18n-skip="true">
                          {truncate(item.title, 72)}
                        </strong>
                        <small>
                          {HOTSPOT_LABEL[item.kind] || '内容'}
                          {item.subtitle ? (
                            <>
                              {' · '}
                              <span>{item.subtitle}</span>
                            </>
                          ) : null}
                        </small>
                      </div>
                      <div className="context-hotspot-metrics">
                        <strong>{formatTokens(item.tokens)}</strong>
                        <small>{item.sharePercent}%</small>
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
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>

        <footer className="context-foot">
          <button
            type="button"
            className="button ghost"
            onClick={() => {
              onClose()
              onOpenUsageSettings()
            }}
          >
            查看全局用量
          </button>
          <div className="context-foot-actions">
            {lastMessageWithTranscript?.transcriptId && (
              <button
                type="button"
                className="button secondary"
                disabled={running}
                onClick={() => {
                  onForkFromMessage(lastMessageWithTranscript.id)
                  onClose()
                }}
                title="基于最近一条消息创建新分支，当前对话保持不变"
              >
                <GitBranch size={14} /> 从最近消息分支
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
              title="让 Claude 总结历史对话，释放上下文空间（发送 /compact）"
            >
              <Minimize2 size={14} /> 压缩上下文
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
