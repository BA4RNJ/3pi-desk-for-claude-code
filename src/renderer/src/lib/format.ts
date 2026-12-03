export function basename(path: string): string {
  if (!path) return ''
  // Workspaces may be POSIX paths, Windows drive paths (`C:\work`) or UNC
  // paths (`\\server\share`), so treat both separators as boundaries.
  const trimmed = path.replace(/[\\/]+$/, '')
  if (!trimmed) return path
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || trimmed
}

/** Normalize a path for comparisons without touching the original string. */
export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

/** Strip a workspace prefix from an absolute path; both separators accepted. */
export function relativeTo(cwd: string | undefined, target: string): string {
  if (!cwd) return target
  const root = normalizePath(cwd)
  if (!root) return target
  const normalizedTarget = normalizePath(target)
  // Drive-letter paths are case-insensitive on Windows.
  const driveRoot = /^[a-zA-Z]:\//.test(root)
  const left = driveRoot ? normalizedTarget.toLowerCase() : normalizedTarget
  const right = driveRoot ? root.toLowerCase() : root
  if (left === right) return ''
  const prefix = `${right}/`
  if (!left.startsWith(prefix)) return target
  return target.slice(cwd.replace(/[\\/]+$/, '').length + 1)
}

export function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return new Date(timestamp).toLocaleDateString('zh-CN', {
    month: 'short',
    day: 'numeric'
  })
}

export function formatCost(value?: number): string {
  if (value === undefined || Number.isNaN(value)) return ''
  if (value === 0) return '$0.00'
  if (value < 0.01) return `$${value.toFixed(4)}`
  return `$${value.toFixed(2)}`
}

export function formatTokens(value?: number): string {
  if (value === undefined || Number.isNaN(value)) return ''
  if (value < 1000) return String(value)
  if (value < 1_000_000) return `${(value / 1000).toFixed(1)}k`
  return `${(value / 1_000_000).toFixed(1)}M`
}

export function formatDuration(ms?: number): string {
  if (ms === undefined || Number.isNaN(ms)) return ''
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
}

export function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 6) return '夜深了'
  if (hour < 12) return '早上好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export function truncate(text: string, length: number): string {
  if (text.length <= length) return text
  return `${text.slice(0, length).trimEnd()}…`
}
