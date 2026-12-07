import { execFile } from 'node:child_process'
import { mkdtemp, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { format } from 'date-fns'
import { I18nT } from '@lang/runtime'

const execFileAsync = promisify(execFile)

export async function dumpDatabases(
  bin: string,
  options: string[],
  password: string,
  databases: string[],
  saveDir: string
): Promise<string[]> {
  const errors: string[] = []
  const time = format(new Date(), 'yyyy-MM-dd-HH-mm-ss')
  const staging = await mkdtemp(join(saveDir, '.flyenv-backup-'))
  const partial = join(staging, 'dump.sql')
  const env = { ...process.env, MYSQL_PWD: password }

  try {
    for (const database of databases) {
      try {
        if (!database || /[/\\]/.test(database)) throw new Error('Invalid database name')
        await execFileAsync(bin, [...options, `--result-file=${partial}`, '--', database], {
          env,
          windowsHide: true,
          shell: false
        })
        await rename(partial, join(saveDir, `${database}-backup-${time}.sql`))
      } catch {
        errors.push(I18nT('mysql.backupFail', { database, error: `${basename(bin)} failed` }))
      }
    }
  } finally {
    await rm(staging, { recursive: true, force: true }).catch((err: Error) =>
      errors.push(err.message)
    )
  }
  return errors
}
