import en from './en'
import zh from './zh'

export const createFrpT =
  (getLocale: () => string) =>
  (key: keyof typeof en, values: Record<string, string> = {}) => {
    const messages = getLocale().toLowerCase().startsWith('zh') ? zh : en
    return messages[key].replace(/\{(\w+)\}/g, (placeholder, name) => values[name] ?? placeholder)
  }

export const english = createFrpT(() => 'en')
