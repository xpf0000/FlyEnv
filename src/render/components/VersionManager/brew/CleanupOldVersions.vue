<template>
  <el-popconfirm
    v-if="snapshot && snapshot.reason !== 'identity' && snapshot.installedVersions.length > 1"
    :key="snapshot.fingerprint"
    :title="I18nT('versionmanager.brewCleanupWarning', { formula: snapshot.formula })"
    :confirm-button-text="I18nT('versionmanager.brewCleanup')"
    :cancel-button-text="I18nT('base.cancel')"
    :width="340"
    @confirm="snapshot && !disabled && emit('confirm', snapshot)"
  >
    <template #reference>
      <el-button type="warning" link :disabled="disabled">{{
        I18nT('versionmanager.brewCleanup')
      }}</el-button>
    </template>
  </el-popconfirm>
</template>

<script lang="ts" setup>
  import { I18nT } from '@lang/index'
  import type { BrewFormulaSnapshot } from '@fork/module/Brew/UpgradeTypes'
  defineProps<{ snapshot?: BrewFormulaSnapshot; disabled: boolean }>()
  const emit = defineEmits<{ confirm: [snapshot: BrewFormulaSnapshot] }>()
</script>
