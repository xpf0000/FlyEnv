import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  diagnosePostgresStartup,
  postgresLogSize,
  readPostgresLogAppend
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

await test('套接字启动失败显示具体绑定错误，并按地址族提示检查保留范围', () => {
  assert.deepEqual(diagnosePostgresStartup(ISSUE_968_LOG), {
    detail: '日志: 无法绑定 IPv6 地址 "::1": Permission denied',
    hintCommand: 'netsh interface ipv6 show excludedportrange protocol=tcp'
  })
  assert.deepEqual(diagnosePostgresStartup(ENGLISH_PERMISSION_LOG), {
    detail: 'LOG: could not bind IPv4 address "127.0.0.1": Permission denied',
    hintCommand: 'netsh interface ipv4 show excludedportrange protocol=tcp'
  })
  const occupied = ENGLISH_PERMISSION_LOG.replace('Permission denied', 'Address already in use')
  assert.equal(
    diagnosePostgresStartup(occupied)?.detail,
    'LOG: could not bind IPv4 address "127.0.0.1": Address already in use'
  )
  assert.equal(diagnosePostgresStartup(occupied)?.hintCommand, undefined)
})

await test('用 PostgreSQL 的 FATAL 原文显示本次启动错误', () => {
  for (const message of [
    'database files are incompatible with server',
    'could not open directory "pg_wal": Permission denied',
    'lock file "postmaster.pid" already exists'
  ]) {
    assert.deepEqual(diagnosePostgresStartup(`2026-12-06 12:00:00 UTC [1] FATAL:  ${message}`), {
      detail: `FATAL: ${message}`
    })
  }
})

await test('已就绪后的客户端 FATAL 不覆盖进程查询错误', () => {
  for (const ready of [
    'database system is ready to accept connections',
    '数据库系统准备接受连接'
  ]) {
    const log =
      ENGLISH_PERMISSION_LOG +
      `[7] LOG: starting PostgreSQL 18\n[7] LOG: ${ready}\n[8] FATAL: role "review" does not exist`
    assert.equal(diagnosePostgresStartup(log), undefined)
  }
})

await test('没有本次致命错误或无法判断归属时交给用户查看日志', () => {
  for (const text of [
    '',
    'LOG: could not bind IPv4 address: Permission denied\nLOG: database system is shut down',
    'STATEMENT: SELECT something',
    'FATAL: role "review" does not exist',
    '[7] LOG: starting PostgreSQL 18\n[8] FATAL: another process failed',
    'custom FATAL: database files are incompatible with server'
  ]) {
    assert.equal(diagnosePostgresStartup(text), undefined)
  }
})

await test('绑定与文件权限的独立错误不会合并，也不误报保留端口', () => {
  const log =
    'LOG: could not bind IPv6 address "::1": Address already in use\nFATAL: could not open file pg_hba.conf: Permission denied'
  assert.deepEqual(diagnosePostgresStartup(log), {
    detail: 'FATAL: could not open file pg_hba.conf: Permission denied'
  })
  assert.equal(
    diagnosePostgresStartup(
      ENGLISH_PERMISSION_LOG.replace(
        'could not create any TCP/IP sockets',
        'database files are incompatible with server'
      )
    )?.hintCommand,
    undefined
  )
})

await test('常见日志前缀与数字时区均能读取原文', () => {
  for (const zone of ['+03', '-04', '+0530', '-03:30']) {
    const stamp = `2026-12-06 12:00:00 ${zone}`
    for (const prefix of [`${stamp} [94122]`, `[94122] ${stamp}`]) {
      const log = `${prefix} FATAL: could not load missing-hba.conf`
      assert.equal(diagnosePostgresStartup(log)?.detail, 'FATAL: could not load missing-hba.conf')
    }
  }
})

await test('非 UTF-8 的日志回退到查看文件，避免把乱码作为诊断', async () => {
  const file = join(root, 'legacy.log')
  await writeFile(
    file,
    Buffer.concat([
      Buffer.from('FATAL: could not load pg_hba.conf: '),
      Buffer.from([0xbe, 0xdc, 0xbe, 0xf8])
    ])
  )
  assert.equal(await readPostgresLogAppend(file, 0), '')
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
