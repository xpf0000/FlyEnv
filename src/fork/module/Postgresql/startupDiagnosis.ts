import { open, stat } from 'node:fs/promises'

const POSTGRES_LOG_READ_LIMIT = 64 * 1024

const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:\s*(?:[A-Za-z]{2,6}|[+-]\d{2}(?::?\d{2})?))?\s*/
const START = /^(?:starting PostgreSQL|正在启动\s*PostgreSQL)\b/i
const READY = /^(?:database system is ready to accept|数据库系统.*(?:接受|接收).*连接)/i
const SOCKET_FAILURE =
  /^(?:could not create any TCP\/IP sockets|无法创建(?:任何)?\s*TCP\/IP\s*套接字)/i
const BIND = /^(?:could not bind (IPv[46]) address|无法绑定\s*(IPv[46])\s*地址)/i
const DENIED = /Permission denied|权限不足|拒绝访问/i
// These can be emitted before PostgreSQL logs its startup PID.
const EARLY_FAILURE =
  /^(?:database files are incompatible|数据库文件.*不兼容|lock file "postmaster\.pid" already exists|锁文件\s*"postmaster\.pid"\s*已(?:经)?存在)|^(?:could not (?:load|open|access)|无法(?:加载|打开|访问))\s*.*(?:\.conf\b|\bpg_wal\b)/i

function parseLine(raw: string) {
  // Handle the default %m [%p] and the common [%p] %m prefix.
  const line = raw.trim().replace(TIMESTAMP, '')
  const pid = /^\[(\d+)\]\s*/.exec(line)
  const text = pid ? line.slice(pid[0].length).replace(TIMESTAMP, '') : line
  const match = /^(LOG|日志|FATAL|致命错误|PANIC)\s*:\s*(.+)$/i.exec(text)
  if (!match) return undefined
  const [, severity, message] = match
  return {
    pid: pid?.[1],
    fatal: !/^(LOG|日志)$/i.test(severity),
    message,
    text: `${severity}: ${message}`
  }
}

/** Only report PostgreSQL's own startup messages. Ambiguous output is left in pg.log. */
export function diagnosePostgresStartup(
  logText: string
): { detail: string; hintCommand?: string } | undefined {
  const entries = logText
    .split(/\r?\n/)
    .map(parseLine)
    .filter((entry) => entry !== undefined)
  const start = entries.findLastIndex((entry) => !entry.fatal && START.test(entry.message))
  const attempt = entries.slice(Math.max(0, start))
  if (attempt.some((entry) => !entry.fatal && READY.test(entry.message))) return undefined

  const fatal = attempt.findLast((entry) => entry.fatal)
  if (!fatal) return undefined
  const startupPid = entries[start]?.pid
  if (startupPid && fatal.pid !== startupPid) return undefined

  if (SOCKET_FAILURE.test(fatal.message)) {
    const bind = attempt
      .slice(0, attempt.indexOf(fatal))
      .findLast((entry) => !entry.fatal && entry.pid === fatal.pid && BIND.test(entry.message))
    if (bind) {
      const family = BIND.exec(bind.message)!
      const hintCommand = DENIED.test(bind.message)
        ? `netsh interface ${(family[1] ?? family[2]).toLowerCase()} show excludedportrange protocol=tcp`
        : undefined
      return { detail: bind.text, hintCommand }
    }
    return { detail: fatal.text }
  }
  if (startupPid || EARLY_FAILURE.test(fatal.message)) return { detail: fatal.text }
  return undefined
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
    let bytes = buffer.subarray(0, bytesRead)
    if (start > offset) {
      const newline = bytes.indexOf(10)
      if (newline < 0) return ''
      bytes = bytes.subarray(newline + 1)
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return ''
  } finally {
    await handle?.close().catch(() => {})
  }
}
