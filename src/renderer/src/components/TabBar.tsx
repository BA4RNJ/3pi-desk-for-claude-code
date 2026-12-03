import { Columns2, Plus, Radar, X } from 'lucide-react'
import type { TabView } from '../types'
import { countSubagents } from '../lib/subagents'

interface TabBarProps {
  tabs: Record<string, TabView>
  tabOrder: string[]
  activeTabId: string
  splitTabId?: string | null
  cockpitTabId?: string | null
  onActivate: (id: string) => void
  onToggleSplit?: (id: string) => void
  onOpenCockpit?: (id: string) => void
  onClose: (id: string) => void
  onNew: () => void
}

export function TabBar({
  tabs,
  tabOrder,
  activeTabId,
  splitTabId,
  cockpitTabId,
  onActivate,
  onToggleSplit,
  onOpenCockpit,
  onClose,
  onNew
}: TabBarProps) {
  if (tabOrder.length === 0) return null

  return (
    <div className="tabbar">
      <div className="tabbar-tabs">
        {tabOrder.map((id) => {
          const tab = tabs[id]
          if (!tab) return null
          const question = tab.permissions.some((request) => request.kind === 'question')
          const permission = tab.permissions.length > 0
          const active = id === activeTabId
          const isSplit = id === splitTabId
          const subagents = countSubagents(tab)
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
              {onOpenCockpit && subagents.total > 0 && (
                <button
                  type="button"
                  className={`tab-cockpit ${
                    subagents.running > 0 ? 'is-running' : ''
                  } ${cockpitTabId === id ? 'is-active' : ''}`}
                  aria-label="打开子代理驾驶舱"
                  title={
                    subagents.running > 0
                      ? `子代理驾驶舱 · ${subagents.running} 个正在工作`
                      : `子代理驾驶舱 · ${subagents.total} 个子代理`
                  }
                  onClick={(event) => {
                    event.stopPropagation()
                    onOpenCockpit(id)
                  }}
                >
                  <Radar size={10} />
                  <span>{subagents.running > 0 ? subagents.running : subagents.total}</span>
                </button>
              )}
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
