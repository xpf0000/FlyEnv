<template>
  <el-aside
    width="280px"
    class="aside"
    :class="{ fold: !appStore.asideExpanded, expanded: appStore.asideExpanded }"
  >
    <div class="aside-inner">
      <ul class="top-tool mt-3 pt-2" :style="topToolStyle as any">
        <el-popover
          width="auto"
          :show-after="800"
          :placement="appStore.asideExpanded ? 'bottom' : 'right'"
          popper-class="app-popover-min-w-auto"
        >
          <template #default>
            <span>{{ I18nT('aside.appExit') }}</span>
          </template>
          <template #reference>
            <li class="cursor-pointer" @click.stop="appExit()">
              <yb-icon
                class="fa-flip-h"
                :svg="import('@/svg/exit.svg?raw')"
                width="16"
                height="16"
              />
            </li>
          </template>
        </el-popover>
        <el-popover
          width="auto"
          :show-after="800"
          :placement="appStore.asideExpanded ? 'bottom' : 'right'"
          popper-class="app-popover-min-w-auto"
        >
          <template #default>
            <span>{{ I18nT('aside.appLog') }}</span>
          </template>
          <template #reference>
            <li class="cursor-pointer" @click.stop="showLog()">
              <yb-icon :svg="import('@/svg/log.svg?raw')" width="16" height="16" />
            </li>
          </template>
        </el-popover>
        <el-popover
          width="auto"
          :show-after="800"
          :placement="appStore.asideExpanded ? 'bottom' : 'right'"
          popper-class="app-popover-min-w-auto"
        >
          <template #default>
            <span>{{ groupTooltip }}</span>
          </template>
          <template #reference>
            <li class="cursor-pointer" :class="groupClass" @click="groupDo">
              <yb-icon :svg="import('@/svg/switch.svg?raw')" width="24" height="24" />
            </li>
          </template>
        </el-popover>
        <el-tooltip
          ref="expandTooltipRef"
          :show-after="800"
          :placement="appStore.asideExpanded ? 'bottom' : 'right'"
          :disabled="!expandEnable"
          effect="light"
          :content="
            appStore.asideExpanded ? I18nT('aside.collapseSidebar') : I18nT('aside.expandSidebar')
          "
        >
          <li
            :class="{
              'opacity-40 cursor-not-allowed': !expandEnable,
              'cursor-pointer hover:text-yellow-500': expandEnable
            }"
            @click.stop="asideExpandChange"
          >
            <yb-icon
              v-if="appStore.asideExpanded"
              class="p-[1px]"
              :svg="import('@/svg/fold.svg?raw')"
              width="24"
              height="24"
            />
            <yb-icon
              v-else
              class="p-[4px]"
              :svg="import('@/svg/expand.svg?raw')"
              width="24"
              height="24"
            />
          </li>
        </el-tooltip>
      </ul>
      <div v-if="appStore.asideExpanded" class="px-3">
        <el-input v-model="searchKeyword" :placeholder="I18nT('common.action.search')" clearable />
      </div>
      <el-scrollbar>
        <ul class="menu top-menu" @mouseover="onMenuMouseOver" @mouseleave="onMenuMouseLeave">
          <template v-for="(item, _index) in visibleModule" :key="item.key">
            <div
              :style="
                {
                  marginTop: _index === 0 ? '15px' : null
                } as any
              "
              class="module-type flex cursor-pointer select-none items-center gap-3 pb-3 pl-1 text-sm mb-3 mt-5 text-zinc-600 dark:text-gray-300"
              @click="toggleGroup(item.key)"
            >
              <span class="shrink-0">{{ item.label }}</span>
              <span
                aria-hidden="true"
                class="h-px flex-1 bg-[var(--flyenv-sidebar-divider-color)]"
              ></span>
              <span class="shrink-0 text-xs opacity-60">
                {{ isGroupCollapsed(item) ? '▸' : '▾' }}
              </span>
            </div>
            <template v-if="!isGroupCollapsed(item)">
              <template v-for="(i, _j) in item.sub" :key="_j">
                <template v-if="isCustomerModule(i)">
                  <CustomerModule :item="i" />
                </template>
                <template v-else>
                  <component :is="getAsideComponent(i)"></component>
                </template>
              </template>
            </template>
          </template>
        </ul>
      </el-scrollbar>
      <ul class="menu setup-menu" @mouseover="onMenuMouseOver" @mouseleave="onMenuMouseLeave">
        <li
          :class="'non-draggable' + (currentPage === '/setup' ? ' active' : '')"
          @click="nav('/setup')"
        >
          <div class="left">
            <div class="icon-block">
              <yb-icon :svg="import('@/svg/setup.svg?raw')" width="30" height="30" />
            </div>
            <span class="title">{{ I18nT('base.settings') }}</span>
          </div>
        </li>
      </ul>
      <el-tooltip
        :visible="!appStore.asideExpanded && sidebarTooltipVisible"
        :disabled="appStore.asideExpanded"
        :content="sidebarTooltipText"
        placement="right"
        virtual-triggering
        :virtual-ref="sidebarTooltipRef"
      />
    </div>
  </el-aside>
</template>

<script lang="ts" setup>
  import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
  import IPC from '@/util/IPC'
  import { AppStore } from '@/store/app'
  import { I18nT } from '@lang/index'
  import Router from '@/router/index'
  import { MessageError, MessageSuccess } from '@/util/Element'
  import { AppModules } from '@/core/App'
  import { AppServiceModule, type AppServiceModuleItem } from '@/core/ASide'
  import { type AllAppModule, type AppModuleItem, AppModuleTypeList } from '@/core/type'
  import { AsyncComponentShow } from '@/util/AsyncComponent'
  import {
    getGroupManagedTypeFlags,
    resolveGroupAutoStartAction,
    resolveGroupExecutionRoute
  } from '@/components/Aside/groupService'
  import { AppCustomerModule } from '@/core/Module'
  import CustomerModule from '@/components/CustomerModule/aside.vue'
  import type { ModuleCustomer } from '@/core/ModuleCustomer'
  import type { CallbackFn } from '@shared/app'
  import { BrewStore } from '@/store/brew'
  import { ElMessageBox, type TooltipInstance } from 'element-plus'
  import { StartupGroupManager } from '@/components/StartupGroup/class/StartupGroupManager'
  import { buildStartupGroupTrayItems } from '@/components/StartupGroup/tray'
  import type { StartupGroup } from '@/components/StartupGroup/class/StartupGroup'
  import type {
    StartupGroupCardState,
    StartupGroupItem,
    StartupGroupRunResult
  } from '@/components/StartupGroup/type'

  let lastTray = ''

  const appStore = AppStore()
  const brewStore = BrewStore()
  const startupGroupStore = StartupGroupManager.store
  startupGroupStore.init().catch()

  type AsideEntry = AppModuleItem | ModuleCustomer
  type AsideGroup = {
    key: string
    label: string
    sub: AsideEntry[]
  }

  const isCustomerModule = (item: AsideEntry): item is ModuleCustomer => {
    return 'isCustomer' in item
  }

  const isBuiltInModule = (item: AsideEntry): item is AppModuleItem => {
    return 'aside' in item
  }

  const isBuiltInServiceModule = (item: AsideEntry): item is AppModuleItem => {
    return isBuiltInModule(item) && (!!item.isService || !!item.isTray)
  }

  const getAsideComponent = (item: AsideEntry) => {
    return isBuiltInModule(item) ? item.aside : undefined
  }

  appStore.chechAutoHide()

  const currentPage = computed(() => {
    return appStore.currentPage
  })

  const topToolStyle = computed(() => {
    if (window.Server.isMacOS) {
      return null
    }
    return {
      paddingTop: '11px'
    }
  })

  const platformAppModules = computed(() => {
    let platform: any = ''
    if (window.Server.isMacOS) {
      platform = 'macOS'
    } else if (window.Server.isWindows) {
      platform = 'Windows'
    } else if (window.Server.isLinux) {
      platform = 'Linux'
    }
    if (!platform) {
      return []
    }
    return AppModules.filter((a) => !a.platform || a.platform.includes(platform))
  })

  const showItem = computed(() => {
    return appStore.config.setup.common.showItem
  })

  const startupGroupsVisible = computed(() => showItem.value?.['startup-group'] !== false)
  const startupGroupConfig = computed(() => startupGroupStore.config)
  const defaultStartupGroup = computed(() => startupGroupStore.defaultGroup)
  const groupTooltip = computed(() =>
    defaultStartupGroup.value
      ? I18nT('common.startupGroup.controlDefaultTooltip', {
          name: defaultStartupGroup.value.name
        })
      : I18nT('common.startupGroup.controlLegacyTooltip')
  )
  const startupGroupRoute = computed(() =>
    resolveGroupExecutionRoute(startupGroupsVisible.value, defaultStartupGroup.value)
  )
  const startupGroupState = ref<StartupGroupCardState>('stopped')
  const startupGroupHasRunning = ref(false)
  const startupGroupStateForId = ref<string>()
  const startupGroupBusy = ref(false)
  const startupGroupRunnerBusy = computed(() => StartupGroupManager.runner.executing)
  let startupGroupRefreshGeneration = 0
  let startupGroupRefreshInFlight: Promise<void> | undefined
  let startupGroupRefreshQueued = false
  let startupGroupRefreshTimer: number | undefined

  const refreshStartupGroupStateOnce = async (generation: number) => {
    const group = defaultStartupGroup.value
    if (!group || !startupGroupsVisible.value) {
      startupGroupState.value = 'stopped'
      startupGroupHasRunning.value = false
      startupGroupStateForId.value = undefined
      return
    }
    const states = await Promise.all(
      group.items.map((item) => StartupGroupManager.runner.getItemState(item))
    )
    if (
      generation !== startupGroupRefreshGeneration ||
      defaultStartupGroup.value?.id !== group.id ||
      !startupGroupsVisible.value
    ) {
      return
    }
    startupGroupStateForId.value = group.id
    startupGroupHasRunning.value = states.some((state) => state === 'running')
    startupGroupState.value = states.includes('invalid')
      ? 'invalid'
      : states.includes('executing')
        ? 'executing'
        : states.length === 0 || states.every((state) => state === 'stopped')
          ? 'stopped'
          : states.every((state) => state === 'running')
            ? 'running'
            : 'partial-running'
  }

  const refreshStartupGroupState = (): Promise<void> => {
    startupGroupRefreshGeneration += 1
    startupGroupRefreshQueued = true
    if (startupGroupRefreshInFlight) return startupGroupRefreshInFlight

    startupGroupRefreshInFlight = (async () => {
      do {
        startupGroupRefreshQueued = false
        await refreshStartupGroupStateOnce(startupGroupRefreshGeneration)
      } while (startupGroupRefreshQueued)
    })().finally(() => {
      startupGroupRefreshInFlight = undefined
    })
    return startupGroupRefreshInFlight
  }

  const consoleItem = computed(() => {
    const moduleType = 'console'
    const sub: AsideEntry[] = platformAppModules.value
      .filter((item) => item.moduleType === moduleType)
      .filter((item) => showItem.value?.[item.typeFlag] !== false)
    const customer = AppCustomerModule.module
      .filter((item) => item.moduleType === moduleType)
      .filter((item) => showItem.value?.[item.typeFlag] !== false)
    sub.unshift(...customer)
    return sub.length
      ? {
          key: 'console',
          label: I18nT('aside.console'),
          sub
        }
      : undefined
  })

  const firstItem = computed(() => {
    const m = 'site'
    const sub: AsideEntry[] = platformAppModules.value
      .filter((a) => a?.moduleType === m)
      .filter((a) => showItem.value?.[a.typeFlag] !== false)
    sub.sort((a, b) => {
      const lowerA = a.typeFlag.toLowerCase()
      const lowerB = b.typeFlag.toLowerCase()
      if (lowerA < lowerB) return -1
      if (lowerA > lowerB) return 1
      return 0
    })
    const customer = AppCustomerModule.module
      .filter((f) => f.moduleType === m)
      .filter((a) => showItem.value?.[a.typeFlag] !== false)
    console.log('customer: ', customer, m)
    sub.unshift(...customer)
    return sub.length
      ? {
          key: 'site',
          label: I18nT(`common.label.site`),
          sub
        }
      : undefined
  })

  const allList = computed(() => {
    return AppModuleTypeList.filter((f) => !['console', 'site'].includes(f))
      .map((m) => {
        const sub: AsideEntry[] = platformAppModules.value
          .filter((a) => showItem.value?.[a.typeFlag] !== false)
          .filter((a) => a?.moduleType === m || (!a?.moduleType && m === 'other'))
        sub.sort((a, b) => {
          const lowerA = a.typeFlag.toLowerCase()
          const lowerB = b.typeFlag.toLowerCase()
          if (lowerA < lowerB) return -1
          if (lowerA > lowerB) return 1
          return 0
        })
        const customer = AppCustomerModule.module
          .filter((f) => f.moduleType === m)
          .filter((a) => showItem.value?.[a.typeFlag] !== false)
        sub.unshift(...customer)
        return {
          key: m,
          label: I18nT(`aside.${m}`),
          sub
        }
      })
      .filter((s) => s.sub.length > 0)
  })

  const customerList = computed(() => {
    return AppCustomerModule.moduleCate
      .map((m) => {
        const sub = AppCustomerModule.module
          .filter((s) => {
            return s.moduleType === m.moduleType
          })
          .filter((a) => showItem.value?.[a.typeFlag] !== false)
        return {
          ...m,
          key: `customer:${m.moduleType}`,
          sub
        }
      })
      .filter((s) => s.sub.length > 0)
  })

  const allModule = computed<AsideGroup[]>(() => {
    return [consoleItem.value, firstItem.value, ...customerList.value, ...allList.value].filter(
      (f): f is AsideGroup => !!f
    )
  })

  /**
   * 侧栏分组折叠状态：持久化到 localStorage，刷新后保留用户习惯。
   * 使用 reactive Set，add/delete/has 均保持响应式。
   */
  const COLLAPSED_GROUPS_KEY = 'flyenv-aside-collapsed-groups'
  const loadCollapsedGroups = (): string[] => {
    try {
      const raw = localStorage.getItem(COLLAPSED_GROUPS_KEY)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
    } catch (error) {
      console.error('[Aside] load collapsed groups failed', error)
      return []
    }
  }
  const collapsedGroups = reactive(new Set<string>(loadCollapsedGroups()))
  const toggleGroup = (key: string) => {
    if (collapsedGroups.has(key)) {
      collapsedGroups.delete(key)
    } else {
      collapsedGroups.add(key)
    }
    try {
      localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify([...collapsedGroups]))
    } catch (error) {
      console.error('[Aside] save collapsed groups failed', error)
    }
  }

  /**
   * 模块搜索：只影响渲染用的 visibleModule，不改动 allModule，
   * 避免搜索过滤后影响依赖 allModule 的路由自动跳转逻辑。
   */
  const searchKeyword = ref('')
  const normalizedKeyword = computed(() => searchKeyword.value.trim().toLowerCase())
  const labelOf = (item: AsideEntry): string => {
    const label = (item as AppModuleItem).label
    if (typeof label === 'function') return label() || ''
    if (typeof label === 'string') return label
    return String((item as any).typeFlag ?? '')
  }
  const visibleModule = computed<AsideGroup[]>(() => {
    const kw = normalizedKeyword.value
    return allModule.value
      .map((group) => {
        // 分组标题命中时保留整组，否则只保留标题/标识匹配的模块。
        const sub =
          !kw || group.label.toLowerCase().includes(kw)
            ? group.sub
            : group.sub.filter((item) =>
                `${labelOf(item)} ${String((item as any).typeFlag ?? '')}`
                  .toLowerCase()
                  .includes(kw)
              )
        return { ...group, sub }
      })
      .filter((group) => group.sub.length > 0)
  })
  // 当前页面所在分组始终展开，避免把正在使用的模块折叠隐藏。
  const currentGroupKey = computed(() => {
    const current = appStore.currentPage
    return allModule.value.find((group) =>
      group.sub.some((item) => `/${(item as any).typeFlag}` === current)
    )?.key
  })
  const isGroupCollapsed = (group: AsideGroup): boolean => {
    if (normalizedKeyword.value) return false
    if (group.key === currentGroupKey.value) return false
    return collapsedGroups.has(group.key)
  }

  const isRouteCurrent = computed(() => {
    const current = appStore.currentPage
    if (current === '/setup') {
      return true
    }
    const find = allModule.value
      .map((m) => m.sub)
      .flat()
      .some((m) => `/${m.typeFlag}` === current)
    console.log('isRouteCurrent: ', current, find)
    return find
  })

  const routeWatchObj = computed(() => {
    return {
      current: isRouteCurrent.value,
      module: allModule.value.length
    }
  })

  watch(
    routeWatchObj,
    (v) => {
      console.log('isRouteCurrent watch: ', v)
      if (!v.current && v.module > 0) {
        const item = allModule.value[0]
        if (item) {
          const sub = item?.sub?.[0]
          if (!sub) {
            return
          }
          console.log('sub: ', sub)
          if (isCustomerModule(sub)) {
            const path = `/${sub.typeFlag}`
            AppCustomerModule.currentModule = AppCustomerModule.module.find(
              (f) => f.id === sub.typeFlag
            )
            Router.push({
              path: '/customer-module'
            })
              .then()
              .catch()
            appStore.currentPage = path
          } else {
            const path = `/${sub.typeFlag}`
            Router.push({
              path
            })
              .then()
              .catch()
            appStore.currentPage = path
          }
        }
      }
    },
    {
      immediate: true
    }
  )

  const groupManagedTypeFlags = computed(() => {
    return getGroupManagedTypeFlags(
      platformAppModules.value as any,
      showItem.value,
      AppServiceModule as any
    ) as AllAppModule[]
  })

  const groupManagedServiceModules = computed(() => {
    return groupManagedTypeFlags.value
      .map((f) => AppServiceModule[f])
      .filter((f): f is AppServiceModuleItem => !!f)
  })

  const asideServiceShowModule = computed(() => {
    return groupManagedServiceModules.value
  })

  const serviceShowSystem = computed(() => {
    return groupManagedTypeFlags.value
      .filter((f) => !['php', 'php-fpm'].includes(f))
      .map((f) => brewStore.module(f as AllAppModule).installed)
      .flat()
  })

  const serviceShowCustomer = computed(() => {
    return AppCustomerModule.module
      .filter((f) => f.isService && showItem.value?.[f.typeFlag] !== false)
      .map((f) => f.item)
      .flat()
  })

  const legacyGroupIsRunning = computed(() => {
    return (
      asideServiceShowModule.value.some((m) => !!m?.serviceRunning) ||
      serviceShowSystem.value.some((m) => m.run) ||
      serviceShowCustomer.value.some((s) => s.run)
    )
  })

  const legacyGroupDisabled = computed(() => {
    const modules = groupManagedServiceModules.value
    return (
      modules.every((m) => !!m.serviceDisabled) ||
      modules.some((m) => !!m.serviceFetching) ||
      !appStore.versionInitiated ||
      serviceShowCustomer.value.some((s) => s.running)
    )
  })

  const groupIsRunning = computed(() =>
    startupGroupRoute.value === 'startup-group'
      ? startupGroupHasRunning.value
      : legacyGroupIsRunning.value
  )

  const groupDisabled = computed(() =>
    startupGroupRoute.value === 'startup-group'
      ? startupGroupBusy.value ||
        startupGroupRunnerBusy.value ||
        startupGroupState.value === 'executing'
      : legacyGroupDisabled.value
  )

  const groupClass = computed(() => {
    return {
      'non-draggable': true,
      'swith-power': true,
      on: groupIsRunning.value,
      disabled: groupDisabled.value
    }
  })

  const startupGroups = computed(() =>
    buildStartupGroupTrayItems(startupGroupStore.groups, StartupGroupManager)
  )

  const customerModule = computed(() => {
    return AppCustomerModule.module
      .filter((f) => f.isService)
      .filter((a) => showItem.value?.[a.typeFlag] !== false)
      .map((m) => {
        const emptyItem = m.item.length === 0
        const running = m.item.some((s) => s.running)
        return {
          id: m.id,
          typeFlag: m.typeFlag,
          label: m.label,
          icon: m.icon,
          show: true,
          disabled: emptyItem || running,
          run: m.item.some((s) => s.run),
          running
        }
      })
  })

  const trayStore = computed(() => {
    const dict: any = {}
    let k: AllAppModule
    for (k in AppServiceModule) {
      const m: AppServiceModuleItem = AppServiceModule[k]!
      dict[k] = {
        show: m.showItem,
        disabled: m.serviceDisabled,
        run: m.serviceRunning,
        running: m.serviceFetching
      }
    }
    return {
      ...dict,
      password: appStore?.config?.password,
      lang: appStore?.config?.setup?.lang,
      theme: appStore?.config?.setup?.theme,
      groupDisabled: groupDisabled.value,
      groupIsRunning: groupIsRunning.value,
      startupGroups: startupGroups.value,
      customerModule: customerModule.value,
      isWindows: window.Server.isWindows,
      isMacOS: window.Server.isMacOS,
      isLinux: window.Server.isLinux
    }
  })

  // 系统托盘图标反映 FlyEnv 管理的所有服务的运行状态。
  const trayIsRunning = computed(
    () =>
      Object.values(AppServiceModule).some((module) => module?.serviceRunning) ||
      Object.values(brewStore.modules).some(
        (module) => module.isService && module.installed.some((item) => item.run)
      ) ||
      AppCustomerModule.module.some(
        (module) => module.isService && module.item.some((item) => item.run)
      ) ||
      startupGroups.value.some((group) => group.run)
  )

  watch(trayIsRunning, (running) => IPC.send('Application:tray-status-change', running), {
    immediate: true
  })

  watch(
    trayStore,
    (v) => {
      refreshStartupGroupState().catch()
      const current = JSON.stringify(v)
      if (lastTray !== current) {
        lastTray = current
        const obj = JSON.parse(current)
        const customerModule = obj.customerModule
        for (const item of customerModule) {
          item.isCustomer = true
        }
        delete obj.customerModule
        console.log('allModule.value: ', allModule.value)
        console.log('customerModule: ', customerModule)
        const service = allModule.value
          .map((m) => m.sub)
          .flat()
          .filter(isBuiltInServiceModule)
          .map((m) => {
            const key = m.typeFlag
            const item = obj[key]
            delete obj[key]
            const icon = m.icon
            return new Promise((resolve) => {
              if (typeof icon === 'string') {
                resolve({
                  ...item,
                  id: m.typeFlag,
                  label: typeof m.label === 'function' ? m.label() : (m.label ?? m.typeFlag),
                  typeFlag: m.typeFlag,
                  icon
                })
              } else {
                icon.then((res: any) => {
                  resolve({
                    ...item,
                    id: m.typeFlag,
                    label: typeof m.label === 'function' ? m.label() : (m.label ?? m.typeFlag),
                    typeFlag: m.typeFlag,
                    icon: res.default
                  })
                })
              }
            })
          })

        Promise.all(service).then((res) => {
          const list = [...customerModule, ...res]
          console.log('list: ', list)
          obj.service = list
          IPC.send('APP:Tray-Store-Sync', obj).then((key: string) => {
            IPC.off(key)
          })
        })
      }
    },
    {
      immediate: true,
      deep: true
    }
  )

  let LogVM: any
  import('@/components/AppLog/log.vue').then((res) => {
    LogVM = res.default
  })
  const showLog = () => {
    AsyncComponentShow(LogVM).then()
  }

  const appExit = () => {
    ElMessageBox.confirm(I18nT('aside.appExit') + '?', I18nT('host.warning'), {
      confirmButtonText: I18nT('base.confirm'),
      cancelButtonText: I18nT('base.cancel'),
      type: 'warning'
    })
      .then(() => {
        IPC.send('application:exit').then((key: string) => {
          IPC.off(key)
        })
      })
      .catch()
  }

  // 旧“一键启停”也传递同一意图，避免旧入口绕开后台无弹窗约束。
  const legacyGroupDo = (interactive = true) => {
    if (legacyGroupDisabled.value) {
      return
    }
    const isRun = legacyGroupIsRunning.value
    const asideModules = asideServiceShowModule.value
    const all: Array<Promise<string | boolean>> = []
    asideModules.forEach((m) => {
      const arr = m?.groupDo(isRun, interactive) ?? []
      all.push(...arr)
    })
    const customerModule = AppCustomerModule.module
      .filter((a) => a.isService && showItem.value?.[a.typeFlag] !== false)
      .map((m) => {
        return isRun ? m.stop(interactive) : m.start(interactive)
      })
    all.push(...customerModule)
    if (all.length > 0) {
      const err: Array<string> = []
      const run = () => {
        const task = all.pop()
        if (task) {
          task
            .then((s: boolean | string) => {
              if (typeof s === 'string') {
                err.push(s)
              }
              run()
            })
            .catch((e: any) => {
              err.push(e.toString())
              run()
            })
        } else {
          if (err.length === 0) {
            MessageSuccess(I18nT('base.success'))
          } else {
            MessageError(err.join('<br/>'))
          }
        }
      }
      run()
    }
  }

  const startupGroupItemLabel = (item: StartupGroupItem) =>
    StartupGroupManager.getMemberDisplayTitle(item, I18nT('common.startupGroup.noRemark'))

  const startupGroupResultMessage = (result: StartupGroupRunResult) =>
    result.members
      .map((member) => {
        const error = member.error ? `: ${member.error}` : ''
        return `${startupGroupItemLabel(member.item)} — ${I18nT(
          `common.startupGroup.outcome.${member.outcome}`
        )}${error}`
      })
      .join('<br/>')

  // 复用启动组控制器和结果展示；interactive 只改变授权策略，不改变服务所有权。
  const executeStartupGroup = async (group: StartupGroup, interactive = true) => {
    if (StartupGroupManager.busy || group.empty) return

    startupGroupBusy.value = true
    try {
      const result = await StartupGroupManager.setGroupEnabled(
        group,
        !StartupGroupManager.isGroupRunning(group),
        interactive
      )
      if (!result) return
      const message = startupGroupResultMessage(result)
      if (result.members.some((item) => ['failed', 'invalid'].includes(item.outcome))) {
        MessageError(message)
      } else {
        MessageSuccess(message || I18nT('base.success'))
      }
    } catch (error) {
      MessageError(error instanceof Error ? error.message : `${error}`)
    } finally {
      startupGroupBusy.value = false
      await refreshStartupGroupState()
    }
  }

  // click/tray 可能传入 MouseEvent 等参数；仅显式 false 才表示后台操作。
  const groupDo = async (interactive: unknown = true) => {
    if (groupDisabled.value) return

    const group = defaultStartupGroup.value
    if (startupGroupRoute.value === 'legacy') {
      legacyGroupDo(interactive !== false)
      return
    }

    await executeStartupGroup(group!, interactive !== false)
  }

  const startupGroupDo = async (id: string) => {
    const group = startupGroupStore.find(id)
    if (!group) return
    await executeStartupGroup(group)
  }

  const switchChange = (flag: AllAppModule) => {
    AppServiceModule?.[flag]?.switchChange()
  }

  const nav = (page: string) => {
    return new Promise((resolve) => {
      if (currentPage.value === page) {
        resolve(true)
      }
      Router.push({
        path: page
      })
        .then()
        .catch()
      appStore.currentPage = page
    })
  }

  IPC.on('APP:Tray-Command').then((key: string, fn: string, arg: any) => {
    console.log('on APP:Tray-Command', key, fn, arg)
    const find =
      fn === 'switchChange' ? AppCustomerModule.module.find((m) => m.id === arg) : undefined
    if (find) {
      const run = find.item.some((s) => s.run)
      if (run) {
        find.stop()
      } else {
        find.start()
      }
      return
    }
    if (fn === 'switchChange' && arg === 'php') {
      AppServiceModule.php?.switchChange()
      return
    }
    const fns: { [k: string]: CallbackFn } = {
      groupDo,
      startupGroupDo,
      switchChange
    }
    fns?.[fn]?.(arg)
  })

  let autoStarted = false

  const doAutoStart = () => {
    if (window.Server.isWindows) {
      // Windows 开机启动不能突然要求用户选方式/批准 UAC；权限不足作为可重试失败。
      groupDo(false)
      return
    }
    IPC.send('APP:FlyEnv-Helper-Check').then((key: string, res: any) => {
      if (res?.code === 0 && res?.data) {
        groupDo()
      } else {
        setTimeout(doAutoStart, 2000)
      }
    })
  }

  const autoStartAction = computed(() =>
    resolveGroupAutoStartAction({
      enabled: appStore.config.setup?.autoStartService === true,
      disabled:
        groupDisabled.value ||
        (startupGroupRoute.value === 'startup-group' &&
          defaultStartupGroup.value?.id !== startupGroupStateForId.value),
      running: groupIsRunning.value
    })
  )

  watch(
    autoStartAction,
    (action) => {
      if (autoStarted || action === 'wait') return
      autoStarted = true
      if (action === 'start') doAutoStart()
    },
    {
      immediate: true
    }
  )

  watch(
    () => ({
      visible: startupGroupsVisible.value,
      defaultId: startupGroupConfig.value.defaultStartupGroupId,
      groups: startupGroupConfig.value.groups
        .map((group) => `${group.id}:${group.updatedAt}`)
        .join('|')
    }),
    async () => {
      await StartupGroupManager.ensureSources(startupGroupStore.groups).catch(() => {})
      await refreshStartupGroupState()
    },
    { immediate: true }
  )
  watch(
    () => StartupGroupManager.runner.revision,
    () => refreshStartupGroupState()
  )

  const canExpand = ref(true)

  const checkAppWidth = () => {
    const width = window.innerWidth
    if (width < 960) {
      appStore.asideExpanded = false
    }
    canExpand.value = width >= 960
  }

  const expandTooltipRef = ref<TooltipInstance>()

  const asideExpandChange = () => {
    expandTooltipRef.value?.onClose(undefined, 0)
    if (!canExpand.value && !appStore.asideExpanded) {
      return
    }
    appStore.asideExpanded = !appStore.asideExpanded
  }

  const expandEnable = computed(() => {
    if (!canExpand.value && !appStore.asideExpanded) {
      return false
    }
    return true
  })

  const sidebarTooltipVisible = ref(false)
  const sidebarTooltipText = ref('')
  const sidebarTooltipRef = ref<HTMLElement>()

  const onMenuMouseOver = (e: MouseEvent) => {
    if (appStore.asideExpanded) return
    const li = (e.target as HTMLElement | null)?.closest('li') as HTMLElement | null
    if (!li) {
      sidebarTooltipVisible.value = false
      return
    }
    if (sidebarTooltipRef.value === li && sidebarTooltipVisible.value) return
    const text = li.querySelector('.title')?.textContent?.trim()
    if (!text) {
      sidebarTooltipVisible.value = false
      return
    }
    sidebarTooltipRef.value = li
    sidebarTooltipText.value = text
    sidebarTooltipVisible.value = true
  }

  const onMenuMouseLeave = () => {
    sidebarTooltipVisible.value = false
  }

  watch([() => appStore.asideExpanded, expandEnable], ([expanded]) => {
    expandTooltipRef.value?.onClose(undefined, 0)
    if (expanded) {
      sidebarTooltipVisible.value = false
      sidebarTooltipText.value = ''
      sidebarTooltipRef.value = undefined
    }
  })

  onMounted(() => {
    checkAppWidth()
    refreshStartupGroupState().catch()
    startupGroupRefreshTimer = window.setInterval(() => refreshStartupGroupState().catch(), 2000)
  })
  onBeforeUnmount(() => {
    if (startupGroupRefreshTimer) window.clearInterval(startupGroupRefreshTimer)
  })

  window.addEventListener('resize', () => {
    checkAppWidth()
  })
</script>
