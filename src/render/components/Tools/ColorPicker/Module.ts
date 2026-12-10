import { defineAsyncComponent, markRaw } from 'vue'
import type { AppToolModuleItem } from '@/core/type'
import { I18nT } from '@lang/index'

const module: AppToolModuleItem = {
  id: 'color-picker',
  type: 'Images',
  label: () => I18nT('tools.color-picker-title'),
  icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m11 7 6 6"/><path d="M4 16 14.3 5.7a1 1 0 0 1 1.4 0l2.6 2.6a1 1 0 0 1 0 1.4L8 20H4v-4Z"/><path d="m13 5 4 4"/></g></svg>',
  index: 3,
  component: markRaw(defineAsyncComponent(() => import('./index.vue')))
}
export default module
