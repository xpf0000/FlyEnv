import { ElMessage } from 'element-plus'
import { reactiveBind } from '@/util/Index'
import { forkRequest, nodeRequest } from '../../frp-shared/renderer'
import { frpsModuleId } from '../config'

class FrpsController {
  configPath = ''
  configError = ''
  preparing = false
  opening = false
  private configFlight?: Promise<void>

  prepareConfig() {
    this.preparing = true
    this.configError = ''
    this.configFlight ??= forkRequest<string>(frpsModuleId, 'initConfig')
      .then((path) => {
        this.configPath = path
      })
      .catch((error: Error) => {
        this.configPath = ''
        this.configError = error.message
      })
      .finally(() => {
        this.configFlight = undefined
        this.preparing = false
      })
    return this.configFlight
  }

  async openDashboard() {
    if (this.opening) return
    this.opening = true
    try {
      const url = await forkRequest<string>(frpsModuleId, 'getDashboard')
      if (!url) {
        ElMessage.info('配置中未启用 frps 管理面板')
        return
      }
      await nodeRequest('shell', 'openExternal', url)
    } catch (error) {
      ElMessage.error((error as Error).message)
    } finally {
      this.opening = false
    }
  }
}

export const frpsController = reactiveBind(new FrpsController())
