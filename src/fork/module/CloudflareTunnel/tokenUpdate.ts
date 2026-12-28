import type { CloudflareTunnelDnsRecord } from '@/core/CloudflareTunnel/type'

export type CloudflareApiResponse<T = any> = {
  data: {
    success?: boolean
    result?: T
    result_info?: {
      page?: number
      per_page?: number
      total_pages?: number
      total_count?: number
    }
    errors?: Array<{ code?: number; message?: string }>
  }
}

export type CloudflareApiClient = {
  get: (
    path: string,
    config?: { params?: Record<string, unknown> }
  ) => Promise<CloudflareApiResponse>
  post: (path: string, body?: Record<string, unknown>) => Promise<CloudflareApiResponse>
}

export type CloudflareZone = {
  id: string
  name: string
  account?: {
    id: string
    name?: string
  }
}

export type CloudflareTunnelIdentity = {
  tunnelId: string
  tunnelName: string
  tunnelToken: string
  expiresOn?: string
}

type TokenVerification = {
  status?: string
  expires_on?: string
  not_before?: string
}

type TunnelRecord = {
  id: string
  name?: string
  deleted_at?: string | null
}

const apiErrorMessage = (error: any, fallback: string) => {
  const errors = error?.response?.data?.errors
  if (Array.isArray(errors) && errors.length > 0) {
    const messages = errors
      .map((item) => item?.message)
      .filter((message): message is string => !!message)
    if (messages.length > 0) return messages.join('; ')
  }
  return error?.message || fallback
}

const assertSuccessful = <T>(response: CloudflareApiResponse<T>, fallback: string): T => {
  if (response.data?.success === false || response.data?.result === undefined) {
    const messages = response.data?.errors
      ?.map((item) => item.message)
      .filter((message): message is string => !!message)
    throw new Error(messages?.length ? messages.join('; ') : fallback)
  }
  return response.data.result
}

export async function fetchAllCloudflareZones(
  client: CloudflareApiClient
): Promise<CloudflareZone[]> {
  const zones: CloudflareZone[] = []
  let page = 1
  let totalPages = 1

  do {
    const response = await client.get('/zones', {
      params: { page, per_page: 50 }
    })
    const result = assertSuccessful<CloudflareZone[]>(response, 'Failed to fetch Cloudflare zones')
    zones.push(...result)
    totalPages = response.data.result_info?.total_pages ?? page
    page += 1
  } while (page <= totalPages)

  return zones
}

export async function verifyCloudflareApiToken(
  client: CloudflareApiClient,
  accountId: string
): Promise<TokenVerification> {
  const paths = ['/user/tokens/verify', `/accounts/${accountId}/tokens/verify`]
  let lastError: unknown

  for (const path of paths) {
    try {
      const response = await client.get(path)
      const result = assertSuccessful<TokenVerification>(
        response,
        'Cloudflare API token verification failed'
      )
      if (result.status && result.status !== 'active') {
        throw new Error(`Cloudflare API token is not active (status: ${result.status})`)
      }
      if (result.expires_on && new Date(result.expires_on).getTime() <= Date.now()) {
        throw new Error(`Cloudflare API token expired on ${result.expires_on}`)
      }
      if (result.not_before && new Date(result.not_before).getTime() > Date.now()) {
        throw new Error(`Cloudflare API token is not valid before ${result.not_before}`)
      }
      return result
    } catch (error: any) {
      // A status returned by a successful verification is a definitive result,
      // not a sign that the other token type should be tried.
      if (
        error?.message?.startsWith('Cloudflare API token is not active') ||
        error?.message?.startsWith('Cloudflare API token expired') ||
        error?.message?.startsWith('Cloudflare API token is not valid before')
      ) {
        throw error
      }
      lastError = error
    }
  }

  throw new Error(
    `Cloudflare API token verification failed: ${apiErrorMessage(lastError, 'invalid token')}`
  )
}

export async function fetchExistingCloudflareTunnel(
  client: CloudflareApiClient,
  accountId: string,
  tunnelId: string,
  tunnelName: string
): Promise<TunnelRecord> {
  if (tunnelId) {
    let tunnel: TunnelRecord
    try {
      const response = await client.get(`/accounts/${accountId}/cfd_tunnel/${tunnelId}`)
      tunnel = assertSuccessful<TunnelRecord>(
        response,
        'The existing Cloudflare tunnel could not be found'
      )
    } catch (error: any) {
      throw new Error(
        `The existing Cloudflare tunnel could not be accessed with the new API token: ${apiErrorMessage(error, 'tunnel not found')}`
      )
    }
    if (tunnel.id !== tunnelId || tunnel.deleted_at) {
      throw new Error('The existing Cloudflare tunnel could not be found')
    }
    return tunnel
  }

  if (!tunnelName) {
    throw new Error('The existing Cloudflare tunnel identity is missing')
  }

  let tunnels: TunnelRecord[]
  try {
    const response = await client.get(`/accounts/${accountId}/cfd_tunnel`, {
      params: { name: tunnelName, is_deleted: false }
    })
    tunnels = assertSuccessful<TunnelRecord[]>(
      response,
      'The existing Cloudflare tunnel could not be found'
    )
  } catch (error: any) {
    throw new Error(
      `The existing Cloudflare tunnel could not be accessed with the new API token: ${apiErrorMessage(error, 'tunnel not found')}`
    )
  }

  const tunnel = tunnels.find((item) => item.name === tunnelName && !item.deleted_at)
  if (!tunnel) {
    throw new Error(`The existing Cloudflare tunnel "${tunnelName}" could not be found`)
  }
  return tunnel
}

export async function fetchCloudflareTunnelToken(
  client: CloudflareApiClient,
  accountId: string,
  tunnelId: string
): Promise<string> {
  try {
    const response = await client.get(`/accounts/${accountId}/cfd_tunnel/${tunnelId}/token`)
    const token = assertSuccessful<string>(
      response,
      'The new API token cannot read the existing tunnel token'
    )
    if (!token) {
      throw new Error('The new API token cannot read the existing tunnel token')
    }
    return token
  } catch (error: any) {
    if (error?.message === 'The new API token cannot read the existing tunnel token') {
      throw error
    }
    throw new Error(
      `The new API token cannot read the existing tunnel token: ${apiErrorMessage(error, 'permission denied')}`
    )
  }
}

export async function validateCloudflareTokenUpdate(options: {
  client: CloudflareApiClient
  accountId: string
  tunnelId: string
  tunnelName: string
  dns: CloudflareTunnelDnsRecord[]
}): Promise<CloudflareTunnelIdentity> {
  const verification = await verifyCloudflareApiToken(options.client, options.accountId)
  const zones = await fetchAllCloudflareZones(options.client)
  const zonesById = new Map(zones.map((zone) => [zone.id, zone]))

  for (const record of options.dns) {
    const zone = zonesById.get(record.zoneId)
    if (!zone) {
      throw new Error(
        `The new API token cannot access zone "${record.zoneName}" used by "${record.subdomain}.${record.zoneName}"`
      )
    }
    if (zone.account?.id && zone.account.id !== options.accountId) {
      throw new Error(
        `Zone "${record.zoneName}" belongs to a different Cloudflare account than the existing tunnel`
      )
    }
  }

  const tunnel = await fetchExistingCloudflareTunnel(
    options.client,
    options.accountId,
    options.tunnelId,
    options.tunnelName
  )
  const tunnelToken = await fetchCloudflareTunnelToken(options.client, options.accountId, tunnel.id)

  return {
    tunnelId: tunnel.id,
    tunnelName: tunnel.name || options.tunnelName,
    tunnelToken,
    expiresOn: verification.expires_on
  }
}
