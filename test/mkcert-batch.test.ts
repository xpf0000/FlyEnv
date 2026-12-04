import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  rmSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  assertPemFile,
  commitPair,
  discardTemps,
  ensureParentDir,
  signHostItems,
  tempPairPaths,
  type MkcertHostItem
} from '../src/fork/module/MkCert/batch'

const CERT_PEM = `-----BEGIN CERTIFICATE-----
${'A'.repeat(120)}
-----END CERTIFICATE-----
`
const KEY_PEM = `-----BEGIN PRIVATE KEY-----
${'B'.repeat(120)}
-----END PRIVATE KEY-----
`

const roots: string[] = []
const makeDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'flyenv-mkcert-'))
  roots.push(dir)
  return dir
}
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

test('assertPemFile accepts a real cert and key', async () => {
  const dir = makeDir()
  const cert = join(dir, 'CA-1.crt')
  const key = join(dir, 'CA-1.key')
  writeFileSync(cert, CERT_PEM)
  writeFileSync(key, KEY_PEM)
  await assertPemFile(cert, 'CERTIFICATE')
  await assertPemFile(key, 'PRIVATE KEY')
})

test('assertPemFile rejects missing, empty, truncated and wrong-label files', async () => {
  const dir = makeDir()
  const missing = join(dir, 'nope.crt')
  await assert.rejects(() => assertPemFile(missing, 'CERTIFICATE'), /was not created/)

  const empty = join(dir, 'empty.crt')
  writeFileSync(empty, '')
  await assert.rejects(() => assertPemFile(empty, 'CERTIFICATE'), /empty or truncated/)

  const truncated = join(dir, 'tiny.crt')
  writeFileSync(truncated, '-----BEGIN CERTIFICATE-----')
  await assert.rejects(() => assertPemFile(truncated, 'CERTIFICATE'), /empty or truncated/)

  const swapped = join(dir, 'key-as-cert.crt')
  writeFileSync(swapped, KEY_PEM)
  await assert.rejects(() => assertPemFile(swapped, 'CERTIFICATE'), /is not a CERTIFICATE PEM/)
})

test('commitPair replaces both files and leaves no temp/backup behind', async () => {
  const dir = makeDir()
  const cert = join(dir, 'CA-2.crt')
  const key = join(dir, 'CA-2.key')
  writeFileSync(cert, 'OLD-CERT')
  writeFileSync(key, 'OLD-KEY')
  const stamp = 'test'
  const { tmpCert, tmpKey } = tempPairPaths(cert, key, stamp)
  writeFileSync(tmpCert, CERT_PEM)
  writeFileSync(tmpKey, KEY_PEM)

  await commitPair(tmpCert, tmpKey, cert, key, stamp)

  assert.equal(readFileSync(cert, 'utf8'), CERT_PEM)
  assert.equal(readFileSync(key, 'utf8'), KEY_PEM)
  assert.deepEqual(
    readdirSync(dir).filter((f) => f.includes('.new-') || f.includes('.old-')),
    []
  )
})

test('commitPair creates the pair when no previous cert exists', async () => {
  const dir = makeDir()
  const cert = join(dir, 'nested', 'CA-3.crt')
  const key = join(dir, 'nested', 'CA-3.key')
  await ensureParentDir(cert, key)
  const stamp = 'fresh'
  const { tmpCert, tmpKey } = tempPairPaths(cert, key, stamp)
  writeFileSync(tmpCert, CERT_PEM)
  writeFileSync(tmpKey, KEY_PEM)

  await commitPair(tmpCert, tmpKey, cert, key, stamp)
  assert.ok(existsSync(cert))
  assert.ok(existsSync(key))
})

test('commitPair rolls back to the old pair when the swap fails midway', async () => {
  const dir = makeDir()
  const cert = join(dir, 'CA-4.crt')
  const key = join(dir, 'CA-4.key')
  writeFileSync(cert, 'OLD-CERT')
  writeFileSync(key, 'OLD-KEY')
  const { tmpCert, tmpKey } = tempPairPaths(cert, key, 'broken')
  writeFileSync(tmpCert, CERT_PEM)
  // key temp deliberately missing -> second rename throws after the old pair was moved away

  await assert.rejects(() => commitPair(tmpCert, tmpKey, cert, key, 'broken'))
  assert.equal(readFileSync(cert, 'utf8'), 'OLD-CERT')
  assert.equal(readFileSync(key, 'utf8'), 'OLD-KEY')
})

test('discardTemps removes temp files and ignores missing ones', async () => {
  const dir = makeDir()
  const a = join(dir, 'a.new-1')
  writeFileSync(a, 'x')
  await discardTemps(a, join(dir, 'missing.new-2'))
  assert.equal(existsSync(a), false)
})

/**
 * 假的 mkcert: 从命令行里读出 -cert-file / -key-file,按站点名决定行为。
 * behavior(name) 返回 'ok' | 'throw' | 'garbage' | 'key-only'
 */
const fakeMkcert = (behavior: (name: string) => string) => {
  const calls: string[] = []
  const exec = async (command: string) => {
    calls.push(command)
    const arg = (flag: string) => {
      const m = command.match(new RegExp(`${flag} "([^"]+)"`))
      return m?.[1] ?? ''
    }
    const domain = (command.split(' ').pop() ?? '').replace(/^\*\./, '')
    const act = behavior(domain)
    if (act === 'throw') throw new Error('mkcert failed')
    if (act === 'garbage') {
      // long enough to pass the size check, but not a certificate
      writeFileSync(arg('-cert-file'), KEY_PEM)
      writeFileSync(arg('-key-file'), KEY_PEM)
      return
    }
    if (act === 'key-only') {
      writeFileSync(arg('-key-file'), KEY_PEM)
      return
    }
    writeFileSync(arg('-cert-file'), CERT_PEM)
    writeFileSync(arg('-key-file'), KEY_PEM)
  }
  return { exec, calls }
}

const host = (dir: string, n: number, domain: string): MkcertHostItem => ({
  id: n,
  name: `site-${n}`,
  cert: join(dir, `${n}`, `CA-${n}.crt`),
  key: join(dir, `${n}`, `CA-${n}.key`),
  domains: [domain, `*.${domain}`]
})

const leftovers = (dir: string) =>
  readdirSync(dir, { recursive: true }).filter(
    (f) => String(f).includes('.new-') || String(f).includes('.old-')
  )

test('signHostItems signs every site with one isolated command per site', async () => {
  const dir = makeDir()
  const { exec, calls } = fakeMkcert(() => 'ok')
  const hosts = [1, 2, 3].map((n) => host(dir, n, `site${n}.test`))

  const results = await signHostItems('/bin/mkcert', hosts, exec)

  assert.deepEqual(
    results.map((r) => [r.hostId, r.ok]),
    [
      [1, true],
      [2, true],
      [3, true]
    ]
  )
  assert.equal(calls.length, 3)
  calls.forEach((command) => {
    assert.ok(command.startsWith('"/bin/mkcert" -cert-file '))
    assert.equal(command.includes('&&'), false)
  })
  for (const h of hosts) {
    assert.equal(readFileSync(h.cert, 'utf8'), CERT_PEM)
    assert.equal(readFileSync(h.key, 'utf8'), KEY_PEM)
  }
  assert.deepEqual(leftovers(dir), [])
})

test('a failing site keeps its old pair and does not stop later sites', async () => {
  const dir = makeDir()
  const { exec, calls } = fakeMkcert((d) => {
    if (d === 'site2.test') return 'throw'
    if (d === 'site3.test') return 'garbage'
    if (d === 'site4.test') return 'key-only'
    return 'ok'
  })
  const hosts = [1, 2, 3, 4, 5].map((n) => host(dir, n, `site${n}.test`))
  // every site already has a pair that must survive failed signings
  for (const h of hosts) {
    mkdirSync(dirname(h.cert), { recursive: true })
    writeFileSync(h.cert, `OLD-CERT-${h.id}`)
    writeFileSync(h.key, `OLD-KEY-${h.id}`)
  }

  const results = await signHostItems('/bin/mkcert', hosts, exec)

  assert.equal(calls.length, 5, 'all sites are attempted')
  assert.deepEqual(
    results.map((r) => [r.hostId, r.ok, !!r.error]),
    [
      [1, true, false],
      [2, false, true],
      [3, false, true],
      [4, false, true],
      [5, true, false]
    ]
  )
  assert.match(results[1].error!, /mkcert failed/)
  assert.match(results[2].error!, /is not a CERTIFICATE PEM/)
  assert.match(results[3].error!, /was not created/)
  // failed sites keep exactly their old files
  for (const n of [2, 3, 4]) {
    assert.equal(readFileSync(hosts[n - 1].cert, 'utf8'), `OLD-CERT-${n}`)
    assert.equal(readFileSync(hosts[n - 1].key, 'utf8'), `OLD-KEY-${n}`)
  }
  // succeeded sites got the new pair
  for (const n of [1, 5]) {
    assert.equal(readFileSync(hosts[n - 1].cert, 'utf8'), CERT_PEM)
    assert.equal(readFileSync(hosts[n - 1].key, 'utf8'), KEY_PEM)
  }
  assert.deepEqual(leftovers(dir), [])
})

test('a site without domains or paths fails alone without running mkcert', async () => {
  const dir = makeDir()
  const { exec, calls } = fakeMkcert(() => 'ok')
  const results = await signHostItems(
    'mkcert',
    [
      { ...host(dir, 1, 'a.test'), domains: [] },
      { ...host(dir, 2, 'b.test'), key: '' },
      host(dir, 3, 'c.test')
    ],
    exec
  )
  assert.equal(calls.length, 1)
  assert.deepEqual(
    results.map((r) => r.error),
    ['no domain alias to sign', 'cert/key path is missing', undefined]
  )
})
