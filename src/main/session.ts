import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import {
  query,
  type Options,
  type PermissionMode,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKUserMessage
} from '@anthropic-ai/claude-agent-sdk'
import type {
  ContextUsage,
  DesktopEvent,
  EffortSetting,
  McpServerEntry,
  PermissionRequestPayload,
  RewindPreview,
  SendMessagePayload,
  SessionStartOptions,
  SessionState,
  SlashCommandInfo,
  TurnStats
} from '../shared/types'
import { SUPPORTED_IMAGE_MEDIA_TYPES, isSvgFile } from '../shared/attachments'
import { isWebSearchConfigured, type WebSearchRuntimeConfig } from '../shared/web-search'
import {
  applyContextWindowOverride,
  type ContextWindowSource,
  type ResolvedContextWindow
} from '../shared/model-context'
import { ensureClaudeExecutable, resolveClaudeExecutable } from './claude-cli'
import { createWebSearchMcpServer } from './web-search-mcp'

export { resolveClaudeExecutable }

/**
 * Monotonic across SessionManager instances: if a manager is recreated for the
 * same tab, its revisions must still be greater than the ones the renderer has
 * already applied.
 */
let nextStateRevision = 0

export interface StartOptions extends SessionStartOptions {
  extraArgs?: Record<string, string | null>
  maxBudgetUsd?: number
  additionalDirectories?: string[]
  allowedTools?: string[]
  disallowedTools?: string[]
  contextWindow?: number
  /** Where the window came from; user overrides are authoritative. */
  contextWindowSource?: ContextWindowSource
  /** API provider id, used to decide whether native WebSearch is usable. */
  apiProviderId?: string
  /** App-level search that works with third-party providers. */
  webSearch?: WebSearchRuntimeConfig
}

type PendingPermission = {
  resolve: (result: PermissionResult) => void
  input: Record<string, unknown>
  suggestions: PermissionUpdate[]
  kind: 'permission' | 'question' | 'plan'
}

class AsyncQueue<T> {
  private items: T[] = []
  private waiters: Array<(result: IteratorResult<T>) => void> = []
  private ended = false

  push(item: T): void {
    if (this.ended) return
    const waiter = this.waiters.shift()
    if (waiter) waiter({ value: item, done: false })
    else this.items.push(item)
  }

  end(): void {
    if (this.ended) return
    this.ended = true
    for (const waiter of this.waiters.splice(0)) {
      waiter({ value: undefined as T, done: true })
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length > 0) {
          return Promise.resolve({ value: this.items.shift() as T, done: false })
        }
        if (this.ended) {
          return Promise.resolve({ value: undefined as T, done: true })
        }
        return new Promise<IteratorResult<T>>((resolve) => this.waiters.push(resolve))
      }
    }
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}



export interface SessionCallbacks {
  emitEvent: (message: DesktopEvent) => void
  emitState: (state: SessionState) => void
  emitPermission: (request: PermissionRequestPayload) => void
  emitPermissionCancel: (id: string) => void
  onResult: (message: DesktopEvent) => void
}

export class SessionManager {
  private query: Query | null = null
  private queue: AsyncQueue<SDKUserMessage> | null = null
  private abort: AbortController | null = null
  private generation = 0
  private stateRevision = 0
  /**
   * Number of user turns sent to the CLI and not yet answered by a `result`.
   * A delayed result from an earlier turn must not clear `running` while a
   * later turn is still streaming.
   */
  private pendingTurns = 0
  private pending = new Map<string, PendingPermission>()
  private startAt = 0
  private lastSendAt = 0
  private firstStreamLogged = false
  private firstTokenLogged = false
  private lastExtras: Pick<
    StartOptions,
    | 'extraArgs'
    | 'maxBudgetUsd'
    | 'contextWindow'
    | 'contextWindowSource'
    | 'additionalDirectories'
    | 'allowedTools'
    | 'disallowedTools'
    | 'apiProviderId'
    | 'webSearch'
  > = {}

  private state: SessionState = {
    running: false,
    connecting: false,
    cwd: '',
    model: 'deepseek-v4.1-flash',
    permissionMode: 'default',
    effort: 'default',
    pendingTurns: 0
  }

  constructor(private readonly callbacks: SessionCallbacks) {}

  getState(): SessionState {
    return {
      ...this.state,
      revision: this.stateRevision,
      stats: this.state.stats ? { ...this.state.stats } : undefined,
      context: this.state.context ? { ...this.state.context } : undefined
    }
  }

  async start(options: StartOptions): Promise<SessionState> {
    this.startAt = Date.now()
    // Claude Code runs with the workspace as its process cwd and keys
    // transcripts by that absolute path. A renamed/moved folder therefore
    // cannot start or resume until the user relocates it; fail with an
    // actionable message instead of an opaque spawn ENOENT.
    if (!options.cwd || !isDirectory(options.cwd)) {
      const message = options.cwd
        ? `项目文件夹不存在：${options.cwd}。它可能已被重命名或移动，请在项目页重新定位文件夹。`
        : '项目文件夹为空，无法启动会话。'
      this.state = {
        ...this.state,
        cwd: options.cwd || '',
        connecting: false,
        error: message
      }
      this.emitState()
      throw new Error(message)
    }

    await this.stop()

    const generation = ++this.generation
    this.lastExtras = {
      extraArgs: options.extraArgs,
      maxBudgetUsd: options.maxBudgetUsd,
      contextWindow: options.contextWindow,
      contextWindowSource: options.contextWindowSource,
      additionalDirectories: options.additionalDirectories,
      allowedTools: options.allowedTools,
      disallowedTools: options.disallowedTools,
      apiProviderId: options.apiProviderId,
      webSearch: options.webSearch
    }
    this.pendingTurns = 0
    const optimisticContext =
      options.contextWindow && options.contextWindow > 0
        ? {
            used: 0,
            max: options.contextWindow,
            percentage: 0,
            model: options.model || this.state.model || 'deepseek-v4.1-flash'
          }
        : undefined
    this.state = {
      running: false,
      connecting: true,
      cwd: options.cwd,
      model: options.model || this.state.model || 'deepseek-v4.1-flash',
      permissionMode: options.permissionMode || this.state.permissionMode || 'default',
      effort: options.effort || this.state.effort || 'default',
      sessionId: options.resume,
      stats: undefined,
      // Show the provider's real window immediately; the CLI's first context
      // report may arrive only after a turn and otherwise leaves the UI at its
      // 200k unknown-model default.
      context: optimisticContext,
      pendingTurns: 0
    }
    this.emitState()

    let claudeExecutable: string
    try {
      claudeExecutable = await ensureClaudeExecutable()
    } catch (error) {
      this.state = {
        ...this.state,
        connecting: false,
        running: false,
        error: errorMessage(error)
      }
      this.emitState()
      throw error
    }

    const queue = new AsyncQueue<SDKUserMessage>()
    const abort = new AbortController()
    this.queue = queue
    this.abort = abort

    const webSearchEnabled = Boolean(
      options.webSearch && isWebSearchConfigured(options.webSearch)
    )
    const disallowedTools = [...(options.disallowedTools ?? [])]
    if (
      webSearchEnabled &&
      options.apiProviderId !== 'anthropic' &&
      !disallowedTools.includes('WebSearch')
    ) {
      // Native WebSearch executes at the inference provider. Third-party
      // Anthropic-compatible endpoints generally do not implement it, so use
      // the in-process MCP search tool instead.
      disallowedTools.push('WebSearch')
    }
    const mcpServers =
      webSearchEnabled && options.webSearch
        ? { '3pi-web-search': createWebSearchMcpServer(options.webSearch) }
        : undefined

    const queryOptions: Options = {
      cwd: options.cwd,
      pathToClaudeCodeExecutable: claudeExecutable,
      model: this.state.model,
      permissionMode: this.state.permissionMode as PermissionMode,
      effort:
        this.state.effort === 'default' ? undefined : this.state.effort,
      allowDangerouslySkipPermissions: true,
      enableFileCheckpointing: true,
      maxBudgetUsd: options.maxBudgetUsd,
      additionalDirectories: options.additionalDirectories,
      allowedTools: options.allowedTools,
      disallowedTools: disallowedTools.length > 0 ? disallowedTools : undefined,
      extraArgs: options.extraArgs,
      resume: options.resume,
      includePartialMessages: true,
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      tools: { type: 'preset', preset: 'claude_code' },
      mcpServers,
      settingSources: ['user', 'project', 'local'],
      abortController: abort,
      env: {
        ...process.env,
        CLAUDE_AGENT_SDK_CLIENT_APP: `3pi-desk/${app.getVersion()}`,
        ...(options.contextWindow && options.contextWindow > 0
          ? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(options.contextWindow) }
          : {})
      },
      canUseTool: (toolName, input, toolOptions) =>
        this.requestPermission(toolName, input, toolOptions),
      stderr: (data) => {
        if (data.trim()) this.callbacks.emitEvent({ type: 'sdk_stderr', text: data })
      }
    }

    try {
      const activeQuery = query({ prompt: queue, options: queryOptions })
      this.query = activeQuery
      void this.consume(activeQuery, generation)
      void this.refreshContextUsage()
      void activeQuery
        .initializationResult()
        .then(() => {
          if (generation !== this.generation) return
          this.state.connecting = false
          this.emitState()
        })
        .catch(() => undefined)
    } catch (error) {
      this.state.connecting = false
      this.state.error = errorMessage(error)
      this.emitState()
      throw error
    }

    return this.getState()
  }

  async send(payload: SendMessagePayload): Promise<void> {
    if (!this.query || !this.queue) throw new Error('Chat has not started.')
    const trimmed = payload.text.trim()
    const attachments = payload.attachments ?? []
    if (!trimmed && attachments.length === 0) return

    const content: Array<Record<string, unknown>> = []
    if (trimmed) content.push({ type: 'text', text: trimmed })
    for (const attachment of attachments) {
      if (attachment.kind === 'image') {
        if (!SUPPORTED_IMAGE_MEDIA_TYPES.has(attachment.mediaType)) {
          // Older clients may still send SVG/BMP/TIFF as image blocks. The API
          // rejects those media types, so keep the request usable instead.
          const text = isSvgFile(attachment.name, attachment.mediaType)
            ? Buffer.from(attachment.data, 'base64').toString('utf8')
            : ''
          content.push({
            type: 'text',
            text: text
              ? `\n\n[Attachment: ${attachment.name}]\n${text}`
              : `\n\n[Attachment: ${attachment.name}] (unsupported image format)`
          })
          continue
        }
        content.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: attachment.mediaType,
            data: attachment.data
          }
        })
      } else if (attachment.kind === 'document') {
        content.push({
          type: 'document',
          source: {
            type: 'base64',
            media_type: attachment.mediaType,
            data: attachment.data
          }
        })
      } else {
        content.push({
          type: 'text',
          text: `\n\n[Attachment: ${attachment.name}]\n${attachment.text}`
        })
      }
    }

    this.lastSendAt = Date.now()
    this.firstStreamLogged = false
    this.firstTokenLogged = false
    this.pendingTurns += 1
    this.state.running = true
    this.state.pendingTurns = this.pendingTurns
    this.state.error = undefined
    this.emitState()

    this.queue.push({
      type: 'user',
      message: {
        role: 'user',
        content: (attachments.length > 0 ? content : trimmed) as any
      },
      parent_tool_use_id: null,
      uuid: payload.uuid
    } as SDKUserMessage)
  }

  async interrupt(): Promise<void> {
    if (!this.query) return
    try {
      await this.query.interrupt()
    } catch {
      if (this.abort) this.abort.abort()
    }
  }

  async setModel(
    model: string,
    contextWindow?: number,
    contextWindowSource?: ContextWindowSource
  ): Promise<void> {
    if (!model) return
    const windowChanged = contextWindow !== this.lastExtras.contextWindow
    if (windowChanged && this.query) {
      if (this.state.running) {
        throw new Error('Stop the current task before switching to a model with a different context window.')
      }
      await this.start({
        cwd: this.state.cwd,
        model,
        permissionMode: this.state.permissionMode,
        effort: this.state.effort,
        resume: this.state.sessionId,
        ...this.lastExtras,
        contextWindow,
        contextWindowSource
      })
      return
    }
    if (this.query) {
      await this.query.setModel(model)
    }
    this.state.model = model
    this.lastExtras.contextWindow = contextWindow
    this.lastExtras.contextWindowSource = contextWindowSource
    if (contextWindow && contextWindow > 0) {
      this.state.context = this.correctContextUsage({
        used: this.state.context?.used ?? 0,
        max: contextWindow,
        percentage: this.state.context?.percentage ?? 0,
        model
      })
    }
    this.emitState()
  }

  async setPermissionMode(mode: PermissionMode): Promise<void> {
    if (this.query) {
      await this.query.setPermissionMode(mode)
    }
    this.state.permissionMode = mode
    this.emitState()
  }

  async setEffort(effort: EffortSetting): Promise<void> {
    if (this.state.running || this.state.connecting) {
      throw new Error('Stop the current task before changing effort.')
    }
    const sessionId = this.state.sessionId
    if (this.query && sessionId) {
      await this.start({
        cwd: this.state.cwd,
        model: this.state.model,
        permissionMode: this.state.permissionMode,
        effort,
        resume: sessionId,
        ...this.lastExtras
      })
      return
    }
    this.state.effort = effort
    this.emitState()
  }

  async rewind(userMessageId: string, dryRun: boolean): Promise<RewindPreview> {
    if (!this.query) throw new Error('Chat has not started.')
    const result = await this.query.rewindFiles(userMessageId, { dryRun })
    return {
      canRewind: result.canRewind,
      error: result.error,
      filesChanged: result.filesChanged,
      insertions: result.insertions,
      deletions: result.deletions,
      skippedLinks: result.skippedLinks
    }
  }

  async contextUsage(): Promise<ContextUsage> {
    if (!this.query) throw new Error('Chat has not started.')
    const usage = await this.query.getContextUsage({ detail: 'summary' })
    const context = this.correctContextUsage({
      used: usage.totalTokens,
      max: usage.maxTokens,
      percentage: usage.percentage,
      model: usage.model
    })
    this.state.context = context
    this.emitState()
    return context
  }

  async mcpStatus(): Promise<McpServerEntry[]> {
    if (!this.query) return []
    const servers = await this.query.mcpServerStatus()
    return servers.map((server) => {
      const toolDetails = (server.tools ?? []).map((tool) => ({
        name: tool.name,
        description: tool.description
      }))
      return {
        name: server.name,
        scope:
          server.scope === 'user' || server.scope === 'project' || server.scope === 'local'
            ? server.scope
            : 'other',
        config: (server.config ?? {}) as Record<string, unknown>,
        status: server.status,
        source: server.source,
        tools: toolDetails.map((tool) => tool.name),
        toolDetails,
        error: server.error
      }
    })
  }

  async toggleMcp(name: string, enabled: boolean): Promise<void> {
    if (!this.query) throw new Error('Chat has not started.')
    await this.query.toggleMcpServer(name, enabled)
  }

  async reconnectMcp(name: string): Promise<void> {
    if (!this.query) throw new Error('Chat has not started.')
    await this.query.reconnectMcpServer(name)
  }

  async stopTask(taskId: string): Promise<void> {
    if (!this.query) throw new Error('Chat has not started.')
    await this.query.stopTask(taskId)
  }

  async supportedCommands(): Promise<SlashCommandInfo[]> {
    if (!this.query) return []
    const commands = await this.query.supportedCommands()
    return commands.map((command) => ({
      name: command.name,
      description: command.description,
      argumentHint: command.argumentHint,
      aliases: command.aliases,
      builtin: command.builtin
    }))
  }

  respondPermission(
    id: string,
    decision: 'allow' | 'deny',
    always?: boolean,
    message?: string,
    answers?: Record<string, string | string[]>
  ): void {
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)

    if (decision === 'allow') {
      if (pending.kind === 'question') {
        pending.resolve({
          behavior: 'allow',
          updatedInput: {
            ...pending.input,
            answers: answers || {}
          }
        })
        return
      }
      pending.resolve({
        behavior: 'allow',
        updatedInput: pending.input,
        updatedPermissions: always && pending.suggestions.length > 0
          ? pending.suggestions
          : undefined
      })
    } else {
      pending.resolve({
        behavior: 'deny',
        message: message || 'The user denied this action.'
      })
    }
  }

  async stop(): Promise<void> {
    this.generation += 1
    const queue = this.queue
    const activeQuery = this.query
    const abort = this.abort

    this.queue = null
    this.query = null
    this.abort = null

    queue?.end()
    for (const [id, pending] of this.pending) {
      pending.resolve({ behavior: 'deny', message: 'Chat ended.' })
      this.callbacks.emitPermissionCancel(id)
    }
    this.pending.clear()

    try {
      activeQuery?.close()
    } catch {
      // ignore
    }
    try {
      abort?.abort()
    } catch {
      // ignore
    }

    this.pendingTurns = 0
    this.state.running = false
    this.state.connecting = false
    this.state.pendingTurns = 0
    this.emitState()
  }

  private async consume(activeQuery: Query, generation: number): Promise<void> {
    try {
      for await (const message of activeQuery) {
        if (generation !== this.generation) return
        this.handleMessage(message)
      }
    } catch (error) {
      if (generation !== this.generation) return
      this.pendingTurns = 0
      this.state.connecting = false
      this.state.running = false
      this.state.pendingTurns = 0
      this.state.error = errorMessage(error)
      this.emitState()
    } finally {
      if (generation === this.generation) {
        this.pendingTurns = 0
        this.state.connecting = false
        this.state.running = false
        this.state.pendingTurns = 0
        this.emitState()
      }
    }
  }

  private handleMessage(message: SDKMessage): void {
    if (message.type === 'stream_event') {
      if (
        message.event.type === 'message_start' &&
        !this.firstStreamLogged &&
        this.lastSendAt > 0
      ) {
        this.firstStreamLogged = true
        const elapsed = Date.now() - this.lastSendAt
        if (elapsed > 1500) console.error(`[timing] stream-start ${elapsed}ms`)
      }
      if (
        message.event.type === 'content_block_delta' &&
        !this.firstTokenLogged &&
        this.lastSendAt > 0
      ) {
        this.firstTokenLogged = true
        const elapsed = Date.now() - this.lastSendAt
        if (elapsed > 1500) console.error(`[timing] first-token ${elapsed}ms`)
      }
    }

    if ('session_id' in message && message.session_id) {
      this.state.sessionId = message.session_id
    }

    if (message.type === 'system' && message.subtype === 'init') {
      if (this.startAt > 0) {
        const elapsed = Date.now() - this.startAt
        if (elapsed > 1500) console.error(`[timing] sdk-init ${elapsed}ms`)
      }
      this.state.connecting = false
      this.state.cwd = message.cwd
      this.state.permissionMode = message.permissionMode
      if (message.model) this.state.model = message.model
      this.emitState()
      void this.refreshContextUsage()
    }

    if (message.type === 'result') {
      // A result completes one queued user turn. If another turn is still
      // pending, keep `running` true so the stop button does not disappear.
      this.pendingTurns = Math.max(0, this.pendingTurns - 1)
      this.state.running = this.pendingTurns > 0
      this.state.pendingTurns = this.pendingTurns
      this.state.connecting = false
      const usage = message.subtype === 'success' ? message.usage : undefined
      const stats: TurnStats = {
        costUsd: message.total_cost_usd,
        durationMs: message.duration_ms,
        inputTokens: usage?.input_tokens,
        outputTokens: usage?.output_tokens,
        cacheReadTokens: usage?.cache_read_input_tokens
      }
      this.state.stats = stats
      this.emitState()
      this.callbacks.onResult(message as unknown as DesktopEvent)
      void this.refreshContextUsage()
    }

    this.callbacks.emitEvent(message as unknown as DesktopEvent)
  }

  private async requestPermission(
    toolName: string,
    input: Record<string, unknown>,
    options: {
      signal: AbortSignal
      suggestions?: PermissionUpdate[]
      blockedPath?: string
      decisionReason?: string
      title?: string
      displayName?: string
      description?: string
      defaultToNo?: boolean
      suppressAlwaysAllowRule?: boolean
      toolUseID: string
    }
  ): Promise<PermissionResult> {
    const id = randomUUID()

    const suggestions: PermissionUpdate[] = (options.suggestions ?? []).map((suggestion) => ({
      ...suggestion,
      destination: 'session'
    })) as PermissionUpdate[]

    const kind =
      toolName === 'AskUserQuestion'
        ? 'question'
        : toolName === 'ExitPlanMode'
          ? 'plan'
          : 'permission'

    return new Promise<PermissionResult>((resolve) => {
      this.pending.set(id, { resolve, input, suggestions, kind })

      this.callbacks.emitPermission({
        id,
        kind,
        toolName,
        input,
        toolUseID: options.toolUseID,
        title:
          options.title ||
          (kind === 'question'
            ? '需要你的选择'
            : kind === 'plan'
              ? '计划已准备好'
              : undefined),
        displayName: options.displayName,
        description: options.description,
        decisionReason: options.decisionReason,
        blockedPath: options.blockedPath,
        suggestions,
        allowAlways:
          kind === 'permission' &&
          !options.suppressAlwaysAllowRule &&
          suggestions.length > 0,
        defaultToNo: options.defaultToNo
      })

      options.signal.addEventListener(
        'abort',
        () => {
          if (!this.pending.has(id)) return
          this.pending.delete(id)
          resolve({ behavior: 'deny', message: 'Operation cancelled.' })
          this.callbacks.emitPermissionCancel(id)
        },
        { once: true }
      )
    })
  }

  private resolvedContextWindow(): ResolvedContextWindow | undefined {
    const window = this.lastExtras.contextWindow
    if (!window || window <= 0) return undefined
    return { window, source: this.lastExtras.contextWindowSource || 'catalog' }
  }

  private correctContextUsage(context: ContextUsage): ContextUsage {
    return applyContextWindowOverride(context, this.resolvedContextWindow())
  }

  private async refreshContextUsage(): Promise<void> {
    const activeQuery = this.query
    if (!activeQuery) return
    const generation = this.generation
    try {
      const usage = await activeQuery.getContextUsage({ detail: 'summary' })
      if (generation !== this.generation) return
      this.state.context = this.correctContextUsage({
        used: usage.totalTokens,
        max: usage.maxTokens,
        percentage: usage.percentage,
        model: usage.model
      })
      this.emitState()
    } catch {
      // context usage is best-effort
    }
  }

  private emitState(): void {
    nextStateRevision += 1
    this.stateRevision = nextStateRevision
    this.callbacks.emitState(this.getState())
  }
}
