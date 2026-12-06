import { t } from '../../frp-shared/lang/fork'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { ForkPromise } from '@shared/ForkPromise'
import type { SoftInstalled } from '@shared/app'
import { FrpService } from '../../frp-shared/service'
import { writeConfig } from '../../frp-shared/files'
import { frpcModuleId } from '../config'
import type { ProxyRow } from '../config'
import { Profiles } from './profiles'
import { editProxy, parseProxies } from './proxies'

class FrpClient extends FrpService {
  private profileStore?: Profiles

  constructor() {
    super(frpcModuleId)
  }

  private get profiles() {
    return (this.profileStore ??= new Profiles(this.dataDir))
  }

  private configTask<T>(action: () => Promise<T>) {
    return new ForkPromise<T>(async (resolve) => resolve(await this.profiles.run(action)))
  }

  initConfig() {
    return this.configTask(() => this.profiles.active())
  }

  listConfigFiles() {
    return this.configTask(async () => {
      const path = await this.profiles.active()
      return [{ name: basename(path), path, exists: true }]
    })
  }

  getRawConfig(name?: string) {
    return this.configTask(async () => {
      const profile = await this.profiles.get(name)
      return { name: profile.name, content: await readFile(profile.path, 'utf8') }
    })
  }

  saveRawConfig(name: string, previous: string, content: string) {
    return this.configTask(async () => {
      const profile = await this.profiles.get(name)
      if (typeof content !== 'string' || !content.trim()) throw new Error(t('emptyConfig'))
      if (previous !== (await readFile(profile.path, 'utf8'))) {
        throw new Error(t('conflict'))
      }
      if (content === previous) return false
      await writeConfig(profile.path, content)
      return profile.active
    })
  }

  listConfigs() {
    return this.configTask(() => this.profiles.list())
  }

  createConfig(name: unknown, note?: unknown) {
    return this.configTask(() => this.profiles.create(name, note))
  }

  setConfigNote(name: string, note: unknown) {
    return this.configTask(() => this.profiles.setNote(name, note))
  }

  setActiveConfig(name: string) {
    return this.configTask(() => this.profiles.activate(name))
  }

  deleteConfig(name: string) {
    return this.configTask(() => this.profiles.remove(name))
  }

  getProxies() {
    return this.configTask(async () => {
      const path = await this.profiles.active()
      const content = await readFile(path, 'utf8')
      return { profile: basename(path), rows: parseProxies(content) }
    })
  }

  private changeProxy(profile: string, name: string | undefined, input?: Partial<ProxyRow>) {
    return this.configTask(async () => {
      const path = await this.profiles.active()
      if (basename(path) !== profile) throw new Error(t('profileChanged'))
      const content = await readFile(path, 'utf8')
      const updated = editProxy(content, name, input)
      if (updated === content) return false
      await writeConfig(path, updated)
      return true
    })
  }

  addProxy(profile: string, input: Partial<ProxyRow>) {
    if (!input || typeof input !== 'object') throw new Error(t('invalidProxy'))
    return this.changeProxy(profile, undefined, input)
  }

  updateProxy(profile: string, name: string, input: Partial<ProxyRow>) {
    if (typeof name !== 'string' || !name || !input || typeof input !== 'object') {
      throw new Error(t('invalidProxy'))
    }
    return this.changeProxy(profile, name, input)
  }

  removeProxy(profile: string, name: string) {
    if (typeof name !== 'string' || !name) throw new Error(t('invalidProxyName'))
    return this.changeProxy(profile, name)
  }

  _startServer(version: SoftInstalled) {
    return new ForkPromise(async (resolve, _reject, on) => {
      resolve(await this.launch(version, await this.initConfig(), on))
    })
  }
}

export default new FrpClient()
