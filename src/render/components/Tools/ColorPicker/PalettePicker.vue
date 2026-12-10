<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { I18nT } from '@lang/index'
  import { useRafThrottle } from './useRafThrottle'
  import {
    clamp,
    formatHex,
    formatHsl,
    formatRgb,
    hsvToRgb,
    parseHexInput,
    parseHslInput,
    parseRgbInput,
    rgbToHsv,
    type HsvColor,
    type RgbColor
  } from './color'
  import { copyColorText } from './copy'

  type ColorField = 'hex' | 'rgb' | 'hsl'

  const props = defineProps<{
    externalColor?: { rgb: RgbColor; seq: number } | null
  }>()

  // Default #3B82F6 matching the design reference
  const hsv = reactive<HsvColor>(rgbToHsv({ r: 59, g: 130, b: 246 }))

  const svRef = ref<HTMLElement>()
  const hueRef = ref<HTMLElement>()
  const focusedField = ref<ColorField | null>(null)

  const rgb = computed(() => hsvToRgb(hsv))
  const hexText = computed(() => formatHex(rgb.value))
  const rgbText = computed(() => formatRgb(rgb.value))
  const hslText = computed(() => formatHsl(rgb.value))

  const hexDraft = ref(hexText.value)
  const rgbDraft = ref(rgbText.value)
  const hslDraft = ref(hslText.value)

  const syncDrafts = (skip?: ColorField | null) => {
    if (skip !== 'hex') hexDraft.value = hexText.value
    if (skip !== 'rgb') rgbDraft.value = rgbText.value
    if (skip !== 'hsl') hslDraft.value = hslText.value
  }

  watch([hexText, rgbText, hslText], () => {
    syncDrafts(focusedField.value)
  })

  const applyParsedRgb = (parsed: RgbColor, sourceField: ColorField) => {
    const next = rgbToHsv(parsed)
    // Preserve current hue when color is achromatic (black/white/gray)
    if (next.s !== 0 && next.v !== 0) {
      hsv.h = next.h
    }
    hsv.s = next.s
    hsv.v = next.v
    syncDrafts(sourceField)
  }

  watch(
    () => props.externalColor?.seq,
    () => {
      if (!props.externalColor) return
      const next = rgbToHsv(props.externalColor.rgb)
      if (next.s !== 0 && next.v !== 0) {
        hsv.h = next.h
      }
      hsv.s = next.s
      hsv.v = next.v
      syncDrafts(null)
    }
  )

  const onFieldInput = (field: ColorField, value: string) => {
    if (field === 'hex') {
      hexDraft.value = value
      const parsed = parseHexInput(value)
      if (parsed) applyParsedRgb(parsed, 'hex')
    } else if (field === 'rgb') {
      rgbDraft.value = value
      const parsed = parseRgbInput(value)
      if (parsed) applyParsedRgb(parsed, 'rgb')
    } else {
      hslDraft.value = value
      const parsed = parseHslInput(value)
      if (parsed) applyParsedRgb(parsed, 'hsl')
    }
  }

  const commitField = () => {
    focusedField.value = null
    syncDrafts(null)
  }

  const { schedule: scheduleFrame } = useRafThrottle()

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const el = svRef.value
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const s = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100)
    const v = clamp((1 - (clientY - rect.top) / rect.height) * 100, 0, 100)
    hsv.s = s
    hsv.v = v
  }

  const updateHueFromPointer = (clientX: number) => {
    const el = hueRef.value
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const h = clamp(((clientX - rect.left) / rect.width) * 360, 0, 360)
    hsv.h = h
  }

  const dragging = ref<'sv' | 'hue' | null>(null)

  const onSvPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    const el = svRef.value
    if (!el) return
    el.focus()
    el.setPointerCapture(e.pointerId)
    dragging.value = 'sv'
    scheduleFrame(() => updateSvFromPointer(e.clientX, e.clientY))
  }

  const onSvPointerMove = (e: PointerEvent) => {
    if (dragging.value !== 'sv') return
    const { clientX, clientY } = e
    scheduleFrame(() => updateSvFromPointer(clientX, clientY))
  }

  const onHuePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    const el = hueRef.value
    if (!el) return
    el.focus()
    el.setPointerCapture(e.pointerId)
    dragging.value = 'hue'
    scheduleFrame(() => updateHueFromPointer(e.clientX))
  }

  const onHuePointerMove = (e: PointerEvent) => {
    if (dragging.value !== 'hue') return
    const { clientX } = e
    scheduleFrame(() => updateHueFromPointer(clientX))
  }

  const endDrag = (e: PointerEvent) => {
    if (!dragging.value) return
    const target = e.currentTarget as HTMLElement | null
    if (target?.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId)
    }
    dragging.value = null
  }

  const onSvKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      hsv.s = clamp(hsv.s - step, 0, 100)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      hsv.s = clamp(hsv.s + step, 0, 100)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      hsv.v = clamp(hsv.v + step, 0, 100)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      hsv.v = clamp(hsv.v - step, 0, 100)
    }
  }

  const onHueKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault()
      hsv.h = clamp(hsv.h - step, 0, 360)
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault()
      hsv.h = clamp(hsv.h + step, 0, 360)
    }
  }

  const svBackgroundStyle = computed(() => ({
    backgroundColor: `hsl(${hsv.h}, 100%, 50%)`
  }))

  const svHandleStyle = computed(() => ({
    left: `${hsv.s}%`,
    top: `${100 - hsv.v}%`,
    backgroundColor: hexText.value
  }))

  const hueHandleStyle = computed(() => ({
    left: `${(hsv.h / 360) * 100}%`,
    backgroundColor: `hsl(${hsv.h}, 100%, 50%)`
  }))

  const rows = computed(() => [
    { key: 'hex' as const, label: 'HEX', value: hexDraft.value, copyValue: hexText.value },
    { key: 'rgb' as const, label: 'RGB', value: rgbDraft.value, copyValue: rgbText.value },
    { key: 'hsl' as const, label: 'HSL', value: hslDraft.value, copyValue: hslText.value }
  ])
</script>

<template>
  <el-card shadow="never" class="color-picker-card">
    <div class="flex flex-col gap-6 md:flex-row md:items-start md:gap-8">
      <div class="flex w-full flex-col gap-3 md:w-[360px] lg:w-[420px] md:flex-shrink-0">
        <div class="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
          {{ I18nT('tools.color-picker-palette') }}
        </div>

        <div
          ref="svRef"
          tabindex="0"
          role="slider"
          aria-label="Saturation and brightness"
          :aria-valuetext="`Saturation ${Math.round(hsv.s)}%, Brightness ${Math.round(hsv.v)}%`"
          class="relative h-48 w-full cursor-crosshair select-none rounded-lg border border-slate-200 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-700"
          @pointerdown="onSvPointerDown"
          @pointermove="onSvPointerMove"
          @pointerup="endDrag"
          @pointercancel="endDrag"
          @keydown="onSvKeyDown"
        >
          <div
            class="pointer-events-none absolute inset-0 overflow-hidden rounded-lg"
            :style="svBackgroundStyle"
          >
            <div
              class="absolute inset-0"
              style="background: linear-gradient(to right, #ffffff, rgba(255, 255, 255, 0))"
            ></div>
            <div
              class="absolute inset-0"
              style="background: linear-gradient(to bottom, rgba(0, 0, 0, 0), #000000)"
            ></div>
          </div>
          <div
            class="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
            :style="svHandleStyle"
          ></div>
        </div>

        <div
          ref="hueRef"
          tabindex="0"
          role="slider"
          aria-label="Hue"
          :aria-valuemin="0"
          :aria-valuemax="360"
          :aria-valuenow="Math.round(hsv.h)"
          class="relative h-3.5 w-full cursor-pointer select-none rounded-full border border-slate-200 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-700"
          style="
            background: linear-gradient(
              to right,
              #ff0000 0%,
              #ffff00 17%,
              #00ff00 33%,
              #00ffff 50%,
              #0000ff 67%,
              #ff00ff 83%,
              #ff0000 100%
            );
          "
          @pointerdown="onHuePointerDown"
          @pointermove="onHuePointerMove"
          @pointerup="endDrag"
          @pointercancel="endDrag"
          @keydown="onHueKeyDown"
        >
          <div
            class="pointer-events-none absolute top-1/2 h-4.5 w-4.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
            style="width: 18px; height: 18px"
            :style="hueHandleStyle"
          ></div>
        </div>
      </div>

      <div class="flex min-w-0 flex-1 max-w-2xl flex-col gap-3">
        <div class="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
          {{ I18nT('tools.color-picker-selected-color') }}
        </div>

        <div class="flex flex-col gap-5 sm:flex-row sm:items-stretch md:h-[218px]">
          <div
            class="h-24 w-full flex-shrink-0 rounded-xl border border-slate-200 shadow-inner dark:border-slate-700 sm:h-[218px] sm:w-[218px]"
            :style="{ backgroundColor: hexText }"
          ></div>

          <div class="flex min-w-0 flex-1 max-w-[380px] flex-col justify-between gap-3">
            <div v-for="row in rows" :key="row.key" class="flex items-center gap-3">
              <span
                class="w-9 flex-shrink-0 text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                {{ row.label }}
              </span>
              <input
                :value="row.value"
                type="text"
                spellcheck="false"
                class="min-w-0 flex-1 rounded-md border border-slate-200/80 bg-slate-50/70 px-3 py-2 font-mono text-sm text-slate-800 outline-none transition-colors hover:border-slate-300 focus:border-blue-500 focus:bg-white focus:ring-1 focus:ring-blue-500 dark:border-slate-700/70 dark:bg-slate-800/50 dark:text-slate-100 dark:hover:border-slate-600 dark:focus:border-blue-500 dark:focus:bg-slate-800"
                @focus="focusedField = row.key"
                @input="onFieldInput(row.key, ($event.target as HTMLInputElement).value)"
                @blur="commitField()"
                @keydown.enter="($event.target as HTMLInputElement).blur()"
              />
              <el-button size="small" @click="copyColorText(row.copyValue)">
                {{ I18nT('tools.color-picker-copy') }}
              </el-button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </el-card>
</template>
