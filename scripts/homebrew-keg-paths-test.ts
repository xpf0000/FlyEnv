import assert from 'node:assert/strict'
import { homebrewKeg } from '../src/shared/HomebrewKeg'
import {
  findInstalledTarget,
  relinkMovedItems
} from '../src/render/components/StartupGroup/class/StartupGroupInstalled'
import type { StartupGroupItem } from '../src/render/components/StartupGroup/type'

const cellar = '/opt/homebrew/Cellar'
const member = (versionPath: string): StartupGroupItem => ({
  id: 'm',
  type: 'service-version',
  module: 'php-fpm',
  versionBin: `${versionPath}/sbin/php-fpm`,
  versionPath
})
const installed = (...paths: string[]) => paths.map((path) => ({ path }))

function main() {
  // Keg identity: formula folder + major.minor, from a keg folder or any path inside it.
  assert.deepEqual(homebrewKeg(`${cellar}/php@8.4/8.4.27_1/sbin/php-fpm`), {
    formulaDir: `${cellar}/php@8.4`,
    kegDir: `${cellar}/php@8.4/8.4.27_1`,
    series: '8.4'
  })
  assert.deepEqual(homebrewKeg(`${cellar}/mariadb@11.4/11.4.14`), {
    formulaDir: `${cellar}/mariadb@11.4`,
    kegDir: `${cellar}/mariadb@11.4/11.4.14`,
    series: '11.4'
  })
  assert.deepEqual(homebrewKeg('/home/linuxbrew/.linuxbrew/Cellar/php/8.5.12/'), {
    formulaDir: '/home/linuxbrew/.linuxbrew/Cellar/php',
    kegDir: '/home/linuxbrew/.linuxbrew/Cellar/php/8.5.12',
    series: '8.5'
  })
  assert.equal(homebrewKeg('/opt/local/sbin/php-fpm84'), undefined)
  assert.equal(homebrewKeg('/Users/me/Library/FlyEnv/app/static-php-8.4.23'), undefined)

  // The saved path still exists (e.g. old versions kept): it wins, nothing moves.
  const kept = installed(`${cellar}/php@8.4/8.4.27`, `${cellar}/php@8.4/8.4.28`)
  assert.equal(findInstalledTarget(kept, member(`${cellar}/php@8.4/8.4.27`)), kept[0])

  // Point upgrade or rebuild replaced the saved keg: follow the one keg of the same line.
  const upgraded = installed(`${cellar}/php@8.3/8.3.30`, `${cellar}/php@8.4/8.4.28`)
  assert.equal(findInstalledTarget(upgraded, member(`${cellar}/php@8.4/8.4.27`)), upgraded[1])
  assert.equal(findInstalledTarget(upgraded, member(`${cellar}/php@8.4/8.4.28_1`)), upgraded[1])

  // A different series (unversioned formula moving 8.5 -> 8.6) is not a point upgrade.
  assert.equal(
    findInstalledTarget(installed(`${cellar}/php/8.6.0`), member(`${cellar}/php/8.5.12`)),
    undefined
  )
  // Several kegs of the same line: ambiguous, the member stays unresolved.
  assert.equal(
    findInstalledTarget(
      installed(`${cellar}/php@8.4/8.4.28`, `${cellar}/php@8.4/8.4.29`),
      member(`${cellar}/php@8.4/8.4.27`)
    ),
    undefined
  )
  // Non-Homebrew paths keep exact matching only.
  assert.equal(
    findInstalledTarget(installed('/opt/local/lib/php84'), member('/opt/local/lib/php83')),
    undefined
  )

  // Saving the moved member: only moved service members change, ids are kept.
  const project: StartupGroupItem = {
    id: 'p',
    type: 'language-project',
    module: 'node',
    projectId: 'p1',
    projectPath: '/srv/app'
  }
  const current = { path: `${cellar}/php@8.4/8.4.28`, bin: `${cellar}/php@8.4/8.4.28/sbin/php-fpm` }
  const relinked = relinkMovedItems([member(`${cellar}/php@8.4/8.4.27`), project], () => [current])
  assert.deepEqual(relinked, [
    { ...member(`${cellar}/php@8.4/8.4.27`), versionPath: current.path, versionBin: current.bin },
    project
  ])
  assert.equal(
    relinkMovedItems([member(current.path), project], () => [current]),
    undefined
  )
  assert.equal(
    relinkMovedItems([member(`${cellar}/php@8.4/8.4.27`)], () => []),
    undefined
  )

  console.log('Homebrew keg path tests passed')
}

main()
