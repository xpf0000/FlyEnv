<template>
  <div ref="hostList" class="host-list">
    <el-card :header="null">
      <el-table
        v-loading="loading"
        :data="hosts"
        row-key="id"
        :expand-row-keys="displayExpandedKeys"
        :span-method="spanMethod"
        :row-class-name="tableRowClassName"
        :row-style="tableRowStyle"
        @expand-change="onExpandChange"
      >
        <el-table-column :label="I18nT('common.label.site')">
          <template #header>
            <div class="w-full name-cell">
              <span style="display: inline-flex; align-items: center; padding: 2px 0">{{
                I18nT('common.label.site')
              }}</span>
              <el-input
                v-model.trim="search"
                :placeholder="I18nT('common.action.search')"
                clearable
              ></el-input>
            </div>
          </template>
          <template #default="scope">
            <div v-if="scope.row.rowType === 'group'" class="site-group-row-label">
              <span
                class="site-group-color-dot"
                :style="{ backgroundColor: scope.row.color }"
              ></span>
              <span class="site-group-name">{{ scope.row.name }}</span>
              <span class="site-group-count">
                {{ I18nT('host.siteGroups.siteCount', { count: scope.row.siteCount }) }}
              </span>
              <span class="flex-1"></span>
              <el-button link @click.stop="openGroupEditor(scope.row.groupId)">
                {{ I18nT('host.siteGroups.rename') }}
              </el-button>
              <button
                type="button"
                class="site-group-color-button"
                :style="{ backgroundColor: scope.row.color }"
                :aria-label="I18nT('host.siteGroups.color')"
                @click.stop="openGroupEditor(scope.row.groupId)"
              ></button>
            </div>
            <div
              v-else
              class="host-list-table-cell-id"
              style="display: none"
              :data-host-id="scope.row.id"
            ></div>
            <template
              v-if="
                scope.row.rowType === 'site' &&
                !scope?.row?.deling &&
                quickEdit?.id &&
                scope.row.id === quickEdit?.id
              "
            >
              <el-input
                v-model.trim="quickEdit.name"
                :class="{ error: quickEditNameError }"
                @change="docClick(undefined)"
              ></el-input>
            </template>
            <template v-else-if="scope.row.rowType === 'site'">
              <QrcodePopper :url="siteName(scope.row)">
                <div class="link" @click.stop="openSite(scope.row)">
                  <yb-icon
                    :class="{ active: linkEnable }"
                    :svg="import('@/svg/link.svg?raw')"
                    width="18"
                    height="18"
                  />
                  <span>
                    {{ siteName(scope.row) }}
                  </span>
                </div>
              </QrcodePopper>
            </template>
          </template>
        </el-table-column>
        <el-table-column align="center" width="120px" :label="I18nT('host.phpVersion')">
          <template #header>
            <span class="truncate">{{ I18nT('host.phpVersion') }}</span>
          </template>
          <template #default="scope">
            <template v-if="!scope?.row?.deling && quickEdit?.id && scope.row.id === quickEdit?.id">
              <el-select
                v-model="quickEdit.phpVersion"
                class="w-full"
                :placeholder="I18nT('base.selectPhpVersion')"
              >
                <el-option :value="undefined" :label="I18nT('host.staticSite')"></el-option>
                <template v-for="(v, _i) in phpVersions" :key="_i">
                  <el-option :value="v.num" :label="v.version">
                    <template #default>
                      <template v-if="v.run">
                        <span class="text-green-500">{{ v.version }}</span>
                      </template>
                      <template v-else>
                        <span>{{ v.version }}</span>
                      </template>
                    </template>
                  </el-option>
                </template>
              </el-select>
            </template>
            <template v-else>
              <span
                :class="{
                  'text-green-500': !!phpRunVersions?.[versionText(scope.row.phpVersion) ?? '']
                }"
              >
                {{ versionText(scope.row.phpVersion) }}
              </span>
            </template>
          </template>
        </el-table-column>
        <el-table-column :label="I18nT('common.label.comment')">
          <template #default="scope">
            <template v-if="!scope?.row?.deling && quickEdit?.id && scope.row.id === quickEdit?.id">
              <el-input v-model="quickEdit.mark" @change="docClick(undefined)"></el-input>
            </template>
            <template v-else>
              <template v-if="!scope.row.mark">
                <span class="truncate row-hover-show text-yellow-500">
                  {{ I18nT('host.dbclickRowToEdit') }}
                </span>
              </template>
              <template v-else>
                <el-popover width="auto" :show-after="800" placement="top">
                  <template #default>
                    <span>{{ scope.row.mark }}</span>
                  </template>
                  <template #reference>
                    <span class="truncate">
                      {{ scope.row.mark }}
                    </span>
                  </template>
                </el-popover>
              </template>
            </template>
          </template>
        </el-table-column>
        <el-table-column align="center" :label="I18nT('common.label.action')" width="100px">
          <template #default="scope">
            <template v-if="scope.row.rowType === 'group'">
              <el-popover
                effect="dark"
                popper-class="host-list-poper"
                placement="left-start"
                width="auto"
                :show-arrow="false"
              >
                <ul v-poper-fix class="host-list-menu">
                  <li @click.stop="openGroupEditor(scope.row.groupId)">
                    <yb-icon :svg="import('@/svg/edit.svg?raw')" width="13" height="13" />
                    <span class="ml-3">{{ I18nT('host.siteGroups.editSites') }}</span>
                  </li>
                  <li @click.stop="openGroupEditor(scope.row.groupId)">
                    <yb-icon :svg="import('@/svg/edit.svg?raw')" width="13" height="13" />
                    <span class="ml-3">{{ I18nT('host.siteGroups.rename') }}</span>
                  </li>
                  <li @click.stop="deleteGroup(scope.row)">
                    <yb-icon :svg="import('@/svg/trash.svg?raw')" width="13" height="13" />
                    <span class="ml-3">{{ I18nT('host.siteGroups.delete') }}</span>
                  </li>
                </ul>
                <template #reference>
                  <div class="right">
                    <yb-icon :svg="import('@/svg/more1.svg?raw')" width="22" height="22" />
                  </div>
                </template>
              </el-popover>
            </template>
            <template v-else-if="scope?.row?.deling || scope.row.id !== quickEdit?.id">
              <template v-if="!scope?.row?.deling">
                <el-popover
                  effect="dark"
                  popper-class="host-list-poper"
                  placement="left-start"
                  width="auto"
                  :show-arrow="false"
                >
                  <ul v-poper-fix class="host-list-menu">
                    <li @click.stop="action(scope.row, scope.$index, 'open')">
                      <yb-icon :svg="import('@/svg/folder.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('base.open') }}</span>
                    </li>
                    <li @click.stop="action(scope.row, scope.$index, 'edit')">
                      <yb-icon :svg="import('@/svg/edit.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('common.action.edit') }}</span>
                    </li>
                    <li @click.stop="action(scope.row, scope.$index, 'park')">
                      <yb-icon :svg="import('@/svg/shengcheng.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('host.park') }}</span>
                    </li>
                    <li @click.stop="action(scope.row, scope.$index, 'link')">
                      <yb-icon :svg="import('@/svg/link.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('base.links') }}</span>
                    </li>
                    <li
                      v-if="nginxEnable"
                      @click.stop="showConfig({ flag: 'nginx', item: scope.row })"
                    >
                      <yb-icon :svg="import('@/svg/config.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('base.configFile') }} - Nginx</span>
                    </li>
                    <li
                      v-if="caddyEnable"
                      @click.stop="showConfig({ flag: 'caddy', item: scope.row })"
                    >
                      <yb-icon :svg="import('@/svg/config.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('base.configFile') }} - Caddy</span>
                    </li>
                    <li
                      v-if="apacheEnable"
                      @click.stop="showConfig({ flag: 'apache', item: scope.row })"
                    >
                      <yb-icon :svg="import('@/svg/config.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('base.configFile') }} - Apache</span>
                    </li>
                    <li
                      v-if="frankenphpEnable"
                      @click.stop="showConfig({ flag: 'frankenphp', item: scope.row })"
                    >
                      <yb-icon :svg="import('@/svg/config.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('base.configFile') }} - FrankenPHP</span>
                    </li>
                    <li @click.stop="action(scope.row, scope.$index, 'log')">
                      <yb-icon :svg="import('@/svg/log.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('base.log') }}</span>
                    </li>
                    <li @click.stop="showSort($event, scope.row.id)">
                      <yb-icon :svg="import('@/svg/sort.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('host.sort') }}</span>
                    </li>
                    <li @click.stop="action(scope.row, scope.$index, 'cron')">
                      <yb-icon :svg="import('@/svg/log.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('cron.title') }}</span>
                    </li>
                    <li v-if="scope.row.groupId" @click.stop="removeSiteFromGroup(scope.row.id)">
                      <yb-icon :svg="import('@/svg/trash.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('host.siteGroups.removeFromGroup') }}</span>
                    </li>
                    <template v-else>
                      <li
                        v-for="group in SiteGroups.groups"
                        :key="group.id"
                        @click.stop="addSiteToGroup(group.id, scope.row.id)"
                      >
                        <span
                          class="site-group-menu-dot"
                          :style="{ backgroundColor: group.color }"
                        ></span>
                        <span class="ml-3">
                          {{ I18nT('host.siteGroups.addToGroup') }}: {{ group.name }}
                        </span>
                      </li>
                      <li @click.stop="openGroupEditor(undefined, [scope.row.id])">
                        <yb-icon :svg="import('@/svg/edit.svg?raw')" width="13" height="13" />
                        <span class="ml-3">{{ I18nT('host.siteGroups.create') }}</span>
                      </li>
                    </template>
                    <li @click.stop="action(scope.row, scope.$index, 'del')">
                      <yb-icon :svg="import('@/svg/trash.svg?raw')" width="13" height="13" />
                      <span class="ml-3">{{ I18nT('common.action.delete') }}</span>
                    </li>
                  </ul>

                  <template #reference>
                    <div class="right">
                      <yb-icon :svg="import('@/svg/more1.svg?raw')" width="22" height="22" />
                    </div>
                  </template>
                </el-popover>
              </template>
              <template v-else>
                <el-button :loading="true" link></el-button>
              </template>
            </template>
            <template v-else>
              <div class="right" style="opacity: 0; padding: 19px">
                <yb-icon :svg="import('@/svg/more1.svg?raw')" width="22" height="22" />
              </div>
            </template>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
    <SiteGroupEditor
      v-model="siteGroupEditorShow"
      :group-id="siteGroupEditorId"
      :preselected-site-ids="siteGroupPreselectedIds"
    />
  </div>
</template>

<script lang="ts" setup>
  import { ref, computed, onMounted, nextTick, onBeforeUnmount, watch, type Ref } from 'vue'
  import { handleHost } from '@/util/Host'
  import { AppStore } from '@/store/app'
  import { BrewStore } from '@/store/brew'
  import QrcodePopper from './Qrcode/Index.vue'
  import Base from '@/core/Base'
  import { I18nT } from '@lang/index'
  import { AsyncComponentShow } from '@/util/AsyncComponent'
  import type { AppHost } from '@shared/app'
  import { isEqual } from 'lodash-es'
  import { HostStore } from '@/components/Host/store'
  import { shell } from '@/util/NodeFn'
  import Router from '@/router/index'
  import SiteGroupEditor from './SiteGroupEditor.vue'
  import { buildSiteGroupRows, collectExpandableRowKeys, type SiteGroupRow } from './SiteGroupLogic'
  import { SiteGroups } from './SiteGroupStore'

  const hostList = ref()
  const loading = ref(false)
  const appStore = AppStore()
  const brewStore = BrewStore()
  const task_index = ref(0)
  const search = ref('')
  const siteGroupEditorShow = ref(false)
  const siteGroupEditorId = ref<string | undefined>(undefined)
  const siteGroupPreselectedIds = ref<number[]>([])
  const expandedKeys = ref<Array<string | number>>([])
  const knownExpandableKeys = new Set<string | number>()

  const apacheEnable = computed(() => {
    return (
      appStore.config.setup.common.showItem?.apache !== false &&
      brewStore.module('apache').installed.length > 0
    )
  })

  const nginxEnable = computed(() => {
    return (
      appStore.config.setup.common.showItem?.nginx !== false &&
      brewStore.module('nginx').installed.length > 0
    )
  })

  const caddyEnable = computed(() => {
    return (
      appStore.config.setup.common.showItem?.caddy !== false &&
      brewStore.module('caddy').installed.length > 0
    )
  })

  const frankenphpEnable = computed(() => {
    return (
      appStore.config.setup.common.showItem?.frankenphp !== false &&
      brewStore.module('frankenphp').installed.length > 0
    )
  })

  const php = computed(() => {
    return brewStore.module('php')
  })
  const phpRunVersions = computed(() => {
    const versions: Record<string, boolean> = {}
    php?.value?.installed?.forEach((p) => {
      const k = p.version.split('.').slice(0, 2).join('.')
      if (!versions?.[k]) {
        versions[k] = p.run
      }
    })
    return versions
  })
  const phpVersions = computed(() => {
    const set: Set<number> = new Set()
    const arr =
      php?.value?.installed?.filter((p) => {
        if (p.version && p.num) {
          if (!set.has(p.num)) {
            set.add(p.num)
            return true
          }
          return false
        }
        return false
      }) ?? []
    return arr.map((p) => {
      const version = p.version.split('.').slice(0, 2).join('.')
      return {
        ...p,
        version,
        run: phpRunVersions.value?.[version] ?? false
      }
    })
  })

  const hosts = computed<Array<SiteGroupRow<any>>>(() => {
    if (appStore.hosts.length === 0 || HostStore.index === 0) {
      return []
    }
    const list: Array<any> = JSON.parse(JSON.stringify(HostStore.tabList('php')))
    return buildSiteGroupRows(list, SiteGroups.groups, search.value)
  })

  const displayExpandedKeys = computed(() => {
    if (!search.value.trim()) return expandedKeys.value
    const groupKeys = hosts.value.filter((row) => row.rowType === 'group').map((row) => row.id)
    return [...new Set([...expandedKeys.value, ...groupKeys])]
  })

  watch(
    hosts,
    (rows) => {
      const keys = collectExpandableRowKeys(rows)
      const next = [...expandedKeys.value]
      keys.forEach((key) => {
        if (knownExpandableKeys.has(key)) return
        knownExpandableKeys.add(key)
        const row = rows.find((item) => item.id === key)
        if (row?.rowType === 'group' && row.collapsed) return
        if (!next.includes(key)) next.push(key)
      })
      expandedKeys.value = next
    },
    { immediate: true }
  )

  const onExpandChange = (row: SiteGroupRow<any>, expandedRows: Array<SiteGroupRow<any>>) => {
    expandedKeys.value = expandedRows.map((item) => item.id)
    if (row.rowType === 'group' && !search.value.trim()) {
      const expanded = expandedRows.some((item) => item.id === row.id)
      SiteGroups.setCollapsed(row.groupId, !expanded).then()
    }
  }

  const spanMethod = ({ row, columnIndex }: { row: SiteGroupRow<any>; columnIndex: number }) => {
    if (row.rowType !== 'group') return [1, 1]
    if (columnIndex === 0) return [1, 3]
    if (columnIndex === 1 || columnIndex === 2) return [0, 0]
    return [1, 1]
  }

  const openGroupEditor = (groupId?: string, preselectedSiteIds: number[] = []) => {
    siteGroupEditorId.value = groupId
    siteGroupPreselectedIds.value = preselectedSiteIds
    siteGroupEditorShow.value = true
  }

  const deleteGroup = (row: SiteGroupRow<any>) => {
    if (row.rowType !== 'group') return
    Base._Confirm(I18nT('host.siteGroups.deleteConfirm', { name: row.name }), undefined, {
      customClass: 'confirm-del',
      type: 'warning'
    })
      .then(() => SiteGroups.remove(row.groupId))
      .catch(() => {})
  }

  const addSiteToGroup = (groupId: string, siteId: number) => {
    SiteGroups.addSiteToGroup(groupId, siteId).then()
  }

  const removeSiteFromGroup = (siteId: number) => {
    SiteGroups.removeSite(siteId).then()
  }

  const writeHosts = computed(() => {
    return appStore.config.setup.hosts.write
  })

  const linkEnable = computed(() => {
    const apacheRunning = brewStore.module('apache').installed.find((a) => a.run)
    const nginxRunning = brewStore.module('nginx').installed.find((a) => a.run)
    const caddyRunning = brewStore.module('caddy').installed.find((a) => a.run)
    const frankenphpRunning = brewStore.module('frankenphp').installed.find((a) => a.run)
    return writeHosts.value && (apacheRunning || nginxRunning || caddyRunning || frankenphpRunning)
  })

  const tableRowClassName = ({ row }: { row: any }) => {
    if (row?.rowType === 'group') {
      return 'site-group-row'
    }
    if (row?.isSorting) {
      return 'is-sorting'
    }
    if (row?.isTop) {
      return 'is-top'
    }
    return ''
  }

  const tableRowStyle = ({ row }: { row: any }) => {
    if (row?.rowType !== 'group') return {}
    return {
      backgroundColor: `${row.color}14`,
      '--site-group-color': row.color
    } as any
  }

  const versionText = (v?: number) => {
    if (typeof v === 'number') {
      return `${(v / 10.0).toFixed(1)}`
    }

    return v
  }

  const siteName = (item: AppHost) => {
    const host = item.name
    const brewStore = BrewStore()
    const nginxRunning = brewStore.module('nginx').installed.find((i) => i.run)
    const apacheRunning = brewStore.module('apache').installed.find((i) => i.run)
    const caddyRunning = brewStore.module('caddy').installed.find((i) => i.run)
    const frankenphpRunning = brewStore.module('frankenphp').installed.find((i) => i.run)
    if (item.useSSL && item.ssl.cert && item.ssl.key) {
      // Fall back to the primary configured ssl port when no server is running,
      // so same-name sites (e.g. multiple localhost) stay distinguishable. (#700)
      let port = item.port.nginx_ssl ?? item.port.apache_ssl ?? item.port.caddy_ssl ?? 443
      if (nginxRunning) {
        port = item.port.nginx_ssl
      } else if (apacheRunning) {
        port = item.port.apache_ssl
      } else if (caddyRunning) {
        port = item.port.caddy_ssl
      } else if (frankenphpRunning) {
        port = item.port.frankenphp_ssl ?? item.port.caddy_ssl
      }
      const portStr = port === 443 ? '' : `:${port}`
      return `https://${host}${portStr}`
    }
    let port = item.port.nginx ?? item.port.apache ?? item.port.caddy ?? 80
    if (nginxRunning) {
      port = item.port.nginx
    } else if (apacheRunning) {
      port = item.port.apache
    } else if (caddyRunning) {
      port = item.port.caddy
    } else if (frankenphpRunning) {
      port = item.port.frankenphp ?? item.port.caddy
    }
    const portStr = port === 80 ? '' : `:${port}`
    return `http://${host}${portStr}`
  }

  const openSite = (item: any) => {
    const url = siteName(item)
    shell.openExternal(url)
  }

  let EditVM: any
  import('./Edit.vue').then((res) => {
    EditVM = res.default
  })
  let LogVM: any
  import('./Logs.vue').then((res) => {
    LogVM = res.default
  })
  let ConfigVM: any
  import('./Vhost.vue').then((res) => {
    ConfigVM = res.default
  })
  let LinkVM: any
  import('./Link.vue').then((res) => {
    LinkVM = res.default
  })
  const action = (item: any, index: number, flag: string) => {
    console.log('item: ', item)
    item = appStore.hosts.find((h) => h.id === item.id)
    task_index.value = index
    switch (flag) {
      case 'open':
        shell.showItemInFolder(item.root)
        break
      case 'edit':
        AsyncComponentShow(EditVM, {
          edit: item,
          isEdit: true
        }).then()
        break
      case 'log':
        AsyncComponentShow(LogVM, {
          name: item.name,
          id: item.id
        }).then()
        break
      case 'del':
        Base._Confirm(I18nT('base.areYouSure'), undefined, {
          customClass: 'confirm-del',
          type: 'warning'
        })
          .then(() => {
            item.deling = true
            handleHost(item, 'del')
          })
          .catch(() => {})
        break
      case 'link':
        console.log('item: ', item)
        AsyncComponentShow(LinkVM, {
          host: item
        }).then()
        break
      case 'park':
        console.log('item: ', item)
        Base._Confirm(I18nT('host.parkConfirm'), undefined, {
          customClass: 'confirm-del',
          type: 'warning'
        })
          .then(() => {
            loading.value = true
            handleHost(item, 'edit', item, true).then(() => {
              loading.value = false
            })
          })
          .catch(() => {})
        break
      case 'cron':
        Router.push({
          path: '/cron',
          query: {
            hostId: item.id
          }
        })
          .then()
          .catch()
        appStore.currentPage = '/cron'
        break
    }
  }

  let SortVM: any
  import('./Sort/index.vue').then((res) => {
    SortVM = res.default
  })

  const showSort = (event: MouseEvent, id: string) => {
    let dom: HTMLElement = event.target as any
    while (dom.tagName.toUpperCase() !== 'LI' && dom.parentElement && dom.parentElement !== dom) {
      dom = dom.parentElement
    }
    const rect = dom.getBoundingClientRect()
    AsyncComponentShow(SortVM, {
      hostId: id,
      rect
    }).then()
  }

  const showConfig = (item: any) => {
    AsyncComponentShow(ConfigVM, {
      item
    }).then()
  }

  let quickEditBack: AppHost | undefined = undefined
  const quickEdit: Ref<AppHost | undefined> = ref(undefined)
  const quickEditTr: Ref<HTMLElement | undefined> = ref(undefined)

  const quickEditNameError = computed(() => {
    return (
      quickEdit?.value?.id &&
      appStore.hosts.some((h) => h.name === quickEdit.value?.name && h.id !== quickEdit.value?.id)
    )
  })

  const tbodyDblClick = (e: MouseEvent) => {
    console.log('tbodyDblClick: ', e, e.target)
    let node: HTMLElement = e.target as any
    while (node.nodeName.toLowerCase() !== 'tr') {
      node = node.parentNode as any
    }
    console.log('tr: ', node)
    const idDom: HTMLElement = node.querySelector('.host-list-table-cell-id') as any
    const id = idDom?.getAttribute('data-host-id') ?? ''
    console.log('id: ', id)
    const host = appStore.hosts.find((h) => `${h.id}` === `${id}`)
    if (!host) return
    console.log('host: ', host)
    quickEdit.value = JSON.parse(JSON.stringify(host))
    quickEditTr.value = node as any
    quickEditBack = JSON.parse(JSON.stringify(host))
  }

  const docClick = (e?: MouseEvent) => {
    const dom: HTMLElement = e?.target as any
    if (quickEdit?.value && !quickEditTr?.value?.contains(dom)) {
      if (!quickEdit?.value?.name?.trim() || quickEditNameError?.value) {
        quickEdit.value.name = quickEditBack?.name ?? ''
      }
      if (!isEqual(quickEdit.value, quickEditBack)) {
        handleHost(
          JSON.parse(JSON.stringify(quickEdit.value)),
          'edit',
          quickEditBack as any,
          false
        ).then()
      }
      quickEdit.value = undefined
      quickEditTr.value = undefined
      quickEditBack = undefined
    }
  }

  let hadHosts = false
  watch(
    () => appStore.hosts.map((host) => host.id).join(','),
    () => {
      if (appStore.hosts.length > 0) hadHosts = true
      if (hadHosts) {
        SiteGroups.pruneMissing(appStore.hosts.map((host) => host.id)).then()
      }
    }
  )

  onMounted(() => {
    SiteGroups.load().then(() => {
      if (appStore.hosts.length > 0) {
        hadHosts = true
        SiteGroups.pruneMissing(appStore.hosts.map((host) => host.id)).then()
      }
    })
    document.addEventListener('click', docClick)
    nextTick().then(() => {
      const list: HTMLElement = hostList.value as any
      const tbody = list.querySelector('tbody')
      console.log('tbody: ', tbody)
      tbody?.addEventListener('dblclick', tbodyDblClick)
    })
  })
  onBeforeUnmount(() => {
    document.removeEventListener('click', docClick)
    const list: HTMLElement = hostList.value as any
    const tbody = list.querySelector('tbody')
    tbody?.removeEventListener('dblclick', tbodyDblClick)
  })
</script>
<style scoped>
  .site-group-row-label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 32px;
  }

  .site-group-color-dot,
  .site-group-menu-dot {
    display: inline-block;
    width: 12px;
    height: 12px;
    flex: 0 0 auto;
    border-radius: 9999px;
  }

  .site-group-name {
    font-weight: 700;
  }

  .site-group-count {
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }

  .site-group-color-button {
    width: 18px;
    height: 18px;
    flex: 0 0 auto;
    border: 2px solid var(--el-bg-color);
    border-radius: 9999px;
    box-shadow: 0 0 0 1px var(--el-border-color);
    cursor: pointer;
  }

  :deep(.site-group-row > td) {
    font-weight: 600;
  }

  :deep(.site-group-row > td:first-child) {
    box-shadow: inset 4px 0 0 var(--site-group-color);
  }

  :global([dir='rtl']) :deep(.site-group-row > td:first-child) {
    box-shadow: inset -4px 0 0 var(--site-group-color);
  }
</style>
