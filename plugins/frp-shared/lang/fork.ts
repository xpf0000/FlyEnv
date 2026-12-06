import { AppI18n } from '@lang/runtime'
import { createFrpT } from './index'

export const t = createFrpT(() => AppI18n?.()?.global?.locale ?? 'en')
