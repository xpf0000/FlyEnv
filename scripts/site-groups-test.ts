import assert from 'node:assert/strict'
import {
  buildSiteGroupRows,
  collectExpandableRowKeys,
  createSiteGroup,
  normalizeSiteGroups,
  pruneMissingSiteIds,
  removeSiteFromGroups,
  removeSiteGroup,
  setSiteGroupCollapsed,
  upsertSiteGroup,
  type SiteGroupHost,
  type SiteGroupRow
} from '../src/render/components/Host/SiteGroupLogic'

const hosts: SiteGroupHost[] = [
  { id: 1, name: 'clienta.test', mark: 'Client A main' },
  { id: 2, name: 'shop.clienta.test', mark: 'Store' },
  { id: 3, name: 'admin.clienta.test', mark: 'Dashboard' },
  { id: 4, name: 'clientb.test', mark: 'Client B' },
  { id: 5, name: 'personal.test', mark: 'Personal' }
]

const flattenSiteIds = (rows: Array<SiteGroupRow>): number[] => {
  const ids: number[] = []
  const visit = (row: SiteGroupRow) => {
    if (row.rowType === 'site') ids.push(row.id)
    row.children?.forEach(visit)
  }
  rows.forEach(visit)
  return ids
}

// Creation, membership, rename, color, and one-group-per-site moves.
let groups = [
  createSiteGroup({
    id: 'client-a',
    name: 'Client A',
    color: '#0F766E',
    siteIds: [1, 2, 3],
    now: 100
  })
]
assert.equal(groups[0].color, '#0f766e')
groups = upsertSiteGroup(
  groups,
  createSiteGroup({
    id: 'client-b',
    name: 'Client B',
    color: '#ea580c',
    siteIds: [3, 4],
    now: 200
  })
)
assert.deepEqual(groups[0].siteIds, [1, 2], 'moving a site removes it from its old group')
assert.deepEqual(groups[1].siteIds, [3, 4])

groups = upsertSiteGroup(groups, {
  ...groups[0],
  name: 'Client A renamed',
  color: '#2563eb',
  siteIds: [1, 2],
  updatedAt: 300
})
assert.equal(groups[0].name, 'Client A renamed')
assert.equal(groups[0].color, '#2563eb')

// Collapse state is part of persisted group data.
groups = setSiteGroupCollapsed(groups, 'client-a', true)
assert.equal(groups[0].collapsed, true)
assert.deepEqual(normalizeSiteGroups({ version: 1, groups }), groups)

// Group rows contain grouped sites once and preserve subdomain nesting.
let rows = buildSiteGroupRows(hosts, groups)
assert.deepEqual(
  rows.map((row) => row.id),
  ['site-group:client-a', 'site-group:client-b', 5]
)
assert.deepEqual(flattenSiteIds(rows).sort(), [1, 2, 3, 4, 5])
const clientARow = rows[0]
assert.equal(clientARow.rowType, 'group')
if (clientARow.rowType === 'group') {
  assert.equal(clientARow.siteCount, 2)
  assert.equal(clientARow.children[0].id, 1)
  assert.deepEqual(
    clientARow.children[0].children?.map((row) => row.id),
    [2],
    'ungrouped subdomains remain nested under their grouped parent site'
  )
}
assert.ok(collectExpandableRowKeys(rows).includes('site-group:client-a'))

// Search finds a site in a collapsed group and returns its group row.
rows = buildSiteGroupRows(hosts, groups, 'shop')
assert.equal(rows.length, 1)
assert.equal(rows[0].rowType, 'group')
assert.deepEqual(flattenSiteIds(rows), [2])

// Searching by group name shows the whole group.
rows = buildSiteGroupRows(hosts, groups, 'renamed')
assert.deepEqual(flattenSiteIds(rows).sort(), [1, 2])

// Removing membership or deleting a group never removes site records.
groups = removeSiteFromGroups(groups, 2)
assert.deepEqual(groups[0].siteIds, [1])
rows = buildSiteGroupRows(hosts, groups)
assert.ok(flattenSiteIds(rows).includes(2))

groups = removeSiteGroup(groups, 'client-a')
rows = buildSiteGroupRows(hosts, groups)
assert.deepEqual(flattenSiteIds(rows).sort(), [1, 2, 3, 4, 5])

// Missing/deleted site IDs are pruned safely.
const stale = [createSiteGroup({ id: 'stale', name: 'Stale', siteIds: [1, 999], now: 400 })]
const pruned = pruneMissingSiteIds(
  stale,
  hosts.map((host) => host.id)
)
assert.equal(pruned.changed, true)
assert.deepEqual(pruned.groups[0].siteIds, [1])

// Invalid persisted data is normalized without duplicating membership.
const normalized = normalizeSiteGroups({
  version: 1,
  groups: [
    { id: 'one', name: 'One', color: 'invalid', siteIds: [1, 1, 2] },
    { id: 'two', name: 'Two', color: '#123456', siteIds: [2, 3] },
    { id: '', name: 'Broken', siteIds: [4] }
  ]
})
assert.deepEqual(
  normalized.map((group) => group.siteIds),
  [[1, 2], [3]]
)
assert.equal(normalized[0].color, '#0f766e')

console.log('Site group tests passed')
