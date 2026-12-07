import { open, stat } from 'node:fs/promises'

/**
 * PostgreSQL 启动失败诊断（仅 Windows 的 `pg_ctl start` 失败路径使用）。
 *
 * Windows 上 `pg_ctl start` 失败时只输出 “could not start server, examine the log output”，
 * 真正的原因（端口被 Windows 保留、端口被占用、数据目录权限、残留 postmaster.pid）
 * 只写在 pg.log 里，因此这里从**本次启动新写入**的日志里取出 PostgreSQL 自己的错误行。
 *
 * Unix/macOS 的 serviceStartSpawn 已经返回本次启动的 stderr 与退出信息，
 * 不需要也不应该用 pg.log 覆盖它。
 *
 * 诊断是附加信息：读不到日志、读不到配置、或本次日志里没有错误行时，
 * 调用方必须回退到原始启动错误。
 */

export type PostgresStartupFailureKind =
  /** 绑定被系统拒绝：Windows 保留端口段（Hyper-V / WinNAT），或 Unix 下的特权端口 */
  | 'port-permission'
  /** 端口已被其它进程占用 */
  | 'port-occupied'
  /** 数据目录残留 postmaster.pid，PostgreSQL 拒绝启动 */
  | 'stale-pid'
  /** 数据目录/日志文件权限不足 */
  | 'data-dir-permission'
  | 'unknown'

export type PostgresStartupDiagnosis = {
  kind: PostgresStartupFailureKind
  /** postgresql.conf 中生效的端口，缺省为 5432 */
  port: number
  /** 本次启动的错误行，保留严重级别，例如 `FATAL: database files are incompatible with server` */
  detail: string
  /** 仅“本次绑定被拒绝”的 Windows 场景：排查保留端口的命令 */
  hintCommand?: string
}

export type PostgresLogLine = {
  /** 规范化为大写的严重级别，没有级别时为 '' */
  severity: string
  message: string
}

export const POSTGRES_DEFAULT_PORT = 5432
/** 单次诊断最多读取的日志字节数，避免大日志整份进入内存 */
export const POSTGRES_LOG_READ_LIMIT = 64 * 1024
export const WINDOWS_EXCLUDED_PORT_COMMAND =
  'netsh interface ipv4 show excludedportrange protocol=tcp'

/** 时间戳 + 进程号前缀，例如 `2026-11-15 13:26:09.517 CST [49856] ` */
const TIMESTAMP_PREFIX =
  /^\s*\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\s*(?:[A-Za-z]{2,6}|[+-]\d{2}(?::?\d{2})?)?\s*\[\d+\]\s*/

/** 严重级别必须在去掉时间戳后先识别，否则 `FATAL:` 会被当成前缀的一部分吃掉 */
const SEVERITY_LABEL =
  /^(致命错误|日志|警告|错误|提示|详细信息|语句|FATAL|PANIC|ERROR|WARNING|LOG|DETAIL|HINT|STATEMENT|NOTICE|INFO)\s*:\s*/i

/** 启动标记：只看最近一次启动之后的内容 */
const STARTUP_MARKER = /starting PostgreSQL|正在启动 PostgreSQL/i
/** 正常关闭标记：用来判断一条绑定失败是否属于已经结束的历史尝试 */
const SHUTDOWN_MARKER = /database system is shut down|数据库系统已关闭/i

const FATAL_SEVERITY = /^(FATAL|PANIC)$|^致命错误$/i
const BIND_FAILURE = /无法绑定|could not bind/i
const SOCKET_FAILURE =
  /could not create (?:any TCP\/IP sockets|listen socket)|无法创建任何 TCP\/IP 套接字|无法为.*创建监听套接字/i
const PERMISSION_DENIED = /Permission denied|permission denied|权限不足|拒绝访问/i
const ADDRESS_IN_USE = /Address already in use|address already in use|地址已被占用|端口已被占用/i
const STALE_POSTMASTER_PID = /postmaster\.pid[\s\S]{0,120}?(?:already exists|已存在|exists|锁文件)/i

/** 先剥时间戳/进程号，再单独识别严重级别，消息正文保持 PostgreSQL 原文 */
export function parsePostgresLogLine(line: string): PostgresLogLine | null {
  const withoutTimestamp = line.replace(TIMESTAMP_PREFIX, '').trim()
  if (!withoutTimestamp) return null
  const label = SEVERITY_LABEL.exec(withoutTimestamp)
  if (!label) return { severity: '', message: withoutTimestamp }
  return {
    severity: label[1].toUpperCase(),
    message: withoutTimestamp.slice(label[0].length).trim()
  }
}

/**
 * 只保留最近一次启动之后的内容。
 * 上一轮启动留下的绑定失败、以及它的正常关闭，都不会被当成本次失败原因。
 */
export function currentStartupSection(logText: string): string {
  if (!logText) return ''
  const lines = logText.split(/\r?\n/)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (STARTUP_MARKER.test(lines[index])) return lines.slice(index).join('\n')
  }
  return logText
}

type StartupLogEntry = {
  index: number
  severity: string
  message: string
  raw: string
}

function collectEntries(section: string): StartupLogEntry[] {
  const entries: StartupLogEntry[] = []
  section.split(/\r?\n/).forEach((raw, index) => {
    const parsed = parsePostgresLogLine(raw)
    if (parsed) entries.push({ index, ...parsed, raw })
  })
  return entries
}

function isFailureEntry(entry: StartupLogEntry): boolean {
  return (
    BIND_FAILURE.test(entry.message) ||
    ADDRESS_IN_USE.test(entry.message) ||
    STALE_POSTMASTER_PID.test(entry.message) ||
    PERMISSION_DENIED.test(entry.message)
  )
}

function lastEntry(
  entries: StartupLogEntry[],
  predicate: (entry: StartupLogEntry) => boolean
): StartupLogEntry | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (predicate(entries[index])) return entries[index]
  }
  return undefined
}

/**
 * 本次启动真正需要解释的那一条：
 * - 有致命错误就用最后一条致命错误；
 * - 只有绑定失败/权限提示时，如果它之后出现了正常关闭且没有致命错误，
 *   说明这是已经结束的历史尝试，不再上报。
 */
function effectiveFailure(entries: StartupLogEntry[]): StartupLogEntry | undefined {
  const fatal = lastEntry(entries, (entry) => FATAL_SEVERITY.test(entry.severity))
  if (fatal) return fatal
  const failure = lastEntry(entries, isFailureEntry)
  if (!failure) return undefined
  const shutdown = lastEntry(entries, (entry) => SHUTDOWN_MARKER.test(entry.raw))
  if (shutdown && shutdown.index > failure.index) return undefined
  return failure
}

function formatEntry(entry: StartupLogEntry): string {
  return entry.severity ? `${entry.severity}: ${entry.message}` : entry.message
}

/** 本次启动的错误行；没有就返回 ''，调用方据此回退原始错误 */
export function extractPostgresStartupError(logText: string): string {
  if (!logText) return ''
  const failure = effectiveFailure(collectEntries(currentStartupSection(logText)))
  return failure ? formatEntry(failure) : ''
}

export type PostgresStartupFailureInput = {
  /** 本次启动新写入的日志（已按偏移截取） */
  logText: string
  /** postgresql.conf 中生效的端口 */
  port?: number
  /** 是否 Windows 平台：只有 Windows 才有保留端口段问题 */
  windows?: boolean
}

export function classifyPostgresStartupFailure(
  input: PostgresStartupFailureInput
): PostgresStartupDiagnosis {
  const port =
    Number.isInteger(input.port) && (input.port as number) > 0
      ? (input.port as number)
      : POSTGRES_DEFAULT_PORT
  const entries = collectEntries(currentStartupSection(input.logText))
  const failure = effectiveFailure(entries)
  const diagnosis: PostgresStartupDiagnosis = {
    kind: 'unknown',
    port,
    detail: failure ? formatEntry(failure) : ''
  }
  if (!failure) return diagnosis

  let cause = failure.message
  if (SOCKET_FAILURE.test(cause)) {
    const bind = lastEntry(
      entries,
      (entry) =>
        entry.index < failure.index &&
        BIND_FAILURE.test(entry.message) &&
        (PERMISSION_DENIED.test(entry.message) || ADDRESS_IN_USE.test(entry.message))
    )
    if (bind) cause = bind.message
  }
  if (STALE_POSTMASTER_PID.test(cause)) {
    diagnosis.kind = 'stale-pid'
    return diagnosis
  }
  if (BIND_FAILURE.test(cause) && PERMISSION_DENIED.test(cause)) {
    // 只有本次绑定确实被拒绝，才提示 Windows 保留端口段
    diagnosis.kind = 'port-permission'
    if (input.windows) diagnosis.hintCommand = WINDOWS_EXCLUDED_PORT_COMMAND
    return diagnosis
  }
  if (ADDRESS_IN_USE.test(cause)) {
    diagnosis.kind = 'port-occupied'
    return diagnosis
  }
  if (PERMISSION_DENIED.test(cause)) {
    diagnosis.kind = 'data-dir-permission'
    return diagnosis
  }

  return diagnosis
}

/** 启动前记录日志长度，失败时据此只读本次新增内容 */
export async function postgresLogSize(filePath: string): Promise<number | undefined> {
  try {
    const info = await stat(filePath)
    return info.isFile() ? info.size : undefined
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 0 : undefined
  }
}

/**
 * 只读取 `offset` 之后的内容，最多 `limit` 字节。
 * 超出限制时取新增内容的尾部，保证最近一条错误留在窗口内。
 * 任何读取失败都返回 ''，由调用方回退原始错误。
 */
export async function readPostgresLogAppend(
  filePath: string,
  offset: number | undefined,
  limit = POSTGRES_LOG_READ_LIMIT
): Promise<string> {
  if (offset === undefined || !Number.isFinite(offset) || offset < 0 || limit <= 0) return ''
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(filePath, 'r')
    const info = await handle.stat()
    if (!info.isFile() || info.size <= offset) return ''
    const available = info.size - offset
    const length = Math.min(available, limit)
    const start = offset + (available - length)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, start)
    return buffer.subarray(0, bytesRead).toString('utf-8')
  } catch {
    return ''
  } finally {
    await handle?.close().catch(() => {})
  }
}
