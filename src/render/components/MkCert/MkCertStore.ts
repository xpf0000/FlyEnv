import { reactiveBind } from '@/util/Index'
import { markRaw, nextTick, Ref } from 'vue'
import XTerm from '@/util/XTerm'
import IPC from '@/util/IPC'
import { AppHost, AppStore } from '@/store/app'
import type { SoftInstalled } from '@shared/app'
import { dirname } from '@/util/path-browserify'
import { handleHost, hostAlias, hostDefaultSSLCert } from '@/util/Host'
import localForage from 'localforage'

const MKCERT_STORE_KEY = 'flyenv-mkcert-store'

export interface MkcertHostResult {
  hostId: number | string
  hostName: string
  ok: boolean
  error?: string
}

interface MkcertHostItem {
  id: number | string
  name: string
  cert: string
  key: string
  domains: string[]
}

class MkCertStore {
  mkcertBin: string = 'mkcert'
  mkcertVersion: string = ''
  caroot: string = ''
  inited: boolean = false
  mode: 'install' | 'generate' | '' = ''
  installing: boolean = false
  installEnd: boolean = false
  xterm: XTerm | undefined
  editHost?: AppHost | null
  bulkResults: MkcertHostResult[] = []
  bulkTotal: number = 0

  async installCA(domRef: Ref<HTMLElement>, binPath: string) {
    if (this.installing) return
    this.editHost = null
    this.resetResults()
    this.mode = 'install'
    this.installEnd = false
    this.installing = true
    await nextTick()

    const execXTerm = new XTerm()
    this.xterm = markRaw(execXTerm)
    await execXTerm.mount(domRef.value)
    const bin = binPath || 'mkcert'
    let commands: string[] = []
    if (window.Server.isWindows) {
      commands = [`cd "${dirname(bin)}"`, `./mkcert.exe -install`]
    } else {
      commands = [`"${bin}" -install`]
    }
    await execXTerm.send(commands, false)
    this.installEnd = true
  }

  private resolveCertKey(host: AppHost) {
    const ssl = hostDefaultSSLCert(host)
    const cert = host.ssl?.cert || ssl.cert
    const key = host.ssl?.key || ssl.key
    return { cert, key }
  }

  private buildItems(hosts: AppHost[]): MkcertHostItem[] {
    return hosts.map((host) => {
      const { cert, key } = this.resolveCertKey(host)
      return {
        id: host.id,
        name: host.name,
        cert,
        key,
        domains: hostAlias(host)
      }
    })
  }

  /**
   * 单个与批量共用的生成入口。
   * 生成、校验、替换都在 fork 侧完成,渲染层只接收每个站点的结果。
   */
  async generateCerts(hosts: AppHost[], binPath: string, editHost?: AppHost | null) {
    if (this.installing || !hosts.length) return
    this.editHost = editHost ?? null
    this.resetResults()
    this.mode = 'generate'
    this.bulkTotal = hosts.length
    this.installEnd = false
    this.installing = true

    const items = this.buildItems(hosts)
    await new Promise<void>((resolve) => {
      IPC.send('app-fork:mkcert', 'generateCerts', {
        mkcertBin: binPath || 'mkcert',
        hosts: items
      }).then((key: string, res: any) => {
        IPC.off(key)
        const results: MkcertHostResult[] = Array.isArray(res?.data?.results)
          ? res.data.results
          : items.map((item) => ({
              hostId: item.id,
              hostName: item.name,
              ok: false,
              error: `${res?.msg ?? res ?? 'no result'}`
            }))
        this.bulkResults = results
        resolve()
      })
    })
    this.installEnd = true
  }

  async generateCert(host: AppHost, _domRef: Ref<HTMLElement>, binPath: string) {
    await this.generateCerts([host], binPath, host)
  }

  async generateCertsBulk(hosts: AppHost[], _domRef: Ref<HTMLElement>, binPath: string) {
    await this.generateCerts(hosts, binPath, null)
  }

  private resetResults() {
    this.bulkResults = []
    this.bulkTotal = 0
  }

  taskConfirm() {
    const targets: AppHost[] = []
    if (this.editHost) {
      targets.push(this.editHost)
    } else {
      const appStore = AppStore()
      this.bulkResults
        .filter((r) => r.ok)
        .forEach((r) => {
          const find = appStore.hosts.find((h) => h.id === r.hostId)
          if (find) targets.push(find)
        })
    }
    this.editHost = null

    this.installing = false
    this.installEnd = false
    this.mode = ''
    this.xterm?.destroy()
    delete this.xterm
    this.resetResults()

    this.applySSLTargets(targets).catch()
  }

  private async applySSLTargets(targets: AppHost[]) {
    const appStore = AppStore()
    for (const host of targets) {
      const find = appStore.hosts.find((h) => h.id === host.id)
      if (!find) continue
      if (find.useSSL && find.ssl?.cert && find.ssl?.key) continue
      const old = JSON.parse(JSON.stringify(find))
      find.useSSL = true
      find.ssl = hostDefaultSSLCert(find)
      await handleHost(JSON.parse(JSON.stringify(find)), 'edit', old).catch()
    }
  }

  taskCancel() {
    this.installing = false
    this.installEnd = false
    this.mode = ''
    this.resetResults()
    this.xterm?.stop()?.then(() => {
      this.xterm?.destroy()
      delete this.xterm
    })
  }

  onMounted(domRef: Ref<HTMLElement | undefined>) {
    if (this.mode === 'install' && this.installing && this.xterm && domRef.value) {
      this.xterm.mount(domRef.value).catch()
    }
  }

  onUnmounted() {
    this.xterm?.unmounted?.()
  }

  save() {
    return localForage.setItem(
      MKCERT_STORE_KEY,
      JSON.parse(
        JSON.stringify({
          mkcertBin: this.mkcertBin,
          mkcertVersion: this.mkcertVersion,
          caroot: this.caroot
        })
      )
    )
  }

  fetchCARoot(version?: SoftInstalled) {
    if (this.caroot || !version) {
      return
    }
    IPC.send('app-fork:mkcert', 'getCAROOT', { mkcertBin: version.bin }).then(
      (key: string, res: any) => {
        IPC.off(key)
        if (res?.code === 0) {
          this.caroot = res.data?.caroot ?? ''
        }
      }
    )
  }
}

export default reactiveBind(new MkCertStore())
