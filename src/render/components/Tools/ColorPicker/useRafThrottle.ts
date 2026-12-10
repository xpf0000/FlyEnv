import { onUnmounted } from 'vue'

/**
 * Coalesces rapid pointer/scroll updates to at most one execution per animation frame.
 */
export function useRafThrottle() {
  let rafId = 0
  let pendingTask: (() => void) | null = null

  const schedule = (fn: () => void) => {
    pendingTask = fn
    if (rafId) return
    rafId = window.requestAnimationFrame(() => {
      rafId = 0
      const task = pendingTask
      pendingTask = null
      task?.()
    })
  }

  const cancel = () => {
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    pendingTask = null
  }

  onUnmounted(cancel)

  return { schedule, cancel }
}
