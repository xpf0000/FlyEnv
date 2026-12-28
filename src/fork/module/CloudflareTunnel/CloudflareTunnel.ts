import axios, { AxiosInstance } from 'axios'
import crypto from 'crypto'
import { join } from 'path'
import { mkdirp, readFile, remove, writeFile } from '../../Fn'
import { ProcessKillStrict, ProcessListByExactPid, type PItem } from '@shared/Process'
import { StopProcessListFetch } from '@shared/StopProcessList'
import {
  cleanupStoppedServicePidFiles,
  stopWindowsServiceProcesses,
  waitForServiceProcessExit
} from '@shared/ServiceStop'
import { isReadableServiceStopRoot } from '@shared/ProcessSnapshot'
import type { CloudflareTunnelDnsRecord } from '@/core/CloudflareTunnel/type'
import { spawn } from 'node:child_process'
import { existsSync, openSync, closeSync } from 'node:fs'
import { dirname, win32 } from 'node:path'
import { isWindows } from '@shared/utils'
import {
  fetchAllCloudflareZones,
  fetchCloudflareTunnelToken,
  validateCloudflareTokenUpdate,
  type CloudflareApiClient
} from './tokenUpdate'

export class CloudflareTunnel {
  id: string = ''
  apiToken: string = ''
  accountId: string = ''
  cloudflaredBin: string = ''

  tunnelName: string = ''
  tunnelId: string = ''
  tunnelToken: string = ''

  pid: string = ''

  dns: CloudflareTunnelDnsRecord[] = []

  private _client!: AxiosInstance

  constructor() {}

  private clientForToken(apiToken: string): CloudflareApiClient {
    return axios.create({
      baseURL: 'https://api.cloudflare.com/client/v4',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json'
      }
    }) as CloudflareApiClient
  }

  client() {
    if (!this._client) {
      this._client = this.clientForToken(this.apiToken) as AxiosInstance
    }
    return this._client
  }

  /**
   * 获取所有的Zone
   */
  async fetchAllZone() {
    return fetchAllCloudflareZones(this.client() as CloudflareApiClient)
  }

  /**
   * Replace only the API token after proving that it can access the same
   * account, every configured zone, and the existing tunnel. The stored
   * tunnel identity and DNS rules are deliberately left untouched.
   */
  async updateApiToken(newApiToken: string) {
    const token = newApiToken?.trim()
    if (!token) {
      throw new Error('Enter a new Cloudflare API token')
    }
    if (token === this.apiToken) {
      throw new Error('The new Cloudflare API token is the same as the current token')
    }
    if (!this.accountId) {
      throw new Error('The existing Cloudflare account ID is missing')
    }

    const identity = await validateCloudflareTokenUpdate({
      client: this.clientForToken(token),
      accountId: this.accountId,
      tunnelId: this.tunnelId,
      tunnelName: this.tunnelName,
      dns: this.dns
    })

    // Commit only after every validation request has succeeded. If any check
    // above fails, this instance and the persisted item keep the old token.
    this.apiToken = token
    this.tunnelId = identity.tunnelId
    this.tunnelName = identity.tunnelName
    this.tunnelToken = identity.tunnelToken
    this._client = undefined as unknown as AxiosInstance
    return identity
  }

  /**
   * Resolve the existing tunnel by its stored identity. The token-derived
   * name is only a first-creation fallback; rotating the API token must never
   * create or switch to a different tunnel.
   */
  async fetchTunnel() {
    const cfClient = this.client() as CloudflareApiClient

    if (this.tunnelId) {
      const identity = await validateCloudflareTokenUpdate({
        client: cfClient,
        accountId: this.accountId,
        tunnelId: this.tunnelId,
        tunnelName: this.tunnelName,
        dns: []
      })
      this.tunnelId = identity.tunnelId
      this.tunnelName = identity.tunnelName
      this.tunnelToken = identity.tunnelToken
      return
    }

    const tokenHash = crypto.createHash('md5').update(this.apiToken).digest('hex').substring(0, 12)
    const tunnelName = this.tunnelName || `FlyEnv-Tunnel-${tokenHash}`
    this.tunnelName = tunnelName

    const searchRes = await cfClient.get(`/accounts/${this.accountId}/cfd_tunnel`, {
      params: { name: tunnelName, is_deleted: false }
    })
    const existingTunnel = searchRes.data.result?.find(
      (tunnel: any) => tunnel.name === tunnelName && !tunnel.deleted_at
    )

    if (existingTunnel) {
      this.tunnelId = existingTunnel.id
      this.tunnelToken = await fetchCloudflareTunnelToken(cfClient, this.accountId, this.tunnelId)
      return
    }

    const tunnelSecret = crypto.randomBytes(32).toString('base64')
    const createRes = await cfClient.post(`/accounts/${this.accountId}/cfd_tunnel`, {
      name: tunnelName,
      tunnel_secret: tunnelSecret,
      config_src: 'cloudflare'
    })

    this.tunnelId = createRes.data.result.id
    this.tunnelToken = createRes.data.result.token
  }

  /**
   * 设置DNS记录
   * 先获取解析记录
   * 如果已有记录,且记录等于当前隧道信息, 则跳过
   * 如果已有记录, 且记录不等于当前隧道信息, 则更新
   * 如果没有记录, 则添加
   */
  async initDNSRecords() {
    const cfClient = this.client()
    const targetContent = `${this.tunnelId}.cfargotunnel.com`

    for (const record of this.dns) {
      const fullDomain = `${record.subdomain}.${record.zoneName}`
      console.log(`正在检查 DNS 记录: ${fullDomain}`)

      // 1. 查询现有 CNAME 记录
      const searchRes = await cfClient.get(`/zones/${record.zoneId}/dns_records`, {
        params: { name: fullDomain, type: 'CNAME' }
      })

      const existingRecord = searchRes.data.result?.[0]

      if (existingRecord) {
        if (existingRecord.content !== targetContent) {
          console.log(`🔄 更新现有的 DNS 记录指向当前隧道...`)
          await cfClient.put(`/zones/${record.zoneId}/dns_records/${existingRecord.id}`, {
            type: 'CNAME',
            name: record.subdomain,
            content: targetContent,
            proxied: true
          })
        } else {
          console.log(`⏭️ DNS 记录已存在且指向正确，跳过。`)
        }
      } else {
        console.log(`➕ 创建全新的 DNS 记录...`)
        await cfClient.post(`/zones/${record.zoneId}/dns_records`, {
          type: 'CNAME',
          name: record.subdomain,
          content: targetContent,
          proxied: true
        })
      }
    }
  }

  /**
   * 配置转发规则
   */
  async initTunnelConfig() {
    console.log(`正在同步路由配置(Ingress Rules)...`)
    const cfClient = this.client()
    // 映射 this.dns 数组为 Cloudflare Ingress 规则
    const ingressRules: any[] = this.dns.map((record) => {
      const protocol = record.protocol === 'https' ? 'https' : 'http'
      return {
        hostname: `${record.subdomain}.${record.zoneName}`,
        service: `${protocol}://${record.localService}`,
        originRequest: {
          httpHostHeader: record.localService
        }
      }
    })

    // Cloudflare 强制要求必须以 404 兜底规则结尾
    ingressRules.push({ service: 'http_status:404' })

    await cfClient.put(`/accounts/${this.accountId}/cfd_tunnel/${this.tunnelId}/configurations`, {
      config: {
        ingress: ingressRules
      }
    })
    console.log(`✅ 路由配置同步完成，共 ${this.dns.length} 条转发规则。`)
  }

  private async startCloudflared(token: string): Promise<{ 'APP-Service-Start-PID': string }> {
    const baseDir = join(global.Server.BaseDir!, 'cloudflare-tunnel')
    await mkdirp(baseDir)

    const outLog = join(baseDir, `${this.id}-out.log`)
    const errLog = join(baseDir, `${this.id}-error.log`)
    const pidPath = join(baseDir, `${this.id}.pid`)

    await remove(outLog)
    await remove(errLog)
    await remove(pidPath)

    const out = openSync(outLog, 'a')
    const err = openSync(errLog, 'a')

    const execArgs = ['tunnel', '--no-autoupdate', 'run', '--token', token]

    // 2. 启动进程
    const cp = spawn(this.cloudflaredBin, execArgs, {
      detached: true,
      stdio: ['ignore', out, err],
      cwd: dirname(this.cloudflaredBin),
      windowsHide: true // 隐藏 cmd 窗口
    })

    // 3. 立即关闭父进程中的句柄 (子进程已继承)
    closeSync(out)
    closeSync(err)

    return new Promise((resolve, reject) => {
      // 监听启动瞬间的错误（如文件路径不存在、权限不足）
      cp.on('error', (err) => {
        console.error('Cloudflared 无法启动:', err)
        reject(new Error(`无法执行二进制文件: ${err.message}`))
      })

      let timer: NodeJS.Timeout | undefined = undefined

      // 关键：检测启动后的早期崩溃（例如 Token 错误导致 1-2 秒内退出）
      const startupExitHandler = (code: number) => {
        clearTimeout(timer)
        reject(new Error(`隧道启动后意外退出，代码: ${code}。请检查错误日志: ${errLog}`))
      }
      cp.on('exit', startupExitHandler)

      // 如果 2 秒内没退出，我们认为启动基本成功
      timer = setTimeout(async () => {
        cp.off('exit', startupExitHandler) // 移除早期退出监听

        if (cp.pid) {
          const pid = `${cp.pid}`
          await writeFile(pidPath, pid)
          cp.unref() // 让子进程独立运行，不挂钩主进程
          resolve({ 'APP-Service-Start-PID': pid })
        }
      }, 2000)
    })
  }

  private pidFilePath() {
    return join(global.Server.BaseDir!, 'cloudflare-tunnel', `${this.id}.pid`)
  }

  /**
   * 启动
   */
  async start() {
    if (!this.accountId || !this.apiToken) {
      throw new Error('缺失 Cloudflare 账户 ID 或 API Token')
    }
    if (!this.dns || this.dns.length === 0) {
      throw new Error('未配置需要穿透的域名列表 (dns 数组为空)')
    }

    try {
      // 1. 获取或创建隧道
      await this.fetchTunnel()

      // 2. 检查并同步 DNS 记录
      await this.initDNSRecords()

      // 3. 将本地服务规则同步到 Cloudflare 边缘节点
      await this.initTunnelConfig()

      // 4. 启动本地守护进程
      console.log('--- 准备启动 cloudflared ---')
      const res = await this.startCloudflared(this.tunnelToken)
      this.pid = res?.['APP-Service-Start-PID']

      console.log(`🚀 穿透服务启动完毕！(PID: ${this.pid})`)
      return this
    } catch (error: any) {
      console.error('启动 Cloudflare Tunnel 失败:', error.response?.data || error.message)
      throw error
    }
  }

  /**
   * 停止
   */
  async stop(): Promise<string> {
    const pidFile = this.pidFilePath()
    let filePid = ''
    if (existsSync(pidFile)) filePid = (await readFile(pidFile, 'utf8')).trim()
    const targetPid = this.pid || filePid
    if (!targetPid) return ''
    // 退出恢复时允许从实例私有 PID 文件找回登记；若调用方 PID 与文件不同，保留新文件。
    this.pid = targetPid
    let finalWindowsList: PItem[] | undefined
    try {
      console.log(`正在终止 cloudflared 进程 (PID: ${targetPid})...`)
      // 三端发现均复用退出传入的首表；独立停止才向公共取表入口查询。
      const list = await StopProcessListFetch()
      const root = list.find(({ PID }) => PID === targetPid)
      // Windows 按已经确认归属的完整树停止；退出和界面都复用此方法。
      if (isWindows()) {
        if (root) {
          // 长期保存的 PID 可能复用，先确认实际程序仍是该隧道选择的 cloudflared。
          if (
            !isReadableServiceStopRoot(root, true, false) ||
            !this.cloudflaredBin ||
            win32.normalize(root.EXECUTABLE ?? '').toLowerCase() !==
              win32.normalize(this.cloudflaredBin).toLowerCase()
          ) {
            // 未验证根过滤，不发送停止；提前返回也保留该 PID 文件和本地状态。
            return ''
          }
          // 已确认父的完整子孙取自同一首表，交互停止再核对原创建身份是否消失。
          const pids = ProcessListByExactPid(targetPid, list).map(({ PID }) => PID)
          // 复用公共停止与退出确认，不为隧道另建采样管道。
          finalWindowsList = await stopWindowsServiceProcesses(pids, list)
        } else if (list.some(({ PPID }) => PPID === targetPid)) {
          return '' // 历史 PPID 没有有效父证明，不补认，但也不抛错阻断外层其他服务。
        } else finalWindowsList = list
      } else {
        // Unix 仍保留原 INT 策略，但不能吞掉权限/执行失败并清除运行 PID。
        // 本地查询证明目标已经消失才幂等成功；发信号后确认结果再清状态。
        if (root) {
          // Unix command line is the available executable identity; never signal a reused PID
          // unless it still names the selected cloudflared binary.
          if (
            !root.COMMAND ||
            !this.cloudflaredBin ||
            !root.COMMAND.includes(this.cloudflaredBin)
          ) {
            return '' // 不可读/归属不匹配只过滤当前隧道候选。
          }
          // The confirmed root grants its complete current child tree; verify the whole tree
          // after signaling the root so detached descendants cannot be reported as stopped.
          const pids = ProcessListByExactPid(targetPid, list).map(({ PID }) => PID)
          let signalError: unknown
          try {
            await ProcessKillStrict('-INT', [targetPid])
          } catch (error) {
            // 根可能在快照后自然退出；由整份原 PID 清单的退出确认决定幂等结果。
            signalError = error
          }
          try {
            // cloudflared 默认有 30 秒优雅退出期，另留 10 秒给进程收尾；
            // 持续轮询，提前退出即完成，不影响其他服务的公共超时策略。
            await waitForServiceProcessExit(pids, 40_000, { initialList: list })
          } catch (error) {
            throw signalError ?? error
          }
        } else if (list.some(({ PPID }) => PPID === targetPid)) {
          return ''
        }
      }
      if (finalWindowsList) {
        await cleanupStoppedServicePidFiles([targetPid], finalWindowsList, [pidFile])
      } else {
        const currentFilePid = existsSync(pidFile) ? (await readFile(pidFile, 'utf8')).trim() : ''
        if (currentFilePid === targetPid) await remove(pidFile)
      }
      if (this.pid === targetPid) this.pid = ''
      console.log('进程已终止')
      return targetPid
    } catch (e) {
      console.error('停止 cloudflared 失败:', e)
      // 调用方需要据此保留“运行中”状态并允许重试，取消权限不代表进程已结束。
      throw e
    }
  }
}
