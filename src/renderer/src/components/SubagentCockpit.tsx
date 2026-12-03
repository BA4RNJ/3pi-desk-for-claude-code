import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  LocateFixed,
  Radar,
  Square,
  Terminal,
  X
} from 'lucide-react'
import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react'
import type { ModelOption } from '../../../shared/types'
import type { TabView } from '../types'
import { basename, truncate } from '../lib/format'
import { findModel } from '../lib/usage'
import {
  analyzeSubagents,
  subagentCounts,
  type SubagentRun,
  type SubagentStatus
} from '../lib/subagents'

interface SubagentCockpitProps {
  tab: TabView
  models: ModelOption[]
  onClose: () => void
  onStopTask: (taskId: string) => void
  onJumpToMessage?: (messageId: string) => void
}

const STATUS_LABEL: Record<SubagentStatus, string> = {
  pending: '等待启动',
  running: '工作中',
  completed: '已完成',
  failed: '已失败',
  stopped: '已停止'
}

function formatWorkTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (ms > 0 && seconds === 0) return '<1s'
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  if (minutes < 60) return `${minutes}m ${remainder}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function formatClock(timestamp?: number): string {
  if (!timestamp) return ''
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit'
  })
}

function elapsedFor(run: SubagentRun, now: number): number {
  if (!run.startedAt) return 0
  if (run.status === 'running' || run.status === 'pending') {
    return Math.max(0, now - run.startedAt)
  }
  return Math.max(0, (run.updatedAt || run.startedAt) - run.startedAt)
}

export function SubagentCockpit({
  tab,
  models,
  onClose,
  onStopTask,
  onJumpToMessage
}: SubagentCockpitProps) {
  const runs = useMemo(
    () => analyzeSubagents(tab),
    [tab.messages, tab.tasks]
  )
  const counts = useMemo(() => subagentCounts(runs), [runs])
  const [expandedDetails, setExpandedDetails] = useState<Set<string>>(new Set())
  const [expandedGoals, setExpandedGoals] = useState<Set<string>>(new Set())
  const [now, setNow] = useState(Date.now())

  const anyRunning = counts.running > 0 || counts.pending > 0
  useEffect(() => {
    if (!anyRunning) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [anyRunning])

  const toggle = (
    setter: Dispatch<SetStateAction<Set<string>>>,
    id: string
  ): void => {
    setter((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const modelName = findModel(models, tab.state.model)?.name || tab.state.model
  const contextPct =
    tab.state.context?.percentage !== undefined
      ? Math.round(tab.state.context.percentage)
      : tab.state.context?.max
        ? Math.round(
            (tab.state.context.used / tab.state.context.max) * 100
          )
        : undefined

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="dialog cockpit-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="子代理驾驶舱"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="cockpit-head">
          <div className="cockpit-heading">
            <span className="cockpit-badge">
              <Radar size={20} />
            </span>
            <div className="cockpit-heading-copy">
              <h2>子代理驾驶舱</h2>
              <p className="cockpit-sub">
                <span data-i18n-skip={tab.title !== '新对话' ? 'true' : undefined}>
                  {tab.title}
                </span>
                <span className="cockpit-dot">·</span>
                <span data-i18n-skip={tab.cwd ? 'true' : undefined}>
                  {tab.cwd ? basename(tab.cwd) : '未选择目录'}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            className="dialog-close cockpit-close"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </header>

        <div className="cockpit-main-line">
          <span className="cockpit-main-label">
            <Bot size={13} /> 主线程
          </span>
          <span
            className={`cockpit-main-state ${
              tab.state.running ? 'is-running' : ''
            }`}
          >
            <span className="status-dot" />
            {tab.state.running ? '正在执行' : '空闲'}
          </span>
          <span className="cockpit-main-meta" data-i18n-skip="true">
            {modelName}
          </span>
          {contextPct !== undefined && (
            <span className="cockpit-main-meta">
              上下文 <strong>{contextPct}%</strong>
            </span>
          )}
        </div>

        <div className="cockpit-summary">
          <div className={`cockpit-stat ${counts.running > 0 ? 'is-running' : ''}`}>
            <span className="cockpit-stat-label">工作中</span>
            <strong>{counts.running}</strong>
            <small>个子代理</small>
          </div>
          <div className="cockpit-stat">
            <span className="cockpit-stat-label">子代理总数</span>
            <strong>{counts.total}</strong>
            <small>本次对话</small>
          </div>
          <div className="cockpit-stat is-done">
            <span className="cockpit-stat-label">已完成</span>
            <strong>{counts.completed}</strong>
            <small>成功结束</small>
          </div>
          <div className={`cockpit-stat ${counts.failed > 0 ? 'is-failed' : ''}`}>
            <span className="cockpit-stat-label">失败 / 停止</span>
            <strong>{counts.failed}</strong>
            <small>需要留意</small>
          </div>
        </div>

        <div className="cockpit-body">
          {runs.length === 0 ? (
            <div className="cockpit-empty">
              <span className="cockpit-empty-icon">
                <Radar size={26} />
              </span>
              <strong>当前对话还没有子代理</strong>
              <p>
                Claude 在需要并行调查、搜索或执行独立任务时，会通过 Task 工具启动子代理。
                子代理的工作目标、工具调用和结果会实时显示在这里。
              </p>
            </div>
          ) : (
            <div className="cockpit-list">
              {runs.map((run) => {
                const detailsOpen = expandedDetails.has(run.id)
                const goalOpen = expandedGoals.has(run.id)
                const elapsed = elapsedFor(run, now)
                return (
                  <article
                    key={run.id}
                    className={`subagent-card is-${run.status}`}
                    style={{ marginLeft: `${run.depth * 16}px` }}
                  >
                    <div className="subagent-card-head">
                      <span className="subagent-status-dot" />
                      <div className="subagent-card-title">
                        <div className="subagent-title-line">
                          <strong data-i18n-skip="true">{run.description}</strong>
                          {run.subagentType && (
                            <span className="subagent-chip" data-i18n-skip="true">
                              {run.subagentType}
                            </span>
                          )}
                          {run.background && (
                            <span className="subagent-chip is-muted">后台</span>
                          )}
                        </div>
                        <div className="subagent-card-meta">
                          <span className={`subagent-status is-${run.status}`}>
                            {STATUS_LABEL[run.status]}
                          </span>
                          {elapsed > 0 && (
                            <span>
                              <Clock size={11} /> {formatWorkTime(elapsed)}
                            </span>
                          )}
                          <span>{`${run.toolCallCount} 次工具调用`}</span>
                          {run.messageCount > 0 && (
                            <span>{`${run.messageCount} 条进展`}</span>
                          )}
                          {run.depth > 0 && (
                            <span>{`第 ${run.depth + 1} 层`}</span>
                          )}
                        </div>
                      </div>
                      <div className="subagent-card-actions">
                        {run.status === 'running' && run.taskId && (
                          <button
                            type="button"
                            className="mini-button task-stop-button"
                            onClick={() => onStopTask(run.taskId as string)}
                            title="停止这个子代理任务"
                          >
                            <Square size={10} fill="currentColor" /> 停止
                          </button>
                        )}
                        {run.messageId && onJumpToMessage && (
                          <button
                            type="button"
                            className="icon-button"
                            onClick={() => {
                              onJumpToMessage(run.messageId as string)
                              onClose()
                            }}
                            title="在对话中定位这条子代理调用"
                            aria-label="在对话中定位"
                          >
                            <LocateFixed size={14} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-button"
                          onClick={() => toggle(setExpandedDetails, run.id)}
                          title={detailsOpen ? '收起详细过程' : '展开详细过程'}
                          aria-label={detailsOpen ? '收起详细过程' : '展开详细过程'}
                          aria-expanded={detailsOpen}
                        >
                          {detailsOpen ? (
                            <ChevronUp size={15} />
                          ) : (
                            <ChevronDown size={15} />
                          )}
                        </button>
                      </div>
                    </div>

                    {(run.prompt || run.description) && (
                      <div className="subagent-goal">
                        <span className="subagent-section-label">工作目标</span>
                        <p
                          className={`subagent-goal-text ${
                            goalOpen ? 'is-open' : ''
                          }`}
                          data-i18n-skip="true"
                        >
                          {goalOpen
                            ? run.prompt || run.description
                            : truncate(run.prompt || run.description, 220)}
                        </p>
                        {(run.prompt || run.description).length > 220 && (
                          <button
                            type="button"
                            className="subagent-link"
                            onClick={() => toggle(setExpandedGoals, run.id)}
                          >
                            {goalOpen ? '收起目标' : '展开目标'}
                          </button>
                        )}
                      </div>
                    )}

                    {(run.currentTool || run.lastText || run.summary) && (
                      <div className="subagent-activity">
                        {run.currentTool ? (
                          <div className="subagent-current-tool">
                            <Terminal size={12} />
                            <span>正在调用</span>
                            <strong data-i18n-skip="true">
                              {run.currentTool.name}
                            </strong>
                            {run.currentTool.summary && (
                              <small data-i18n-skip="true">
                                {truncate(run.currentTool.summary, 90)}
                              </small>
                            )}
                          </div>
                        ) : (
                          <p className="subagent-progress" data-i18n-skip="true">
                            {truncate(run.lastText || run.summary || '', 240)}
                          </p>
                        )}
                      </div>
                    )}

                    {detailsOpen && (
                      <div className="subagent-details">
                        <section>
                          <h4>
                            工具调用
                            <span>{run.toolCallCount}</span>
                          </h4>
                          {run.toolCalls.length === 0 ? (
                            <p className="subagent-muted">
                              {run.toolCallCount > 0
                                ? '后台任务只报告了调用次数，没有提供逐条工具记录。'
                                : run.status === 'running'
                                  ? '子代理正在思考，还没有调用工具。'
                                  : '没有记录到工具调用。'}
                            </p>
                          ) : (
                            <ol className="subagent-tool-list">
                              {run.toolCalls.map((call) => (
                                <li key={call.id} className={`is-${call.status}`}>
                                  <span className="subagent-tool-dot" />
                                  <strong data-i18n-skip="true">{call.name}</strong>
                                  <span
                                    className="subagent-tool-summary"
                                    data-i18n-skip="true"
                                  >
                                    {truncate(call.summary, 80)}
                                  </span>
                                  {call.elapsed !== undefined && call.elapsed > 0 && (
                                    <small>{formatWorkTime(call.elapsed * 1000)}</small>
                                  )}
                                </li>
                              ))}
                            </ol>
                          )}
                        </section>

                        {(run.result ||
                          (run.summary && run.status !== 'running')) && (
                          <section>
                            <h4>
                              <CheckCircle2 size={12} /> 结果
                            </h4>
                            <p className="subagent-result" data-i18n-skip="true">
                              {truncate(run.result || run.summary || '', 1200)}
                            </p>
                          </section>
                        )}

                        {run.outputFile && (
                          <section className="subagent-output">
                            <FileText size={13} />
                            <span data-i18n-skip="true">{run.outputFile}</span>
                          </section>
                        )}
                      </div>
                    )}

                    <footer className="subagent-card-foot">
                      <span>
                        {run.startedAt
                          ? `开始于 ${formatClock(run.startedAt)}`
                          : '来自后台任务事件'}
                      </span>
                      {run.status === 'running' && (
                        <span className="subagent-live">
                          <span className="status-dot" /> 实时更新中
                        </span>
                      )}
                    </footer>
                  </article>
                )
              })}
            </div>
          )}
        </div>

        <footer className="cockpit-foot">
          <span>
            子代理由 Claude 通过 Task 工具启动；这里显示的是当前对话内的实时进度。
          </span>
          <button type="button" className="button ghost" onClick={onClose}>
            关闭
          </button>
        </footer>
      </div>
    </div>
  )
}
