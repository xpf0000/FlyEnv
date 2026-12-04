import { lstat, mkdir, readFile } from 'node:fs/promises'
import { createServer, isIP } from 'node:net'
import { join } from 'node:path'
import TOML from '@ltd/j-toml'
import { ForkPromise } from '@shared/ForkPromise'
import type { SoftInstalled } from '@shared/app'
import { FrpService } from '../../frp-shared/service'
import { writeConfig } from '../../frp-shared/files'
import { configName, frpsModuleId } from '../config'
import { defaultConfig } from './defaults'

class FrpServer extends FrpService {
  private preparing?: Promise<string>

  constructor() {
    super(frpsModuleId)
  }

  private get configPath() {
    return join(this.dataDir, configName)
  }

  private async prepareConfig() {
    const path = this.configPath
    await mkdir(this.dataDir, { recursive: true })
    const file = await lstat(path).catch((error) => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (file && !file.isFile()) throw new Error('frps 配置路径必须是普通文件')
    if (!file) await writeConfig(path, defaultConfig(), true)
    return path
  }

  initConfig() {
    return new ForkPromise<string>(async (resolve) => {
      this.preparing ??= this.prepareConfig().finally(() => {
        this.preparing = undefined
      })
      resolve(await this.preparing)
    })
  }

  getConfigFiles() {
    return [{ name: configName, path: this.configPath }]
  }

  getDashboard() {
    return new ForkPromise<string>(async (resolve) => {
      const content = await readFile(await this.initConfig(), 'utf8')
      resolve(dashboardUrl(content))
    })
  }

  _startServer(version: SoftInstalled) {
    return new ForkPromise(async (resolve, _reject, on) => {
      const path = await this.initConfig()
      const content = await readFile(path, 'utf8')
      const config = parseForPreflight(content)
      const host = config?.bindAddr ?? '0.0.0.0'
      const port = config?.bindPort ?? 7000
      if (config && typeof host === 'string' && isIP(host) && isPort(port)) {
        await new Promise<void>((resolve, reject) => {
          const probe = createServer()
          probe.once('error', (error: NodeJS.ErrnoException) => {
            reject(
              error.code === 'EADDRINUSE'
                ? new Error(`${host}:${port} 已被占用，请修改 frps 的 bindPort`)
                : error
            )
          })
          probe.listen({ host, port, exclusive: true }, () =>
            probe.close((error) => {
              if (error) reject(error)
              else resolve()
            })
          )
        })
      }
      resolve(await this.launch(version, path, on))
    })
  }
}

function parseForPreflight(content: string) {
  try {
    return TOML.parse(content, { joiner: '\n', bigint: false })
  } catch {
    // frps resolves Go templates before parsing. Let its native parser report the result.
    return undefined
  }
}

function isPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535
}

export function dashboardUrl(content: string) {
  const config = parseForPreflight(content)
  if (!config) throw new Error('无法读取 frps 配置中的管理面板地址')
  const web = config.webServer as
    { addr?: string; port?: number; tls?: { certFile?: string; keyFile?: string } } | undefined
  if (!isPort(web?.port)) return ''
  const address = web.addr || '127.0.0.1'
  const host = address === '0.0.0.0' || address === '::' ? '127.0.0.1' : address
  const ip = isIP(host)
  if (!ip && !/^[a-z\d.-]+$/i.test(host)) throw new Error('管理面板地址格式无效')
  const scheme = web.tls?.certFile && web.tls?.keyFile ? 'https' : 'http'
  const endpoint = ip === 6 ? `[${host}]` : host
  return new URL(`${scheme}://${endpoint}:${web.port}`).href
}

export default new FrpServer()
