import { homebrewKeg } from '@shared/HomebrewKeg'
import type { StartupGroupItem } from '../type'

/**
 * Exact saved path first. When a Homebrew point upgrade has replaced the saved keg folder,
 * fall back to the only installed keg of the same formula and major.minor series; with no
 * match or several, the member stays unresolved so nothing is started by guesswork.
 */
export function findInstalledTarget<T extends { path: string }>(
  installed: T[],
  item: StartupGroupItem
): T | undefined {
  if (item.type !== 'service-version') return undefined
  const exact = installed.find((target) => target.path === item.versionPath)
  if (exact) return exact
  const saved = homebrewKeg(item.versionPath)
  if (!saved) return undefined
  const sameLine = installed.filter((target) => {
    const keg = homebrewKeg(target.path)
    return keg?.formulaDir === saved.formulaDir && keg.series === saved.series
  })
  return sameLine.length === 1 ? sameLine[0] : undefined
}

/** The items with moved members pointed at their current keg, or undefined when none moved. */
export function relinkMovedItems<T extends { path: string; bin: string }>(
  items: StartupGroupItem[],
  installedFor: (item: StartupGroupItem) => T[]
): StartupGroupItem[] | undefined {
  let moved = false
  const next = items.map((item) => {
    if (item.type !== 'service-version') return item
    const target = findInstalledTarget(installedFor(item), item)
    if (!target || target.path === item.versionPath) return item
    moved = true
    return { ...item, versionPath: target.path, versionBin: target.bin }
  })
  return moved ? next : undefined
}
