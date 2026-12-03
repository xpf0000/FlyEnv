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

/** 界面展示名：tcpmux 对用户不够直观，按用途显示 */
export const proxyTypeLabel: Record<ProxyType, string> = {
  tcp: 'tcp',
  udp: 'udp',
  http: 'http',
  https: 'https',
  tcpmux: 'tcp域名分流'
}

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

const port = (value: unknown, label: string) => {
  const num = Number(value)
  if (!Number.isInteger(num) || num < 1 || num > 65535) throw new Error(`${label}必须是 1-65535`)
  return num
}

/** 写入 [[proxies]] 前的字段归一化与校验 */
export function normalizeProxy(input: Partial<ProxyRow>): ProxyRow {
  const name = String(input.name ?? '').trim()
  if (!name) throw new Error('代理名称不能为空')
  if (!/^[\w.-]+$/.test(name)) throw new Error('代理名称只能包含字母、数字、下划线、点和中划线')
  const type = (input.type ?? 'tcp') as ProxyType
  if (!proxyTypes.includes(type)) throw new Error(`不支持的代理类型：${type}`)
  const localIP = String(input.localIP ?? '127.0.0.1').trim() || '127.0.0.1'
  if (!/^[\w.:%-]+$/.test(localIP)) throw new Error('本地 IP 格式不正确')

  const domains = (Array.isArray(input.customDomains) ? input.customDomains : [])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
  if (proxyNeedsDomain(type) && !domains.length) {
    throw new Error(`${type} 类型必须填写至少一个域名`)
  }
  if (!proxyNeedsDomain(type) && domains.length) {
    throw new Error(`frp 的 ${type} 类型不支持 customDomains，请改用 http 或 https`)
  }
  for (const domain of domains) {
    if (/\s/.test(domain) || domain.includes('://')) throw new Error(`域名格式不正确：${domain}`)
  }

  const crtPath = String(input.crtPath ?? '').trim()
  const keyPath = String(input.keyPath ?? '').trim()
  if (!!crtPath !== !!keyPath) throw new Error('证书 crt 与 key 必须同时填写')
  if ((crtPath || keyPath) && type !== 'https') throw new Error('只有 https 类型支持自定义证书')
  const multiplexer = type === 'tcpmux' ? String(input.multiplexer || 'httpconnect').trim() : ''
  if (type === 'tcpmux' && multiplexer !== 'httpconnect') {
    throw new Error('tcpmux 目前只支持 httpconnect 复用协议')
  }

  return {
    name,
    type,
    localIP,
    localPort: port(input.localPort, '本地端口'),
    remotePort: proxyNeedsRemotePort(type) ? port(input.remotePort, '远程端口') : 0,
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

export const defaultConfig = (): string =>
  [
    '# frpc 配置（TOML）。修改后保存，服务运行中保存会自动重启。',
    'serverAddr = "127.0.0.1"',
    'serverPort = 7000',
    '',
    '# 必须与 frps 的 auth.token 一致',
    'auth.method = "token"',
    'auth.token = ""',
    '',
    'log.to = "console"',
    'log.level = "info"',
    '# 关闭 ANSI 颜色码，否则日志查看器会残留 1;34m / 0m 之类的转义片段',
    'log.disablePrintColor = true',
    ''
  ].join('\n')
