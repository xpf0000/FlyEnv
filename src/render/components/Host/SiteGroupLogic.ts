export interface SiteGroup {
  id: string
  name: string
  color: string
  siteIds: number[]
  collapsed: boolean
  createdAt: number
  updatedAt: number
}

export interface SiteGroupState {
  version: 1
  groups: SiteGroup[]
}

export interface SiteGroupHost {
  id: number
  name: string
  mark?: string
  [key: string]: unknown
}

export type SiteGroupRow<T extends SiteGroupHost = SiteGroupHost> =
  | {
      rowType: 'group'
      id: string
      groupId: string
      name: string
      color: string
      siteCount: number
      collapsed: boolean
      children: Array<SiteGroupSiteRow<T>>
    }
  | SiteGroupSiteRow<T>

export interface SiteGroupSiteRow<T extends SiteGroupHost = SiteGroupHost> {
  rowType: 'site'
  id: number
  groupId?: string
  children?: Array<SiteGroupSiteRow<T>>
  host: T
  [key: string]: unknown
}

export const SITE_GROUP_DEFAULT_COLOR = '#0f766e'
export const SITE_GROUP_COLORS = [
  '#0f766e',
  '#2563eb',
  '#7c3aed',
  '#db2777',
  '#ea580c',
  '#ca8a04',
  '#0891b2',
  '#64748b'
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const normalizeColor = (value: unknown): string => {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim())) {
    return value.trim().toLowerCase()
  }
  return SITE_GROUP_DEFAULT_COLOR
}

const normalizeSiteIds = (value: unknown): number[] => {
  if (!Array.isArray(value)) return []
  const ids: number[] = []
  for (const item of value) {
    const id = typeof item === 'number' ? item : Number(item)
    if (Number.isFinite(id) && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * Normalizes persisted data and enforces the product rule that a site belongs
 * to at most one group. When stored data contains duplicates, the first group
 * wins so loading never duplicates a site in the table.
 */
export const normalizeSiteGroups = (value: unknown): SiteGroup[] => {
  const rawGroups = isRecord(value) && Array.isArray(value.groups) ? value.groups : value
  if (!Array.isArray(rawGroups)) return []

  const groups: SiteGroup[] = []
  const seenGroupIds = new Set<string>()
  const assignedSiteIds = new Set<number>()

  for (const raw of rawGroups) {
    if (!isRecord(raw)) continue
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!id || !name || seenGroupIds.has(id)) continue
    seenGroupIds.add(id)

    const siteIds = normalizeSiteIds(raw.siteIds).filter((siteId) => {
      if (assignedSiteIds.has(siteId)) return false
      assignedSiteIds.add(siteId)
      return true
    })
    const now = Date.now()
    groups.push({
      id,
      name,
      color: normalizeColor(raw.color),
      siteIds,
      collapsed: raw.collapsed === true,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now
    })
  }
  return groups
}

export const createSiteGroup = (input: {
  id: string
  name: string
  color?: string
  siteIds?: number[]
  now?: number
}): SiteGroup => {
  const now = input.now ?? Date.now()
  return {
    id: input.id,
    name: input.name.trim(),
    color: normalizeColor(input.color),
    siteIds: normalizeSiteIds(input.siteIds),
    collapsed: false,
    createdAt: now,
    updatedAt: now
  }
}

/**
 * Creates or updates a group. Selected sites are moved out of any other group,
 * which keeps membership unambiguous and prevents duplicate table rows.
 */
export const upsertSiteGroup = (groups: SiteGroup[], next: SiteGroup): SiteGroup[] => {
  const selected = new Set(next.siteIds)
  const withoutSelected = groups
    .filter((group) => group.id !== next.id)
    .map((group) => ({
      ...group,
      siteIds: group.siteIds.filter((siteId) => !selected.has(siteId))
    }))
  const existingIndex = groups.findIndex((group) => group.id === next.id)
  if (existingIndex < 0) return [...withoutSelected, next]

  const result = [...withoutSelected]
  result.splice(Math.min(existingIndex, result.length), 0, next)
  return result
}

export const removeSiteGroup = (groups: SiteGroup[], groupId: string): SiteGroup[] =>
  groups.filter((group) => group.id !== groupId)

export const removeSiteFromGroups = (groups: SiteGroup[], siteId: number): SiteGroup[] =>
  groups.map((group) => ({
    ...group,
    siteIds: group.siteIds.filter((id) => id !== siteId)
  }))

export const setSiteGroupCollapsed = (
  groups: SiteGroup[],
  groupId: string,
  collapsed: boolean
): SiteGroup[] =>
  groups.map((group) =>
    group.id === groupId ? { ...group, collapsed, updatedAt: Date.now() } : group
  )

export const pruneMissingSiteIds = (
  groups: SiteGroup[],
  existingSiteIds: Iterable<number>
): { groups: SiteGroup[]; changed: boolean } => {
  const existing = new Set(existingSiteIds)
  let changed = false
  const next = groups.map((group) => {
    const siteIds = group.siteIds.filter((siteId) => existing.has(siteId))
    if (siteIds.length !== group.siteIds.length) changed = true
    return siteIds.length === group.siteIds.length ? group : { ...group, siteIds }
  })
  return { groups: next, changed }
}

export const findSiteGroup = (groups: SiteGroup[], siteId: number): SiteGroup | undefined =>
  groups.find((group) => group.siteIds.includes(siteId))

const parentHostId = <T extends SiteGroupHost>(host: T, hosts: T[]): number | undefined => {
  const parts = host.name?.trim().split('.').filter(Boolean) ?? []
  let best: T | undefined
  for (let index = 1; index < parts.length; index += 1) {
    const suffix = parts.slice(index).join('.')
    const candidate = hosts.find((item) => item.id !== host.id && item.name?.trim() === suffix)
    if (candidate && (!best || candidate.name.length > best.name.length)) {
      best = candidate
    }
  }
  return best?.id
}

const hostMatchesSearch = (host: SiteGroupHost, search: string): boolean => {
  if (!search) return true
  const value = search.toLocaleLowerCase()
  return (
    host.name?.toLocaleLowerCase().includes(value) ||
    `${host.mark ?? ''}`.toLocaleLowerCase().includes(value)
  )
}

/**
 * Builds Element Plus tree rows. Existing subdomain nesting is preserved:
 * ungrouped descendants stay under their site, while an explicitly grouped
 * descendant is shown once under its group instead of under its parent site.
 * During search, matching grouped sites are returned with their group row so
 * the caller can force that group open even when it is normally collapsed.
 */
export const buildSiteGroupRows = <T extends SiteGroupHost>(
  hosts: T[],
  groups: SiteGroup[],
  search = ''
): Array<SiteGroupRow<T>> => {
  const query = search.trim()
  const normalizedGroups = normalizeSiteGroups(groups)
  const hostById = new Map(hosts.map((host) => [host.id, host]))
  const groupBySiteId = new Map<number, SiteGroup>()
  normalizedGroups.forEach((group) => {
    group.siteIds.forEach((siteId) => groupBySiteId.set(siteId, group))
  })

  const matchingGroupIds = new Set<string>()
  if (query) {
    normalizedGroups.forEach((group) => {
      if (group.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) {
        matchingGroupIds.add(group.id)
      }
    })
  }

  const visibleHosts = query
    ? hosts.filter((host) => {
        const group = groupBySiteId.get(host.id)
        return hostMatchesSearch(host, query) || (group && matchingGroupIds.has(group.id))
      })
    : hosts
  const visibleIds = new Set(visibleHosts.map((host) => host.id))
  const parentById = new Map<number, number | undefined>()
  visibleHosts.forEach((host) => parentById.set(host.id, parentHostId(host, visibleHosts)))

  const childrenByParent = new Map<number, T[]>()
  visibleHosts.forEach((host) => {
    const parentId = parentById.get(host.id)
    if (parentId === undefined) return
    const children = childrenByParent.get(parentId) ?? []
    children.push(host)
    childrenByParent.set(parentId, children)
  })

  const buildSiteRow = (host: T, ancestry = new Set<number>()): SiteGroupSiteRow<T> => {
    const nextAncestry = new Set(ancestry)
    nextAncestry.add(host.id)
    const hostGroupId = groupBySiteId.get(host.id)?.id
    const children = (childrenByParent.get(host.id) ?? [])
      .filter((child) => {
        const childGroupId = groupBySiteId.get(child.id)?.id
        return (!childGroupId || childGroupId === hostGroupId) && !nextAncestry.has(child.id)
      })
      .map((child) => buildSiteRow(child, nextAncestry))
    return {
      ...host,
      rowType: 'site',
      id: host.id,
      groupId: groupBySiteId.get(host.id)?.id,
      host,
      children: children.length ? children : undefined
    }
  }

  const rows: Array<SiteGroupRow<T>> = []
  normalizedGroups.forEach((group) => {
    const members = group.siteIds
      .map((siteId) => hostById.get(siteId))
      .filter((host): host is T => !!host && visibleIds.has(host.id))
      .filter((host) => {
        const parentId = parentById.get(host.id)
        return parentId === undefined || groupBySiteId.get(parentId)?.id !== group.id
      })
    if (query && members.length === 0) return
    rows.push({
      rowType: 'group',
      id: `site-group:${group.id}`,
      groupId: group.id,
      name: group.name,
      color: group.color,
      siteCount: group.siteIds.filter((siteId) => hostById.has(siteId)).length,
      collapsed: group.collapsed,
      children: members.map((host) => buildSiteRow(host))
    })
  })

  visibleHosts.forEach((host) => {
    if (groupBySiteId.has(host.id)) return
    const parentId = parentById.get(host.id)
    // A site with an ungrouped parent is nested under that parent. If its
    // parent is grouped, it remains nested under the grouped parent too.
    if (parentId !== undefined && visibleIds.has(parentId)) return
    rows.push(buildSiteRow(host))
  })

  return rows
}

export const collectExpandableRowKeys = <T extends SiteGroupHost>(
  rows: Array<SiteGroupRow<T>>
): Array<string | number> => {
  const keys: Array<string | number> = []
  const visit = (row: SiteGroupRow<T>) => {
    if (row.children?.length) {
      keys.push(row.id)
      row.children.forEach(visit)
    }
  }
  rows.forEach(visit)
  return keys
}
