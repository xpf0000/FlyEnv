import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  classifyPostgresStartupFailure,
  extractPostgresStartupError,
  parsePostgresLogLine,
  postgresLogSize,
  readPostgresLogAppend,
  WINDOWS_EXCLUDED_PORT_COMMAND
} from '../src/fork/module/Postgresql/startupDiagnosis'

let passed = 0
const failures: string[] = []

async function test(name: string, run: () => Promise<void> | void) {
  try {
    await run()
    passed++
    console.log(`PASS ${name}`)
  } catch (error) {
    failures.push(name)
    console.error(`FAIL ${name}: ${error}`)
  }
}

/** issue #968 的原始日志：Windows 把 5432 划进保留段，PG 绑定 127.0.0.1 被拒绝 */
const ISSUE_968_LOG = `2026-11-15 13:26:09.515 CST [49856] 日志:  正在启动 PostgreSQL 17.12 on x86_64-windows, compiled by msvc-19.44.35229, 64-bit
2026-11-15 13:26:09.517 CST [49856] 日志:  无法绑定 IPv4 地址 "127.0.0.1": Permission denied
2026-11-15 13:26:09.517 CST [49856] 日志:  无法绑定 IPv6 地址 "::1": Permission denied
2026-11-15 13:26:09.517 CST [49856] 警告:  无法为 "localhost" 创建监听套接字
2026-11-15 13:26:09.517 CST [49856] 致命错误:  无法创建任何 TCP/IP 套接字
2026-11-15 13:26:09.518 CST [49856] 日志:  数据库系统已关闭
`

const ENGLISH_PERMISSION_LOG = `2026-11-15 05:26:09.517 UTC [49856] LOG:  starting PostgreSQL 17.12 on x86_64-windows
2026-11-15 05:26:09.517 UTC [49856] LOG:  could not bind IPv4 address "127.0.0.1": Permission denied
2026-11-15 05:26:09.517 UTC [49856] WARNING:  could not create listen socket for "localhost"
2026-11-15 05:26:09.517 UTC [49856] FATAL:  could not create any TCP/IP sockets
`

const root = await mkdtemp(join(tmpdir(), 'flyenv-pg-diagnosis-'))

await test('issue #968 的日志被识别为端口权限问题并给出 Windows 排查命令', () => {
  const diagnosis = classifyPostgresStartupFailure({
    logText: ISSUE_968_LOG,
    port: 5432,
    windows: true
  })
  assert.equal(diagnosis.kind, 'port-permission')
  assert.equal(diagnosis.port, 5432)
  assert.equal(diagnosis.hintCommand, WINDOWS_EXCLUDED_PORT_COMMAND)
  assert.equal(diagnosis.detail, '致命错误: 无法创建任何 TCP/IP 套接字')
})

await test('非 Windows 平台的绑定拒绝不带 netsh 提示', () => {
  const diagnosis = classifyPostgresStartupFailure({ logText: ISSUE_968_LOG, windows: false })
  assert.equal(diagnosis.kind, 'port-permission')
  assert.equal(diagnosis.hintCommand, undefined)
})

await test('英文日志的严重级别与正文被正确拆开', () => {
  assert.deepEqual(
    parsePostgresLogLine(
      '2026-12-06 12:00:00 UTC [1] FATAL: database files are incompatible with server'
    ),
    {
      severity: 'FATAL',
      message: 'database files are incompatible with server'
    }
  )
  const diagnosis = classifyPostgresStartupFailure({
    logText: ENGLISH_PERMISSION_LOG,
    windows: true
  })
  assert.equal(diagnosis.detail, 'FATAL: could not create any TCP/IP sockets')
})

await test('本次普通 FATAL 不被当成前缀丢掉，原样上报给用户', () => {
  const log = '2026-12-06 12:00:00 UTC [1] FATAL:  database files are incompatible with server\n'
  const diagnosis = classifyPostgresStartupFailure({ logText: log, port: 5432, windows: true })
  assert.equal(diagnosis.detail, 'FATAL: database files are incompatible with server')
  assert.equal(diagnosis.kind, 'unknown')
  assert.equal(diagnosis.hintCommand, undefined)
  assert.equal(
    extractPostgresStartupError(log),
    'FATAL: database files are incompatible with server'
  )
})

await test('历史绑定失败 + 后续正常关闭不会触发保留端口提示', () => {
  const log = `2026-12-06 11:58:00.000 UTC [10] LOG:  starting PostgreSQL 17.12 on x86_64-windows
2026-12-06 11:58:00.100 UTC [10] LOG:  could not bind IPv4 address "127.0.0.1": Permission denied
2026-12-06 11:58:00.100 UTC [10] FATAL:  could not create any TCP/IP sockets
2026-12-06 11:59:00.000 UTC [11] LOG:  starting PostgreSQL 17.12 on x86_64-windows
2026-12-06 11:59:02.000 UTC [11] LOG:  database system is ready to accept connections
2026-12-06 12:00:00.000 UTC [11] LOG:  received fast shutdown request
2026-12-06 12:00:01.000 UTC [11] LOG:  database system is shut down
`
  const diagnosis = classifyPostgresStartupFailure({ logText: log, port: 5432, windows: true })
  assert.equal(diagnosis.kind, 'unknown')
  assert.equal(diagnosis.hintCommand, undefined)
  assert.equal(diagnosis.detail, '')
})

await test('只有历史绑定失败记录与一条正常关闭（无 FATAL）时也不提示', () => {
  const log = `2026-12-06 11:58:00.100 UTC [10] LOG:  could not bind IPv4 address "127.0.0.1": Permission denied
2026-12-06 11:59:00.000 UTC [10] LOG:  database system is shut down
`
  const diagnosis = classifyPostgresStartupFailure({ logText: log, port: 5432, windows: true })
  assert.equal(diagnosis.kind, 'unknown')
  assert.equal(diagnosis.detail, '')
  assert.equal(diagnosis.hintCommand, undefined)
})

await test('上一轮失败后本轮已就绪时同样不提示', () => {
  const log = `2026-12-06 11:58:00.000 UTC [10] LOG:  could not bind IPv4 address "127.0.0.1": Permission denied
2026-12-06 11:58:00.100 UTC [10] FATAL:  could not create any TCP/IP sockets
2026-12-06 11:59:00.000 UTC [11] LOG:  starting PostgreSQL 17.12 on x86_64-windows
2026-12-06 11:59:02.000 UTC [11] LOG:  database system is ready to accept connections
`
  const diagnosis = classifyPostgresStartupFailure({ logText: log, port: 5432, windows: true })
  assert.equal(diagnosis.kind, 'unknown')
  assert.equal(diagnosis.detail, '')
})

await test('残留 postmaster.pid 归为 stale-pid', () => {
  const log = `2026-12-06 12:00:00.000 UTC [1] FATAL:  lock file "postmaster.pid" already exists
2026-12-06 12:00:00.000 UTC [1] HINT:  Is another postmaster (PID 4211) running in data directory "D:/FlyEnv/postgresql16"?
`
  const diagnosis = classifyPostgresStartupFailure({ logText: log, windows: true })
  assert.equal(diagnosis.kind, 'stale-pid')
  assert.equal(diagnosis.detail, 'FATAL: lock file "postmaster.pid" already exists')
})

await test('数据目录权限不足归为 data-dir-permission，且不提示保留端口', () => {
  const log =
    '2026-12-06 12:00:00.000 UTC [1] FATAL:  could not open directory "pg_wal": Permission denied\n'
  const diagnosis = classifyPostgresStartupFailure({ logText: log, windows: true })
  assert.equal(diagnosis.kind, 'data-dir-permission')
  assert.equal(diagnosis.hintCommand, undefined)
})

await test('空日志不伪造原因，交由调用方回退原始错误', () => {
  const diagnosis = classifyPostgresStartupFailure({ logText: '', port: 0 })
  assert.equal(diagnosis.kind, 'unknown')
  assert.equal(diagnosis.detail, '')
  assert.equal(diagnosis.port, 5432)
})

await test('只读取启动后新增的日志内容', async () => {
  const file = join(root, 'pg.log')
  const previous = '2026-12-06 11:00:00.000 UTC [1] FATAL:  historical bind failure\n'
  await writeFile(file, previous, 'utf-8')
  const offset = await postgresLogSize(file)
  assert.equal(offset, Buffer.byteLength(previous))

  await writeFile(
    file,
    `${previous}2026-12-06 12:00:00.000 UTC [2] FATAL:  database files are incompatible with server\n`,
    'utf-8'
  )
  const appended = await readPostgresLogAppend(file, offset)
  assert.equal(appended.includes('historical bind failure'), false)
  assert.match(appended, /database files are incompatible with server/)
})

await test('超出上限时只保留新增内容的尾部', async () => {
  const file = join(root, 'big.log')
  await writeFile(file, 'OLD\n', 'utf-8')
  const offset = await postgresLogSize(file)
  const filler = 'x'.repeat(500)
  await writeFile(file, `OLD\n${filler}\nLAST-LINE\n`, 'utf-8')

  const appended = await readPostgresLogAppend(file, offset, 120)
  assert.equal(appended.length <= 120, true)
  assert.match(appended, /LAST-LINE/)
})

await test('日志读取失败返回空串，调用方据此回退原始错误', async () => {
  assert.equal(await readPostgresLogAppend(join(root, 'missing.log'), 0), '')
  assert.equal(await readPostgresLogAppend(join(root, 'big.log'), -1), '')
  assert.equal(await postgresLogSize(join(root, 'missing.log')), 0)
  assert.equal(await readPostgresLogAppend(join(root, 'big.log'), 10 ** 9), '')
})

await test('权限错误只归属产生它的日志行', () => {
  const diagnosis = classifyPostgresStartupFailure({
    windows: true,
    logText: [
      'LOG: could not bind IPv6 address "::1": Address already in use',
      'FATAL: could not open file pg_hba.conf: Permission denied'
    ].join('\n')
  })
  assert.equal(diagnosis.detail, 'FATAL: could not open file pg_hba.conf: Permission denied')
  assert.equal(diagnosis.hintCommand, undefined)
  assert.equal(diagnosis.kind, 'data-dir-permission')
})

await test('保留端口提示必须与最终启动失败有关', () => {
  const logText = 'LOG: could not bind IPv6 address "::1": Permission denied\n'
  const diagnosis = classifyPostgresStartupFailure({
    windows: true,
    logText: logText + 'FATAL: database files are incompatible with server'
  })
  assert.equal(diagnosis.kind, 'unknown')
  assert.equal(diagnosis.hintCommand, undefined)
})

await test('数字时区前缀不影响 FATAL 识别', () => {
  for (const zone of ['+03', '-04', '+0530', '-03:30']) {
    const log = `2026-12-06 12:00:00 ${zone} [94122] FATAL: could not load missing-hba.conf`
    assert.equal(extractPostgresStartupError(log), 'FATAL: could not load missing-hba.conf')
  }
})

await test('启动前无法确定偏移时，即使失败后能读取也跳过历史日志', async () => {
  const file = join(root, 'historical.log')
  await writeFile(file, 'FATAL: historical failure\n')
  for (const invalid of [root, file + '\0']) {
    const offset = await postgresLogSize(invalid)
    assert.equal(offset, undefined)
    assert.equal(await readPostgresLogAppend(file, offset), '')
  }
})

await test('首次启动创建日志时从头读取本次内容', async () => {
  const file = join(root, 'first-start.log')
  const offset = await postgresLogSize(file)
  assert.equal(offset, 0)
  await writeFile(file, 'FATAL: first start failed\n')
  assert.equal(await readPostgresLogAppend(file, offset), 'FATAL: first start failed\n')
})

await rm(root, { recursive: true, force: true })

console.log(`${passed} passed, ${failures.length} failed`)
if (failures.length) process.exitCode = 1
