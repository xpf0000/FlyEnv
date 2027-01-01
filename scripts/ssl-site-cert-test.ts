import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  SITE_CERT_MAX_LIFETIME_DAYS,
  SITE_CERT_VALIDITY_DAYS,
  buildSiteCertExtension,
  buildSiteCertSignCommand,
  getSiteCertLifetimeDays,
  isLegacyAutoSSLCert,
  isLegacyAutoSSLHost
} from '../src/fork/module/Host/siteCert'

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

const hasOpenSSL = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const openssl = (args: string[], cwd: string) =>
  execFileSync('openssl', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })

await test('站点证书有效期低于 macOS 允许的 825 天上限，命令不再使用 10 年有效期', () => {
  assert.ok(SITE_CERT_VALIDITY_DAYS > 0)
  assert.ok(SITE_CERT_VALIDITY_DAYS <= SITE_CERT_MAX_LIFETIME_DAYS)
  assert.equal(SITE_CERT_MAX_LIFETIME_DAYS, 825)

  const unix = buildSiteCertSignCommand({
    openssl: 'openssl',
    csr: 'CA-1.csr',
    crt: 'CA-1.crt',
    ext: 'CA-1.ext',
    caCert: '"/data/CA/FlyEnv-Root-CA.crt"',
    caKey: '"/data/CA/FlyEnv-Root-CA.key"',
    caSerial: '"/data/CA/FlyEnv-Root-CA.srl"'
  })
  assert.match(unix, new RegExp(`-sha256 -days ${SITE_CERT_VALIDITY_DAYS}$`))
  assert.ok(!unix.includes('-days 3650'))
  assert.equal(
    unix,
    'openssl x509 -req -in CA-1.csr -out CA-1.crt -extfile CA-1.ext -CA "/data/CA/FlyEnv-Root-CA.crt" ' +
      '-CAkey "/data/CA/FlyEnv-Root-CA.key" -CAcreateserial -CAserial "/data/CA/FlyEnv-Root-CA.srl" ' +
      `-sha256 -days ${SITE_CERT_VALIDITY_DAYS}`
  )

  const windows = buildSiteCertSignCommand({
    openssl: '"C:\\Program Files\\FlyEnv\\openssl\\bin\\openssl.exe"',
    csr: '"C:\\Data\\CA\\1\\CA-1.csr"',
    crt: '"C:\\Data\\CA\\1\\CA-1.crt"',
    ext: '"C:\\Data\\CA\\1\\CA-1.ext"',
    caCert: '"C:\\Data\\CA\\FlyEnv-Root-CA.crt"',
    caKey: '"C:\\Data\\CA\\FlyEnv-Root-CA.key"',
    caSerial: '"C:\\Data\\CA\\FlyEnv-Root-CA.srl"'
  })
  assert.ok(windows.startsWith('"C:\\Program Files\\FlyEnv\\openssl\\bin\\openssl.exe" x509 -req'))
  assert.ok(windows.includes('-in "C:\\Data\\CA\\1\\CA-1.csr" -out "C:\\Data\\CA\\1\\CA-1.crt"'))
  assert.ok(windows.includes('-extfile "C:\\Data\\CA\\1\\CA-1.ext"'))
  assert.ok(windows.includes('-CA "C:\\Data\\CA\\FlyEnv-Root-CA.crt"'))
  assert.ok(windows.includes('-days 800'))
  assert.ok(!windows.includes('-days 3650'))
})

await test('站点证书扩展包含 serverAuth 与 IPv4/IPv6 回环地址', () => {
  const ext = buildSiteCertExtension(['app.test', '*.app.test'])
  assert.ok(ext.includes('basicConstraints=CA:FALSE\n'))
  assert.ok(
    ext.includes('keyUsage=digitalSignature, nonRepudiation, keyEncipherment, dataEncipherment\n')
  )
  assert.ok(ext.includes('extendedKeyUsage=serverAuth\n'))
  assert.ok(ext.includes('[alt_names]\nDNS.1 = app.test\nDNS.2 = *.app.test\n'))
  assert.ok(ext.includes('IP.1 = 127.0.0.1\n'))
  assert.ok(ext.endsWith('IP.2 = ::1\n'))

  const windowsExt = buildSiteCertExtension(['app.test'], '\r\n')
  assert.ok(windowsExt.includes('[alt_names]\r\nDNS.1 = app.test\r\n'))
  assert.ok(windowsExt.endsWith('IP.2 = ::1\r\n'))
})

await test('openssl 签发的站点证书满足 macOS 有效期、EKU 与 IPv6 SAN 要求', async () => {
  if (!hasOpenSSL) {
    console.log('SKIP openssl not available on PATH')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'flyenv-site-cert-'))
  try {
    openssl(['genrsa', '-out', 'root.key', '2048'], dir)
    openssl(
      [
        'req',
        '-x509',
        '-new',
        '-key',
        'root.key',
        '-out',
        'root.crt',
        '-sha256',
        '-days',
        '3650',
        '-subj',
        '/CN=FlyEnv-Root-CA'
      ],
      dir
    )
    openssl(
      [
        'req',
        '-new',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        'site.key',
        '-out',
        'site.csr',
        '-sha256',
        '-subj',
        '/CN=CA-1'
      ],
      dir
    )
    await writeFile(
      join(dir, 'site.ext'),
      buildSiteCertExtension(['app.test', '*.app.test']),
      'utf8'
    )

    const command = buildSiteCertSignCommand({
      openssl: 'openssl',
      csr: 'site.csr',
      crt: 'site.crt',
      ext: 'site.ext',
      caCert: '"root.crt"',
      caKey: '"root.key"',
      caSerial: '"root.srl"'
    })
    execFileSync('/bin/sh', ['-c', command], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })

    const pem = execFileSync('cat', ['site.crt'], { cwd: dir, encoding: 'utf8' })
    const days = getSiteCertLifetimeDays(pem)
    assert.notEqual(days, null)
    assert.ok(
      (days ?? 0) <= SITE_CERT_MAX_LIFETIME_DAYS,
      `lifetime ${days} exceeds the macOS limit`
    )
    assert.equal(days, SITE_CERT_VALIDITY_DAYS)

    // Inspect the issued certificate with Node's own parser: `openssl x509 -ext`
    // only exists in OpenSSL 3.x and macOS ships LibreSSL.
    const x509 = new X509Certificate(pem)
    assert.ok(x509.keyUsage?.includes('1.3.6.1.5.5.7.3.1'), 'serverAuth extended key usage missing')
    assert.match(x509.subjectAltName ?? '', /(?:^|, )DNS:app\.test(?:,|$)/)
    assert.match(x509.subjectAltName ?? '', /DNS:\*\.app\.test/)
    assert.match(x509.subjectAltName ?? '', /IP Address:127\.0\.0\.1/)
    assert.match(x509.subjectAltName ?? '', /IP Address:(0:0:0:0:0:0:0:1|::1)/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

await test('历史 10 年期站点证书会被识别为需要重新签发，新证书不会', async () => {
  if (!hasOpenSSL) {
    console.log('SKIP openssl not available on PATH')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'flyenv-legacy-cert-'))
  try {
    const make = (name: string, days: number) => {
      openssl(
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-keyout',
          `${name}.key`,
          '-out',
          `${name}.crt`,
          '-sha256',
          '-days',
          String(days),
          '-subj',
          `/CN=${name}`
        ],
        dir
      )
      return join(dir, `${name}.crt`)
    }
    const legacy = make('legacy', 3650)
    const current = make('current', SITE_CERT_VALIDITY_DAYS)
    const broken = join(dir, 'broken.crt')
    await writeFile(broken, 'not a certificate', 'utf8')

    assert.equal(isLegacyAutoSSLCert(legacy), true)
    assert.equal(isLegacyAutoSSLCert(current), false)
    assert.equal(isLegacyAutoSSLCert(broken), false)
    assert.equal(isLegacyAutoSSLCert(join(dir, 'missing.crt')), false)

    assert.equal(isLegacyAutoSSLHost({ useSSL: true, autoSSL: true, ssl: { cert: legacy } }), true)
    assert.equal(
      isLegacyAutoSSLHost({ useSSL: true, autoSSL: false, ssl: { cert: legacy } }),
      false
    )
    assert.equal(
      isLegacyAutoSSLHost({ useSSL: false, autoSSL: true, ssl: { cert: legacy } }),
      false
    )
    assert.equal(
      isLegacyAutoSSLHost({ useSSL: true, autoSSL: true, ssl: { cert: current } }),
      false
    )
    assert.equal(isLegacyAutoSSLHost({ useSSL: true, autoSSL: true, ssl: {} }), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

console.log(`${passed} passed, ${failures.length} failed`)
if (failures.length) process.exitCode = 1
