import { defineAsyncComponent } from 'vue'
import type { AllAppModule, AppModuleItem } from '@/core/type'
import { frpsModuleId } from '../config'

export const typeFlag = frpsModuleId as AllAppModule
export const title = 'frp Server'
export const icon = () => import('./icon.svg?raw')

export default {
  moduleType: 'networkTunnel',
  typeFlag,
  label: title,
  icon: icon(),
  index: defineAsyncComponent(() => import('./Index.vue')),
  aside: defineAsyncComponent(() => import('./aside.vue')),
  asideIndex: 76,
  isService: true,
  isTray: true,
  platform: ['Windows', 'macOS', 'Linux']
} as AppModuleItem
