<template>
  <Conf
    v-if="frpsController.configPath"
    :type-flag="typeFlag"
    :file="frpsController.configPath"
    file-ext="toml"
    config-language="ini"
    :show-commond="false"
    :show-load-default="false"
  />
  <div v-else v-loading="frpsController.preparing" class="module-config">
    <el-alert
      v-if="frpsController.configError"
      :title="frpsController.configError"
      type="error"
      :closable="false"
    />
  </div>
</template>

<script lang="ts" setup>
  import { onMounted } from 'vue'
  import Conf from '@/components/Conf/index.vue'
  import { typeFlag } from './Module'
  import { frpsController } from './controller'

  onMounted(() => frpsController.prepareConfig())
</script>
