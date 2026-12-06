import { reactiveBind } from '@/util/Index'
import { markRaw, nextTick, Ref } from 'vue'
import XTerm from '@/util/XTerm'
import IPC from '@/util/IPC'
import { forkTerminalRequest } from '@/util/ForkTerminalRequest'
import { I18nT } from '@lang/index'
import { MessageError } from '@/util/Element'
import type { MkcertHostResult, PreparedSite } from '../../../fork/module/MkCert/batch'
import { AppHost, AppStore } from '@/store/app'
import type { SoftInstalled } from '@shared/app'
import { dirname } from '@/util/path-browserify'
import { handleHost, hostAlias, hostDefaultSSLCert } from '@/util/Host'
import localForage from 'localforage'

const MKCERT_STORE_KEY = 'flyenv-mkcert-store'

class MkCertStore {
  mkcertBin: string = 'mkcert'
  mkcertVersion: string = ''
  caroot: string = ''
  inited: boolean = false
  mode: 'install' | 'generate' | '' = ''
  installing: boolean = false
  installEnd: boolean = false
  xterm: XTerm | undefined
  bulkResults: MkcertHostResult[] = []
  canCancel = false
  private cancelRequested = false

  async installCA(domRef: Ref<HTMLElement>, binPath: string) {
    if (this.installing) return
    this.mode = 'install'
    this.installEnd = false
    this.installing = true
    this.canCancel = true
    this.cancelRequested = false
    const terminal = markRaw(new XTerm())
    this.xterm = terminal
    try {
      await nextTick()
      if (!domRef.value) throw new Error('Terminal is unavailable')
      await terminal.mount(domRef.value)
      const bin = binPath || 'mkcert'
      const commands = window.Server.isWindows
        ? [`cd "${dirname(bin)}"`, './mkcert.exe -install']
        : [`"${bin}" -install`]
      if (!this.cancelRequested) await terminal.send(commands, false)
    } catch (error) {
      MessageError(String(error))
    } finally {
      if (this.cancelRequested) {
        if (terminal.ptyKey && !terminal.end) await terminal.stop()
        this.close()
      } else {
        this.canCancel = false
        this.installEnd = true
      }
    }
  }

  async generateCerts(hosts: AppHost[], domRef: Ref<HTMLElement | undefined>, bin: string) {
    if (this.installing || !hosts.length) return
    const targets = hosts.map((host) => {
      const fallback = hostDefaultSSLCert(host)
      return {
        id: host.id,
        name: host.name,
        domains: hostAlias(host),
        cert: host.ssl?.cert || fallback.cert,
        key: host.ssl?.key || fallback.key
      }
    })
    this.bulkResults = []
    this.mode = 'generate'
    this.installing = true
    this.installEnd = false
    this.canCancel = true
    this.cancelRequested = false
    const terminal = markRaw(new XTerm())
    this.xterm = terminal
    const request = async (method: string, ...args: any[]) => {
      const res = await forkTerminalRequest(
        'app-fork:mkcert',
        [method, ...args],
        I18nT('base.fail')
      )
      if (res.code !== 0) throw new Error(res.msg || I18nT('base.fail'))
      return res.data
    }
    try {
      await nextTick()
      if (!domRef.value) throw new Error('Terminal is unavailable')
      await terminal.mount(domRef.value)
      const sites: PreparedSite[] = await request('prepareCerts', bin || 'mkcert', targets)
      const commands = sites.flatMap((site) => (site.command ? [site.command] : []))
      let terminalError = ''
      try {
        if (!this.cancelRequested && commands.length) await terminal.send(commands)
      } catch (error) {
        terminalError = String(error)
      }
      this.canCancel = false
      this.bulkResults = await request(
        'finishCerts',
        sites,
        this.cancelRequested ? I18nT('base.cancel') : terminalError
      )
    } catch (error) {
      this.bulkResults = targets.map((site) => ({ ...site, ok: false, error: String(error) }))
    } finally {
      this.canCancel = false
      if (terminal.ptyKey && !terminal.end) await terminal.stop()
      this.installEnd = true
    }
  }

  async taskConfirm() {
    if (!this.installEnd) return
    this.installEnd = false
    try {
      if (this.mode !== 'generate') return
      for (const result of this.bulkResults) {
        if (!result.ok) continue
        try {
          const host = AppStore().hosts.find((h) => h.id === result.id)
          if (!host) throw new Error('Site no longer exists')
          const fallback = hostDefaultSSLCert(host)
          if (
            (host.ssl?.cert || fallback.cert) !== result.cert ||
            (host.ssl?.key || fallback.key) !== result.key
          )
            throw new Error('Certificate paths changed during signing')
          if (host.useSSL && host.ssl?.cert && host.ssl?.key) continue
          const updated = { ...host, useSSL: true, ssl: { cert: result.cert, key: result.key } }
          const saved = await handleHost(updated, 'edit', host)
          if (saved !== true) throw new Error(String(saved || I18nT('base.fail')))
        } catch (error) {
          result.error = `HTTPS: ${error}`
        }
      }
    } finally {
      this.close()
    }
  }

  private close() {
    this.xterm?.destroy()
    this.xterm = undefined
    this.installing = false
    this.installEnd = false
    this.canCancel = false
    this.mode = ''
  }

  async taskCancel() {
    if (!this.canCancel) return
    this.canCancel = false
    this.cancelRequested = true
    if (this.xterm?.ptyKey && !this.xterm.end) await this.xterm.stop()
  }

  attach(dom?: HTMLElement) {
    if (dom && this.xterm?.ptyKey && this.xterm.dom !== dom)
      this.xterm.mount(dom).catch((error) => MessageError(String(error)))
  }

  onUnmounted() {
    this.xterm?.unmounted()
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
