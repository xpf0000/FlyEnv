<script setup lang="ts">
  import { computed, nextTick, onUnmounted, ref } from 'vue'
  import { I18nT } from '@lang/index'
  import { MessageError } from '@/util/Element'
  import { formatHex, formatHsl, formatRgb, type RgbColor } from './color'
  import { copyColorText } from './copy'
  import {
    decodeImageToPixels,
    isSupportedImageFile,
    LOUPE_SIZE,
    renderLoupeCanvas,
    samplePixel,
    SUPPORTED_IMAGE_ACCEPT,
    SUPPORTED_IMAGE_LABEL
  } from './imageCanvas'
  import { useImageViewport, type ViewportPixelHit } from './useImageViewport'
  import PinnedColorList, { type PinnedColor } from './PinnedColorList.vue'

  type CursorSample = ViewportPixelHit & {
    rgb: RgbColor
    hex: string
    rgbText: string
    hslText: string
  }

  const MAX_PINNED = 12

  const emit = defineEmits<{
    pick: [rgb: RgbColor]
  }>()

  const fileInputRef = ref<HTMLInputElement>()
  const viewportRef = ref<HTMLElement>()
  const displayCanvasRef = ref<HTMLCanvasElement>()
  const loupeCanvasRef = ref<HTMLCanvasElement>()

  const isDragOver = ref(false)
  const isLoading = ref(false)
  const fileName = ref('')
  const imgWidth = ref(0)
  const imgHeight = ref(0)
  const hasImage = computed(() => imgWidth.value > 0 && imgHeight.value > 0)

  const cursorSample = ref<CursorSample | null>(null)
  const activeSample = ref<CursorSample | null>(null)
  const pinnedColors = ref<PinnedColor[]>([])

  let cachedPixels: Uint8ClampedArray | null = null
  let dragDepth = 0
  let loadingTimer: number | null = null

  const buildSample = (hit: ViewportPixelHit): CursorSample | null => {
    if (!cachedPixels) return null
    const rgb = samplePixel(cachedPixels, imgWidth.value, imgHeight.value, hit.px, hit.py)
    if (!rgb) return null
    return {
      ...hit,
      rgb,
      hex: formatHex(rgb),
      rgbText: formatRgb(rgb),
      hslText: formatHsl(rgb)
    }
  }

  const syncSampleUI = (sample: CursorSample) => {
    activeSample.value = sample
    if (loupeCanvasRef.value && cachedPixels) {
      renderLoupeCanvas(
        loupeCanvasRef.value,
        cachedPixels,
        imgWidth.value,
        imgHeight.value,
        sample.px,
        sample.py
      )
    }
  }

  const {
    zoom,
    panX,
    panY,
    spacePressed,
    isPanning,
    zoomPercent,
    canvasTransformStyle,
    fitToImage,
    resetViewport,
    zoomBy,
    onViewportWheel,
    onViewportPointerDown,
    onViewportPointerMove,
    onViewportPointerUp,
    onViewportPointerLeave
  } = useImageViewport({
    viewportRef,
    imgWidth,
    imgHeight,
    isLoading,
    onHover: (hit) => {
      const sample = hit ? buildSample(hit) : null
      cursorSample.value = sample
      if (sample) syncSampleUI(sample)
    },
    onClick: (hit) => {
      const sample = buildSample(hit)
      if (!sample) return
      syncSampleUI(sample)
      const existingIdx = pinnedColors.value.findIndex((c) => c.hex === sample.hex)
      if (existingIdx >= 0) pinnedColors.value.splice(existingIdx, 1)
      pinnedColors.value.unshift({ hex: sample.hex, rgb: sample.rgb })
      if (pinnedColors.value.length > MAX_PINNED) {
        pinnedColors.value.length = MAX_PINNED
      }
      void copyColorText(sample.hex)
      emit('pick', sample.rgb)
    }
  })

  const clearImage = () => {
    if (isLoading.value) return
    resetViewport()
    cachedPixels = null
    imgWidth.value = 0
    imgHeight.value = 0
    fileName.value = ''
    cursorSample.value = null
    activeSample.value = null
    loupeCanvasRef.value?.getContext('2d')?.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)
    if (displayCanvasRef.value) {
      displayCanvasRef.value.width = 0
      displayCanvasRef.value.height = 0
    }
  }

  const loadImageFile = async (file: File) => {
    if (!isSupportedImageFile(file)) {
      MessageError(I18nT('tools.color-picker-unsupported-format'))
      return
    }

    if (loadingTimer !== null) window.clearTimeout(loadingTimer)
    loadingTimer = window.setTimeout(() => {
      isLoading.value = true
    }, 150)

    try {
      const decoded = await decodeImageToPixels(file)
      cachedPixels = decoded.pixels
      imgWidth.value = decoded.width
      imgHeight.value = decoded.height
      fileName.value = file.name || 'image.png'
      cursorSample.value = null
      activeSample.value = null
      loupeCanvasRef.value?.getContext('2d')?.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)

      await nextTick()
      const displayCanvas = displayCanvasRef.value
      if (displayCanvas) {
        displayCanvas.width = decoded.width
        displayCanvas.height = decoded.height
        const dCtx = displayCanvas.getContext('2d')
        dCtx?.clearRect(0, 0, decoded.width, decoded.height)
        dCtx?.drawImage(decoded.canvas, 0, 0)
      }
      fitToImage()
    } catch {
      MessageError(I18nT('tools.color-picker-decode-failed'))
    } finally {
      if (loadingTimer !== null) {
        window.clearTimeout(loadingTimer)
        loadingTimer = null
      }
      isLoading.value = false
    }
  }

  const onFileInputChange = (e: Event) => {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (file) void loadImageFile(file)
  }

  const onDragEnter = (e: DragEvent) => {
    e.preventDefault()
    dragDepth += 1
    isDragOver.value = true
  }

  const onDragOver = (e: DragEvent) => {
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }

  const onDragLeave = (e: DragEvent) => {
    e.preventDefault()
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) isDragOver.value = false
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    dragDepth = 0
    isDragOver.value = false
    if (isLoading.value) return
    const file = e.dataTransfer?.files?.[0]
    if (file) void loadImageFile(file)
  }

  const onSelectPinned = (chip: PinnedColor) => {
    void copyColorText(chip.hex)
    emit('pick', chip.rgb)
  }

  onUnmounted(() => {
    if (loadingTimer !== null) window.clearTimeout(loadingTimer)
    cachedPixels = null
  })

  const crosshairStyle = computed(() => {
    if (!cursorSample.value) return {}
    const size = Math.max(10, Math.min(28, zoom.value))
    return {
      left: `${panX.value + (cursorSample.value.px + 0.5) * zoom.value}px`,
      top: `${panY.value + (cursorSample.value.py + 0.5) * zoom.value}px`,
      width: `${size}px`,
      height: `${size}px`
    }
  })

  const tooltipStyle = computed(() => {
    const sample = cursorSample.value
    const vp = viewportRef.value
    if (!sample || !vp) return {}
    const rect = vp.getBoundingClientRect()
    const flipX = sample.viewportX + 220 > rect.width
    const flipY = sample.viewportY + 120 > rect.height
    return {
      left: `${sample.viewportX + (flipX ? -16 : 16)}px`,
      top: `${sample.viewportY + (flipY ? -16 : 16)}px`,
      transform: `translate(${flipX ? '-100%' : '0'}, ${flipY ? '-100%' : '0'})`
    }
  })

  const valueRows = computed(() => [
    { key: 'hex', label: 'HEX', value: activeSample.value?.hex ?? '—' },
    { key: 'rgb', label: 'RGB', value: activeSample.value?.rgbText ?? '—' },
    { key: 'hsl', label: 'HSL', value: activeSample.value?.hslText ?? '—' }
  ])
</script>

<template>
  <el-card
    shadow="never"
    class="color-picker-card transition-colors"
    :class="{ 'ring-2 ring-blue-500': isDragOver }"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <input
      ref="fileInputRef"
      type="file"
      :accept="SUPPORTED_IMAGE_ACCEPT"
      class="hidden"
      @change="onFileInputChange"
    />

    <!-- Toolbar -->
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-3">
        <span class="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
          {{ I18nT('tools.color-picker-pick-from-image') }}
        </span>
        <el-button
          type="primary"
          size="small"
          :disabled="isLoading"
          @click="!isLoading && fileInputRef?.click()"
        >
          {{ I18nT('tools.color-picker-open-image') }}
        </el-button>
        <el-button v-if="hasImage" size="small" :disabled="isLoading" @click="clearImage">
          {{ I18nT('tools.color-picker-clear-image') }}
        </el-button>
        <span class="text-xs text-slate-500 dark:text-slate-400">
          {{ I18nT('tools.color-picker-drop-hint') }}
        </span>
      </div>
      <span class="text-xs text-slate-400 dark:text-slate-500"> {{ SUPPORTED_IMAGE_LABEL }} </span>
    </div>

    <!-- Main workspace -->
    <div class="flex flex-col gap-5 lg:flex-row">
      <!-- Left: Viewport + Zoom bar -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div
          ref="viewportRef"
          class="relative h-[400px] w-full select-none overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
          :class="{
            'cursor-grab': hasImage && spacePressed && !isPanning,
            'cursor-grabbing': hasImage && isPanning,
            'cursor-crosshair': hasImage && !spacePressed && !isPanning,
            'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20': isDragOver
          }"
          @pointerdown="onViewportPointerDown"
          @pointermove="onViewportPointerMove"
          @pointerup="onViewportPointerUp"
          @pointercancel="onViewportPointerUp"
          @pointerleave="onViewportPointerLeave"
          @wheel="onViewportWheel"
        >
          <div
            v-if="!hasImage && !isLoading"
            class="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center"
          >
            <div class="text-sm font-medium text-slate-600 dark:text-slate-300">
              {{ I18nT('tools.color-picker-drop-empty-title') }}
            </div>
            <div class="text-xs text-slate-400 dark:text-slate-500">
              {{ SUPPORTED_IMAGE_LABEL }}
            </div>
          </div>

          <div
            v-show="hasImage"
            class="checkerboard-bg pointer-events-none absolute left-0 top-0"
            :style="{
              width: `${imgWidth}px`,
              height: `${imgHeight}px`,
              ...canvasTransformStyle
            }"
          >
            <canvas ref="displayCanvasRef" class="block h-full w-full"></canvas>
          </div>

          <div
            v-if="hasImage && cursorSample"
            class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 border border-slate-900 ring-1 ring-white"
            :style="crosshairStyle"
          ></div>

          <div
            v-if="hasImage && cursorSample"
            class="pointer-events-none absolute z-10 w-52 rounded-lg bg-slate-900/95 p-3 text-xs text-white shadow-xl"
            :style="tooltipStyle"
          >
            <div class="mb-2 flex items-center gap-2.5">
              <div
                class="h-6 w-6 flex-shrink-0 rounded border border-white/25"
                :style="{ backgroundColor: cursorSample.hex }"
              ></div>
              <span class="font-mono text-sm font-semibold">{{ cursorSample.hex }}</span>
            </div>
            <div class="space-y-0.5 font-mono text-[11px] text-slate-300">
              <div>{{ cursorSample.rgbText }}</div>
              <div>{{ cursorSample.hslText }}</div>
            </div>
            <div class="mt-2 text-[11px] text-slate-400">
              {{ I18nT('tools.color-picker-click-to-pin') }}
            </div>
          </div>

          <div
            v-if="isLoading"
            class="absolute inset-0 z-20 flex items-center justify-center bg-white/70 text-sm font-medium text-slate-700 backdrop-blur-[1px] dark:bg-slate-900/70 dark:text-slate-200"
          >
            {{ I18nT('tools.color-picker-loading') }}
          </div>
        </div>

        <!-- Zoom bar -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <el-button size="small" :disabled="!hasImage || isLoading" @click="zoomBy(1 / 1.25)">
              −
            </el-button>
            <span class="w-12 text-center font-mono text-xs text-slate-600 dark:text-slate-300">
              {{ hasImage ? zoomPercent : '—' }}
            </span>
            <el-button size="small" :disabled="!hasImage || isLoading" @click="zoomBy(1.25)">
              +
            </el-button>
            <el-button size="small" :disabled="!hasImage || isLoading" @click="fitToImage">
              {{ I18nT('tools.color-picker-fit') }}
            </el-button>
          </div>
          <div class="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
            {{ hasImage ? `${fileName} · ${imgWidth} × ${imgHeight}` : '—' }}
          </div>
        </div>
      </div>

      <!-- Right: Loupe, Values, Pinned -->
      <div class="flex w-full flex-col gap-4 lg:w-60 lg:flex-shrink-0">
        <div class="flex flex-col gap-2">
          <div class="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
            {{ I18nT('tools.color-picker-under-cursor') }}
          </div>
          <div class="flex flex-col items-center gap-1.5">
            <div
              class="h-[144px] w-[144px] overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-900"
            >
              <canvas
                ref="loupeCanvasRef"
                :width="LOUPE_SIZE"
                :height="LOUPE_SIZE"
                class="block h-[144px] w-[144px]"
              ></canvas>
            </div>
            <div class="font-mono text-xs text-slate-500 dark:text-slate-400">
              {{ activeSample ? `x ${activeSample.px} · y ${activeSample.py} · sRGB` : '—' }}
            </div>
          </div>
        </div>

        <div class="divide-y divide-slate-100 dark:divide-slate-700/70">
          <div
            v-for="row in valueRows"
            :key="row.key"
            class="flex items-center justify-between gap-2 py-2 first:pt-0"
          >
            <span class="w-8 flex-shrink-0 text-xs font-medium text-slate-500 dark:text-slate-400">
              {{ row.label }}
            </span>
            <span
              class="min-w-0 flex-1 truncate text-right font-mono text-xs text-slate-800 dark:text-slate-100"
            >
              {{ row.value }}
            </span>
          </div>
        </div>

        <PinnedColorList
          :colors="pinnedColors"
          @select="onSelectPinned"
          @remove="(hex) => (pinnedColors = pinnedColors.filter((c) => c.hex !== hex))"
          @clear="pinnedColors = []"
        />
      </div>
    </div>
  </el-card>
</template>

<style scoped>
  .checkerboard-bg {
    background-color: #ffffff;
    background-image:
      linear-gradient(45deg, #e2e8f0 25%, transparent 25%),
      linear-gradient(-45deg, #e2e8f0 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #e2e8f0 75%),
      linear-gradient(-45deg, transparent 75%, #e2e8f0 75%);
    background-size: 16px 16px;
    background-position:
      0 0,
      0 8px,
      8px -8px,
      -8px 0;
  }
</style>
