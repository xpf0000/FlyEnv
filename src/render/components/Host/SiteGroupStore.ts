import { reactiveBind, uuid } from '@/util/Index'
import { StorageGetAsync, StorageSetAsync } from '@/util/Storage'
import {
  createSiteGroup,
  normalizeSiteGroups,
  pruneMissingSiteIds,
  removeSiteFromGroups,
  removeSiteGroup,
  setSiteGroupCollapsed,
  upsertSiteGroup,
  type SiteGroup,
  type SiteGroupState
} from './SiteGroupLogic'

const STORAGE_KEY = 'flyenv-site-groups-v1'

class SiteGroupStore {
  groups: SiteGroup[] = []
  loaded = false
  loading = false
  private loadPromise: Promise<void> | undefined

  async load(): Promise<void> {
    if (this.loaded) return
    if (this.loadPromise) return this.loadPromise
    this.loading = true
    this.loadPromise = (async () => {
      try {
        const saved = await StorageGetAsync<SiteGroupState>(STORAGE_KEY)
        this.groups = normalizeSiteGroups(saved)
      } catch {
        this.groups = []
      } finally {
        this.loaded = true
        this.loading = false
      }
    })()
    return this.loadPromise
  }

  async save(): Promise<void> {
    const state: SiteGroupState = {
      version: 1,
      groups: normalizeSiteGroups(this.groups)
    }
    this.groups = state.groups
    await StorageSetAsync(STORAGE_KEY, state)
  }

  async create(input: { name: string; color: string; siteIds: number[] }): Promise<SiteGroup> {
    await this.load()
    const group = createSiteGroup({ id: uuid(), ...input })
    this.groups = upsertSiteGroup(this.groups, group)
    await this.save()
    return group
  }

  async update(
    groupId: string,
    input: { name: string; color: string; siteIds: number[] }
  ): Promise<SiteGroup | undefined> {
    await this.load()
    const existing = this.groups.find((group) => group.id === groupId)
    if (!existing) return undefined
    const next: SiteGroup = {
      ...existing,
      name: input.name.trim(),
      color: input.color,
      siteIds: [...new Set(input.siteIds)],
      updatedAt: Date.now()
    }
    this.groups = upsertSiteGroup(this.groups, next)
    await this.save()
    return next
  }

  async remove(groupId: string): Promise<void> {
    await this.load()
    this.groups = removeSiteGroup(this.groups, groupId)
    await this.save()
  }

  async addSiteToGroup(groupId: string, siteId: number): Promise<void> {
    await this.load()
    const group = this.groups.find((item) => item.id === groupId)
    if (!group) return
    this.groups = upsertSiteGroup(this.groups, {
      ...group,
      siteIds: [...new Set([...group.siteIds, siteId])],
      collapsed: false,
      updatedAt: Date.now()
    })
    await this.save()
  }

  async removeSite(siteId: number): Promise<void> {
    await this.load()
    this.groups = removeSiteFromGroups(this.groups, siteId)
    await this.save()
  }

  async setCollapsed(groupId: string, collapsed: boolean): Promise<void> {
    await this.load()
    this.groups = setSiteGroupCollapsed(this.groups, groupId, collapsed)
    await this.save()
  }

  async pruneMissing(existingSiteIds: Iterable<number>): Promise<void> {
    await this.load()
    const result = pruneMissingSiteIds(this.groups, existingSiteIds)
    if (!result.changed) return
    this.groups = result.groups
    await this.save()
  }
}

export const SiteGroups = reactiveBind(new SiteGroupStore())
