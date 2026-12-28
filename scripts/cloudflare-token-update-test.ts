import assert from 'node:assert/strict'
import {
  fetchExistingCloudflareTunnel,
  validateCloudflareTokenUpdate,
  type CloudflareApiClient
} from '../src/fork/module/CloudflareTunnel/tokenUpdate'

type RouteResult = {
  status?: number
  data: any
}

class MockCloudflareClient implements CloudflareApiClient {
  calls: Array<{ method: string; path: string; params?: Record<string, unknown> }> = []

  constructor(private routes: Record<string, RouteResult | ((params?: any) => RouteResult)>) {}

  async get(path: string, config?: { params?: Record<string, unknown> }) {
    this.calls.push({ method: 'GET', path, params: config?.params })
    const route = this.routes[path]
    if (!route) {
      const error: any = new Error(`Unexpected GET ${path}`)
      error.response = { status: 404, data: { errors: [{ message: 'not found' }] } }
      throw error
    }
    const result = typeof route === 'function' ? route(config?.params) : route
    if (result.status && result.status >= 400) {
      const error: any = new Error(`Request failed with status code ${result.status}`)
      error.response = { status: result.status, data: result.data }
      throw error
    }
    return result
  }

  async post(path: string): Promise<never> {
    this.calls.push({ method: 'POST', path })
    throw new Error(`Unexpected POST ${path}`)
  }
}

const accountId = 'account-1'
const tunnelId = 'tunnel-1'
const tunnelName = 'FlyEnv-Tunnel-existing'
const dns = [
  {
    id: 'dns-1',
    subdomain: 'app',
    localService: '127.0.0.1:3000',
    zoneId: 'zone-1',
    zoneName: 'example.com',
    protocol: 'http' as const
  },
  {
    id: 'dns-2',
    subdomain: 'admin',
    localService: '127.0.0.1:8080',
    zoneId: 'zone-2',
    zoneName: 'example.org',
    protocol: 'https' as const
  }
]

const successRoutes = (): Record<string, RouteResult | ((params?: any) => RouteResult)> => ({
  '/user/tokens/verify': {
    data: { success: true, result: { status: 'active', expires_on: '2099-01-01T00:00:00Z' } }
  },
  '/zones': (params?: any) =>
    params?.page === 1
      ? {
          data: {
            success: true,
            result: [{ id: 'zone-1', name: 'example.com', account: { id: accountId } }],
            result_info: { page: 1, per_page: 50, total_pages: 2, total_count: 2 }
          }
        }
      : {
          data: {
            success: true,
            result: [{ id: 'zone-2', name: 'example.org', account: { id: accountId } }],
            result_info: { page: 2, per_page: 50, total_pages: 2, total_count: 2 }
          }
        },
  [`/accounts/${accountId}/cfd_tunnel/${tunnelId}`]: {
    data: { success: true, result: { id: tunnelId, name: tunnelName } }
  },
  [`/accounts/${accountId}/cfd_tunnel/${tunnelId}/token`]: {
    data: { success: true, result: 'refreshed-tunnel-token' }
  }
})

const validate = (client: CloudflareApiClient, overrides: Record<string, unknown> = {}) =>
  validateCloudflareTokenUpdate({
    client,
    accountId,
    tunnelId,
    tunnelName,
    dns,
    ...overrides
  } as any)

const storedItem = () => ({
  id: 'local-item-1',
  apiToken: 'old-api-token',
  accountId,
  tunnelName,
  tunnelId,
  tunnelToken: 'old-tunnel-token',
  cloudflaredBin: '/usr/local/bin/cloudflared',
  dns: JSON.parse(JSON.stringify(dns))
})

const commitLikeRenderer = async (item: any, client: CloudflareApiClient) => {
  const identity = await validate(client)
  item.apiToken = 'new-api-token'
  item.tunnelToken = identity.tunnelToken
  item.tunnelId = identity.tunnelId
  item.tunnelName = identity.tunnelName
  return identity
}

// Successful rotation preserves the local item, tunnel identity, binary, and
// every website rule. Zones are read across both API pages.
{
  const item = storedItem()
  const before = JSON.parse(JSON.stringify(item))
  const client = new MockCloudflareClient(successRoutes())
  const identity = await commitLikeRenderer(item, client)

  assert.equal(identity.tunnelId, tunnelId)
  assert.equal(identity.tunnelName, tunnelName)
  assert.equal(item.apiToken, 'new-api-token')
  assert.equal(item.tunnelToken, 'refreshed-tunnel-token')
  assert.equal(item.id, before.id)
  assert.equal(item.accountId, before.accountId)
  assert.equal(item.cloudflaredBin, before.cloudflaredBin)
  assert.deepEqual(item.dns, before.dns)
  assert.equal(client.calls.filter((call) => call.path === '/zones').length, 2)
  assert.equal(
    client.calls.some((call) => call.method === 'POST'),
    false
  )
  console.log('Successful token rotation preserves tunnel and websites: passed')
}

// Account-owned tokens fall back to the account verification endpoint.
{
  const routes = successRoutes()
  routes['/user/tokens/verify'] = {
    status: 401,
    data: { success: false, errors: [{ message: 'Invalid API Token' }] }
  }
  routes[`/accounts/${accountId}/tokens/verify`] = {
    data: { success: true, result: { status: 'active' } }
  }
  const identity = await validate(new MockCloudflareClient(routes))
  assert.equal(identity.tunnelId, tunnelId)
  console.log('Account token verification fallback: passed')
}

// Expired and invalid tokens fail before any stored field is committed.
for (const [label, routes] of [
  [
    'expired',
    {
      ...successRoutes(),
      '/user/tokens/verify': {
        data: { success: true, result: { status: 'expired' } }
      }
    }
  ],
  [
    'invalid',
    {
      ...successRoutes(),
      '/user/tokens/verify': {
        status: 401,
        data: { success: false, errors: [{ message: 'Invalid API Token' }] }
      },
      [`/accounts/${accountId}/tokens/verify`]: {
        status: 401,
        data: { success: false, errors: [{ message: 'Invalid API Token' }] }
      }
    }
  ]
] as const) {
  const item = storedItem()
  const before = JSON.parse(JSON.stringify(item))
  await assert.rejects(commitLikeRenderer(item, new MockCloudflareClient(routes)), (error: any) => {
    assert.equal(error.message.includes('new-api-token'), false)
    return true
  })
  assert.deepEqual(item, before)
  console.log(`${label} token leaves stored configuration untouched: passed`)
}

// A token for another account is rejected even if it can see a same-named zone.
{
  const routes = successRoutes()
  routes['/zones'] = {
    data: {
      success: true,
      result: [
        { id: 'zone-1', name: 'example.com', account: { id: 'another-account' } },
        { id: 'zone-2', name: 'example.org', account: { id: accountId } }
      ],
      result_info: { page: 1, per_page: 50, total_pages: 1, total_count: 2 }
    }
  }
  const item = storedItem()
  const before = JSON.parse(JSON.stringify(item))
  await assert.rejects(
    commitLikeRenderer(item, new MockCloudflareClient(routes)),
    /different Cloudflare account/
  )
  assert.deepEqual(item, before)
  console.log('Wrong-account token rejection: passed')
}

// Missing access to any configured zone blocks the update and names the site.
{
  const routes = successRoutes()
  routes['/zones'] = {
    data: {
      success: true,
      result: [{ id: 'zone-1', name: 'example.com', account: { id: accountId } }],
      result_info: { page: 1, per_page: 50, total_pages: 1, total_count: 1 }
    }
  }
  const item = storedItem()
  const before = JSON.parse(JSON.stringify(item))
  await assert.rejects(
    commitLikeRenderer(item, new MockCloudflareClient(routes)),
    /admin\.example\.org/
  )
  assert.deepEqual(item, before)
  console.log('Missing zone permission rejection: passed')
}

// A deleted or inaccessible tunnel is never silently replaced during rotation.
{
  const routes = successRoutes()
  routes[`/accounts/${accountId}/cfd_tunnel/${tunnelId}`] = {
    status: 404,
    data: { success: false, errors: [{ message: 'tunnel not found' }] }
  }
  const client = new MockCloudflareClient(routes)
  const item = storedItem()
  const before = JSON.parse(JSON.stringify(item))
  await assert.rejects(commitLikeRenderer(item, client), /existing Cloudflare tunnel/)
  assert.deepEqual(item, before)
  assert.equal(
    client.calls.some((call) => call.method === 'POST'),
    false
  )
  console.log('Missing tunnel rejection without replacement creation: passed')
}

// Tunnel-token read permission is required before saving.
{
  const routes = successRoutes()
  routes[`/accounts/${accountId}/cfd_tunnel/${tunnelId}/token`] = {
    status: 403,
    data: { success: false, errors: [{ message: 'permission denied' }] }
  }
  const item = storedItem()
  const before = JSON.parse(JSON.stringify(item))
  await assert.rejects(
    commitLikeRenderer(item, new MockCloudflareClient(routes)),
    /cannot read the existing tunnel token/
  )
  assert.deepEqual(item, before)
  console.log('Missing tunnel permission rejection: passed')
}

// Legacy items with a stored tunnel name but no tunnel ID resolve by name.
{
  const routes = successRoutes()
  routes[`/accounts/${accountId}/cfd_tunnel`] = {
    data: { success: true, result: [{ id: tunnelId, name: tunnelName }] }
  }
  const identity = await validate(new MockCloudflareClient(routes), { tunnelId: '' })
  assert.equal(identity.tunnelId, tunnelId)
  assert.equal(identity.tunnelName, tunnelName)
  console.log('Legacy tunnel-name identity resolution: passed')
}

// Resolving the tunnel again after rotation reuses the same ID and creates
// nothing, which is the identity path used when the tunnel next starts.
{
  const client = new MockCloudflareClient(successRoutes())
  const tunnel = await fetchExistingCloudflareTunnel(client, accountId, tunnelId, tunnelName)
  assert.equal(tunnel.id, tunnelId)
  assert.equal(
    client.calls.some((call) => call.method === 'POST'),
    false
  )
  console.log('Start-after-rotation tunnel identity reuse: passed')
}
