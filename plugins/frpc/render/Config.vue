<template>
  <div v-loading="frpcController.loadingRaw" class="module-config">
    <el-alert
      v-if="frpcController.rawError"
      :title="frpcController.rawError"
      type="error"
      :closable="false"
    />
    <el-card v-if="profile">
      <template #header>{{ profile }}</template>
      <el-input
        v-model="content"
        type="textarea"
        :rows="20"
        :disabled="frpcController.working"
        :aria-label="t('tomlConfig')"
        spellcheck="false"
        class="font-mono"
      />
      <template #footer>
        <el-button
          type="primary"
          :loading="frpcController.working"
          :disabled="content === original"
          @click="save"
        >
          {{ I18nT('conf.save') }}
        </el-button>
      </template>
    </el-card>
  </div>
</template>

<script lang="ts" setup>
  import { t } from '../../frp-shared/lang/render'
  import { onBeforeUnmount, onMounted, ref } from 'vue'
  import { I18nT } from '@lang/index'
  import { frpcController } from './controller'

  const props = defineProps<{ name?: string }>()
  const profile = ref('')
  const content = ref('')
  const original = ref('')
  let mounted = true

  onBeforeUnmount(() => {
    mounted = false
  })

  onMounted(async () => {
    const raw = await frpcController.loadRaw(props.name || undefined)
    if (!mounted || !raw) return
    profile.value = raw.name
    original.value = raw.content
    content.value = raw.content
  })

  async function save() {
    const draft = content.value
    if (await frpcController.saveRaw(profile.value, original.value, draft)) original.value = draft
  }
</script>
