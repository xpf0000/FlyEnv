<template>
  <div class="soft-index-panel main-right-panel">
    <el-radio-group v-model="tab" class="mt-3">
      <el-radio-button v-for="(label, index) in tabs" :key="index" :value="index" :label="label" />
    </el-radio-group>
    <div class="main-block">
      <Service v-if="tab === 0" :type-flag="typeFlag" :title="title">
        <template v-if="runningVersion" #tool-left>
          <el-tooltip content="打开 frps 管理面板" :show-after="600">
            <el-button
              style="color: #01cc74"
              class="button"
              link
              :loading="frpsController.opening"
              @click.stop="frpsController.openDashboard()"
            >
              <yb-icon style="width: 20px; height: 20px" :svg="import('@/svg/http.svg?raw')" />
            </el-button>
          </el-tooltip>
        </template>
      </Service>
      <Manager
        v-else-if="tab === 1"
        :type-flag="typeFlag"
        :title="title"
        :has-static="true"
        :show-brew-lib="false"
        :show-port-lib="false"
        url="https://github.com/fatedier/frp/releases"
      />
      <Config v-else-if="tab === 2" />
      <Logs v-else-if="tab === 3" />
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { computed } from 'vue'
  import { I18nT } from '@lang/index'
  import { AppModuleSetup } from '@/core/Module'
  import { BrewStore } from '@/store/brew'
  import Service from '@/components/ServiceManager/index.vue'
  import Manager from '@/components/VersionManager/index.vue'
  import Config from './Config.vue'
  import Logs from './Logs.vue'
  import { title, typeFlag } from './Module'
  import { frpsController } from './controller'

  const { tab, checkVersion } = AppModuleSetup(typeFlag)
  const module = BrewStore().module(typeFlag)
  const runningVersion = computed(() => module.installed.find((item) => item.run && !item.running))

  const tabs = computed(() => [
    I18nT('base.service'),
    I18nT('base.versionManager'),
    I18nT('base.configFile'),
    I18nT('base.log')
  ])

  checkVersion()
</script>
