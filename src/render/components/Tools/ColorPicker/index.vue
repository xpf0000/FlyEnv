<script setup lang="ts">
  import { ref } from 'vue'
  import { I18nT } from '@lang/index'
  import PalettePicker from './PalettePicker.vue'
  import ImageColorPicker from './ImageColorPicker.vue'
  import type { RgbColor } from './color'

  const pickedColor = ref<{ rgb: RgbColor; seq: number } | null>(null)
  let seq = 0

  const onImagePick = (rgb: RgbColor) => {
    seq += 1
    pickedColor.value = { rgb, seq }
  }
</script>

<template>
  <div class="host-edit tools">
    <div class="nav p-0">
      <div class="left">
        <span class="text-xl">{{ I18nT('tools.color-picker-title') }}</span>
        <slot name="like"></slot>
      </div>
    </div>

    <el-scrollbar class="flex-1">
      <div class="main-wapper flex flex-col gap-4 pb-6">
        <PalettePicker :external-color="pickedColor" />
        <ImageColorPicker @pick="onImagePick" />
      </div>
    </el-scrollbar>
  </div>
</template>
