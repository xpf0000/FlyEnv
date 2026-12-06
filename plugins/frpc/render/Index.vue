<template>
  <div class="soft-index-panel main-right-panel">
    <el-radio-group v-model="tab" class="mt-3">
      <el-radio-button v-for="(label, index) in tabs" :key="index" :value="index" :label="label" />
    </el-radio-group>
    <div class="main-block">
      <Service v-if="tab === 0" :type-flag="typeFlag" :title="title" />
      <Manager
        v-else-if="tab === 1"
        :type-flag="typeFlag"
        :title="title"
        :has-static="true"
        :show-brew-lib="false"
        :show-port-lib="false"
        url="https://github.com/fatedier/frp/releases"
      />
      <Proxies v-else-if="tab === 2" />
      <ConfigList v-else-if="tab === 3" @edit="openConfig" />
      <Config v-else-if="tab === 4" :key="configName" :name="configName" />
      <Logs v-else-if="tab === 5" />
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { t } from '../../frp-shared/lang/render'
  import { computed, ref, watch } from 'vue'
  import { I18nT } from '@lang/index'
  import { AppModuleSetup } from '@/core/Module'
  import Service from '@/components/ServiceManager/index.vue'
  import Manager from '@/components/VersionManager/index.vue'
  import Proxies from './Proxies.vue'
  import ConfigList from './ConfigList.vue'
  import Config from './Config.vue'
  import Logs from './Logs.vue'
  import { title, typeFlag } from './Module'

  const { tab, checkVersion } = AppModuleSetup(typeFlag)
  const configName = ref('')
  watch(tab, (next) => {
    if (next !== 4) configName.value = ''
  })

  function openConfig(name: string) {
    configName.value = name
    tab.value = 4
  }

  const tabs = computed(() => [
    I18nT('base.service'),
    I18nT('base.versionManager'),
    t('proxies'),
    t('profiles'),
    I18nT('base.configFile'),
    I18nT('base.log')
  ])

  checkVersion()
</script>
