import { link, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export async function readIfPresent(path: string) {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export async function writeConfig(path: string, content: string, create = false) {
  const stage = await mkdtemp(join(dirname(path), '.write-'))
  const file = join(stage, 'config')
  try {
    await writeFile(file, content, { mode: 0o600 })
    if (create) await link(file, path)
    else await rename(file, path)
  } finally {
    await rm(stage, { recursive: true, force: true }).catch((error: unknown) => {
      console.warn('[frp] Could not remove config staging directory:', error)
    })
  }
}
