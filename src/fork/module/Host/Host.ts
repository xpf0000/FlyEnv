import { dirname, join } from 'path'
import { isEqual } from 'lodash-es'
import type { AppHost } from '@shared/app'
import { hostAlias, chmod, readFile } from '../../Fn'
import { makeAutoSSL } from './SSL'
import { isLegacyAutoSSLCert, isLegacyAutoSSLHost } from './siteCert'
import { existsSync } from 'fs'
import { appDebugLog, isWindows } from '@shared/utils'

type VhostTmplType = {
  nginx: string
  apache: string
  nginxSSL: string
  apacheSSL: string
  caddy: string
  caddySSL: string
  frankenphp: string
  frankenphpSSL: string
}

let _tmpl: VhostTmplType | undefined
export const vhostTmpl = async () => {
  if (_tmpl) {
    return _tmpl
  }
  let nginxtmpl = join(global.Server.Static!, 'tmpl/nginx.vhost')
  let custom = join(global.Server.BaseDir!, 'VhostTemplate/nginx.vhost')
  if (existsSync(custom)) {
    nginxtmpl = custom
  }

  let nginxSSLtmpl = join(global.Server.Static!, 'tmpl/nginxSSL.vhost')
  custom = join(global.Server.BaseDir!, 'VhostTemplate/nginxSSL.vhost')
  if (existsSync(custom)) {
    nginxSSLtmpl = custom
  }

  let apachetmpl = join(global.Server.Static!, 'tmpl/apache.vhost')
  custom = join(global.Server.BaseDir!, 'VhostTemplate/apache.vhost')
  if (existsSync(custom)) {
    apachetmpl = custom
  }

  let apacheSSLtmpl = join(global.Server.Static!, 'tmpl/apacheSSL.vhost')
  custom = join(global.Server.BaseDir!, 'VhostTemplate/apacheSSL.vhost')
  if (existsSync(custom)) {
    apacheSSLtmpl = custom
  }

  let caddytmpl = join(global.Server.Static!, 'tmpl/CaddyfileVhost')
  custom = join(global.Server.BaseDir!, 'VhostTemplate/caddy.vhost')
  if (existsSync(custom)) {
    caddytmpl = custom
  }

  let caddySSLtmpl = join(global.Server.Static!, 'tmpl/CaddyfileVhostSSL')
  custom = join(global.Server.BaseDir!, 'VhostTemplate/caddySSL.vhost')
  if (existsSync(custom)) {
    caddySSLtmpl = custom
  }

  let frankenphptmpl = join(global.Server.Static!, 'tmpl/FrankenphpVhost')
  custom = join(global.Server.BaseDir!, 'VhostTemplate/frankenphp.vhost')
  if (existsSync(custom)) {
    frankenphptmpl = custom
  }

  let frankenphpSSLtmpl = join(global.Server.Static!, 'tmpl/FrankenphpVhostSSL')
  custom = join(global.Server.BaseDir!, 'VhostTemplate/frankenphpSSL.vhost')
  if (existsSync(custom)) {
    frankenphpSSLtmpl = custom
  }

  const nginx = await readFile(nginxtmpl, 'utf-8')
  const apache = await readFile(apachetmpl, 'utf-8')
  const nginxSSL = await readFile(nginxSSLtmpl, 'utf-8')
  const apacheSSL = await readFile(apacheSSLtmpl, 'utf-8')
  const caddy = await readFile(caddytmpl, 'utf-8')
  const caddySSL = await readFile(caddySSLtmpl, 'utf-8')
  const frankenphp = await readFile(frankenphptmpl, 'utf-8')
  const frankenphpSSL = await readFile(frankenphpSSLtmpl, 'utf-8')

  _tmpl = {
    nginx,
    apache,
    nginxSSL,
    apacheSSL,
    caddy,
    caddySSL,
    frankenphp,
    frankenphpSSL
  }
  return _tmpl
}

export const updateAutoSSL = async (host: AppHost, old: AppHost) => {
  const oldAliasArr = hostAlias(old)
  const newAliasArr = hostAlias(host)
  if (host?.useSSL && host?.autoSSL) {
    if (
      host?.autoSSL !== old?.autoSSL ||
      !isEqual(oldAliasArr, newAliasArr) ||
      !host.ssl?.cert ||
      !host.ssl?.key ||
      !existsSync(host.ssl.cert) ||
      !existsSync(host.ssl.key) ||
      isLegacyAutoSSLCert(host.ssl.cert)
    ) {
      const ssl = await makeAutoSSL(host)
      console.log('updateAutoSSL: ', ssl)
      if (ssl) {
        host.ssl.cert = ssl.crt
        host.ssl.key = ssl.key
      } else {
        host.autoSSL = false
      }
    }
  }
}

/**
 * #1026: Auto SSL site certificates issued before the 800-day lifetime were
 * valid for 10 years, which macOS rejects. Regenerate legacy certificates;
 * idempotent because regenerated certificates stay below the limit. Best
 * effort: skips when the FlyEnv root CA is missing and never lets one host's
 * failure stop the others. Returns true when a host's paths changed.
 */
export const refreshLegacyAutoSSLCerts = async (list: AppHost[]): Promise<boolean> => {
  const CARoot = join(global.Server.BaseDir!, 'CA/FlyEnv-Root-CA.crt')
  if (!existsSync(CARoot)) {
    return false
  }
  let changed = false
  for (const host of list) {
    if (!isLegacyAutoSSLHost(host)) {
      continue
    }
    try {
      const ssl = await makeAutoSSL(host)
      if (ssl && (host.ssl.cert !== ssl.crt || host.ssl.key !== ssl.key)) {
        host.ssl.cert = ssl.crt
        host.ssl.key = ssl.key
        changed = true
      }
    } catch (e) {
      void appDebugLog('[refreshLegacyAutoSSLCerts][error]', `${e}`).catch(() => {})
    }
  }
  return changed
}

export const setDirRole = async (dir: string, depth = 0) => {
  console.log('#setDirRole: ', dir, depth)
  if (isWindows()) {
    return
  }
  if (!dir || dir === '/') {
    return
  }
  if (existsSync(dir)) {
    try {
      await chmod(dir, '0755')
    } catch {}
    const parentDir = dirname(dir)
    if (parentDir !== dir) {
      await setDirRole(parentDir, depth + 1)
    }
  }
}

export const updateRootRule = async (host: AppHost, old: AppHost) => {
  if (host.root !== old.root) {
    await setDirRole(host.root)
  }
}
