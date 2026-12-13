export type HomebrewKeg = {
  /** `<prefix>/Cellar/<formula>`: stays the same across point upgrades and rebuilds. */
  formulaDir: string
  /** `<prefix>/Cellar/<formula>/<version>`: replaced by every point upgrade or rebuild. */
  kegDir: string
  /** major.minor of the keg version, e.g. `8.4` for `8.4.28_1`. */
  series: string
}

/**
 * Reads the Homebrew keg from a path inside it (`<prefix>/Cellar/<formula>/<version>/...`).
 * A point upgrade or rebuild replaces only the `<version>` folder (`8.4.27` -> `8.4.27_1`),
 * so formula and series identify the same install line across upgrades.
 */
export function homebrewKeg(path: string): HomebrewKeg | undefined {
  const match = /^((.+\/Cellar\/[^/]+)\/(\d+\.\d+)[^/]*)(?:\/|$)/.exec(path)
  return match ? { formulaDir: match[2], kegDir: match[1], series: match[3] } : undefined
}
