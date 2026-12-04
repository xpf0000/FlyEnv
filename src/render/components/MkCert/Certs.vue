<template>
  <el-card class="app-base-el-card">
    <template #header>
      <div class="w-full justify-between items-center flex overflow-hidden gap-4 h-[30px]">
        <div class="flex-shrink-0 items-center flex gap-2">
          <span>mkcert</span>
          <el-select v-model="bin" size="small" class="w-52">
            <template v-for="(item, _index) in versions" :key="_index">
              <el-option :label="item.bin" :value="item.bin"></el-option>
            </template>
          </el-select>
        </div>
        <div class="flex-1 items-center flex gap-2 justify-end overflow-hidden">
          <span class="font-bold truncate flex-shrink-0">{{ I18nT('mkcert.carootLabel') }}:</span>
          <span
            v-if="MkCertStore.caroot"
            class="truncate hover:text-yellow-500 cursor-pointer"
            @click.stop="shell.openPath(MkCertStore.caroot)"
            >{{ MkCertStore.caroot }}</span
          >
          <el-button
            :loading="MkCertStore.installing"
            :disabled="!currentVersion || MkCertStore.installing"
            type="primary"
            size="small"
            @click="doInstallCA"
          >
            {{ I18nT('mkcert.installCA') }}
          </el-button>
          <el-button
            :disabled="!currentVersion || MkCertStore.installing || sslHosts.length === 0"
            size="small"
            @click="doGenerateAll"
          >
            {{ I18nT('mkcert.generateAll') }}
          </el-button>
        </div>
      </div>
    </template>
    <template #default>
      <template v-if="MkCertStore.installing && MkCertStore.mode === 'install'">
        <div class="w-full h-full overflow-hidden p-5">
          <div ref="xtermDom" class="w-full h-full overflow-hidden"></div>
        </div>
      </template>
      <template v-else-if="MkCertStore.installing && MkCertStore.mode === 'generate'">
        <div class="w-full h-full overflow-hidden p-5">
          <div class="flex items-center gap-2 mb-3">
            <el-icon class="is-loading"><Loading /></el-icon>
            <span>{{ I18nT('mkcert.batchRunning') }}</span>
          </div>
        </div>
      </template>
      <template v-else-if="currentVersion">
        <el-scrollbar>
          <!-- No SSL hosts -->
          <el-empty v-if="sslHosts.length === 0" :description="I18nT('mkcert.noSSLHosts')" />

          <!-- SSL hosts list -->
          <template v-else>
            <div v-if="summary" class="mx-4 mt-4 text-sm">
              <span
                :class="summary.fail > 0 ? 'text-amber-500' : 'text-emerald-500'"
                v-text="summary.text"
              ></span>
            </div>
            <div
              v-for="host in sslHosts"
              :key="host.name"
              class="mb-6 border rounded-lg p-4 dark:border-gray-600"
            >
              <div class="flex items-center justify-between mb-3">
                <span class="font-semibold text-base">{{ host.name }}</span>
                <div class="flex items-center gap-2">
                  <span
                    v-if="resultOf(host)"
                    class="text-xs"
                    :class="resultOf(host)!.ok ? 'text-emerald-500' : 'text-red-500'"
                  >
                    {{ resultOf(host)!.ok ? I18nT('mkcert.batchOk') : I18nT('mkcert.batchFail') }}
                  </span>
                  <el-button
                    type="primary"
                    size="small"
                    :disabled="MkCertStore.installing"
                    @click="doGenerate(host)"
                  >
                    {{ I18nT('common.action.generate') }}
                  </el-button>
                </div>
              </div>

              <!-- Cert/Key paths -->
              <div class="text-xs text-gray-500 space-y-1 mb-3">
                <div class="flex items-center">
                  <div class="font-bold w-[40px]">cert: </div>
                  <span
                    class="font-mono truncate cursor-pointer hover:text-yellow-500"
                    @click.stop="shell.showItemInFolder(host.ssl?.cert)"
                    >{{ host.ssl?.cert || certDefault(host) }}</span
                  >
                </div>
                <div class="flex items-center">
                  <div class="font-bold w-[40px]">key: </div>
                  <span
                    class="font-mono truncate cursor-pointer hover:text-yellow-500"
                    @click.stop="shell.showItemInFolder(host.ssl?.key)"
                    >{{ host.ssl?.key || keyDefault(host) }}</span
                  >
                </div>
              </div>

              <!-- Per-host failure reason -->
              <div
                v-if="resultOf(host) && !resultOf(host)!.ok"
                class="text-xs text-red-500 break-all"
              >
                {{ resultOf(host)!.error }}
              </div>
            </div>
          </template>
        </el-scrollbar>
      </template>
    </template>
    <template v-if="MkCertStore.installing" #footer>
      <template v-if="MkCertStore.installEnd">
        <el-button type="primary" @click.stop="MkCertStore.taskConfirm()">{{
          I18nT('base.confirm')
        }}</el-button>
      </template>
      <template v-else>
        <el-button @click.stop="MkCertStore.taskCancel()">{{ I18nT('base.cancel') }}</el-button>
      </template>
    </template>
  </el-card>
</template>

<script lang="ts" setup>
  import { computed, ref, watch } from 'vue'
  import { AppStore } from '@/store/app'
  import type { AppHost } from '@/store/app'
  import MkCertStore from '@/components/MkCert/MkCertStore'
  import { I18nT } from '@lang/index'
  import type { SoftInstalled } from '@shared/app'
  import { BrewStore } from '@/store/brew'
  import { ServiceActionStore } from '@/components/ServiceManager/EXT/store'
  import { shell } from '@/util/NodeFn'
  import { join } from '@/util/path-browserify'
  import { Loading } from '@element-plus/icons-vue'

  ServiceActionStore.fetchPath()

  const bin = ref('')

  const xtermDom = ref<HTMLElement>()

  const appStore = AppStore()
  const brewStore = BrewStore()

  const versions = computed(() => {
    return brewStore.module('mkcert').installed
  })

  const currentVersion = computed(() => {
    if (!versions.value.length) {
      return null
    }
    let find: any
    if (ServiceActionStore.appPath.length) {
      find = versions.value.find((v) => ServiceActionStore.isInAppEnv(v))
      if (find) {
        return find
      }
    }
    if (ServiceActionStore.allPath.length) {
      find = versions.value.find((v) => ServiceActionStore.isInEnv(v))
      if (find) {
        return find
      }
    }
    return versions.value[0]
  })

  watch(
    currentVersion,
    (v: SoftInstalled | null) => {
      if (v) {
        MkCertStore.fetchCARoot(v)
        bin.value = v.bin
      }
    },
    {
      immediate: true
    }
  )

  const doInstallCA = () => {
    MkCertStore.installCA(xtermDom as any, currentVersion.value!.bin)
  }

  const sslHosts = computed(() => {
    return appStore.hosts as AppHost[]
  })

  const certDefault = (host: AppHost) => {
    return join(window.Server.BaseDir!, 'CA', `${host.id}`, `CA-${host.id}.crt`)
  }

  const keyDefault = (host: AppHost) => {
    return join(window.Server.BaseDir!, 'CA', `${host.id}`, `CA-${host.id}.key`)
  }

  const doGenerate = (host: AppHost) => {
    MkCertStore.generateCert(host, xtermDom as any, currentVersion.value!.bin)
  }

  const doGenerateAll = () => {
    MkCertStore.generateCertsBulk([...sslHosts.value], xtermDom as any, currentVersion.value!.bin)
  }

  const resultOf = (host: AppHost) => {
    return MkCertStore.bulkResults.find((r) => r.hostId === host.id)
  }

  const summary = computed(() => {
    const list = MkCertStore.bulkResults
    if (!list.length) {
      return null
    }
    const ok = list.filter((r) => r.ok).length
    const fail = list.length - ok
    return {
      ok,
      fail,
      text: I18nT('mkcert.batchSummary', { ok, fail })
    }
  })
</script>
