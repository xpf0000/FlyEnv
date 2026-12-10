import { MessageSuccess } from '@/util/Element'
import { clipboard } from '@/util/NodeFn'
import { I18nT } from '@lang/index'

export const copyColorText = async (value: string): Promise<void> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
    } else {
      await clipboard.writeText(value)
    }
  } catch {
    await clipboard.writeText(value)
  }
  MessageSuccess(I18nT('base.copySuccess'))
}
