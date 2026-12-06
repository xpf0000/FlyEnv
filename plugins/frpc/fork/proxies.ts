import { t } from '../../frp-shared/lang/fork'
import { isDeepStrictEqual } from 'node:util'
import TOML from '@ltd/j-toml'
import { normalizeProxy, proxyToToml, proxyTypes } from '../config'
import type { ProxyRow, ProxyType } from '../config'

type Table = ReturnType<typeof TOML.parse>
const managedFields = [
  'name',
  'type',
  'localIP',
  'localPort',
  'remotePort',
  'customDomains',
  'multiplexer'
]

function parseDocument(content: string) {
  return TOML.parse(content, { joiner: '\n', bigint: false, x: { comment: true } })
}

function proxyTables(doc: Table): Table[] {
  if (doc.proxies === undefined) return []
  if (!Array.isArray(doc.proxies) || doc.proxies.some((item) => !table(item))) {
    throw new Error(t('invalidProxyArray'))
  }
  return doc.proxies as Table[]
}

function table(value: unknown): Table | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Table
  return undefined
}

export function parseProxies(content: string) {
  return proxyTables(parseDocument(content)).map((proxy) => {
    const plugin = table(proxy.plugin)
    const certificate = plugin?.type === 'https2http' ? plugin : undefined
    const address = String(certificate?.localAddr ?? '').match(/^(.+):(\d+)$/)
    const type = String(proxy.type ?? '')
    return {
      name: String(proxy.name ?? ''),
      type: type as ProxyType,
      localIP: address?.[1].replace(/^\[(.+)\]$/, '$1') ?? String(proxy.localIP ?? '127.0.0.1'),
      localPort: Number(address?.[2] ?? proxy.localPort ?? 0),
      remotePort: Number(proxy.remotePort ?? 0),
      customDomains: Array.isArray(proxy.customDomains) ? proxy.customDomains.map(String) : [],
      crtPath: String(certificate?.crtPath ?? ''),
      keyPath: String(certificate?.keyPath ?? ''),
      multiplexer: String(proxy.multiplexer ?? ''),
      editable: proxyTypes.includes(type as ProxyType) && (!plugin || !!certificate)
    }
  })
}

function updateTable(original: Table, change: Table) {
  const merged = Object.assign(Object.create(null) as Table, original)
  for (const name of managedFields) delete merged[name]
  const previousPlugin = table(original.plugin)
  const nextPlugin = table(change.plugin)
  if (previousPlugin && nextPlugin) {
    const plugin = Object.assign(
      TOML.Section(Object.create(null) as Table),
      previousPlugin,
      nextPlugin
    )
    if (previousPlugin.hostHeaderRewrite !== undefined) {
      plugin.hostHeaderRewrite = previousPlugin.hostHeaderRewrite
    }
    change.plugin = plugin
  } else if (previousPlugin) {
    const extraKeys = Object.keys(previousPlugin).filter(
      (key) => !['type', 'localAddr', 'crtPath', 'keyPath', 'hostHeaderRewrite'].includes(key)
    )
    if (extraKeys.length) throw new Error(t('customPlugin'))
  }
  delete merged.plugin
  return Object.assign(merged, change)
}

/** Rewrites just one array entry and verifies the rest of the document semantically. */
export function editProxy(
  content: string,
  originalName: string | undefined,
  input?: Partial<ProxyRow>
) {
  const doc = parseDocument(content)
  const rows = proxyTables(doc)
  const index = originalName === undefined ? -1 : rows.findIndex((row) => row.name === originalName)
  if (originalName !== undefined && index < 0) throw new Error(t('proxyMissing'))
  if (index >= 0 && rows.filter((row) => row.name === originalName).length > 1) {
    throw new Error(t('duplicateProxies'))
  }
  const proxy = input && normalizeProxy(input, t)
  if (proxy && rows.some((row, i) => row.name === proxy.name && i !== index)) {
    throw new Error(t('proxyExists', { name: proxy.name }))
  }
  const replacement = proxy && proxyTables(parseDocument(proxyToToml(proxy)))[0]
  const original = rows[index]
  if (original && replacement && !parseProxies(content)[index].editable) {
    throw new Error(t('editInFile'))
  }
  if (original && replacement && original.type !== replacement.type) {
    const extra = Object.keys(original).some(
      (key) => key !== 'plugin' && !managedFields.includes(key)
    )
    if (extra) throw new Error(t('changeTypeInFile'))
  }
  const updated = original && replacement ? updateTable(original, replacement) : replacement
  const newline = content.includes('\r\n') ? '\r\n' : '\n'
  const block = updated
    ? TOML.stringify(
        { proxies: [TOML.Section(updated)] },
        { newline, integer: Number.MAX_SAFE_INTEGER }
      ).trim()
    : ''
  const lines = content.split(/\r?\n/)
  const headers = lines.flatMap((line, i) =>
    /^\s*\[\[\s*proxies\s*\]\]\s*(?:#.*)?$/.test(line) ? [i] : []
  )
  if (index >= 0) {
    if (headers.length !== rows.length) throw new Error(t('editTomlInFile'))
    const start = headers[index]
    let end = start + 1
    while (
      end < lines.length &&
      (!/^\s*\[/.test(lines[end]) || /^\s*\[\[?\s*proxies\s*\./.test(lines[end]))
    )
      end++
    // Keep blank lines and comments before the next table.
    while (end > start + 1 && /^\s*(?:#.*)?$/.test(lines[end - 1])) end--
    lines.splice(start, end - start, ...(block ? [block] : []))
  } else if (block) {
    lines.push('', block, '')
  }
  const out = lines.join(newline)
  const expected = rows.slice()
  expected.splice(index < 0 ? rows.length : index, index < 0 ? 0 : 1, ...(updated ? [updated] : []))
  const actual = parseDocument(out)
  // Ignore parser metadata for this check. It includes table formatting and attached comments.
  if (expected.length) doc.proxies = expected
  else delete doc.proxies
  if (!isDeepStrictEqual(tomlValues(actual), tomlValues(doc))) {
    throw new Error(t('unsupportedToml'))
  }
  return out
}

function tomlValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(tomlValues)
  if (!value || typeof value !== 'object') return value
  if (Object.prototype.toString.call(value) !== '[object Object]') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, tomlValues(item)]))
}
