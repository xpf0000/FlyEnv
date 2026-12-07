<template>
  <Conf
    v-if="file"
    :file="file"
    :type-flag="typeFlag"
    file-ext="toml"
    config-language="ini"
    :show-commond="false"
    :show-load-default="false"
  />
  <div v-else v-loading="frpcController.loadingConfigs" class="module-config">
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
  </div>
</template>

<script lang="ts" setup>
  import { onMounted, ref } from 'vue'
  import { t } from '../../frp-shared/lang/render'
  import Conf from '@/components/Conf/index.vue'
  import { frpcController } from './controller'
  import { typeFlag } from './Module'

  const props = defineProps<{ name?: string }>()
  const file = ref('')
  const error = ref('')
  onMounted(async () => {
    const rows = await frpcController.loadConfigs()
    const profile = rows?.find((row) => (props.name ? row.name === props.name : row.active))
    if (profile) file.value = profile.path
    else error.value = frpcController.configError || t('fileMissing')
  })
</script>
