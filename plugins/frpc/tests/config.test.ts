import assert from 'node:assert/strict'
import test from 'node:test'
import TOML from '@ltd/j-toml'
import { normalizeProxy, proxyToToml } from '../config'
import { editProxy, parseProxies } from '../fork/proxies'
import { defaultConfig as serverDefaults } from '../../frps/fork/defaults'

test('certificate paths round-trip and IPv6 endpoints are bracketed', () => {
  const proxy = normalizeProxy({
    name: 'web',
    type: 'https',
    localIP: '::1',
    localPort: 8080,
    customDomains: ['example.test'],
    crtPath: 'C:\\certs\\web.crt',
    keyPath: 'C:\\certs\\web.key'
  })
  const content = proxyToToml(proxy)
  const doc = TOML.parse(content)
  assert.equal((doc.proxies as any[])[0].plugin.localAddr, '[::1]:8080')
  assert.equal(parseProxies(content)[0].crtPath, proxy.crtPath)
})

test('reads quoted strings, inline comments and multiline domain arrays', () => {
  const content = `[[proxies]] # site
name = 'web' # identifier
type = 'http'
localPort = 8080
customDomains = [
  'example.test',
]`
  const [row] = parseProxies(content)
  assert.equal(row?.name, 'web')
  assert.deepEqual(row?.customDomains, ['example.test'])
})

test('new server configurations limit listener scope and use unique credentials', () => {
  const first = TOML.parse(serverDefaults()) as any
  const second = TOML.parse(serverDefaults()) as any
  assert.equal(first.bindAddr, '127.0.0.1')
  assert.ok(first.auth.token.length >= 32)
  assert.notEqual(first.auth.token, second.auth.token)
  assert.notEqual(first.webServer.password, 'admin')
  assert.notEqual(first.webServer.password, second.webServer.password)
})

test('editing a proxy preserves its extra fields and neighboring configuration', () => {
  const content = `serverPort = 7000
[[proxies]]
name = 'web'
type = 'tcp'
localPort = 8080
remotePort = 6080
transport.useEncryption = true
# visitor settings
[[visitors]]
name = 'desktop'
type = 'stcp'
`
  const updated = editProxy(content, 'web', {
    name: 'web',
    type: 'tcp',
    localPort: 8081,
    remotePort: 6080
  })
  assert.equal(parseProxies(updated)[0].localPort, 8081)
  assert.equal((TOML.parse(updated).proxies as any[])[0].transport.useEncryption, true)
  assert.ok(updated.endsWith("# visitor settings\n[[visitors]]\nname = 'desktop'\ntype = 'stcp'\n"))
})
