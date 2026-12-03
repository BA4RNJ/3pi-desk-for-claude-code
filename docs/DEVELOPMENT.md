# 3PI Desk for Claude Code — Development & Maintenance Guide

This document is the technical handoff for the next developer or AI maintainer. It describes the
architecture, the important data flows, safety rules, and the traps that have already been found
and fixed. Read this before changing code. `AGENTS.md` contains the short checklist.

> Native macOS ARM64 SwiftUI channel: see [MACOS-NATIVE.md](MACOS-NATIVE.md). The Electron build
> remains the default cross-platform implementation; native UI parity is still being completed.

## 1. Product decisions

- Desktop app for Linux (tested on Ubuntu 24.04 / GNOME) and macOS (Apple Silicon / Intel).
- Electron main process + preload bridge + React renderer.
- Claude Code is driven through the **official Claude Agent SDK**, not by scraping the CLI UI.
- The app mirrors the official Claude Code CLI semantics where practical: tabs, workspaces,
  sessions, permissions, checkpoints, slash commands, MCP, plugins, hooks, skills, agents, and
  background sessions.
- **UI defaults to English**, with a Chinese switch. The source strings in components are Chinese;
  English is applied at runtime by a presentation-layer translator (see §10).
- **Chats are user data.** The app must never delete them automatically. UI deletion requires
  confirmation and creates a backup first.
- The product name is **3PI Desk for Claude Code**. The npm package name intentionally remains
  `claude-desk` so that existing app preferences (`~/.config/claude-desk/`) and user data are
  preserved.

## 2. Stack and versions (0.4.6 — Electron + Native)

- Electron 45.2.1 (Node 24.22.x inside Electron).
- React 19, TypeScript, Vite 8, electron-vite 6.
- `@anthropic-ai/claude-agent-sdk` 0.3.316 (ships Claude Code 2.1.x through an optional platform
  package).
- The default package is **slim**: the platform CLI package is excluded and the CLI is resolved at
  runtime. `electron-builder.offline.yml` bundles it for air-gapped machines.
- `electron-builder` 26 with the locally installed Electron distribution.
- Native binary package: `@anthropic-ai/claude-agent-sdk-<platform>-<arch>` (`linux-x64`,
  `darwin-arm64`, or `darwin-x64`).
- markdown: react-markdown + remark-gfm + rehype-highlight.
- Icons: lucide-react.
- Scripts: Playwright Core for UI smoke tests (dev only).

## 3. Repository layout

```
3PI desk for Claude code/
  package.json                  app scripts, name stays "claude-desk"
  electron.vite.config.ts       main/preload/renderer build
  electron-builder.yml          Linux/macOS packaging, asarUnpack, productName
  build/icon.png                package icon
  build/entitlements.mac.plist  hardened-runtime entitlements (signing/notarization)
  resources/icon.png|svg        window/tray/desktop icon
  resources/trayTemplate*.png   macOS menu-bar template icon (1x/2x)
  src/
    shared/types.ts             IPC contracts, session/model/settings types
    main/
      index.ts                  app lifecycle, windows, tray, IPC registration
      session.ts                one Claude Agent SDK session manager per tab
      claude-cli.ts             CLI discovery, download, and status
      claude-cli-paths.ts       pure path/version helpers for the CLI resolver
      settings.ts               ~/.claude/settings.json + app preferences
      models.ts                 OpenCode Go model catalog + API test
      files.ts                  file tree/read/write, attachments, screenshots
      content-search.ts         bounded full-text workspace search
      session-copy.ts           cross-workspace transcript copy/migration
      backups.ts                session backup listing/reading/export
      diagnostics.ts            local diagnostic log and export bundle
      mcp-auth.ts               cancellable `claude mcp login` runner
      web-search-client.ts      DuckDuckGo/Bing/Baidu/SearXNG/Tavily/Brave search client
      web-search-mcp.ts         in-process SDK MCP server for `web_search`
      extensions.ts             MCP/plugins/skills/hooks/agents, marketplace
      background.ts             `claude --bg` background sessions
      version.ts                app/SDK/CLI/npm version info
    preload/
      index.ts                  contextBridge API (window.desk)
      index.d.ts                Window typing
    renderer/
      index.html
      src/
        App.tsx                 layout, tabs, dialogs, composer region
        hooks/useDesk.ts        all renderer state: tabs, sessions, events
        types.ts                UI message/tab types
        lib/messages.ts         SDK event -> UI message reducer
        lib/usage.ts            token/cost estimates
        lib/token-rate.ts       live output tok/s estimate from stream deltas
        lib/export.ts           Markdown export
        lib/files.ts            browser File -> attachment conversion
        lib/format.ts           time/cost/token formatting
        i18n.ts                 Chinese -> English runtime translator
        components/             UI (see below)
  scripts/                      Playwright smoke/regression scripts (dev only)
  docs/DEVELOPMENT.md           this file
  docs/SETUP.md                 install / third-party API tutorial
  .github/workflows/ci.yml      typecheck + build CI (macOS verify is opt-in)
  AGENTS.md                     short AI handoff
  README.md                     user guide
```

Key components:

- `PermissionBar.tsx` — compact inline approval card for tools/plans.
- `QuestionBar.tsx` — compact inline AskUserQuestion card.
- `WorkspaceManager.tsx` — recent workspaces window.
- `TabBar.tsx` — concurrent chat tabs.
- `Sidebar.tsx` — brand, workspaces, chat search/list/menu, settings.
- `TopBar.tsx` — title, file panel, usage, tasks, working state, and the cockpit entry.
- `SubagentCockpit.tsx` — per-chat subagent monitor opened from the tab badge or top-bar pill;
  merges `Task`/`Agent` tool cards with `task_started/progress/notification` events
  (`lib/subagents.ts`) to show goals, live tool activity, nesting, and results.
- `ContextInspectorDialog.tsx` — plain-language context usage: fill ring, cache/cost,
  category breakdown, and the largest items (`lib/context-inspector.ts`).
- `ComposerControls.tsx` — model, effort, permission mode, and chat view toggles below the composer.
- `Dropdown.tsx` — shared dropdown used by TopBar and ComposerControls.
- `HomeView.tsx` — project directory home with project search and recent activity.
- `ProjectView.tsx` — per-project chat list with search, new chat, and copy/move actions.
- `CopySessionDialog.tsx` — copy or move a chat to another project.
- `ChatView.tsx` / `MessageView.tsx` / `ToolCard.tsx` — transcript rendering, compact/user-only views.
- `DiffView.tsx` — shared diff renderer for tool cards and permission previews.
- `WorkspaceSearchDialog.tsx` — file-name/content search with line jump.
- `CommandPalette.tsx` — Ctrl/Cmd+K command palette.
- `FilePanel.tsx` / `FilePreviewDialog.tsx` — workspace file tree and editor (line jump support).
- `SettingsDialog.tsx` — General/API/Permissions/Extensions/Background/Usage/About.
- `ExtensionsPanel.tsx` — MCP, plugins + marketplace, skills, hooks, agents.
- `BackgroundPanel.tsx` — local background sessions.
- `PermissionDialog.tsx` / `QuestionDialog.tsx` — legacy modal versions (no longer used for agent
  prompts; keep only if you intentionally need a blocking dialog).

## 4. Process architecture

```
Renderer (React)
  window.desk.*  (preload contextBridge)
        |  ipcRenderer.invoke / events
        v
Electron main
  Map<tabId, SessionManager>
  SessionManager -> @anthropic-ai/claude-agent-sdk query()
        |  spawns native `claude` (SDK bundle)
        v
Claude Code subprocess (stream-json)
        |  Anthropic Messages API
        v
ANTHROPIC_BASE_URL (default OpenCode Go)
```

- One `SessionManager` per tab. Managers are created lazily in `session:start`, kept in
  `main/index.ts`, and stopped on tab close. Events are tagged with `tabId` so inactive tabs keep
  streaming while the user works elsewhere.
- The renderer never talks to Anthropic directly. The API token lives in
  `~/.claude/settings.json`; the renderer only receives a masked token via Settings.
- `window.desk` is the only bridge. `contextIsolation: true`, `nodeIntegration: false`.

## 5. IPC surface

`src/preload/index.ts` is the source of truth. Channels are grouped:

- Session: `session:start`, `session:send`, `session:interrupt`, `session:stop`,
  `session:setModel`, `session:setPermissionMode`, `session:setEffort`, `session:commands`,
  `session:rewind`, `session:contextUsage`, `session:mcpStatus`, `session:toggleMcp`,
  `session:reconnectMcp`, `session:loginMcp`, `session:cancelMcpLogin`, `session:stopTask`.
- Permissions: `permission:respond`.
- Sessions: `sessions:list` (`offset`/`limit`), `sessions:all` (`limit`/`offset`),
  `sessions:messages`, `sessions:rename`, `sessions:delete`, `sessions:tag`, `sessions:fork`,
  `sessions:copy` (`copy`/`move` to another workspace).
- Files: `files:pick`, `files:search`, `files:searchContent`, `files:tree`, `files:read`,
  `files:write`, `files:export`, `backups:list|read|export`, `diagnostics:export`,
  `open:path`, `open:backupDir`.
- Settings/models: `settings:get`, `settings:saveApi`, `settings:saveApiProfile`,
  `settings:deleteApiProfile`, `settings:applyApiProfile`, `settings:savePreferences`,
  `settings:savePermissionRules`, `settings:saveCustomModel`, `settings:deleteCustomModel`,
  `settings:webSearch`, `settings:saveWebSearch`, `settings:testWebSearch`,
  `models:list`, `models:test`. `models:test` returns the discovered model list and whether the
  check used the provider list or a Messages probe.
- Extensions: `extensions:list`, `extensions:mcpStatus`, `extensions:readMcp`,
  `extensions:saveMcp`, `extensions:togglePlugin`, `extensions:pluginAction`,
  `extensions:cancelPluginAction`, `extensions:marketplaces`,
  `extensions:marketplaceAdd|Update|Remove`, `extensions:readFile|writeFile|createFile|deleteFile`,
  `extensions:readHooks|saveHooks`.
- Background: `background:list`, `background:start`, `background:logs`, `background:stop`,
  `background:remove`, `background:trust`.
- App: `app:versionInfo`, `defaults:get`, `cwd:save`, `dialog:pickDirectory`,
  `workspace:exists`, `workspace:relocate`.
- Main -> renderer: `session:event`, `session:state`, `permission:request`,
  `permission:cancel` (all carry `{tabId,...}`), `app:new-tab`.

`ipcMain.handle` and preload must stay in sync. A quick check:

```bash
node -e '
const fs=require("fs");const pre=fs.readFileSync("src/preload/index.ts","utf8");
const main=fs.readFileSync("src/main/index.ts","utf8");
const invoke=new Set([...pre.matchAll(/ipcRenderer\.invoke\(\s*["\x27]([^"\x27]+)/g)].map(m=>m[1]));
const handle=new Set([...main.matchAll(/ipcMain\.handle\(\s*["\x27]([^"\x27]+)/g)].map(m=>m[1]));
console.log("missing:",[...invoke].filter(x=>!handle.has(x)));
'
```

## 6. Agent SDK integration (critical)

`src/main/session.ts` is the heart. Do not casually rewrite it.

- `query({ prompt: AsyncQueue, options })` with streaming input keeps one CLI process alive per
  tab and accepts multiple turns.
- Important options:
  - `cwd`, `model`, `permissionMode`, `effort`, `resume`, `includePartialMessages: true`
  - `systemPrompt: { type: 'preset', preset: 'claude_code' }`
  - `tools: { type: 'preset', preset: 'claude_code' }`
  - `settingSources: ['user','project','local']`
  - `enableFileCheckpointing: true`
  - `canUseTool` -> permission/question/plan flow
  - `additionalDirectories`, `allowedTools`, `disallowedTools`, `maxBudgetUsd`
  - `extraArgs` for IDE/Chrome flags
  - `env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: \`3pi-desk/${app.getVersion()}\` }`, plus
    `CLAUDE_CODE_MAX_CONTEXT_TOKENS` from `resolveKnownModelContextWindow()` in
    `main/models.ts`. Claude Code defaults to 200k for model IDs it does not recognize, so every
    provider/model path must supply its real window. Resolution order: an explicit
    `CustomModel.contextWindow` (user override) → the live/persisted catalog → the shipped
    provider fallback. `main/models.ts` merges every `/models` endpoint a gateway exposes and
    parses `limit.context`, `context_length`, `max_model_len`, nested `model_info` blocks, and
    `1M`-style strings (`shared/model-context.ts`).
  - `SessionManager` starts with an optimistic `state.context` using that window, and
    `applyContextWindowOverride()` replaces the CLI's 200k unknown-model report with the resolved
    value. Do not remove this correction: `getContextUsage()` can still return 200k even while the
    env var is set, and the UI would then show the wrong denominator. Switching to a model with a
    different window restarts the session with `resume`; same-window switches use
    `query.setModel()` live.
  - When neither the provider nor the user supplies a window, the UI shows "unknown" instead of
    fabricating 200k. Users can pin any model from Settings → API by adding a custom entry with the
    same model ID and a context window.
- **Packaged binary path**: when the CLI is bundled (offline build), the SDK resolves it inside
  `app.asar`, which cannot be spawned (`spawn ENOTDIR`). `resolveClaudeExecutable()` in
  `main/claude-cli.ts` replaces `app.asar` with `app.asar.unpacked` and is passed as
  `pathToClaudeCodeExecutable`. Never remove this or the offline packaged app will fail to start
  sessions. `electron-builder.yml` and `electron-builder.offline.yml` must keep
  `asarUnpack: node_modules/@anthropic-ai/**`.
- **CLI resolution order** (`main/claude-cli.ts`): `CLAUDE_CODE_EXECUTABLE` → explicit path in
  Settings → bundled platform package → downloaded cache under `<userData>/claude-cli/<sdk-version>`
  → system installs (`PATH`, `~/.local/bin/claude`, `~/.claude/local/claude`, the official
  installer's `~/.local/share/claude/versions/*`, Homebrew paths). Settings → General exposes the
  resolved path and version, a ~146 MB download, a file picker, and re-detection. The renderer also
  shows an inline banner when no CLI is found.
- `SessionManager` state is pushed via `session:state`; raw SDK messages via `session:event`.
  The renderer reducer (`lib/messages.ts`) handles partials, full assistant frames, tool results,
  tasks, result stats, local command output, and rewind IDs.
- **State snapshots are revisioned.** `SessionState.revision` is a process-wide monotonic counter;
  the renderer ignores a snapshot whose revision is not greater than the last applied one. The
  `session:start` reply and `session:state` events travel over different IPC paths, so an older
  snapshot can arrive late and reset `running` while the model is streaming. Do not apply state
  snapshots in the renderer without this check. `SessionManager.pendingTurns` keeps `running`
  true when a `result` for an earlier queued turn arrives while a later turn is still active.
- Effort changes restart the manager with `resume` (some models/CLIs do not support live effort).
  The renderer keeps its transcript; only the backend query is recreated.
- `rewindFiles(userMessageId)` needs `enableFileCheckpointing` and the user message UUID. The UI
  generates `turnId` on send, passes it as the SDK user message `uuid`, and stores it as
  `rewindId`. Assistant/result frames may also carry `user_message_uuid`, which is bound as a
  fallback.

### Queued turns and per-task control

`SessionManager.send()` pushes into the SDK's streaming-input queue and increments `pendingTurns`;
the renderer may send while `state.running` is true. `SessionState.pendingTurns` is pushed to the UI
so the composer can show "N queued". A `result` decrements one turn and only clears `running` when
the last pending turn finishes. The stop button calls `Query.interrupt()`; it interrupts the
current turn, but already queued user messages remain in the queue. Use `Query.stopTask(taskId)` for
background/subagent tasks; the task id comes from `task_started`/`task_notification` events.

### Built-in web search (MCP)

Third-party Anthropic-compatible providers usually do not implement Anthropic's server-side
`web_search` tool. The app therefore registers an in-process SDK MCP server named `3pi-web-search`
with a `web_search` tool (`web-search-mcp.ts`). It calls `web-search-client.ts`, which supports
DuckDuckGo, Bing, and Baidu mobile HTML (no key), SearXNG JSON, Tavily, and Brave. Settings are stored in app settings
(`webSearch`), with the API key masked in `SettingsSnapshot`; `getWebSearchConfig()` returns the raw
runtime config to the main process only.

When web search is enabled and the API provider is not `anthropic`, `session.ts` adds `WebSearch`
to `disallowedTools` and registers the MCP server. With the official Anthropic API the native tool
is left available. The MCP tool is read-only but still goes through `canUseTool`; the permission
card labels it `联网搜索`. Do not put Electron-only APIs in the search client/server modules; the
native bridge bundles them.

## 7. Renderer state: tabs, messages, sessions

`useDesk.ts` is a large hook but intentionally centralized.

- `tabsRef: Map<tabId, TabRuntimeData>` is the mutable working state. `tabs` is a React snapshot
  published from it. Streaming events are flushed on a small timer to avoid excessive renders.
- `TabView` (renderer types): `id, cwd, title, messages, state, permissions, loadingHistory,
  sessionId, effort, tasks, usage, commands`.
- `TabRuntimeData` additionally holds `started`, `streamIds`, and runtime-only data.
- One tab may be a **new chat** (no `sessionId`) until the first send. `ensureSession` starts the
  manager with the tab's cwd/model/mode/effort; selected sessions start with `resume`.
- Sessions belong to the workspace/cwd of the tab. The sidebar lists `listSessions(cwd)` for the
  active tab. Global search calls `listAllSessions()` and opens results in a tab using the
  session's own cwd (important: pass the cwd override to `selectSession`).
- Titles: "New chat" until a user prompt exists; after a result the session summary from
  Claude Code is used. Tab/topbar titles are marked `data-i18n-skip` when they are real chat
  titles, so the translator does not rewrite user/model text.
- **Per-conversation settings** live in `AppPreferences.chatSettings` keyed by session id, with
  `lastChatSettings` as the default for new chats. Model, effort, and permission changes call
  `persistChatSettings()` (serialized through `chatSettingsQueue` so rapid changes cannot lose
  updates). `selectSession` restores the saved values before `startSession`; new tabs inherit
  `lastChatSettings`. Do not add a composer setting without persisting it here.
- **Navigation** is `home` → `project` → `chat` in `App.tsx`. The boot path no longer creates an
  empty tab; `HomeView` shows recent projects, `ProjectView` has a composer at the top and the
  project's chat history below, and `TabBar` remains available for open chats. `closeTab` leaves
  no active tab when the last chat closes, returning to the project/home view. `HomeView` and the
  main sidebar both expose an explicit home action.
- **Palettes are neutral surfaces with an accent.** `blue`/`green`/`mono` use white (or dark
  neutral) backgrounds; the selected accent colours the controls. Do not tint the whole page
  background for those palettes. The settings window is intentionally opaque and has a fixed
  top bar with close/save so those actions never scroll away.
- **Composer drafts are per tab.** `App.tsx` keeps `composers: Record<tabId, ComposerState>`
  (text, attachments, attachment errors, focus token). `Composer` is controlled and keyed by tab
  id. Never move draft text back into Composer-local state, or tabs will share unsent text again.
- **Appearance.** `AppPreferences.palette` (`claude`/`mono`/`blue`/`green`) becomes
  `data-palette` on `<html>`; CSS blocks override neutral surface variables. `claude` is warm
  khaki; `mono`/`blue`/`green` keep neutral white (or dark) surfaces and only tint controls via
  the accent. `accent` is either a preset id (`coral`/`blue`/`green`/`purple`, handled by
  `data-accent` CSS) or a `#rrggbb` value, in which case `useDesk` sets `data-accent="custom"` and
  inline `--coral*` variables with `color-mix`. The settings shell is opaque
  (`background: var(--bg)`), and its fixed top bar owns close/save.
- **AI work timer.** `TabView` carries `workElapsedMs` and `workStartedAt`; `applyState` starts and
  stops it on `running` transitions, and `TopBar` adds `now - workStartedAt` while running. The
  timer is renderer state and resets when the app restarts.
- **Live token rate.** `lib/token-rate.ts` estimates output `tok/s` from `stream_event` content
  deltas (characters, with a rolling 3.5 s window). The estimate is calibrated against
  `message_delta.usage.output_tokens`, with the turn total as a fallback. `useDesk` feeds every
  stream event into the tab's `rateMeter`, `toView` publishes the latest snapshot, and `TopBar`
  renders it in the same chip as tokens/context. A new send or a rewind resets the meter; the
  snapshot is runtime-only and never persisted.
- **In-place edit/withdraw** (`retractMessage` in `useDesk.ts`) forks the session up to the
  previous transcript entry, reloads the forked history to refresh transcript ids, stops the old
  manager, swaps the tab's `sessionId`, and truncates the UI. The old session id is added to
  `AppPreferences.hiddenSessions` and filtered from the sidebar/search; the transcript itself is
  never deleted. Edit returns the text/attachments through `ComposerDraft`; withdraw only shows a
  confirmation. File changes are not rolled back by this flow.

### API providers, subscriptions, and detection

- `ApiProfile` records store provider, base URL, model, token, and auth mode. The active profile id
  lives in app settings as `activeProfileId` and is exposed as `ApiSettings.profileId`.
  `applyApiProfile()` writes the profile into `~/.claude/settings.json`, marks it active, and
  (for a chat) stops and resumes the current session so the new credentials take effect without
  losing the transcript. Manual API edits clear the active profile.
- The model picker is two independently scrollable boxes: **API configuration / subscriptions**
  on top and **Model** below. The project page composer exposes the same picker; there the profile
  is applied for the next project chat without restarting an unrelated open tab
  (`applyApiProfile(id, false)`).
- Settings → API defaults to a **list** (current configuration card + saved configurations). The
  provider/Base URL/token/model/custom-model form only opens after **Add configuration** or
  **Edit**; the form's single **Save configuration** creates/updates the profile, applies it with
  `restartActive: false`, and returns to the list. Saving without a name generates one; a new
  non-local profile requires a token, while an edited profile keeps its token if the field is
  blank.


- `src/shared/providers.ts` holds the provider presets shown in Settings → API: OpenCode Go,
  Anthropic, Z.ai (GLM), Moonshot (Kimi), DeepSeek, MiniMax, Ollama (local), and Custom / Other.
  `settings.ts` stores the selected `providerId` and per-provider `customModels` in
  `~/.config/claude-desk/settings.json`.
- `testApi()` in `main/models.ts` tries `${base}/v1/models` (and alternate paths) with both
  `Authorization: Bearer` and `x-api-key` plus `anthropic-version`, preferring the configured
  `authMode` (`bearer` for most gateways, `apiKey` for Anthropic). Known presets trust a
  successful model list. Custom URLs are additionally probed with a minimal `POST /v1/messages`
  request, so an OpenAI-only endpoint that lists models is rejected instead of being reported as
  connected. If no model list exists and no model is entered, known presets try their
  `suggestedModels` with a short Messages probe and return the first working model as
  `discoveredModel`; the UI fills it in automatically. The successful auth mode is returned to
  the UI and saved; `saveApiSettings()` writes either `ANTHROPIC_AUTH_TOKEN` or
  `ANTHROPIC_API_KEY` accordingly. Custom providers cannot be guessed: the user must supply a
  model ID if the endpoint has no model list.
- Custom models are merged into `getModels()` for the active provider only. Their optional
  `contextWindow` is an authoritative per-model override (source `user`): it takes precedence over
  catalog discovery, feeds `CLAUDE_CODE_MAX_CONTEXT_TOKENS`, and replaces the CLI's reported
  window. It is also the universal escape hatch for APIs that expose no window metadata. Do not
  hardcode a single context window.
- If the model list cannot be fetched, non-OpenCode providers do not fall back to the bundled
  DeepSeek models; they keep the configured model and custom entries.

### Message reducer

`lib/messages.ts`:

- `applyStreamEvent` handles SSE partials by content-block index.
- `applyAssistantMessage` / `mergeAssistantEntry` merge multiple assistant frames that share the
  same API message id (Claude Code may emit thinking and tool_use frames separately). Do not
  replace the whole block list blindly or thinking/tool blocks will disappear.
- `applyEvent` handles tool results, `tool_progress`, permission denials, compaction notices, and
  result errors. It also binds `user_message_uuid` -> `rewindId`.
- Task events (`task_started/progress/notification`) are handled in `useDesk.ts`.
- History (`historyToMessages`) merges assistant entries by API message id and records
  `transcriptId` (transcript entry UUID) for branching.

### Tabs

- `addTab` / `closeTab` / `activateTab`; closing a tab stops its manager but does not delete the
  session transcript.
- New chat tabs are lazy; `selectSession` loads history before starting the resume.
- Multiple tabs run concurrently; events carry `tabId`.

## 8. Permission flow (inline, non-blocking)

- `canUseTool` in `SessionManager` sends `permission:request` with `kind`:
  - `permission` — normal tool approval
  - `question` — `AskUserQuestion`
  - `plan` — `ExitPlanMode`
- `pending` promises are resolved by `respondPermission`:
  - allow: `{behavior:'allow', updatedInput, updatedPermissions?}`
  - deny: `{behavior:'deny', message}`
  - questions: `updatedInput = { ...input, answers }` where answers map question text to a string
    or array of labels.
- The renderer shows `PermissionBar` for permission/plan and `QuestionBar` for questions **above
  the composer**, inside `.composer-region`. There is no modal backdrop for agent prompts.
- Multiple pending requests are flattened across tabs; the first is shown, with tab title and a
  "Switch" action for inactive tabs. `queued` count is passed for display.
- "Allow for this chat" uses the SDK's permission suggestions, but the destination is forced to
  `session`. The UI shows the scope text. Note: the CLI has previously persisted some suggestions
  to local settings; verify behavior if changing this logic.
- `QuestionBar` offers single/multi select, an optional custom answer, skip, and send.
- Plan approval shows the last assistant text as the plan; expandable.
- The old `PermissionDialog`/`QuestionDialog` modal components are legacy; do not reintroduce
  full-screen blocking for agent requests.

## 9. Sessions, transcripts, and data safety

Claude Code owns transcripts. The app must treat them as irreplaceable user data.

- Read: `listSessions`, `getSessionMessages` from the SDK.
- Mutate: `renameSession`, `tagSession`, `forkSession` (supports `upToMessageId`).
- Delete: `sessions:delete` in `main/index.ts`:
  1. `findSessionTranscript(sessionId)` scans `~/.claude/projects/*/<id>.jsonl`.
  2. Copies it to `~/.config/claude-desk/session-backups/<timestamp>-<id>.jsonl`.
  3. Calls `deleteSession`.
  4. Returns the backup path; the renderer shows "Chat deleted; backup saved".
  - If the transcript cannot be found, deletion fails closed and nothing is deleted.
- **Never add automatic cleanup, background purges, or "test cleanup" that deletes sessions in a
  user workspace.** This repository has already lost user data once from over-aggressive cleanup.
  Test only in temp directories and never call delete on a session you did not create.
- The Workspaces window exposes "Open backup folder". Restore manually by copying the backup
  `.jsonl` back into the project directory under `~/.claude/projects/` and refreshing.
- Checkpoints: `rewindFiles` restores files only; Bash/git/install side effects are not undone.
  The UI dialog says so.

## 10. Workspaces

- Workspaces are project folders. Recent workspaces are stored in app preferences
  (`recentWorkspaces: string[]`, max 12).
- On boot, the current cwd and home are seeded into recents; opening/creating a tab adds its cwd.
- `WorkspaceManager.tsx` lists recents with session counts and latest activity, opens a workspace
  as a new tab, adds a folder via the native picker, and removes entries from the recent list only
  (it never deletes files or chats).
- Chat lists are per active tab/workspace. There is no global "all chats" tree inside the sidebar;
  use the search field to find chats across workspaces.
- Removing a workspace from recents does not delete its Claude Code transcripts.
- Claude Code keys transcripts by the absolute cwd, so renaming or moving a project folder
  invalidates both the recent-workspace path and every transcript's `cwd`. `ProjectView` detects
  the missing path, offers 重新定位文件夹, and calls `workspace:relocate`, which copies the old
  project's transcripts into the new encoded project directory with `cwd` rewritten
  (`relocateProjectTranscripts` in `session-copy.ts`). Originals are never moved or deleted.
  `SessionManager.start()` also refuses to spawn the CLI in a missing cwd and returns an
  actionable error instead of `spawn ENOENT`.

## 11. Files and attachments

- `files:tree` builds a bounded tree (depth 5, ~600 nodes, ignored dirs). `files:read/write` are
  restricted to paths inside the active workspace (`isInside` prefix check). Keep this restriction.
- `FilePanel` opens in a third column (`.app.has-files`). `FilePreviewDialog` edits text files and
  views images; binary files are not previewable.
- Tool file paths can open the preview via `onOpenFile` threaded through
  `ChatView -> MessageView -> ToolCard`.
- Composer attachments: `src/shared/attachments.ts` is the single source of truth for accepted
  formats and text decoding. Images (PNG/JPEG/GIF/WebP) become image blocks, PDF becomes a
  document block, and everything text-like (including SVG source, code, CSV, XML, logs) becomes a
  text attachment. Unsupported binaries and oversized files are returned as
  `{ name, reason }` errors and shown in the attachment box instead of being dropped silently.
  `fileToAttachment` handles drag/drop/paste in the renderer; `files:pick` reads native files in
  main and returns `{ attachments, errors }`. Text decoding supports UTF-8, UTF-16 with BOM, and
  GB18030 fallback; a NUL byte in the first 8 KB marks a file as binary.
- Chat view state (`detail` / `compact` and `userOnly`) lives in `App.tsx`. `ChatView` renders a
  user-message outline in user-only mode; clicking an item switches back to the full transcript
  and scrolls to `[data-message-id]` while `atBottom` is false, so new replies do not force a
  jump back to the bottom.
- Tool-result images are extracted in `applyUserMessage` into `ToolBlock.images` and rendered in
  `ToolCard`.

## 12. Extensions, marketplace, and background sessions

- MCP: reads `~/.claude.json` (`mcpServers`, `projects[cwd].mcpServers`) and `<cwd>/.mcp.json`.
  The editor edits only the inner server object. Saving merges back. Active session status is
  obtained from `query.mcpServerStatus()`, including tool descriptions and error text; toggling
  uses `query.toggleMcpServer()` and reconnecting uses `query.reconnectMcpServer()`. The
  Extensions panel can expand a server to inspect its tools. `needs-auth` servers expose a login
  button that runs `claude mcp login <name>` through the cancellable `mcp-auth.ts` runner (stdin
  closed, output captured, browser URL opened when one is printed).
- Plugins: `claude plugin list --json` for installed; `claude plugin list --available --json` for
  the catalog. Do **not** use `execFile` with an open stdin for install/update/uninstall: the CLI
  can wait on a confirmation and hang forever. `extensions.ts` uses `runPluginCommand` (spawn,
  `stdio: ['ignore','pipe','pipe']`, `--json`, timeout, AbortController). Keep stdin closed.
  The UI disables all plugin actions while one is running and offers a Cancel button.
- Marketplaces: official `claude-plugins-official` is configured by Claude Code. Add/update/remove
  use `claude plugin marketplace ...`. The available catalog is large; the UI searches client-side
  and caps visible rows.
- Skills: no separate marketplace. Scan `~/.claude/skills/*/SKILL.md` and
  `<cwd>/.claude/skills/*/SKILL.md`; parse YAML frontmatter. Skills and agents can be created/
  edited/deleted in the Extensions panel (Markdown files under the allowed roots).
- Hooks: read/write the `hooks` object in user or project `settings.json`; also flatten them for
  display.
- Agents: scan `~/.claude/agents/*.md` and `<cwd>/.claude/agents/*.md`; edit raw Markdown.
- Background sessions: `claude --bg <prompt>` requires workspace trust. `background:trust` writes
  `projects[cwd].hasTrustDialogAccepted = true` in `~/.claude.json` only when the user opts in.
  `claude agents --json` is filtered to `kind === 'background'`; logs are ANSI-stripped. Cloud
  sessions remain unsupported on OpenCode Go.

## 13. i18n (English default)

This is a **runtime presentation translator**, not a compile-time i18n framework. It exists because
the source UI is Chinese and the product must default to English.

- `src/renderer/src/i18n.ts`:
  - `DICTIONARY` (Chinese -> English) and `PHRASE_RULES` (regex for times/counts).
  - `translateText` handles exact matches, dynamic counts/times, phrase replacement, and Chinese
    punctuation normalization. Technical strings (paths, URLs, model ids) are skipped.
  - `startI18n(lang)` walks `document.body`, translates text nodes and `placeholder/title/
    aria-label/alt`, and installs a `MutationObserver` for dynamic React updates. Form controls
    (`input/textarea/select`) are skipped for text content but their attributes are still
    translated, so settings placeholders and the composer placeholder follow the language.
  - Added-node walks are batched in a `requestAnimationFrame` (`enqueueWalk`/`flushAddedNodes`)
    and skipped entirely in Chinese mode. Walking every added subtree synchronously made the
    Settings dialog janky; keep the batching when changing the observer.
  - Provider and model names are intentionally English; provider descriptions are translated.
    Keep UI copy provider-neutral (avoid assuming a Claude model or one gateway).
  - `setI18nLanguage(lang)` switches live; originals are kept so Chinese can be restored.
  - `initialLanguage()` defaults to `en`; saved key is `3pi-language`.
- `App.tsx` calls `startI18n` in a `useLayoutEffect` (before paint) and `setI18nLanguage` on
  language changes. `useDesk` persists the choice.
- Skip selectors in `i18n.ts` exclude model/user/tool content, code, inputs, and chat titles.
  When adding UI, use semantic Chinese source strings. Add new dictionary entries or regex rules.
  If a piece of UI must not be translated (e.g., a generated chat title), mark it with
  `data-i18n-skip`.
- Native tray menu/dialog strings are English in main; the language toggle only affects the
  renderer. If full native localization is needed, add an app-level language preference and rebuild
  the tray menu on change.
- Limitations: dynamic strings from tools/models and some compound text may remain Chinese or read
  awkwardly. A future improvement is a proper message-based i18n; keep the translator until then.

## 14. Branding, packaging, and installation

- Package `name` is still `claude-desk` on purpose, so `~/.config/claude-desk/` is reused. Changing
  it would reset the user's workspaces/preferences. Change `productName`/UI brand instead.
- `electron-builder.yml`: `productName: 3PI Desk for Claude Code`, `executableName: 3pi-desk`,
  `appId: local.3pidesk`, `electronDist: node_modules/electron/dist` (avoid network downloads),
  `asarUnpack: node_modules/@anthropic-ai/**`, `compression: maximum`, and only the `en-US` /
  `zh-CN` Chromium locales. It also excludes the platform CLI package
  (`!node_modules/@anthropic-ai/claude-agent-sdk-*/**`) — this is the default slim build.
  Linux targets AppImage/deb; macOS targets dmg/zip with `hardenedRuntime` and
  `build/entitlements.mac.plist`.
- `electron-builder.offline.yml` is a full copy of that config without the CLI exclusion. Use it
  for air-gapped builds (`npm run package:offline`, `dist:linux:offline`, `dist:mac:offline`).
  The file list is duplicated intentionally; electron-builder cannot reliably re-include a path
  excluded by a parent config.
- Expected unpacked size: slim ~275 MB (Electron ~260 MB + app), offline ~640 MB. The platform CLI
  is ~314 MB uncompressed / ~113 MB compressed; keeping it out of the default build is the single
  largest win.
- Package output: Linux `release/linux-unpacked/3pi-desk`; macOS
  `release/mac-arm64/3PI Desk for Claude Code.app` (Intel: `release/mac/`), with dmg/zip written
  to `release/`.
- macOS builds must run on macOS. Local unsigned builds open via right-click → Open; distribution
  needs Developer ID signing plus Apple notarization. CI publishes one unsigned build whose
  architecture matches the macOS runner; build locally if that does not match the target Mac.
  `build/icon.png` is 512×512, the minimum electron-builder accepts for icns conversion.
- Desktop integration installed at:
  - `~/.local/share/applications/3pi-desk.desktop`
  - `~/桌面/3pi-desk.desktop`
  - `~/.local/share/icons/hicolor/512x512/apps/3pi-desk.png`
  - `~/.local/bin/3pi-desk`
  - The Exec path contains spaces and must stay quoted:
    `Exec="/path/to/3pi-desk-for-claude-code/release/linux-unpacked/3pi-desk"`
- The old `claude-desk` menu entry/desktop shortcut is removed; the old app files in
  `~/Applications/claude-desk` may remain as a backup.
- Linux-specific: main calls `app.disableHardwareAcceleration()` and
  `app.commandLine.appendSwitch('disable-gpu-sandbox')` only when `process.platform === 'linux'`;
  without them Electron can crash on this machine's sandbox/GPU setup. macOS keeps hardware
  acceleration.
- macOS-specific: `installApplicationMenu()` installs the standard App/File/Edit/View/Window menus
  (without them Cmd+C/V/A/Q/W do not work); the tray uses `resources/trayTemplate.png` as a
  template image; closing the last window keeps the app alive so the Dock or tray can reopen it.
  `ensureMacPath()` in `src/main/shell-path.ts` asks the login shell for its PATH once when the app
  looks Finder-launched, so Homebrew/nvm binaries such as `git` and `node` are available to Claude
  Code tools. The X11 WM class switch is Linux-only.
- Because hardware acceleration is disabled, **avoid `backdrop-filter` on large surfaces**. The
  full-screen Settings backdrop and the topbar previously used `blur()`, which made the Settings
  dialog feel very laggy; both were removed. Use a translucent solid background instead.

### WSL2 / WSLg edition (local builds only)

- WSL2 artifacts are no longer published in GitHub Releases. The packaging config remains for
  users who build locally with `npm run package:wsl` or `npm run dist:wsl`; output goes to
  `release-wsl/`.
- `electron-builder.wsl.yml` extends the base config and overrides `productName`, `appId`,
  `linux.executableName`, `linux.artifactName`, `extraMetadata.desktopName`, and the deb
  `packageName` / `recommends`.
- `src/shared/environment.ts` contains the pure WSL detector used by `src/main/index.ts`. Keep
  runtime branches gated so native Linux behavior is unchanged.
- `docs/WSL.md` is the user-facing guide. The separate `release-wsl.yml` workflow was removed
  when native Windows builds replaced the WSL2 release channel.
- Do not change package.json `name`; both editions intentionally share
  `~/.config/claude-desk` and `~/.claude`. The distinct `desktopName` and `deb.packageName` keep
  the executables, desktop entries, and dpkg packages separate.

## 15. Build, run, and test

```bash
cd /path/to/3pi-desk-for-claude-code

npm run typecheck          # main + renderer
npx electron-vite build    # output in out/
npm run dev                # electron-vite dev (if needed)
npm run package            # host platform dir build (linux-unpacked or mac-<arch>/*.app)
npm run package:mac        # explicit macOS dir build (run on macOS)
npm run dist:mac           # dmg + zip (unsigned)
npm run package:offline    # dir build that bundles the Claude Code CLI
npm run dist:linux:offline # offline Linux AppImage + deb
npm run dist:mac:offline   # offline macOS dmg + zip
node scripts/smoke-packaged.mjs   # auto-detects the Linux/macOS packaged binary (API cost!)
```

- `scripts/` contains Playwright-based smoke tests for permissions, questions, tabs, attachments,
  rewind, marketplace, backgrounds, settings, etc. They make **real API calls** and create Claude
  Code sessions. Use temporary workspaces and remove only sessions you created. Do not run them
  against the user's workspace with production chats.
- The packaged app has been smoke-tested with real OpenCode Go requests (`HTTP 200`, model
  `deepseek-v4.1-flash`).
- `npm run package` uses the local Electron binary; if Electron download fails, do not remove
  `electronDist`.
- After changing desktop integration files, run `desktop-file-validate`,
  `update-desktop-database ~/.local/share/applications`, and
  `gtk-update-icon-cache -f -t ~/.local/share/icons/hicolor`.

## 16. Data paths

| Purpose | Path |
| --- | --- |
| App preferences (cwd, theme accent, recents, profiles, providerId, custom models) | Linux: `~/.config/claude-desk/settings.json`; macOS: `~/Library/Application Support/claude-desk/settings.json` |
| Chat deletion backups | Linux: `~/.config/claude-desk/session-backups/`; macOS: `~/Library/Application Support/claude-desk/session-backups/` |
| Claude Code user settings (API env, permissions, hooks) | `~/.claude/settings.json` |
| Claude Code global state (projects/MCP/trust) | `~/.claude.json` |
| Claude Code transcripts | `~/.claude/projects/<project>/<session-id>.jsonl` |
| User skills | `~/.claude/skills/<name>/SKILL.md` |
| User agents | `~/.claude/agents/<name>.md` |
| Plugin marketplaces | `~/.claude/plugins/marketplaces/` |
| Background session trust | `~/.claude.json` -> `projects[cwd].hasTrustDialogAccepted` |

## 17. Known limitations / next steps

- Cloud sessions and Anthropic account usage/limits require an Anthropic account; unavailable
  with third-party providers.
- No release feed for auto-update; About only checks npm for the SDK version and shows the rebuild
  command.
- The i18n translator is runtime/DOM-based. Some dynamic or third-party text may remain Chinese.
  Consider migrating to message-based i18n later.
- AskUserQuestion is not available inside subagents (Claude Code limitation).
- Global shortcut may not register on Wayland.
- PDF support depends on the configured model/gateway.
- macOS packages are unsigned/unnotarized by default; CI publishes a single runner architecture, so
  build from source if that architecture does not match the target Mac.
- macOS Electron verification in `ci.yml` is skipped by default. Set the repository variable
  `ENABLE_MACOS_CI=true` to run it. macOS arm64 runners are capacity-constrained, and a job that
  waits too long can be canceled and mark the whole run red (which also sends failure
  notifications). Native macOS builds run in the `macos-native` job of `release.yml` and are
  unaffected.
- The default package is ~275 MB unpacked; it resolves the Claude Code CLI at runtime. The
  offline build (`electron-builder.offline.yml`) bundles the CLI and is ~640 MB.
- Web search uses DuckDuckGo HTML by default; it can be rate limited or blocked. Bing and Baidu
  are no-key alternatives, while SearXNG/Tavily/Brave are the stable quota options. The in-process
  MCP server is only available while a session is running.
- `Query.interrupt()` stops the current turn but leaves queued user messages in the SDK queue.
  Closing the tab is the way to discard them; per-task stop targets background/subagent tasks.
- MCP sign-in is a best-effort wrapper around `claude mcp login`; it depends on a browser callback
  and may time out in headless environments.
- Edit/withdraw is visually in-place but still creates a hidden SDK fork; a true same-session
  truncation would need a backup-then-rewrite path and is not implemented.
- Cross-workspace copy rewrites `cwd` fields and relies on Claude Code's project-directory encoding
  (`encodeProjectDir`). Re-test it when the CLI changes transcript layout.
- Future work: cloud/API usage limits, proper i18n, auto-update feed, richer diff editor, more
  marketplace metadata, an automated restore UI for backups, and semantic workspace indexing.

## 18. Change checklist

Before committing/changing:

1. Run `npm run typecheck`, `npm test`, and `npx electron-vite build`.
2. If touching IPC, run the missing-handler check and update preload/shared types.
3. If touching SDK spawn/packaging, check `pathToClaudeCodeExecutable`, `asarUnpack`, and test the
   **packaged** app (not just dev).
4. If touching permissions/questions/plan, verify no full-screen backdrop is used and both
   allow/deny/always paths work.
5. If touching delete/session cleanup, never delete user data without a backup; test only in temp
   directories.
6. If adding UI strings, add English dictionary entries and test both English and Chinese.
7. Rebuild the package and update the desktop entry/symlink if the binary path changed.
