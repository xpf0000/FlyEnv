import { computed, onMounted, onUnmounted, ref, type Ref } from 'vue'
import { clamp } from './color'
import { useRafThrottle } from './useRafThrottle'

export type ViewportPixelHit = {
  px: number
  py: number
  viewportX: number
  viewportY: number
}

type UseImageViewportOptions = {
  viewportRef: Ref<HTMLElement | undefined>
  imgWidth: Ref<number>
  imgHeight: Ref<number>
  isLoading: Ref<boolean>
  onHover: (hit: ViewportPixelHit | null) => void
  onClick: (hit: ViewportPixelHit) => void
}

const MAX_ZOOM = 16

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

export function useImageViewport(options: UseImageViewportOptions) {
  const { viewportRef, imgWidth, imgHeight, isLoading, onHover, onClick } = options
  const { schedule: scheduleHover, cancel: cancelHover } = useRafThrottle()

  const zoom = ref(1)
  const minZoom = ref(0.1)
  const panX = ref(0)
  const panY = ref(0)
  const spacePressed = ref(false)
  const isPanning = ref(false)

  const pointer = {
    active: false,
    id: -1,
    button: 0,
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    moved: false,
    forcePan: false
  }

  const hasImage = computed(() => imgWidth.value > 0 && imgHeight.value > 0)
  const zoomPercent = computed(() => `${Math.round(zoom.value * 100)}%`)

  const canvasTransformStyle = computed(() => ({
    transform: `translate(${panX.value}px, ${panY.value}px) scale(${zoom.value})`,
    transformOrigin: '0 0',
    imageRendering: zoom.value > 1 ? ('pixelated' as const) : ('auto' as const)
  }))

  const clientToImagePixel = (clientX: number, clientY: number): ViewportPixelHit | null => {
    const vp = viewportRef.value
    if (!vp || !hasImage.value) return null
    const rect = vp.getBoundingClientRect()
    const viewportX = clientX - rect.left
    const viewportY = clientY - rect.top
    const imgX = (viewportX - panX.value) / zoom.value
    const imgY = (viewportY - panY.value) / zoom.value
    if (imgX < 0 || imgY < 0 || imgX >= imgWidth.value || imgY >= imgHeight.value) {
      return null
    }
    return {
      px: clamp(Math.floor(imgX), 0, imgWidth.value - 1),
      py: clamp(Math.floor(imgY), 0, imgHeight.value - 1),
      viewportX,
      viewportY
    }
  }

  const fitToImage = () => {
    const vp = viewportRef.value
    const w = imgWidth.value
    const h = imgHeight.value
    if (!vp || w <= 0 || h <= 0) return
    const rect = vp.getBoundingClientRect()
    const pad = 24
    const availW = Math.max(64, rect.width - pad)
    const availH = Math.max(64, rect.height - pad)
    const fit = Math.max(0.05, Math.min(1, availW / w, availH / h))
    minZoom.value = Math.min(fit, 0.25)
    zoom.value = fit
    panX.value = (rect.width - w * fit) / 2
    panY.value = (rect.height - h * fit) / 2
  }

  const resetViewport = () => {
    cancelHover()
    zoom.value = 1
    minZoom.value = 0.1
    panX.value = 0
    panY.value = 0
    isPanning.value = false
    pointer.active = false
  }

  const zoomAt = (nextZoom: number, anchorX?: number, anchorY?: number) => {
    const vp = viewportRef.value
    if (!vp || !hasImage.value) return
    const clamped = clamp(nextZoom, minZoom.value, MAX_ZOOM)
    const rect = vp.getBoundingClientRect()
    const ax = anchorX ?? rect.width / 2
    const ay = anchorY ?? rect.height / 2
    const ratio = clamped / zoom.value
    panX.value = ax - (ax - panX.value) * ratio
    panY.value = ay - (ay - panY.value) * ratio
    zoom.value = clamped
  }

  const zoomBy = (factor: number) => {
    zoomAt(zoom.value * factor)
  }

  const onViewportWheel = (e: WheelEvent) => {
    if (!hasImage.value || isLoading.value) return
    e.preventDefault()
    const vp = viewportRef.value
    if (!vp) return
    const rect = vp.getBoundingClientRect()
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2
    zoomAt(zoom.value * factor, e.clientX - rect.left, e.clientY - rect.top)
  }

  const onViewportPointerDown = (e: PointerEvent) => {
    if (!hasImage.value || isLoading.value) return
    if (e.button !== 0 && e.button !== 1) return
    const vp = viewportRef.value
    if (!vp) return

    vp.setPointerCapture(e.pointerId)
    pointer.active = true
    pointer.id = e.pointerId
    pointer.button = e.button
    pointer.startX = e.clientX
    pointer.startY = e.clientY
    pointer.startPanX = panX.value
    pointer.startPanY = panY.value
    pointer.moved = false
    pointer.forcePan = e.button === 1 || spacePressed.value
    if (pointer.forcePan) {
      isPanning.value = true
    }
  }

  const onViewportPointerMove = (e: PointerEvent) => {
    if (!hasImage.value || isLoading.value) return
    if (pointer.active && pointer.id === e.pointerId) {
      const dx = e.clientX - pointer.startX
      const dy = e.clientY - pointer.startY
      if (!pointer.moved && Math.hypot(dx, dy) > 4) {
        pointer.moved = true
        isPanning.value = true
      }
      if (pointer.moved || pointer.forcePan) {
        panX.value = pointer.startPanX + dx
        panY.value = pointer.startPanY + dy
        onHover(null)
        return
      }
    }
    if (!isPanning.value) {
      const { clientX, clientY } = e
      scheduleHover(() => onHover(clientToImagePixel(clientX, clientY)))
    }
  }

  const onViewportPointerUp = (e: PointerEvent) => {
    if (!pointer.active || pointer.id !== e.pointerId) return
    const vp = viewportRef.value
    if (vp?.hasPointerCapture(e.pointerId)) {
      vp.releasePointerCapture(e.pointerId)
    }
    const wasClick = !pointer.moved && !pointer.forcePan && pointer.button === 0
    pointer.active = false
    isPanning.value = false

    if (wasClick) {
      const hit = clientToImagePixel(e.clientX, e.clientY)
      if (hit) onClick(hit)
    }
  }

  const onViewportPointerLeave = () => {
    if (!pointer.active) {
      onHover(null)
    }
  }

  const onWindowKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Space' && !isEditableTarget(e.target)) {
      spacePressed.value = true
    }
  }

  const onWindowKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') {
      spacePressed.value = false
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onWindowKeyDown)
    window.addEventListener('keyup', onWindowKeyUp)
  })

  onUnmounted(() => {
    window.removeEventListener('keydown', onWindowKeyDown)
    window.removeEventListener('keyup', onWindowKeyUp)
  })

  return {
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
  }
}
