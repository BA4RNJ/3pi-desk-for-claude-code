import {
  getApiSettings,
  getPreferences,
  getWebSearchConfig,
  buildExtraArgs,
  saveCwd
} from '../../src/main/settings'
import {
  findModelContextWindow,
  resolveKnownModelContextWindow
} from '../../src/main/models'
import { SessionManager, type StartOptions } from '../../src/main/session'
import { cancelPluginAction } from '../../src/main/extensions'
import { service } from './services'
import { serve } from './protocol.mjs'

class NativeSessionManager extends SessionManager {
  override async start(options: StartOptions) {
    const preferences = getPreferences()
    saveCwd(options.cwd)
    let resolution = resolveKnownModelContextWindow(options.model)
    if (!resolution) {
      const window = await Promise.race([
        findModelContextWindow(options.model).catch(() => undefined),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1500))
      ])
      if (window !== undefined) resolution = { window, source: 'catalog' }
    }
    return super.start({ ...options, extraArgs: buildExtraArgs(preferences), maxBudgetUsd: preferences.maxBudgetUsd ?? undefined, additionalDirectories: preferences.additionalDirectories, allowedTools: preferences.allowedTools, disallowedTools: preferences.disallowedTools, contextWindow: resolution?.window, contextWindowSource: resolution?.source, apiProviderId: getApiSettings().providerId, webSearch: getWebSearchConfig() })
  }
  override async setModel(model: string, contextWindow?: number, contextWindowSource?: Parameters<SessionManager['setModel']>[2]) {
    const resolution = resolveKnownModelContextWindow(model)
    return super.setModel(
      model,
      contextWindow ?? resolution?.window,
      contextWindowSource ?? resolution?.source
    )
  }
}
const shutdown = serve({ service, onShutdown: cancelPluginAction, input: process.stdin, output: process.stdout, createSession: (callbacks: ConstructorParameters<typeof SessionManager>[0]) => new NativeSessionManager(callbacks) })
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void shutdown().finally(() => process.exit(0)) })
}
