import { t } from '../../frp-shared/lang/render'
import { ElMessage } from 'element-plus'
import { BrewStore } from '@/store/brew'
import { reactiveBind } from '@/util/Index'
import { forkRequest, nodeRequest, privateForkRequest } from '../../frp-shared/renderer'
import { frpcModuleId } from '../config'
import type { ProxyRow } from '../config'
import type { ConfigRow } from '../fork/profiles'

type RawConfig = { name: string; content: string }
type EditableProxy = ProxyRow & { editable: boolean }

class FrpcController {
  configs: ConfigRow[] = []
  proxies: EditableProxy[] = []
  profile = ''
  loadingConfigs = false
  loadingProxies = false
  loadingRaw = false
  rawError = ''
  working = false
  picking = false

  private configFlight?: Promise<void>
  private proxyFlight?: Promise<void>
  private rawGeneration = 0

  loadConfigs() {
    this.loadingConfigs = true
    this.configFlight ??= this.request<ConfigRow[]>('listConfigs')
      .then((rows) => {
        this.configs = rows
      })
      .catch((error: Error) => {
        ElMessage.error(error.message)
      })
      .finally(() => {
        this.loadingConfigs = false
        this.configFlight = undefined
      })
    return this.configFlight
  }

  loadProxies() {
    this.loadingProxies = true
    this.proxyFlight ??= this.request<{ rows: EditableProxy[]; profile: string }>('getProxies')
      .then(({ rows, profile }) => {
        this.proxies = rows
        this.profile = profile
      })
      .catch((error: Error) => {
        this.proxies = []
        this.profile = ''
        ElMessage.error(error.message)
      })
      .finally(() => {
        this.loadingProxies = false
        this.proxyFlight = undefined
      })
    return this.proxyFlight
  }

  createConfig(name: string, note: string) {
    return this.change(
      () => this.request('createConfig', name, note),
      t('profileCreated'),
      false,
      'configs'
    )
  }

  saveNote(name: string, note: string) {
    return this.change(() => this.request('setConfigNote', name, note), '', false, 'configs')
  }

  activate(name: string) {
    return this.change(
      () => this.request('setActiveConfig', name),
      t('startupChanged'),
      true,
      'configs'
    )
  }

  removeConfig(name: string) {
    return this.change(
      () => this.request('deleteConfig', name),
      t('profileDeleted'),
      true,
      'configs'
    )
  }

  saveProxy(profile: string, name: string, proxy: Partial<ProxyRow>) {
    const command = name
      ? (['updateProxy', profile, name, proxy] as const)
      : (['addProxy', profile, proxy] as const)
    return this.change(
      () => this.request(command[0], ...command.slice(1)),
      t('proxySaved'),
      true,
      'proxies'
    )
  }

  removeProxy(profile: string, name: string) {
    return this.change(
      () => this.request('removeProxy', profile, name),
      t('proxyDeleted'),
      true,
      'proxies'
    )
  }

  async loadRaw(name?: string) {
    const generation = ++this.rawGeneration
    this.loadingRaw = true
    this.rawError = ''
    try {
      const result = await privateForkRequest<RawConfig>(frpcModuleId, 'getRawConfig', name)
      return this.rawGeneration === generation ? result : undefined
    } catch (error) {
      if (this.rawGeneration === generation) this.rawError = (error as Error).message
      return undefined
    } finally {
      if (this.rawGeneration === generation) this.loadingRaw = false
    }
  }

  saveRaw(name: string, previous: string, content: string) {
    return this.change(
      () => privateForkRequest<boolean>(frpcModuleId, 'saveRawConfig', name, previous, content),
      t('configSaved'),
      true
    )
  }

  async pickCertificate(flag: 'crt' | 'key', current: string): Promise<string | undefined> {
    if (this.picking) return
    this.picking = true
    try {
      const extensions = flag === 'crt' ? ['crt', 'pem', 'cer', 'cert'] : ['key', 'pem']
      const result = await nodeRequest<Electron.OpenDialogReturnValue>('dialog', 'showOpenDialog', {
        title: flag === 'crt' ? t('chooseCert') : t('chooseKey'),
        properties: ['openFile', 'showHiddenFiles'],
        filters: [
          { name: t('certFiles'), extensions },
          { name: t('allFiles'), extensions: ['*'] }
        ],
        defaultPath: current || undefined
      })
      return result?.canceled ? undefined : result?.filePaths[0]
    } catch (error) {
      ElMessage.error((error as Error).message)
      return undefined
    } finally {
      this.picking = false
    }
  }

  private request<T>(method: string, ...args: unknown[]) {
    return forkRequest<T>(frpcModuleId, method, ...args)
  }

  private async change(
    operation: () => Promise<unknown>,
    message: string,
    applyToService: boolean,
    refresh?: 'configs' | 'proxies'
  ) {
    if (this.working) return false
    this.working = true
    try {
      await Promise.all([this.configFlight, this.proxyFlight])
      const changed = await operation()
      if (message) ElMessage.success(message)
      if (applyToService && changed === true) await this.applyRuntimeChange()
      return true
    } catch (error) {
      ElMessage.error((error as Error).message)
      return false
    } finally {
      if (refresh === 'configs') await this.loadConfigs()
      if (refresh === 'proxies') await this.loadProxies()
      this.working = false
    }
  }

  private async applyRuntimeChange() {
    try {
      const module = BrewStore().module(frpcModuleId)
      if (module.installed.some((item) => item.running)) {
        ElMessage.warning(t('pendingRestart'))
        return
      }
      const current = module.installed.find((item) => item.run)
      if (!current) return
      const result = await current.restart()
      if (result !== true) throw new Error(typeof result === 'string' ? result : t('restartFailed'))
    } catch (error) {
      ElMessage.warning(t('applyFailed', { error: (error as Error).message }))
    }
  }
}

export const frpcController = reactiveBind(new FrpcController())
