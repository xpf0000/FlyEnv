import { dirname } from 'path'
import { existsSync, mkdirp, readFile, remove, rename, stat } from '@shared/fs-extra'

export interface MkcertHostItem {
  id: number | string
  name: string
  cert: string
  key: string
  domains: string[]
}

export interface MkcertHostResult {
  hostId: number | string
  hostName: string
  ok: boolean
  error?: string
}

/** 校验 PEM 文件: 必须存在、非空、且首行是对的标签 */
export async function assertPemFile(file: string, label: string) {
  if (!file) throw new Error('empty path')
  if (!existsSync(file)) throw new Error(`${file} was not created`)
  const info = await stat(file)
  if (!info.size || info.size < 100) throw new Error(`${file} is empty or truncated`)
  const head = (await readFile(file)).subarray(0, 64).toString('utf8')
  if (!head.includes(`-----BEGIN ${label}`)) {
    throw new Error(`${file} is not a ${label} PEM file`)
  }
}

/** 生成临时文件路径(与目标同目录,保证 rename 在同一分区上) */
export function tempPairPaths(cert: string, key: string, stamp: string) {
  return { tmpCert: `${cert}.new-${stamp}`, tmpKey: `${key}.new-${stamp}` }
}

export async function ensureParentDir(cert: string, key: string) {
  await mkdirp(dirname(cert))
  if (dirname(key) !== dirname(cert)) {
    await mkdirp(dirname(key))
  }
}

/**
 * 用校验通过的新证书替换旧证书。
 *
 * 顺序固定为 backup → rename → 清理,任何一步失败都回滚到旧文件,
 * 因此站点在替换过程中不会出现「证书已删但新的还没到」的空窗。
 */
export async function commitPair(
  tmpCert: string,
  tmpKey: string,
  cert: string,
  key: string,
  stamp: string
) {
  const bakCert = `${cert}.old-${stamp}`
  const bakKey = `${key}.old-${stamp}`
  let movedCert = false
  let movedKey = false
  try {
    if (existsSync(cert)) {
      await rename(cert, bakCert)
      movedCert = true
    }
    if (existsSync(key)) {
      await rename(key, bakKey)
      movedKey = true
    }
    await rename(tmpCert, cert)
    await rename(tmpKey, key)
  } catch (e) {
    if (movedCert) await rename(bakCert, cert).catch(() => {})
    if (movedKey) await rename(bakKey, key).catch(() => {})
    throw e
  }
  if (movedCert) await remove(bakCert).catch(() => {})
  if (movedKey) await remove(bakKey).catch(() => {})
}

export async function discardTemps(...files: string[]) {
  for (const file of files) {
    if (!file) continue
    await remove(file).catch(() => {})
  }
}

export type MkcertExec = (command: string, opts?: any) => Promise<unknown>

/**
 * 为单个站点签名: 新文件先落到临时路径,通过 PEM 校验后才替换旧文件。
 * 任何失败都只返回该站点的错误,不抛出。
 */
export async function signHostItem(
  bin: string,
  host: MkcertHostItem,
  exec: MkcertExec
): Promise<MkcertHostResult> {
  const { id, name, cert, key } = host ?? ({} as MkcertHostItem)
  const domains = (host?.domains ?? []).filter((d) => !!d)
  const fail = (error: string): MkcertHostResult => ({
    hostId: id,
    hostName: name,
    ok: false,
    error
  })
  if (!cert || !key) return fail('cert/key path is missing')
  if (!domains.length) return fail('no domain alias to sign')

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  const { tmpCert, tmpKey } = tempPairPaths(cert, key, stamp)
  try {
    await ensureParentDir(cert, key)
    const command = `"${bin}" -cert-file "${tmpCert}" -key-file "${tmpKey}" ${domains.join(' ')}`
    await exec(command, { timeout: 120000 })
    await assertPemFile(tmpCert, 'CERTIFICATE')
    await assertPemFile(tmpKey, 'PRIVATE KEY')
    await commitPair(tmpCert, tmpKey, cert, key, stamp)
    return { hostId: id, hostName: name, ok: true }
  } catch (e: any) {
    await discardTemps(tmpCert, tmpKey)
    return fail(`${e?.message ?? e}`)
  }
}

/** 逐个站点依次执行;一个站点失败不影响后续站点,每个站点都有自己的结果 */
export async function signHostItems(
  bin: string,
  hosts: MkcertHostItem[],
  exec: MkcertExec
): Promise<MkcertHostResult[]> {
  const results: MkcertHostResult[] = []
  for (const host of hosts) {
    results.push(await signHostItem(bin, host, exec))
  }
  return results
}
