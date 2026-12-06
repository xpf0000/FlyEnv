import { english } from '../frp-shared/lang'

export const frpcModuleId = 'frpc'
export const configName = 'frpc.toml'
/** 记录当前用于启动的配置文件 */
export const stateFileName = 'configs.json'
export const serviceLogName = 'frpc.log'
export const errorLogName = 'frpc-start-error.log'

/**
 * 只保留字段确定的四种类型：
 * - tcp/udp 必须有 remotePort，不接受 customDomains（frp 会报 unknown field）
 * - http/https 用 customDomains 做 vhost，不需要 remotePort
 */
export const proxyTypes = ['tcp', 'udp', 'http', 'https', 'tcpmux'] as const
export type ProxyType = (typeof proxyTypes)[number]

export const proxyNeedsDomain = (type: ProxyType) =>
  type === 'http' || type === 'https' || type === 'tcpmux'
export const proxyNeedsRemotePort = (type: ProxyType) => type === 'tcp' || type === 'udp'

export type ProxyRow = {
  name: string
  type: ProxyType
  localIP: string
  localPort: number
  remotePort: number
  /** 仅 http/https 有效 */
  customDomains: string[]
  /** 仅 https + https2http 插件有效，需成对出现 */
  crtPath: string
  keyPath: string
  /** 仅 tcpmux 使用，目前 frp 只支持 httpconnect */
  multiplexer: string
}

const port = (value: unknown, label: string, t: typeof english) => {
  const num = Number(value)
  if (!Number.isInteger(num) || num < 1 || num > 65535) throw new Error(t('portRange', { label }))
  return num
}

/** 写入 [[proxies]] 前的字段归一化与校验 */
export function normalizeProxy(input: Partial<ProxyRow>, t = english): ProxyRow {
  const name = String(input.name ?? '').trim()
  if (!name) throw new Error(t('nameRequired'))
  if (!/^[\w.-]+$/.test(name)) throw new Error(t('invalidName'))
  const type = (input.type ?? 'tcp') as ProxyType
  if (!proxyTypes.includes(type)) throw new Error(t('unknownType', { type }))
  const localIP = String(input.localIP ?? '127.0.0.1').trim() || '127.0.0.1'
  if (!/^[\w.:%-]+$/.test(localIP)) throw new Error(t('invalidIp'))

  const domains = (Array.isArray(input.customDomains) ? input.customDomains : [])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
  if (proxyNeedsDomain(type) && !domains.length) {
    throw new Error(t('domainRequired', { type }))
  }
  if (!proxyNeedsDomain(type) && domains.length) {
    throw new Error(t('domainsUnsupported', { type }))
  }
  for (const domain of domains) {
    if (/\s/.test(domain) || domain.includes('://')) throw new Error(t('invalidDomain', { domain }))
  }

  const crtPath = String(input.crtPath ?? '').trim()
  const keyPath = String(input.keyPath ?? '').trim()
  if (!!crtPath !== !!keyPath) throw new Error(t('certPair'))
  if ((crtPath || keyPath) && type !== 'https') throw new Error(t('certNeedsHttps'))
  const multiplexer = type === 'tcpmux' ? String(input.multiplexer || 'httpconnect').trim() : ''
  if (type === 'tcpmux' && multiplexer !== 'httpconnect') {
    throw new Error(t('muxProtocol'))
  }

  return {
    name,
    type,
    localIP,
    localPort: port(input.localPort, t('localPort'), t),
    remotePort: proxyNeedsRemotePort(type) ? port(input.remotePort, t('remotePort'), t) : 0,
    customDomains: domains,
    crtPath,
    keyPath,
    multiplexer
  }
}

/** 生成一个 [[proxies]] 块；https 带证书时改用 https2http 插件承载证书 */
export function proxyToToml(proxy: ProxyRow): string {
  const lines = ['', '[[proxies]]', `name = "${proxy.name}"`, `type = "${proxy.type}"`]
  if (proxy.type === 'tcpmux') {
    lines.push(`multiplexer = "${proxy.multiplexer || 'httpconnect'}"`)
  }
  const domains = proxy.customDomains ?? []
  if (domains.length) {
    lines.push(`customDomains = [${domains.map((item) => JSON.stringify(item)).join(', ')}]`)
  }
  const useCert = proxy.type === 'https' && !!proxy.crtPath && !!proxy.keyPath
  if (useCert) {
    const host = proxy.localIP.includes(':') ? `[${proxy.localIP}]` : proxy.localIP
    const localAddr = `${host}:${proxy.localPort}`
    lines.push(
      '',
      '[proxies.plugin]',
      'type = "https2http"',
      `localAddr = ${JSON.stringify(localAddr)}`,
      `crtPath = ${JSON.stringify(proxy.crtPath)}`,
      `keyPath = ${JSON.stringify(proxy.keyPath)}`,
      `hostHeaderRewrite = ${JSON.stringify(proxy.localIP)}`
    )
    return lines.join('\n')
  }
  lines.push(`localIP = "${proxy.localIP}"`, `localPort = ${proxy.localPort}`)
  if (proxyNeedsRemotePort(proxy.type)) lines.push(`remotePort = ${proxy.remotePort}`)
  return lines.join('\n')
}

export const defaultConfig = (t = english): string =>
  [
    t('configComment'),
    'serverAddr = "127.0.0.1"',
    'serverPort = 7000',
    '',
    t('tokenComment'),
    'auth.method = "token"',
    'auth.token = ""',
    '',
    'log.to = "console"',
    'log.level = "info"',
    t('logComment'),
    'log.disablePrintColor = true',
    ''
  ].join('\n')
