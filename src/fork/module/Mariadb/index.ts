import { configureAccountSession } from '../Mysql/AccountSession'
import { macPortsInstallBase } from '../Mysql/MacPortsResources'
import { createRequire } from 'node:module'
import { join, basename, dirname, isAbsolute, resolve as resolvePath } from 'path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, readdirSync, statSync } from 'fs'
import { Base } from '../Base'
import { I18nT } from '@lang/runtime'
import type { OnlineVersionItem, SoftInstalled } from '@shared/app'
import {
  execPromise,
  waitTime,
  versionLocalFetch,
  versionMacportsFetch,
  versionFixed,
  versionSort,
  getSubDirAsync,
  versionBinVersion,
  brewInfoJson,
  brewSearch,
  portSearch,
  versionFilterSame,
  AppLog,
  writeFile,
  mkdirp,
  chmod,
  remove,
  zipUnpack,
  moveChildDirToParent,
  readFile,
  md5
} from '../../Fn'
import { serviceStartSpawn } from '../../util/ServiceStart'
import { ForkPromise } from '@shared/ForkPromise'
import TaskQueue from '../../TaskQueue'
import { isWindows, pathFixedToUnix } from '@shared/utils'
import { compareVersions } from '@shared/compare-versions'
import { ProcessListByExactPid, fetchLoopbackListeningPids } from '@shared/Process'
import { StopProcessListFetch } from '@shared/StopProcessList'
import { parse as iniParse } from 'ini'
import { Connection, createConnection } from 'mysql2/promise'
import { format } from 'date-fns'

const require = createRequire(import.meta.url)
const { pki, md } = require('node-forge')
const execFileAsync = promisify(execFile)

/** 普通服务和组服务共用 MariaDB 二进制，根身份按配置路径精确区分。 */
const hasExactMariaDBDefaultsFile = (command: string | undefined, expected: string) => {
  if (!command) return false
  const windows = isWindows()
  const normalizeConfigPath = (value: string) => {
    const normalized = resolvePath(value).replace(/\\/g, '/')
    return windows ? normalized.toLowerCase() : normalized
  }
  const expectedPath = normalizeConfigPath(expected)
  // Windows spawn 会给整个含空格参数加双引号，而非只引用等号后的路径。
  // 先按完整参数拆分，兼容两种引用，避免把其他参数值中的配置片段认作归属。
  // Windows 的单引号是路径字符；Unix 仍兼容单/双引号引用。
  const tokens = command.match(windows ? /(?:[^\s"]+|"[^"]*")+/g : /(?:[^\s"']+|"[^"]*"|'[^']*')+/g)
  const args = (tokens ?? []).map((token) =>
    token.replace(
      windows ? /"([^"]*)"/g : /"([^"]*)"|'([^']*)'/g,
      (_match, double, single) => double ?? single
    )
  )
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index].toLowerCase()
    const configuredPath =
      argument === '--defaults-file'
        ? args[++index]
        : argument.startsWith('--defaults-file=')
          ? args[index].slice('--defaults-file='.length)
          : undefined
    if (configuredPath && normalizeConfigPath(configuredPath) === expectedPath) {
      return true
    }
  }
  return false
}

type MariaDBPemFiles = {
  ca: string
  cert: string
  key: string
  cachingPrivateKey: string
  cachingPublicKey: string
}

const DEFAULT_MARIADB_PORT = 3306
const DEFAULT_MARIADB_SOCKET = '/tmp/mysql.sock'

const stripMariaDBValueQuotes = (value: any) => {
  return `${value ?? ''}`.trim().replace(/^['"]|['"]$/g, '')
}

const getMariaDBServerConfig = (config: any) => {
  return config?.mariadbd ?? config?.mysqld ?? {}
}

const resolveMariaDBBin = (binDir: string, names: string[]) => {
  for (const name of names) {
    const bin = join(binDir, name)
    if (existsSync(bin)) {
      return bin
    }
  }
  return join(binDir, names[0])
}

const resolveMariaDBInstallDBBin = (version: SoftInstalled) => {
  return resolveMariaDBBin(
    join(version.path, 'bin'),
    isWindows()
      ? ['mariadb-install-db.exe', 'mysql_install_db.exe']
      : ['mariadb-install-db', 'mysql_install_db']
  )
}

const getMariaDBConfigValue = (section: any, names: string[]) => {
  for (const name of names) {
    const value = section?.[name]
    if (value !== undefined && value !== null && `${value}`.trim().length > 0) {
      return stripMariaDBValueQuotes(value)
    }
  }
  return ''
}

const getMariaDBPort = (config: any) => {
  const port = Number(getMariaDBConfigValue(getMariaDBServerConfig(config), ['port']))
  if (Number.isFinite(port) && port > 0) {
    return port
  }
  return DEFAULT_MARIADB_PORT
}

const getMariaDBSocket = (config: any) => {
  return (
    getMariaDBConfigValue(getMariaDBServerConfig(config), ['socket']).trim() ||
    DEFAULT_MARIADB_SOCKET
  )
}

const getMariaDBMaintenanceSocket = (socket: string, version: string) => {
  return socket.endsWith('.sock')
    ? `${socket.slice(0, -'.sock'.length)}.${version}.sock`
    : `${socket}.${version}.sock`
}

const mariaDBPathExists = (value: string, dataDir: string, binDir: string) => {
  if (!value) {
    return false
  }
  const path = stripMariaDBValueQuotes(value)
  const candidates = isAbsolute(path) ? [path] : [join(dataDir, path), join(binDir, path)]
  return candidates.some((p) => existsSync(p))
}

const isMariaDBSSLDisabled = (section: any) => {
  const ssl = getMariaDBConfigValue(section, ['ssl'])
  const disabledValues = new Set(['0', 'off', 'false', 'no', 'disabled'])
  if (ssl && disabledValues.has(ssl.toLowerCase())) {
    return true
  }
  return ['disable-ssl', 'disable_ssl', 'skip-ssl', 'skip_ssl'].some((key) => {
    const value = section?.[key]
    return value !== undefined && value !== false && `${value}`.toLowerCase() !== 'false'
  })
}

const supportsMariaDBZeroConfigSSL = (version?: string | null) => {
  return !!version && compareVersions(version, '11.4.0') !== -1
}

const supportsMariaDBCommandSet = (item?: { version?: string | null } | string | null) => {
  const version = typeof item === 'string' ? item : item?.version
  return !!version && compareVersions(version, '10.5.0') !== -1
}

type MariaDBOptionSupportCacheItem = {
  bin: string
  version: string
  option: string
  supported: boolean
  updatedAt: number
}

let MariaDBOptionSupportFileCache: Record<string, MariaDBOptionSupportCacheItem> | undefined

const mariaDBOptionSupportCacheFile = () => {
  return join(global.Server.Cache!, 'mariadb-option-support.json')
}

const readMariaDBOptionSupportCache = async () => {
  if (MariaDBOptionSupportFileCache) {
    return MariaDBOptionSupportFileCache
  }

  try {
    const file = mariaDBOptionSupportCacheFile()
    if (existsSync(file)) {
      const content = await readFile(file, 'utf8')
      const parsed = JSON.parse(content)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        MariaDBOptionSupportFileCache = parsed
        return MariaDBOptionSupportFileCache!
      }
    }
  } catch {}

  MariaDBOptionSupportFileCache = {}
  return MariaDBOptionSupportFileCache
}

const writeMariaDBOptionSupportCache = async () => {
  if (!MariaDBOptionSupportFileCache) {
    return
  }
  try {
    await mkdirp(global.Server.Cache!)
    await writeFile(
      mariaDBOptionSupportCacheFile(),
      JSON.stringify(MariaDBOptionSupportFileCache, null, 2)
    )
  } catch {}
}

const supportsMariaDBServerOption = async (version: SoftInstalled, option: string) => {
  const optionName = option.replace(/^--/, '')
  const bin = version.bin
  const versionNumber = version.version ?? ''
  let binStatKey = ''
  try {
    const info = statSync(bin)
    binStatKey = `${info.size}:${Math.floor(info.mtimeMs)}`
  } catch {}
  const cacheKey = md5(
    `mariadb:${pathFixedToUnix(bin)}:${versionNumber}:${binStatKey}:${optionName}`
  )
  const cache = await readMariaDBOptionSupportCache()
  const cached = cache?.[cacheKey]
  if (typeof cached?.supported === 'boolean') {
    return cached.supported
  }

  let supported = false
  let detected = false
  try {
    const res = await execPromise(`${basename(bin)} --no-defaults --verbose --help`, {
      cwd: dirname(bin),
      maxBuffer: 1024 * 1024 * 10
    })
    const output = `${res?.stdout ?? ''}\n${res?.stderr ?? ''}`
    supported = output.includes(optionName) || output.includes(optionName.replace(/-/g, '_'))
    detected = true
  } catch (e) {
    console.log('supportsMariaDBServerOption error: ', optionName, e)
  }

  if (!detected) {
    return false
  }

  cache[cacheKey] = {
    bin: pathFixedToUnix(bin),
    version: versionNumber,
    option: optionName,
    supported,
    updatedAt: Date.now()
  }
  await writeMariaDBOptionSupportCache()
  return supported
}

const quoteMariaDBArgPath = (file: string) => {
  // Args are passed to spawn() as an array (no shell), so the path must NOT be quoted —
  // quotes would become part of the literal path. Just normalize separators.
  return pathFixedToUnix(file)
}

const createSerialNumber = () => {
  return `${Date.now()}${Math.floor(Math.random() * 100000)}`
}

const generateCertificatePair = () => {
  const caKeys = pki.rsa.generateKeyPair(2048)
  const caCert = pki.createCertificate()
  caCert.publicKey = caKeys.publicKey
  caCert.serialNumber = createSerialNumber()
  caCert.validity.notBefore = new Date()
  caCert.validity.notAfter = new Date()
  caCert.validity.notAfter.setFullYear(caCert.validity.notBefore.getFullYear() + 10)
  const caAttrs = [{ name: 'commonName', value: 'FlyEnv MariaDB Local CA' }]
  caCert.setSubject(caAttrs)
  caCert.setIssuer(caAttrs)
  caCert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' }
  ])
  caCert.sign(caKeys.privateKey, md.sha256.create())

  const serverKeys = pki.rsa.generateKeyPair(2048)
  const serverCert = pki.createCertificate()
  serverCert.publicKey = serverKeys.publicKey
  serverCert.serialNumber = createSerialNumber()
  serverCert.validity.notBefore = new Date()
  serverCert.validity.notAfter = new Date()
  serverCert.validity.notAfter.setFullYear(serverCert.validity.notBefore.getFullYear() + 10)
  serverCert.setSubject([{ name: 'commonName', value: 'localhost' }])
  serverCert.setIssuer(caCert.subject.attributes)
  serverCert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    {
      name: 'keyUsage',
      digitalSignature: true,
      keyEncipherment: true,
      critical: true
    },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: [
        { type: 2, value: 'localhost' },
        { type: 7, ip: '127.0.0.1' },
        { type: 7, ip: '::1' }
      ]
    }
  ])
  serverCert.sign(caKeys.privateKey, md.sha256.create())

  return {
    ca: pki.certificateToPem(caCert),
    cert: pki.certificateToPem(serverCert),
    key: pki.privateKeyToPem(serverKeys.privateKey)
  }
}

const ensureMariaDBPemFiles = async (dataDir: string): Promise<MariaDBPemFiles> => {
  await mkdirp(dataDir)
  const files: MariaDBPemFiles = {
    ca: join(dataDir, 'ca.pem'),
    cert: join(dataDir, 'server-cert.pem'),
    key: join(dataDir, 'server-key.pem'),
    cachingPrivateKey: join(dataDir, 'private_key.pem'),
    cachingPublicKey: join(dataDir, 'public_key.pem')
  }

  if (!existsSync(files.ca) || !existsSync(files.cert) || !existsSync(files.key)) {
    const ssl = generateCertificatePair()
    await writeFile(files.ca, ssl.ca)
    await writeFile(files.cert, ssl.cert)
    await writeFile(files.key, ssl.key)
    await chmod(files.key, '0600').catch(() => {})
  }

  if (!existsSync(files.cachingPrivateKey) || !existsSync(files.cachingPublicKey)) {
    const keyPair = pki.rsa.generateKeyPair(2048)
    await writeFile(files.cachingPrivateKey, pki.privateKeyToPem(keyPair.privateKey))
    await writeFile(files.cachingPublicKey, pki.publicKeyToPem(keyPair.publicKey))
    await chmod(files.cachingPrivateKey, '0600').catch(() => {})
  }

  return files
}

const getMariaDBPemStartArgs = async (
  version: SoftInstalled,
  section: any,
  dataDir: string,
  binDir: string
) => {
  if (!isWindows() || !supportsMariaDBZeroConfigSSL(version.version)) {
    return []
  }

  const args: string[] = []
  const sslDisabled = isMariaDBSSLDisabled(section)

  const sslKey = getMariaDBConfigValue(section, ['ssl-key', 'ssl_key'])
  const sslCert = getMariaDBConfigValue(section, ['ssl-cert', 'ssl_cert'])
  const hasValidSSL =
    !sslDisabled &&
    mariaDBPathExists(sslKey, dataDir, binDir) &&
    mariaDBPathExists(sslCert, dataDir, binDir)
  const needsSSLArgs = !hasValidSSL && !sslDisabled

  let needsCachingKeyArgs = false
  let supportsCachingKeys = false
  let privateKey = ''
  let publicKey = ''

  supportsCachingKeys =
    (await supportsMariaDBServerOption(version, 'caching-sha2-password-private-key-path')) &&
    (await supportsMariaDBServerOption(version, 'caching-sha2-password-public-key-path'))

  if (supportsCachingKeys) {
    privateKey = getMariaDBConfigValue(section, [
      'caching_sha2_password_private_key_path',
      'caching-sha2-password-private-key-path'
    ])
    publicKey = getMariaDBConfigValue(section, [
      'caching_sha2_password_public_key_path',
      'caching-sha2-password-public-key-path'
    ])
    needsCachingKeyArgs =
      !mariaDBPathExists(privateKey, dataDir, binDir) ||
      !mariaDBPathExists(publicKey, dataDir, binDir)
  }

  if (!needsSSLArgs && !needsCachingKeyArgs) {
    return args
  }

  const files = await ensureMariaDBPemFiles(dataDir)

  if (needsSSLArgs) {
    args.push(`--ssl-ca=${quoteMariaDBArgPath(files.ca)}`)
    args.push(`--ssl-cert=${quoteMariaDBArgPath(files.cert)}`)
    args.push(`--ssl-key=${quoteMariaDBArgPath(files.key)}`)
  }

  if (supportsCachingKeys && needsCachingKeyArgs) {
    args.push(
      `--caching-sha2-password-private-key-path=${quoteMariaDBArgPath(files.cachingPrivateKey)}`
    )
    args.push(
      `--caching-sha2-password-public-key-path=${quoteMariaDBArgPath(files.cachingPublicKey)}`
    )
  }

  return args
}

const mariaDBClientTLSArgs = (version?: string | null) => {
  return supportsMariaDBZeroConfigSSL(version) ? ' --skip-ssl-verify-server-cert' : ''
}

class Manager extends Base {
  constructor() {
    super()
    this.type = 'mariadb'
  }

  init() {
    this.pidPath = join(global.Server.MariaDBDir!, 'mariadb.pid')
  }

  getConfigFiles(version?: SoftInstalled) {
    const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
    if (!v) return []
    return [{ name: 'main', path: join(global.Server.MariaDBDir!, `my-${v}.cnf`) }]
  }

  getLogFiles() {
    return [
      { name: 'error', path: join(global.Server.MariaDBDir!, 'error.log') },
      { name: 'slow', path: join(global.Server.MariaDBDir!, 'slow.log') }
    ]
  }

  _initPassword(version: SoftInstalled) {
    return new ForkPromise(async (resolve, reject, on) => {
      on({
        'APP-On-Log': AppLog('info', I18nT('appLog.initDBPass'))
      })
      let promise: Promise<any> | undefined
      if (isWindows()) {
        const bin = join(dirname(version.bin), 'mariadb-admin.exe')
        const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
        const m = join(global.Server.MariaDBDir!, `my-${v}.cnf`)
        let port: number
        try {
          const content = existsSync(m) ? await readFile(m, 'utf8') : ''
          const config = iniParse(content)
          const configuredPort = Number(getMariaDBServerConfig(config)?.port)
          if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65535) {
            throw new Error('invalid configured port')
          }
          port = configuredPort
        } catch {
          reject(new Error('Cannot initialize MariaDB password without a valid configured port'))
          return
        }

        promise = execPromise(
          `${basename(bin)} --defaults-file="${m}"${mariaDBClientTLSArgs(
            version.version
          )} --port=${port} --host="127.0.0.1" -uroot password "root"`,
          {
            cwd: dirname(bin)
          }
        )
      } else {
        const bin = join(dirname(version.bin), 'mariadb-admin')
        const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
        const m = join(global.Server.MariaDBDir!, `my-${v}.cnf`)
        const content = existsSync(m) ? await readFile(m, 'utf8') : ''
        const socket = getMariaDBSocket(iniParse(content))
        promise = execPromise(`./${basename(bin)} --socket="${socket}" -uroot password "root"`, {
          cwd: dirname(bin)
        })
      }

      promise!
        .then(() => {
          on({
            'APP-On-Log': AppLog(
              'info',
              I18nT('appLog.initDBPassSuccess', { user: 'root', pass: 'configured' })
            )
          })
          resolve(true)
        })
        .catch(() => {
          on({
            'APP-On-Log': AppLog(
              'error',
              I18nT('appLog.initDBPassFail', { error: 'mariadb-admin failed' })
            )
          })
          console.log('_initPassword failed')
          reject(new Error('mariadb-admin failed to initialize the MariaDB password'))
        })
    })
  }

  /** Unix 普通 MariaDB 服务按完整 defaults-file 参数确认根，排除同版 group 实例。 */
  private async stopUnixByDefaultsFile(
    version: SoftInstalled,
    configPath: string
  ): Promise<string[]> {
    const appPidFile = this.appPidFile()
    const appPidBefore = existsSync(appPidFile) ? await this.readPidFromFile(appPidFile) : ''
    const modulePidBefore = existsSync(this.pidPath) ? await this.readPidFromFile() : ''
    // 首次目标发现共用 main 缓存；原生关闭及停止结果确认仍由公共新查询完成。
    const list = await StopProcessListFetch()
    const candidates = new Set(
      [`${version?.pid ?? ''}`, appPidBefore, modulePidBefore].filter(Boolean)
    )
    // 文件候选与实际目标分离；归属不符/不可读只过滤当前项，精确配置根继续停止。
    const roots = list
      .filter(({ COMMAND }) => hasExactMariaDBDefaultsFile(COMMAND, configPath))
      .map(({ PID }) => `${PID}`)
    const targets = Array.from(
      new Set(roots.flatMap((pid) => ProcessListByExactPid(pid, list).map(({ PID }) => PID)))
    )
    const finalList = targets.length
      ? await this.stopUnixServicePids('-TERM', roots, targets, 10_000, list)
      : list
    if (targets.some((pid) => finalList.some(({ PID }) => PID === pid))) {
      throw new Error('MariaDB is still running after the stop request')
    }
    // 空目标沿用首次快照；实际停止则共用 Base 返回的最终列表，按文件当前值清理登记。
    await this.cleanupStoppedServicePidFiles([...targets, ...candidates], finalList, [
      appPidFile,
      this.pidPath
    ])
    return targets
  }

  _stopServer(version: SoftInstalled): ForkPromise<any> {
    if (!isWindows()) {
      return new ForkPromise(async (resolve, reject, on) => {
        try {
          on({
            'APP-On-Log': AppLog('info', I18nT('appLog.stopServiceBegin', { service: this.type }))
          })
          const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
          const targets = await this.stopUnixByDefaultsFile(
            version,
            join(global.Server.MariaDBDir!, `my-${v}.cnf`)
          )
          on({ 'APP-Service-Stop-Success': true })
          on({
            'APP-On-Log': AppLog('info', I18nT('appLog.stopServiceEnd', { service: this.type }))
          })
          resolve({ 'APP-Service-Stop-PID': targets })
        } catch (error) {
          reject(error)
        }
      })
    }

    return new ForkPromise(async (resolve, reject, on) => {
      // 复用通用的当前版本父归属与未缓存快照，避免另一版本覆盖 app PID 后误停。
      // 身份信息不可读/查询失败为失败终态，不能当作无进程；实际子孙不单独复核。
      const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
      const m = join(global.Server.MariaDBDir!, `my-${v}.cnf`)
      // MariaDB group/普通服务可能共用 mariadbd.exe；完整 defaults-file 参数精确区分根。
      const targets = await this.windowsServiceTargets(version, [m], (item) =>
        hasExactMariaDBDefaultsFile(item.COMMAND, m)
      )
      const killPids = new Set(targets.pids)
      let finalList = targets.list
      if (killPids.size > 0) {
        const password = version?.rootPassword ?? 'root'
        let port: number | undefined
        try {
          // 只有配置明确给出有效端口才允许发出关闭请求；配置读取/解析失败不能猜默认 3306。
          const content = await readFile(m, 'utf8')
          const config = iniParse(content)
          const configuredPort = Number(getMariaDBServerConfig(config)?.port)
          if (Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort <= 65535) {
            port = configuredPort
          }
        } catch {
          // Leave the port unset and use only the confirmed owned-process fallback.
        }

        let nativeShutdownSucceeded = false
        /**
         * shell:false 下将密码作为独立字面参数传递；
         * 拼接命令或展开 exec 错误对象都会暴露/重解释密码内容。
         */
        if (port !== undefined) {
          try {
            // 配置端口的唯一监听者必须属于本次 FlyEnv 目标；外部或共享监听不接收关闭请求。
            // 原生关闭核验监听者，不把通用端口查询的 TIME_WAIT/出站连接混入授权目标。
            const listenerPids = [...new Set(await fetchLoopbackListeningPids(`${port}`))]
            if (listenerPids.length === 1 && killPids.has(listenerPids[0])) {
              const args = [
                `--defaults-file=${m}`,
                '--connect-timeout=1',
                '--shutdown-timeout=1',
                '--protocol=tcp',
                '--host=127.0.0.1',
                `--port=${port}`,
                '-uroot',
                `-p${password}`,
                'shutdown'
              ]
              if (supportsMariaDBZeroConfigSSL(version.version)) {
                args.splice(1, 0, '--skip-ssl-verify-server-cert')
              }
              await execFileAsync(resolvePath(dirname(version.bin), 'mariadb-admin.exe'), args, {
                windowsHide: true,
                shell: false,
                timeout: 10_000
              })
              nativeShutdownSucceeded = true
            } else {
              console.log(
                'mariadb graceful shutdown skipped: listener is not the selected instance'
              )
            }
          } catch (e) {
            // execFile errors may retain argv including the password; log only a
            // stable OS error code, then use the intentional owned-tree fallback.
            console.log('mariadb graceful shutdown failed', (e as NodeJS.ErrnoException)?.code)
          }
        }

        // 与 MySQL 共享原生关闭后的确认/原树回退，不固定睡眠、不重复发现。
        // 只接受严格查询证明的超时回退；原 PID 的创建身份仍来自首次列表。
        finalList = await this.stopWindowsServiceProcessesAfterNativeShutdown(
          Array.from(killPids),
          targets.list,
          nativeShutdownSucceeded
        )
      }

      // 空目标沿用初始快照；原生/树停止路径则复用 Base 返回的最终快照。
      // 即使命令行因权限不可读，也不能把仍存在的 PID 当成已退出。
      if (
        Array.from(killPids).some((pid) => finalList.some((item) => item.PID === pid)) ||
        finalList.some(({ COMMAND }) => hasExactMariaDBDefaultsFile(COMMAND, m))
      )
        throw new Error('MariaDB is still running after the stop request')
      // Base 仅清除候选 PID 已不存活且文件当前值仍相等的登记；空文件保留。
      await this.cleanupStoppedServicePidFiles(
        [...targets.candidates, ...killPids, `${version.pid ?? ''}`].filter(Boolean),
        finalList
      )
      on({
        'APP-Service-Stop-Success': true
      })
      on({
        'APP-On-Log': AppLog('info', I18nT('appLog.stopServiceEnd', { service: this.type }))
      })
      return resolve({
        'APP-Service-Stop-PID': [
          ...new Set([...killPids, `${version.pid ?? ''}`].filter(Boolean))
        ].map(Number)
      })
    })
  }

  _startServer(version: SoftInstalled, skipGrantTables?: boolean) {
    return new ForkPromise(async (resolve, reject, on) => {
      on({
        'APP-On-Log': AppLog(
          'info',
          I18nT('appLog.startServiceBegin', { service: `${this.type}-${version.version}` })
        )
      })
      const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
      const m = pathFixedToUnix(join(global.Server.MariaDBDir!, `my-${v}.cnf`))
      const dataDir = pathFixedToUnix(join(global.Server.MariaDBDir!, `data-${v}`))
      await mkdirp(global.Server.MariaDBDir!)
      if (!existsSync(m)) {
        on({
          'APP-On-Log': AppLog('info', I18nT('appLog.confInit'))
        })
        const conf = `[mariadbd]
# Only allow connections from localhost
bind-address = 127.0.0.1
sql-mode=NO_ENGINE_SUBSTITUTION
port = ${DEFAULT_MARIADB_PORT}
socket = ${isWindows() ? 'MySQL' : DEFAULT_MARIADB_SOCKET}
datadir=${dataDir}`
        await writeFile(m, conf)
        on({
          'APP-On-Log': AppLog('info', I18nT('appLog.confInitSuccess', { file: m }))
        })
      }

      const unlinkDirOnFail = async () => {
        if (existsSync(dataDir)) {
          await remove(dataDir)
        }
        if (existsSync(m)) {
          await remove(m)
        }
      }

      const baseDir = global.Server.MariaDBDir!
      await mkdirp(baseDir)

      const doStart = async () => {
        return new Promise(async (resolve, reject) => {
          const p = this.pidPath
          const s = join(global.Server.MariaDBDir!, 'slow.log')
          const e = join(global.Server.MariaDBDir!, 'error.log')
          const bin = version.bin

          const content = await readFile(m, 'utf8')
          const config = iniParse(content)
          const serverConfig = getMariaDBServerConfig(config)
          const port = getMariaDBPort(config)
          const ddir = pathFixedToUnix(stripMariaDBValueQuotes(serverConfig?.datadir ?? dataDir))
          const socket = getMariaDBSocket(config)
          const maintenanceSocket = getMariaDBMaintenanceSocket(socket, version.version!)

          if (isWindows()) {
            const params = [
              `--defaults-file=${m}`,
              `--pid-file=${p}`,
              '--slow-query-log=ON',
              `--slow-query-log-file=${s}`,
              `--log-error=${e}`,
              '--standalone'
            ]
            params.push(
              ...(await getMariaDBPemStartArgs(version, serverConfig, ddir, dirname(bin)))
            )

            if (skipGrantTables) {
              // Windows 使用命名管道；与恢复客户端默认的 MySQL 管道保持一致。
              params.push('--socket=MySQL')
              params.push(`--datadir=${ddir}`)
              params.push('--bind-address=127.0.0.1')
              params.push(`--port=${port}`)
              params.push(`--enable-named-pipe`)
              params.push('--skip-grant-tables')
            }

            try {
              const res = await serviceStartSpawn({
                version,
                pidPath: p,
                baseDir,
                bin,
                execArgs: params,
                on,
                waitTime: 2000
              })
              resolve(res)
            } catch (e: any) {
              console.log('-k start err: ', e)
              reject(e)
              return
            }
          } else {
            // Use the real `mariadbd` (foreground) instead of the `mariadbd-safe`
            // wrapper that version.bin points to — serviceStartSpawn backgrounds the
            // process itself and needs a foreground server (no fork-and-exit wrapper).
            const serverBin = join(dirname(bin), 'mariadbd')
            const params = [
              `--defaults-file=${m}`,
              `--pid-file=${p}`,
              '--slow-query-log=ON',
              `--slow-query-log-file=${s}`,
              `--log-error=${e}`,
              // 旧配置没有 socket 时也明确使用 /tmp/mysql.sock，避免发行版默认值漂移。
              `--socket=${skipGrantTables ? maintenanceSocket : socket}`
            ]
            if (version?.flag === 'macports') {
              params.push(`--lc-messages-dir=/opt/local/share/${basename(version.path)}/english`)
            }

            if (skipGrantTables) {
              params.push(`--datadir=${ddir}`)
              params.push('--bind-address=127.0.0.1')
              params.push(`--port=${port}`)
              params.push('--skip-grant-tables')
            }

            try {
              const res = await serviceStartSpawn({
                version,
                pidPath: p,
                baseDir,
                bin: serverBin,
                execArgs: params,
                on,
                waitTime: 2000
              })
              resolve(res)
            } catch (e: any) {
              console.log('-k start err: ', e)
              reject(e)
              return
            }
          }
        })
      }

      if (!existsSync(dataDir) || readdirSync(dataDir).length === 0) {
        on({
          'APP-On-Log': AppLog('info', I18nT('appLog.initDBDataDir'))
        })
        await mkdirp(dataDir)
        await chmod(dataDir, '0777')
        if (isWindows()) {
          const binInstallDB = resolveMariaDBInstallDBBin(version)

          const params = [`--datadir="${dataDir}"`, `--config="${m}"`]

          process.chdir(dirname(binInstallDB))
          const command = `${basename(binInstallDB)} ${params.join(' ')}`
          console.log('command: ', command)

          try {
            const res = await execPromise(command)
            console.log('init res: ', res)
            on(res.stdout)
          } catch (e: any) {
            on({
              'APP-On-Log': AppLog('error', I18nT('appLog.initDBDataDirFail', { error: e }))
            })
            reject(e)
            return
          }
        } else {
          const bin = resolveMariaDBInstallDBBin(version)
          const params: string[] = []
          params.push(`--datadir="${dataDir}"`)
          params.push(`--basedir="${version.path}"`)
          params.push('--auth-root-authentication-method=normal')
          params.push(`--defaults-file="${m}"`)
          if (version?.flag === 'macports') {
            const basedir = await macPortsInstallBase(version.path)
            const baseIndex = params.findIndex((value) => value.startsWith('--basedir='))
            params[baseIndex] = `--basedir="${basedir}"`
          }
          try {
            await execPromise(`cd "${dirname(bin)}" && ./${basename(bin)} ${params.join(' ')}`)
          } catch (e) {
            on({
              'APP-On-Log': AppLog('error', I18nT('appLog.initDBDataDirFail', { error: e }))
            })
            reject(e)
            return
          }
        }

        on({
          'APP-On-Log': AppLog('info', I18nT('appLog.initDBDataDirSuccess', { dir: dataDir }))
        })
        await waitTime(500)
        try {
          const res = await doStart()
          await waitTime(500)
          if (!skipGrantTables) {
            await this._initPassword(version).on(on)
          }
          on(I18nT('fork.postgresqlInit', { dir: dataDir }))
          resolve(res)
        } catch {
          await unlinkDirOnFail()
          reject(e)
        }
      } else {
        doStart().then(resolve).catch(reject)
      }
    })
  }

  fetchAllOnlineVersion() {
    return new ForkPromise(async (resolve) => {
      try {
        const all: OnlineVersionItem[] = (await this._fetchOnlineVersion('mariadb')).filter(
          supportsMariaDBCommandSet
        )
        all.forEach((a: any) => {
          const appDir = join(global.Server.AppDir!, `mariadb-${a.version}`)
          const mariadbdBin = join(appDir, 'bin/mariadbd.exe')
          const zip = join(global.Server.Cache!, `mariadb-${a.version}.zip`)
          const oldMariadbdBin = join(
            global.Server.AppDir!,
            `mariadb-${a.version}`,
            `mariadb-${a.version}-winx64`,
            'bin/mariadbd.exe'
          )
          a.appDir = appDir
          a.zip = zip
          a.bin =
            existsSync(mariadbdBin) || !existsSync(oldMariadbdBin) ? mariadbdBin : oldMariadbdBin
          a.downloaded = existsSync(zip)
          a.installed = existsSync(mariadbdBin) || existsSync(oldMariadbdBin)
          a.name = `MariaDB-${a.version}`
        })
        resolve(all)
      } catch {
        resolve([])
      }
    })
  }

  allInstalledVersions(setup: any) {
    return new ForkPromise(async (resolve) => {
      const base = '/opt/local/'
      const allLibFile = await getSubDirAsync(join(base, 'lib'), false)
      const fpms = allLibFile
        .filter((f) => f.startsWith('mariadb'))
        .map((f) => `lib/${f}/bin/mariadbd-safe`)
      let versions: SoftInstalled[] = []
      let all: Promise<SoftInstalled[]>[] = []
      if (isWindows()) {
        all = [versionLocalFetch(setup?.mariadb?.dirs ?? [], 'mariadbd.exe')]
      } else {
        all = [
          versionLocalFetch(setup?.mariadb?.dirs ?? [], 'mariadbd-safe', 'mariadb'),
          versionMacportsFetch(fpms)
        ]
      }
      Promise.all(all)
        .then(async (list) => {
          versions = list.flat()
          versions = versionFilterSame(versions)
          const all = versions.map((item) => {
            let bin = item.bin
            if (!isWindows()) {
              bin = join(dirname(item.bin), 'mariadbd')
            }
            const command = `"${bin}" -V`
            const reg = /(Ver )(\d+(\.\d+){1,4})([-\s])/g
            return TaskQueue.run(versionBinVersion, bin, command, reg)
          })
          return Promise.all(all)
        })
        .then((list) => {
          list.forEach((v, i) => {
            const { error, version } = v
            const num = version
              ? Number(versionFixed(version).split('.').slice(0, 2).join(''))
              : null
            Object.assign(versions[i], {
              version: version,
              num,
              enable: !!version,
              error
            })
          })
          resolve(versionSort(versions))
        })
        .catch(() => {
          resolve([])
        })
    })
  }

  async _installSoftHandle(row: any): Promise<void> {
    if (isWindows()) {
      await remove(row.appDir)
      await mkdirp(row.appDir)
      await zipUnpack(row.zip, row.appDir)
      await moveChildDirToParent(row.appDir)
    }
  }

  brewinfo() {
    return new ForkPromise(async (resolve, reject) => {
      try {
        let all: Array<string> = ['mariadb']
        const cammand = 'brew search -q --formula "/mariadb@[\\d\\.]+$/"'
        all = await brewSearch(all, cammand)
        const info = await brewInfoJson(all)
        resolve(info)
      } catch (e) {
        reject(e)
        return
      }
    })
  }

  portinfo() {
    return new ForkPromise(async (resolve) => {
      const Info: { [k: string]: any } = await portSearch(
        '"^mariadb-([\\d\\.]*)\\d$"',
        (f) => {
          return f.includes('Multithreaded SQL database server')
        },
        (name) => {
          return existsSync(join('/opt/local/lib', name, 'bin/mariadbd-safe'))
        }
      )
      resolve(Info.filter((item: any) => supportsMariaDBCommandSet(item.version)))
    })
  }

  passwordChange(version: SoftInstalled, user: string, password: string) {
    return new ForkPromise(async (resolve, reject) => {
      try {
        const res: any = await this._startServer(version, true)
        // 只读取稍后需要的 PID，不记录可能包含敏感参数的结果对象。
        const pid = res?.['APP-Service-Start-PID']
        version.pid = pid
      } catch {
        console.log('MariaDB password change start failed')
        return reject(new Error('MariaDB password change could not start the service'))
      }
      await waitTime(1000)

      if (isWindows()) {
        const bin = join(dirname(version.bin), 'mariadb.exe')
        try {
          await execPromise(
            `"${bin}" -u root --protocol=pipe -e "FLUSH PRIVILEGES;ALTER USER '${user}'@'localhost' IDENTIFIED BY '${password}';FLUSH PRIVILEGES;"`
          )
        } catch {
          console.log('MariaDB password update failed for localhost')
        }
        try {
          await execPromise(
            `"${bin}" -u root --protocol=pipe -e "FLUSH PRIVILEGES;ALTER USER '${user}'@'127.0.0.1' IDENTIFIED BY '${password}';FLUSH PRIVILEGES;"`
          )
        } catch {
          console.log('MariaDB password update failed for loopback')
        }
      } else {
        const bin = join(dirname(version.bin), 'mariadb')
        const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
        const m = join(global.Server.MariaDBDir!, `my-${v}.cnf`)
        const content = existsSync(m) ? await readFile(m, 'utf8') : ''
        const socket = getMariaDBMaintenanceSocket(
          getMariaDBSocket(iniParse(content)),
          version.version!
        )

        try {
          await execPromise(
            `"${bin}" -u root --protocol=socket --socket="${socket}" -e "FLUSH PRIVILEGES;ALTER USER '${user}'@'localhost' IDENTIFIED BY '${password}';FLUSH PRIVILEGES;"`
          )
        } catch {
          console.log('MariaDB password update failed for localhost')
        }
        try {
          await execPromise(
            `"${bin}" -u root --protocol=socket --socket="${socket}" -e "FLUSH PRIVILEGES;ALTER USER '${user}'@'127.0.0.1' IDENTIFIED BY '${password}';FLUSH PRIVILEGES;"`
          )
        } catch {
          console.log('MariaDB password update failed for loopback')
        }
      }

      version.rootPassword = password
      try {
        // 复用含精确 defaults-file 归属的模块停止，不能走 Base 的宽泛路径或吞掉停止失败。
        await this._stopServer(version)
      } catch (error) {
        return reject(error)
      }

      resolve(true)
    })
  }

  getDatabasesWithUsers(version: SoftInstalled) {
    return new ForkPromise(async (resolve, reject) => {
      const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
      const m = join(global.Server.MariaDBDir!, `my-${v}.cnf`)

      const content = await readFile(m, 'utf8')
      const config = iniParse(content)
      const port = getMariaDBPort(config)
      console.log('rootPasswordChange port: ', port)
      let connection: Connection | undefined
      try {
        connection = await createConnection({
          host: '127.0.0.1',
          user: 'root',
          password: version?.rootPassword ?? 'root',
          port,
          charset: 'utf8mb4_general_ci'
        })
      } catch (e) {
        console.log('rootPasswordChange Connection err 0: ', e)
      }

      if (!connection) {
        try {
          connection = await createConnection({
            host: 'localhost',
            user: 'root',
            port,
            charset: 'utf8mb4_general_ci'
          })
        } catch (e) {
          console.log('rootPasswordChange Connection err 1: ', e)
          return reject(e)
        }
      }

      try {
        const [databases]: any = await connection.query(`
      SELECT schema_name
      FROM information_schema.schemata
      WHERE schema_name NOT IN (
        'mysql', 'information_schema', 'performance_schema', 'sys'
      )
    `)

        const [dbPrivileges]: any = await connection.query(`
      SELECT * FROM mysql.db
      WHERE Db NOT IN ('mysql', 'sys') and
        Select_priv = 'Y' and
        Insert_priv = 'Y' and
        Update_priv = 'Y' and
        Delete_priv = 'Y' and
        Create_priv = 'Y' and
        Drop_priv = 'Y' and
        References_priv = 'Y' and
        Index_priv = 'Y' and
        Alter_priv = 'Y' and
        Create_tmp_table_priv = 'Y' and
        Lock_tables_priv = 'Y' and
        Create_view_priv = 'Y' and
        Show_view_priv = 'Y' and
        Create_routine_priv = 'Y' and
        Alter_routine_priv = 'Y' and
        Execute_priv = 'Y' and
        Event_priv = 'Y' and
        Trigger_priv = 'Y'
    `)

        const [globalUsers]: any = await connection.query(`
      SELECT DISTINCT User, Host
      FROM mysql.user
      WHERE
        Select_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Insert_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Update_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Delete_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Create_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Drop_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        References_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Index_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Alter_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Create_tmp_table_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Lock_tables_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Create_view_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Show_view_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Create_routine_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Alter_routine_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Execute_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Event_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci and
        Trigger_priv = _utf8mb4'Y' COLLATE utf8mb4_general_ci
    `)

        const [allUsers]: any = await connection.query(`
      SELECT DISTINCT User, Host
      FROM mysql.user
    `)

        const list = databases.map((db: any) => {
          const dbName = db?.SCHEMA_NAME ?? db.schema_name

          const directUsers = dbPrivileges
            .filter((priv: any) => priv.Db.replace(/[\\]+/g, '') === dbName)
            .map((priv: any) => `${priv.User}`)

          const globalUserList = globalUsers.map((u: any) => `${u.User}`)

          return {
            name: dbName,
            users: [...new Set([...directUsers, ...globalUserList])]
          }
        })
        resolve({
          list,
          databases,
          dbPrivileges,
          globalUsers,
          allUsers
        })
      } finally {
        await connection.end()
      }
    })
  }

  addDatabase(version: SoftInstalled, data: any) {
    return new ForkPromise(async (resolve, reject) => {
      const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
      const m = join(global.Server.MariaDBDir!, `my-${v}.cnf`)

      const content = await readFile(m, 'utf8')
      const config = iniParse(content)
      const port = getMariaDBPort(config)
      console.log('rootPasswordChange port: ', port)
      let connection: Connection | undefined
      try {
        connection = await createConnection({
          host: '127.0.0.1',
          user: 'root',
          password: version?.rootPassword ?? 'root',
          port,
          charset: 'utf8mb4_general_ci'
        })
      } catch (e) {
        console.log('rootPasswordChange Connection err 0: ', e)
      }

      if (!connection) {
        try {
          connection = await createConnection({
            host: 'localhost',
            user: 'root',
            port,
            charset: 'utf8mb4_general_ci'
          })
        } catch (e) {
          console.log('rootPasswordChange Connection err 1: ', e)
          return reject(e)
        }
      }

      let userExists = false

      try {
        await configureAccountSession(connection)
        await connection.query('FLUSH PRIVILEGES')
        const charset = String(data.charset || 'utf8mb4').trim()
        const collation = String(data.collation || '').trim()
        if (!/^[a-zA-Z0-9_]+$/.test(charset)) {
          throw new Error(`Invalid charset: ${charset}`)
        }
        if (collation && !/^[a-zA-Z0-9_]+$/.test(collation)) {
          throw new Error(`Invalid collation: ${collation}`)
        }
        const collateSql = collation ? ` COLLATE ${collation}` : ''
        // 1. 创建数据库
        await connection.query(
          `CREATE DATABASE IF NOT EXISTS ?? CHARACTER SET ${charset}${collateSql}`,
          [data.database]
        )

        const [users]: any = await connection.query(
          `SELECT User FROM mysql.user WHERE User = ? AND Host = 'localhost'`,
          [data.user]
        )
        if (!users || users.length === 0) {
          await connection.query(`CREATE USER ?@'localhost' IDENTIFIED BY ?`, [
            data.user,
            data.password
          ])
        } else {
          await connection.query(`ALTER USER ?@'localhost' IDENTIFIED BY ?`, [
            data.user,
            data.password
          ])
          userExists = true
        }

        // 3. 授予用户对数据库的所有权限
        await connection.query(`GRANT ALL PRIVILEGES ON ??.* TO ?@'localhost'`, [
          data.database,
          data.user
        ])

        // 4. 刷新权限
        await connection.query('FLUSH PRIVILEGES')
        await connection?.end()
      } catch (e) {
        console.log('addDatabase Error: ', e)
        await connection?.end()
        return reject(e)
      }

      resolve({
        userExists
      })
    })
  }

  backupDatabase(version: SoftInstalled, databases: string[], saveDir: string) {
    return new ForkPromise(async (resolve, reject) => {
      if (!isAbsolute(saveDir)) {
        return reject(new Error(I18nT('mysql.saveDirError')))
      }

      try {
        await mkdirp(saveDir)
      } catch {
        return reject(new Error(I18nT('mysql.saveDirError')))
      }

      let bin = ''
      if (isWindows()) {
        bin = join(dirname(version.bin), 'mariadb-dump.exe')
      } else {
        bin = join(dirname(version.bin), 'mariadb-dump')
      }

      const v = version?.version?.split('.')?.slice(0, 2)?.join('.') ?? ''
      const m = join(global.Server.MariaDBDir!, `my-${v}.cnf`)

      const content = await readFile(m, 'utf8')
      const config = iniParse(content)
      const port = getMariaDBPort(config)
      const password = version?.rootPassword ?? 'root'
      const error: any = []

      const env: NodeJS.ProcessEnv = { ...process.env }
      if (password) {
        env.MYSQL_PWD = password
      } else {
        delete env.MYSQL_PWD
      }

      const time = format(new Date(), 'yyyy-MM-dd-HH-mm-ss')
      for (const database of databases) {
        const file = join(saveDir, `${database}-backup-${time}.sql`)
        const args = [
          ...(supportsMariaDBZeroConfigSSL(version.version)
            ? ['--skip-ssl-verify-server-cert']
            : []),
          '-uroot',
          `--port=${port}`,
          '--host=127.0.0.1',
          '--default-character-set=utf8mb4',
          '--single-transaction',
          '--skip-add-locks',
          '--no-tablespaces',
          `--result-file=${file}`,
          database
        ]
        try {
          await execFileAsync(bin, args, {
            windowsHide: true,
            shell: false,
            env
          })
        } catch {
          error.push(I18nT('mysql.backupFail', { database, error: 'mysqldump failed' }))
        }
      }

      resolve(error)
    })
  }
}

export default new Manager()
