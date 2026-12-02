import {
  Activity,
  Bot,
  Check,
  Clock,
  Columns2,
  FolderOpen,
  Gauge,
  MessageSquare,
  Plus,
  Radar,
  ShieldAlert,
  Square,
  Terminal,
  X,
  Zap
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ModelOption, PermissionRequestPayload } from '../../../shared/types'
import type { TabView, ToolBlock, UIMessage } from '../types'
import { basename, formatCost, formatTokens, truncate } from '../lib/format'
import { formatTokenRate } from '../lib/token-rate'
import { findModel, summarizeUsage } from '../lib/usage'

interface MissionControlViewProps {
  tabs: Record<string, TabView>
  tabOrder: string[]
  activeTabId: string
  splitTabId: string | null
  models: ModelOption[]
  onOpenTab: (tabId: string) => void
  onSplitWithTab: (primaryTabId: string, secondaryTabId: string) => void
  onStopTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onNewTab: () => void
  onRespondPermission: (
    tabId: string,
    request: PermissionRequestPayload,
    decision: 'allow' | 'deny',
    always?: boolean
  ) => void
}

function formatWorkTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (ms > 0 && seconds === 0) return '<1s'
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${seconds % 60}s`
}

function latestActivitySummary(messages: UIMessage[]): {
  lastUserPrompt: string
  lastAssistantText: string
  activeTool?: ToolBlock
} {
  let lastUserPrompt = ''
  let lastAssistantText = ''
  let activeTool: ToolBlock | undefined

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    if (!lastUserPrompt && msg.role === 'user' && msg.text.trim()) {
      lastUserPrompt = msg.text.trim()
    }
    if (msg.role === 'assistant') {
      for (let b = msg.blocks.length - 1; b >= 0; b -= 1) {
        const block = msg.blocks[b]
        if (!activeTool && block.kind === 'tool' && (block.status === 'running' || block.status === 'pending')) {
          activeTool = block
        }
        if (!lastAssistantText && block.kind === 'text' && block.text.trim()) {
          lastAssistantText = block.text.trim()
        }
      }
    }
    if (lastUserPrompt && lastAssistantText && activeTool) break
  }

  return { lastUserPrompt, lastAssistantText, activeTool }
}

function summarizePermissionInput(request: PermissionRequestPayload): string {
  const { toolName, input } = request
  const str = (key: string): string =>
    typeof input[key] === 'string' ? String(input[key]) : ''
  if (toolName === 'Bash') return str('command').split('\n')[0]
  if (['Edit', 'MultiEdit', 'Write', 'Read'].includes(toolName)) {
    return str('file_path') || str('path')
  }
  if (toolName === 'WebFetch') return str('url')
  if (toolName === 'Grep' || toolName === 'Glob') return str('pattern')
  return request.description || request.title || toolName
}

export function MissionControlView({
  tabs,
  tabOrder,
  activeTabId,
  splitTabId,
  models,
  onOpenTab,
  onSplitWithTab,
  onStopTab,
  onCloseTab,
  onNewTab,
  onRespondPermission
}: MissionControlViewProps) {
  const [now, setNow] = useState(Date.now())
  const anyRunning = tabOrder.some((id) => tabs[id]?.state.running)

  useEffect(() => {
    if (!anyRunning) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [anyRunning])

  const orderedTabs = tabOrder.map((id) => tabs[id]).filter(Boolean)
  const runningCount = orderedTabs.filter(
    (tab) => tab.state.running || tab.state.connecting
  ).length
  const pendingApprovalCount = orderedTabs.reduce(
    (sum, tab) => sum + tab.permissions.length,
    0
  )
  const totalCost = orderedTabs.reduce(
    (sum, tab) => sum + summarizeUsage(tab.usage, models).costUsd,
    0
  )

  return (
    <div className="mission-control">
      <div className="mission-control-head">
        <div className="mission-control-title">
          <span className="mission-control-badge">
            <Radar size={20} />
          </span>
          <div>
            <h1>多 Agent 并行驾驶舱</h1>
            <p>
              全局监控所有活跃会话、流式输出速率与工具状态，无需切屏即可直接审批权限或开启双栏分屏。
            </p>
          </div>
        </div>
        <div className="mission-control-actions">
          <button type="button" className="button primary" onClick={onNewTab}>
            <Plus size={15} /> 新建并行会话
          </button>
        </div>
      </div>

      <div className="mission-kpi-strip">
        <div className="mission-kpi-pill">
          <MessageSquare size={14} />
          <span>活跃标签</span>
          <strong>{orderedTabs.length}</strong>
        </div>
        <div className={`mission-kpi-pill ${runningCount > 0 ? 'is-running' : ''}`}>
          <Activity size={14} />
          <span>并行工作中</span>
          <strong>{runningCount}</strong>
        </div>
        <div
          className={`mission-kpi-pill ${
            pendingApprovalCount > 0 ? 'is-attention' : ''
          }`}
        >
          <ShieldAlert size={14} />
          <span>等待确认/回答</span>
          <strong>{pendingApprovalCount}</strong>
        </div>
        {totalCost > 0 && (
          <div className="mission-kpi-pill">
            <Zap size={14} />
            <span>打开标签累计费用</span>
            <strong>{formatCost(totalCost)}</strong>
          </div>
        )}
      </div>

      {orderedTabs.length === 0 ? (
        <div className="mission-empty-card">
          <Bot size={28} />
          <strong>当前没有打开的会话标签</strong>
          <p>点击右上角「新建并行会话」或从左侧历史列表打开多个对话即可在此同屏监控。</p>
          <button type="button" className="button primary" onClick={onNewTab}>
            <Plus size={14} /> 新建对话
          </button>
        </div>
      ) : (
        <div className="mission-grid">
          {orderedTabs.map((tab) => {
            const firstPerm = tab.permissions[0]
            const isQuestion = firstPerm?.kind === 'question'
            const isPlan = firstPerm?.kind === 'plan'
            const isRunning = tab.state.running || tab.state.connecting
            const isPrimary = tab.id === activeTabId
            const isSplit = tab.id === splitTabId
            const workMs = Math.max(
              0,
              tab.workElapsedMs + (tab.workStartedAt ? now - tab.workStartedAt : 0)
            )
            const usageSummary = summarizeUsage(tab.usage, models)
            const modelName =
              findModel(models, tab.state.model)?.name || tab.state.model
            const contextPct = tab.state.context?.percentage
              ? Math.round(tab.state.context.percentage)
              : tab.state.context?.max
                ? Math.round((tab.state.context.used / tab.state.context.max) * 100)
                : undefined
            const activity = latestActivitySummary(tab.messages)
            const rateStr = tab.tokenRate
              ? formatTokenRate(tab.tokenRate.tokensPerSecond)
              : null

            return (
              <div
                key={tab.id}
                className={`mission-card ${isPrimary ? 'is-primary' : ''} ${
                  isSplit ? 'is-split' : ''
                } ${firstPerm ? 'has-permission' : ''} ${
                  isRunning ? 'is-running' : ''
                }`}
              >
                <div className="mission-card-top">
                  <div className="mission-card-status">
                    <span
                      className={`tab-dot ${
                        isQuestion
                          ? 'tab-dot-question'
                          : firstPerm
                            ? 'tab-dot-permission'
                            : isRunning
                              ? 'tab-dot-running'
                              : ''
                      }`}
                    />
                    <span className="mission-status-label">
                      {isQuestion
                        ? '等待你的回答'
                        : isPlan
                          ? '等待批准计划'
                          : firstPerm
                            ? '等待权限确认'
                            : isRunning
                              ? '正在执行'
                              : '空闲就绪'}
                    </span>
                    {isPrimary && <span className="mission-role-tag">主视图</span>}
                    {isSplit && <span className="mission-role-tag is-split">右分屏</span>}
                  </div>
                  <div className="mission-card-head-tools">
                    {isRunning && (
                      <button
                        type="button"
                        className="mini-button task-stop-button"
                        onClick={() => onStopTab(tab.id)}
                        title="停止该会话当前生成"
                      >
                        <Square size={10} fill="currentColor" /> 停止
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => onCloseTab(tab.id)}
                      title="关闭标签"
                      aria-label="关闭标签"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>

                <div
                  className="mission-card-title-block"
                  onClick={() => onOpenTab(tab.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onOpenTab(tab.id)
                    }
                  }}
                >
                  <strong
                    data-i18n-skip={tab.title !== '新对话' ? 'true' : undefined}
                  >
                    {tab.title}
                  </strong>
                  <div className="mission-card-meta">
                    <span title={tab.cwd}>
                      <FolderOpen size={11} />{' '}
                      {tab.cwd ? basename(tab.cwd) : '未选择目录'}
                    </span>
                    <span>·</span>
                    <span data-i18n-skip="true">{modelName}</span>
                  </div>
                </div>

                <div className="mission-card-activity">
                  {activity.activeTool && (
                    <div className="mission-tool-badge">
                      <Terminal size={12} />
                      <span>
                        正在调用 <strong>{activity.activeTool.name}</strong>
                      </span>
                    </div>
                  )}
                  {activity.lastAssistantText ? (
                    <p className="mission-preview-text" data-i18n-skip="true">
                      {truncate(activity.lastAssistantText, 160)}
                    </p>
                  ) : activity.lastUserPrompt ? (
                    <p className="mission-preview-text is-user" data-i18n-skip="true">
                      提问：{truncate(activity.lastUserPrompt, 140)}
                    </p>
                  ) : (
                    <p className="mission-preview-empty">暂无消息，点击进入发送指令</p>
                  )}
                </div>

                {firstPerm && (
                  <div className="mission-permission-box">
                    <div className="mission-permission-head">
                      <ShieldAlert size={13} />
                      <strong>
                        {isQuestion
                          ? 'AI 向你发起提问'
                          : isPlan
                            ? '执行计划已就绪'
                            : `请求调用 ${firstPerm.displayName || firstPerm.toolName}`}
                      </strong>
                    </div>
                    <code className="mission-permission-code" data-i18n-skip="true">
                      {truncate(summarizePermissionInput(firstPerm), 110)}
                    </code>
                    <div className="mission-permission-actions">
                      {isQuestion ? (
                        <button
                          type="button"
                          className="mini-button primary-mini"
                          onClick={() => onOpenTab(tab.id)}
                        >
                          前往会话回答问题
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="mini-button"
                            onClick={() =>
                              onRespondPermission(tab.id, firstPerm, 'deny')
                            }
                          >
                            拒绝
                          </button>
                          <button
                            type="button"
                            className="mini-button primary-mini"
                            onClick={() =>
                              onRespondPermission(tab.id, firstPerm, 'allow')
                            }
                          >
                            <Check size={11} />{' '}
                            {isPlan ? '批准计划' : '允许一次'}
                          </button>
                          {!isPlan &&
                            firstPerm.allowAlways &&
                            !firstPerm.defaultToNo && (
                              <button
                                type="button"
                                className="mini-button"
                                onClick={() =>
                                  onRespondPermission(
                                    tab.id,
                                    firstPerm,
                                    'allow',
                                    true
                                  )
                                }
                              >
                                本会话允许
                              </button>
                            )}
                        </>
                      )}
                    </div>
                  </div>
                )}

                <div className="mission-card-footer">
                  <div className="mission-card-telemetry">
                    {(usageSummary.inputTokens > 0 ||
                      usageSummary.outputTokens > 0) && (
                      <span>
                        ↑{formatTokens(usageSummary.inputTokens)} ↓
                        {formatTokens(usageSummary.outputTokens)}
                      </span>
                    )}
                    {rateStr && (
                      <span className="token-rate">
                        <Zap size={11} /> {rateStr} tok/s
                      </span>
                    )}
                    {contextPct !== undefined && (
                      <span className={contextPct > 85 ? 'stats-warn' : ''}>
                        <Gauge size={11} /> {contextPct}%
                      </span>
                    )}
                    {workMs > 0 && (
                      <span>
                        <Clock size={11} /> {formatWorkTime(workMs)}
                      </span>
                    )}
                  </div>

                  <div className="mission-card-cta">
                    {orderedTabs.length > 1 && tab.id !== activeTabId && (
                      <button
                        type="button"
                        className="mini-button"
                        onClick={() =>
                          onSplitWithTab(
                            activeTabId || orderedTabs[0].id,
                            tab.id
                          )
                        }
                        title="与当前主标签并排双栏分屏展示"
                      >
                        <Columns2 size={12} /> 并排分屏
                      </button>
                    )}
                    <button
                      type="button"
                      className="mini-button primary-mini"
                      onClick={() => onOpenTab(tab.id)}
                    >
                      进入会话
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
