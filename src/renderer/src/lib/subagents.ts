import type { TabTask } from '../../../shared/types'
import type { TabView, ToolBlock, UIMessage } from '../types'

export type SubagentStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'stopped'

export interface SubagentToolCall {
  id: string
  name: string
  summary: string
  status: ToolBlock['status']
  elapsed?: number
}

export interface SubagentRun {
  id: string
  /** Message that contains the Task/Agent tool call, if it came from the chat. */
  messageId?: string
  /** SDK task id used by `session:stopTask`; only set for background tasks. */
  taskId?: string
  description: string
  prompt: string
  subagentType?: string
  status: SubagentStatus
  background: boolean
  depth: number
  /** 1-based nesting depth from the SDK task event, when available. */
  spawnDepth?: number
  parentId?: string
  startedAt?: number
  updatedAt?: number
  /** Completion summary reported by task events or the tool result. */
  summary?: string
  result?: string
  resultIsError?: boolean
  outputFile?: string
  toolCalls: SubagentToolCall[]
  toolCallCount: number
  messageCount: number
  lastText?: string
  currentTool?: SubagentToolCall
}

const TASK_TOOL_NAMES = new Set(['Task', 'Agent'])
const MAX_DETAIL_CALLS = 40

function stringField(input: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function booleanField(input: Record<string, unknown>, key: string): boolean {
  return input[key] === true
}

function summarizeToolCall(tool: ToolBlock): string {
  const { name, input } = tool
  if (name === 'Bash') return stringField(input, 'command').split('\n')[0] || name
  if (
    name === 'Read' ||
    name === 'Edit' ||
    name === 'MultiEdit' ||
    name === 'Write' ||
    name === 'NotebookEdit'
  ) {
    return stringField(input, 'file_path', 'path') || name
  }
  if (name === 'Grep' || name === 'Glob') return stringField(input, 'pattern') || name
  if (name === 'WebFetch') return stringField(input, 'url') || name
  if (name === 'WebSearch' || name === 'mcp__3pi-web-search__web_search') {
    return stringField(input, 'query') || 'web_search'
  }
  if (TASK_TOOL_NAMES.has(name)) {
    return stringField(input, 'description', 'subagent_type') || name
  }
  if (name === 'ToolSearch') return stringField(input, 'query') || name
  if (name === 'Skill') return stringField(input, 'skill') || name
  if (name === 'TodoWrite') {
    const todos = input.todos
    return Array.isArray(todos) ? `${todos.length} 项任务` : name
  }
  return name
}

function toolCallFrom(tool: ToolBlock): SubagentToolCall {
  return {
    id: tool.id,
    name: tool.name,
    summary: summarizeToolCall(tool),
    status: tool.status,
    elapsed: tool.elapsed
  }
}

function statusFromTool(tool: ToolBlock): SubagentStatus {
  if (tool.status === 'running') return 'running'
  if (tool.status === 'pending') return 'pending'
  if (tool.status === 'error') return 'failed'
  return 'completed'
}

function statusFromTask(task: TabTask): SubagentStatus {
  if (task.status === 'running') return 'running'
  if (task.status === 'completed') return 'completed'
  if (task.status === 'failed') return 'failed'
  return 'stopped'
}

function groupChildren(messages: UIMessage[]): Map<string, UIMessage[]> {
  const grouped = new Map<string, UIMessage[]>()
  for (const message of messages) {
    const parent = message.parentToolUseId
    if (!parent) continue
    const list = grouped.get(parent)
    if (list) list.push(message)
    else grouped.set(parent, [message])
  }
  return grouped
}

function collectChildData(
  children: UIMessage[]
): {
  toolCalls: SubagentToolCall[]
  toolCallCount: number
  messageCount: number
  lastText?: string
  currentTool?: SubagentToolCall
  lastTs?: number
} {
  const toolCalls: SubagentToolCall[] = []
  let messageCount = 0
  let lastText: string | undefined
  let lastTs: number | undefined

  for (const message of children) {
    if (message.role !== 'assistant') continue
    messageCount += 1
    lastTs = Math.max(lastTs ?? 0, message.ts)
    for (const block of message.blocks) {
      if (block.kind === 'text' && block.text.trim()) {
        lastText = block.text.trim()
      } else if (block.kind === 'tool') {
        toolCalls.push(toolCallFrom(block))
      }
    }
  }

  const currentTool = [...toolCalls]
    .reverse()
    .find((call) => call.status === 'running' || call.status === 'pending')

  return {
    toolCalls: toolCalls.slice(-MAX_DETAIL_CALLS),
    toolCallCount: toolCalls.length,
    messageCount,
    lastText,
    currentTool,
    lastTs
  }
}

function buildRunFromTool(
  tool: ToolBlock,
  message: UIMessage,
  childrenByParent: Map<string, UIMessage[]>,
  taskByToolUseId: Map<string, TabTask>,
  taskByDescription: Map<string, TabTask>
): SubagentRun {
  const child = collectChildData(childrenByParent.get(tool.id) || [])
  const description =
    stringField(tool.input, 'description', 'subagent_type', 'agent_type') ||
    '子代理任务'
  const prompt = stringField(tool.input, 'prompt', 'instructions')
  const subagentType =
    stringField(tool.input, 'subagent_type', 'agent_type', 'agent') || undefined

  // Prefer the exact tool-use join the SDK provides; only fall back to the
  // description for older CLIs whose task events omit `tool_use_id`.
  let task = taskByToolUseId.get(tool.id)
  if (!task) {
    const candidate = taskByDescription.get(description)
    if (candidate && !candidate.toolUseId) task = candidate
  }

  let status = statusFromTool(tool)
  if (task) {
    // Task events are authoritative once they report a terminal state.
    if (task.status !== 'running') status = statusFromTask(task)
    else if (status === 'pending') status = 'running'
    // A backgrounded tool call returns immediately with a placeholder result;
    // the task keeps running until its notification arrives.
    else if (task.isBackgrounded && status !== 'running') status = 'running'
  }

  const currentTool =
    child.currentTool ||
    (status === 'running' && task?.lastToolName
      ? {
          id: `task-last-tool-${task.id}`,
          name: task.lastToolName,
          summary: '',
          status: 'running' as const
        }
      : undefined)

  return {
    id: tool.id,
    messageId: message.id,
    taskId: task?.id,
    description,
    prompt,
    subagentType: subagentType || task?.subagentType,
    status,
    background: task?.isBackgrounded ?? booleanField(tool.input, 'run_in_background'),
    depth: 0,
    spawnDepth: task?.spawnDepth,
    parentId: message.parentToolUseId || undefined,
    startedAt: message.ts,
    updatedAt: Math.max(task?.updatedAt || 0, child.lastTs || message.ts),
    summary: task?.summary,
    result: tool.result?.trim() || undefined,
    resultIsError: tool.resultIsError,
    outputFile: task?.outputFile,
    toolCalls: child.toolCalls,
    toolCallCount: Math.max(child.toolCallCount, task?.toolUses || 0),
    messageCount: child.messageCount,
    lastText: child.lastText,
    currentTool
  }
}

/**
 * Merge Task/Agent tool calls with SDK task events into one cockpit list.
 * Child messages (`parent_tool_use_id`) provide live progress; task events
 * provide the final status and summary for background agents.
 */
export function analyzeSubagents(tab: TabView): SubagentRun[] {
  const messages = tab.messages
  const tasks = tab.tasks || []
  const taskByToolUseId = new Map<string, TabTask>()
  const taskByDescription = new Map<string, TabTask>()
  for (const task of tasks) {
    if (task.toolUseId) taskByToolUseId.set(task.toolUseId, task)
    if (task.description) taskByDescription.set(task.description, task)
  }

  const runs: SubagentRun[] = []
  const seenTaskIds = new Set<string>()
  const childrenByParent = groupChildren(messages)

  for (const message of messages) {
    if (message.role !== 'assistant') continue
    for (const block of message.blocks) {
      if (block.kind !== 'tool' || !TASK_TOOL_NAMES.has(block.name)) continue
      const run = buildRunFromTool(
        block,
        message,
        childrenByParent,
        taskByToolUseId,
        taskByDescription
      )
      if (run.taskId) seenTaskIds.add(run.taskId)
      runs.push(run)
    }
  }

  for (const task of tasks) {
    if (seenTaskIds.has(task.id)) continue
    runs.push({
      id: `task-${task.id}`,
      taskId: task.id,
      description: task.description || '后台任务',
      prompt: '',
      subagentType: task.subagentType,
      status: statusFromTask(task),
      background: task.isBackgrounded ?? true,
      depth: 0,
      spawnDepth: task.spawnDepth,
      parentId: task.parentTaskId,
      startedAt: task.durationMs
        ? Math.max(0, task.updatedAt - task.durationMs)
        : undefined,
      updatedAt: task.updatedAt,
      summary: task.summary,
      outputFile: task.outputFile,
      toolCalls: [],
      toolCallCount: task.toolUses || 0,
      messageCount: 0,
      currentTool:
        task.status === 'running' && task.lastToolName
          ? {
              id: `task-last-tool-${task.id}`,
              name: task.lastToolName,
              summary: '',
              status: 'running' as const
            }
          : undefined
    })
  }

  // Depth follows the parent tool-use chain so nested subagents are indented.
  const runsById = new Map(runs.map((run) => [run.id, run]))
  for (const run of runs) {
    if (typeof run.spawnDepth === 'number') {
      run.depth = Math.max(0, run.spawnDepth - 1)
      continue
    }
    let parent = run.parentId
    let depth = 0
    while (parent && depth < 6) {
      depth += 1
      const owner = runsById.get(parent)
      if (!owner) break
      parent = owner.parentId
    }
    run.depth = depth
  }

  const order: Record<SubagentStatus, number> = {
    running: 0,
    pending: 1,
    failed: 2,
    stopped: 3,
    completed: 4
  }
  return runs.sort((a, b) => {
    const byStatus = order[a.status] - order[b.status]
    if (byStatus !== 0) return byStatus
    return (b.updatedAt || 0) - (a.updatedAt || 0)
  })
}

export function subagentCounts(runs: SubagentRun[]): {
  total: number
  running: number
  pending: number
  completed: number
  failed: number
} {
  return {
    total: runs.length,
    running: runs.filter((run) => run.status === 'running').length,
    pending: runs.filter((run) => run.status === 'pending').length,
    completed: runs.filter((run) => run.status === 'completed').length,
    failed: runs.filter(
      (run) => run.status === 'failed' || run.status === 'stopped'
    ).length
  }
}

const countCache = new WeakMap<
  UIMessage[],
  { tasks: TabTask[]; value: { total: number; running: number } }
>()

/** Cheap per-tab badge counter used by the tab strip and top bar. */
export function countSubagents(tab?: TabView): {
  total: number
  running: number
} {
  if (!tab) return { total: 0, running: 0 }
  const cached = countCache.get(tab.messages)
  if (cached && cached.tasks === tab.tasks) return cached.value
  const runs = analyzeSubagents(tab)
  const value = {
    total: runs.length,
    running: runs.filter((run) => run.status === 'running').length
  }
  countCache.set(tab.messages, { tasks: tab.tasks, value })
  return value
}
