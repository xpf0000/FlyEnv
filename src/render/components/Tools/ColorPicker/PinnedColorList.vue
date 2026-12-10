<script setup lang="ts">
  import { I18nT } from '@lang/index'
  import type { RgbColor } from './color'

  export type PinnedColor = {
    hex: string
    rgb: RgbColor
  }

  defineProps<{
    colors: PinnedColor[]
  }>()

  const emit = defineEmits<{
    select: [chip: PinnedColor]
    remove: [hex: string]
    clear: []
  }>()
</script>

<template>
  <div class="flex flex-col gap-2 border-t border-slate-100 pt-3 dark:border-slate-700/70">
    <div class="flex items-center justify-between">
      <span class="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
        {{ I18nT('tools.color-picker-pinned') }}
      </span>
      <el-button v-if="colors.length > 0" size="small" link type="danger" @click="emit('clear')">
        {{ I18nT('tools.color-picker-clear') }}
      </el-button>
    </div>

    <div v-if="colors.length > 0" class="grid grid-cols-4 gap-2">
      <div
        v-for="chip in colors"
        :key="chip.hex"
        class="group relative flex cursor-pointer flex-col items-center gap-1"
        @click="emit('select', chip)"
      >
        <div
          class="h-8 w-11 rounded border border-slate-200 shadow-sm transition-transform group-hover:scale-105 dark:border-slate-600"
          :style="{ backgroundColor: chip.hex }"
        ></div>
        <span class="font-mono text-[10px] text-slate-600 dark:text-slate-300">
          {{ chip.hex.slice(1) }}
        </span>
        <button
          type="button"
          aria-label="Remove pinned color"
          class="absolute -right-1.5 -top-1.5 hidden h-4 w-4 items-center justify-center rounded-full bg-slate-800 text-[10px] leading-none text-white shadow group-hover:flex"
          @click.stop="emit('remove', chip.hex)"
        >
          ×
        </button>
      </div>
    </div>
    <div v-else class="text-xs text-slate-400 dark:text-slate-500">—</div>
  </div>
</template>
