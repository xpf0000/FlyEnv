import { AppI18n } from '@lang/index'
import { createFrpT } from './index'

export const t = createFrpT(() => AppI18n?.()?.global?.locale ?? 'en')
