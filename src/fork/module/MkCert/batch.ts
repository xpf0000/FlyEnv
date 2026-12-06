import { createPrivateKey, randomUUID, X509Certificate } from 'node:crypto'
import { lstat, mkdir, readFile, rename, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { quotePosixShell } from '@shared/Gvm'
import { powerShellDoubleQuoted } from '@shared/WindowsTerminal'

export interface MkcertHostItem {
  id: number | string
  name: string
  cert: string
  key: string
  domains: string[]
}
export type PreparedSite = MkcertHostItem & { stamp: string; command?: string; error?: string }
export type MkcertHostResult = Pick<MkcertHostItem, 'id' | 'cert' | 'key'> & {
  ok: boolean
  error?: string
}

function paths(site: PreparedSite) {
  return {
    cert: site.cert + '.new-' + site.stamp,
    key: site.key + '.new-' + site.stamp,
    ready: site.cert + '.ready-' + site.stamp
  }
}

function pathKey(path: string) {
  const absolute = resolve(path)
  return process.platform === 'linux' ? absolute : absolute.toLowerCase()
}

export async function prepareBatch(bin: string, hosts: MkcertHostItem[]): Promise<PreparedSite[]> {
  const counts = new Map<string, number>()
  for (const host of hosts) {
    for (const file of [host.cert, host.key]) {
      if (file) counts.set(pathKey(file), (counts.get(pathKey(file)) ?? 0) + 1)
    }
  }
  const items: PreparedSite[] = []
  for (const host of hosts) {
    const site: PreparedSite = { ...host, stamp: randomUUID() }
    items.push(site)
    try {
      if (!site.domains.length || !site.cert || !site.key)
        throw new Error('Missing domain or output path')
      if ([site.cert, site.key].some((p) => counts.get(pathKey(p)) !== 1))
        throw new Error('Multiple certificate outputs use the same path')
      const tmp = paths(site)
      const args = [bin, '-cert-file', tmp.cert, '-key-file', tmp.key, '--', ...site.domains]
      if (args.some((value) => !value || /[\r\n\0]/.test(value)))
        throw new Error('Invalid mkcert argument')
      await mkdir(dirname(site.cert), { recursive: true })
      await mkdir(dirname(site.key), { recursive: true })
      if (process.platform === 'win32') {
        const quote = (s: string) => powerShellDoubleQuoted(s).replace(/[“”„‟]/g, '`$&')
        site.command = `& ${args.map(quote).join(' ')}; if ($? -and $LASTEXITCODE -eq 0) { [IO.File]::WriteAllText(${quote(tmp.ready)}, 'ok') }`
      } else {
        site.command = `if ${args.map(quotePosixShell).join(' ')}; then printf ok > ${quotePosixShell(tmp.ready)}; fi`
      }
    } catch (error) {
      site.error = String(error)
    }
  }
  return items
}

async function backup(file: string, stamp: string) {
  const info = await lstat(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!info) return
  if (!info.isFile()) throw new Error(`Expected a regular file at ${file}`)
  const saved = file + '.old-' + stamp
  await rename(file, saved)
  return saved
}

// Keep each site's originals until both validated files are installed.
export async function commitPair(site: PreparedSite) {
  const tmp = paths(site)
  let savedCert: string | undefined
  let savedKey: string | undefined
  let installedCert = false
  try {
    savedCert = await backup(site.cert, site.stamp)
    savedKey = await backup(site.key, site.stamp)
    await rename(tmp.cert, site.cert)
    installedCert = true
    await rename(tmp.key, site.key)
  } catch (error) {
    const rollback = await Promise.allSettled([
      savedCert ? rename(savedCert, site.cert) : installedCert ? unlink(site.cert) : undefined,
      savedKey ? rename(savedKey, site.key) : undefined
    ])
    const failures = rollback.filter((r) => r.status === 'rejected')
    if (failures.length)
      throw new Error(`${error}; rollback: ${failures.map((r) => r.reason).join(', ')}`)
    throw error
  }
  for (const file of [savedCert, savedKey]) {
    if (file) await unlink(file).catch((error) => console.warn('mkcert backup cleanup', error))
  }
}

export async function finishBatch(items: PreparedSite[], terminalError?: string) {
  const results: MkcertHostResult[] = []
  for (const site of items) {
    const result: MkcertHostResult = { id: site.id, cert: site.cert, key: site.key, ok: false }
    results.push(result)
    if (!site.command) {
      result.error = site.error
      continue
    }
    const tmp = paths(site)
    try {
      if ((await readFile(tmp.ready, 'utf8').catch(() => '')) !== 'ok')
        throw new Error(terminalError || 'mkcert did not finish successfully')
      const certificate = new X509Certificate(await readFile(tmp.cert))
      if (!certificate.checkPrivateKey(createPrivateKey(await readFile(tmp.key))))
        throw new Error('Certificate and private key do not match')
      await commitPair(site)
      result.ok = true
    } catch (error) {
      result.error = String(error)
    } finally {
      for (const file of Object.values(tmp))
        await unlink(file).catch((error) => {
          if (error.code !== 'ENOENT') console.warn('mkcert cleanup', error)
        })
    }
  }
  return results
}
