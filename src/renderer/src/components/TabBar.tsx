import { Columns2, Plus, Radar, X } from 'lucide-react'
import type { TabView } from '../types'

interface TabBarProps {
  tabs: Record<string, TabView>
  tabOrder: string[]
  activeTabId: string
  splitTabId?: string | null
  missionOpen?: boolean
  onActivate: (id: string) => void
  onToggleSplit?: (id: string) => void
  onToggleMission?: () => void
  onClose: (id: string) => void
  onNew: () => void
}

export function TabBar({
  tabs,
  tabOrder,
  activeTabId,
  splitTabId,
  missionOpen = false,
  onActivate,
  onToggleSplit,
  onToggleMission,
  onClose,
  onNew
}: TabBarProps) {
  if (tabOrder.length === 0) return null

  const runningCount = tabOrder.filter(
    (id) => tabs[id]?.state.running || tabs[id]?.state.connecting
  ).length
  const pendingCount = tabOrder.reduce(
    (sum, id) => sum + (tabs[id]?.permissions.length || 0),
    0
  )

  return (
    <div className="tabbar">
      {onToggleMission && (
        <button
          type="button"
          className={`tabbar-mission-btn ${missionOpen ? 'is-active' : ''} ${
            pendingCount > 0 ? 'has-attention' : ''
          }`}
          onClick={onToggleMission}
          title="多 Agent 并行驾驶舱（全局监控与批量权限审批）"
        >
          <Radar size={13} />
          <span>驾驶舱</span>
          {(runningCount > 0 || pendingCount > 0) && (
            <span className="tabbar-mission-count">
              {pendingCount > 0 ? `!${pendingCount}` : runningCount}
            </span>
          )}
        </button>
      )}
      <div className="tabbar-tabs">
        {tabOrder.map((id) => {
          const tab = tabs[id]
          if (!tab) return null
          const question = tab.permissions.some((request) => request.kind === 'question')
          const permission = tab.permissions.length > 0
          const active = !missionOpen && id === activeTabId
          const isSplit = !missionOpen && id === splitTabId
          return (
            <div
              key={id}
              role="button"
              tabIndex={0}
              data-tab-id={id}
              className={`tab ${active ? 'is-active' : ''} ${
                isSplit ? 'is-split-active' : ''
              } ${question ? 'is-question' : ''}`}
              onClick={() => onActivate(id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onActivate(id)
                }
              }}
              title={
                question
                  ? `${tab.title} · 需要你的回答`
                  : isSplit
                    ? `${tab.title} · 右侧分屏`
                    : tab.title
              }
            >
              <span
                className={`tab-dot ${
                  question
                    ? 'tab-dot-question'
                    : permission
                      ? 'tab-dot-permission'
                      : tab.state.running || tab.state.connecting
                        ? 'tab-dot-running'
                        : ''
                }`}
              />
              <span
                className="tab-title"
                data-i18n-skip={tab.title !== '新对话' ? 'true' : undefined}
              >
                {tab.title}
              </span>
              {onToggleSplit && tabOrder.length > 1 && id !== activeTabId && (
                <button
                  type="button"
                  className={`tab-split ${isSplit ? 'is-active' : ''}`}
                  aria-label={isSplit ? '退出分屏' : '在右侧并排分屏打开'}
                  title={isSplit ? '退出分屏' : '在右侧并排分屏打开'}
                  onClick={(event) => {
                    event.stopPropagation()
                    onToggleSplit(id)
                  }}
                >
                  <Columns2 size={11} />
                </button>
              )}
              <button
                type="button"
                className="tab-close"
                aria-label="关闭标签"
                title="关闭标签"
                onClick={(event) => {
                  event.stopPropagation()
                  onClose(id)
                }}
              >
                <X size={12} />
              </button>
            </div>
          )
        })}
      </div>
      <button type="button" className="tab-new" onClick={onNew} title="新建标签">
        <Plus size={14} />
      </button>
    </div>
  )
}
