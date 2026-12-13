import { join, dirname, relative } from 'path'
import { createWriteStream, existsSync, readdirSync, statSync, unlinkSync } from 'fs'
import { Base } from '../Base'
import { I18nT } from '@lang/runtime'
import type { OnlineVersionItem, SoftInstalled } from '@shared/app'
import {
  execPromise,
  spawnPromiseWithEnv,
  getAllFileAsync,
  versionLocalFetch,
  versionMacportsFetch,
  versionBinVersion,
  versionFixed,
  versionSort,
  brewSearch,
  brewInfoJson,
  portSearch,
  versionFilterSame,
  AppLog,
  writeFile,
  readFile,
  copyFile,
  mkdirp,
  remove,
  removeByRoot,
  writeFileByRoot,
  readFileByRoot,
  chmod
} from '../../Fn'
import { serviceStartSpawn } from '../../util/ServiceStart'
import { ForkPromise } from '@shared/ForkPromise'
import compressing from 'compressing'
import axios from 'axios'
import TaskQueue from '../../TaskQueue'
import { ProcessOwnedPidsByPid, ProcessSearch } from '@shared/Process'
import { StopProcessListFetch, fetchStopProcessListLocal } from '@shared/StopProcessList'
import Helper from '../../Helper'
import { unpack } from '../../util/Zip'
import { parse as iniParse } from 'ini'
import { IniParse } from '../../../render/util/IniParse'
import { isWindows, uuid } from '@shared/utils'
import { currentServiceStopContext } from '@shared/ServiceStopContext'
import { selectScopedPhpStop } from './ScopedStop'
import { createHash } from 'node:crypto'
import { homebrewKeg } from '@shared/HomebrewKeg'
import { qualifyHomebrewCoreFormula } from '../../util/BrewFormula'
import {
  loadedExtensionsCommand,
  parseLoadedExtensions,
  parsePhpIniPath,
  phpIniPathScript
} from './LoadedExtensions'

class Php extends Base {
  fetchLoadedExtensions(version: SoftInstalled) {
    return new ForkPromise(async (resolve) => {
      const ini = await this.getIniPath(version)
      const command = loadedExtensionsCommand(version, ini, false)
      const { stdout } = await spawnPromiseWithEnv(command.bin, command.args, {
        cwd: command.cwd,
        shell: false,
        timeout: 30000
      })
      resolve(parseLoadedExtensions(stdout))
    })
  }

  constructor() {
    super()
    this.type = 'php'
  }

  init() {
    this.pidPath = join(global.Server.PhpDir!, 'common/var/run/php-fpm.pid')
  }

  initCACertPEM() {
    return new ForkPromise(async (resolve) => {
      const capem = join(global.Server.BaseDir!, 'CA/cacert.pem')
      if (!existsSync(capem)) {
        try {
          await mkdirp(dirname(capem))
          await copyFile(join(global.Server.Static!, 'tmpl/cacert.pem'), capem)
        } catch {}
      }
      resolve(true)
    })
  }

  getIniPath(version: SoftInstalled): ForkPromise<string> {
    return new ForkPromise(async (resolve, reject) => {
      let res: any
      let ini = ''
      const bin = version.phpBin || join(version.path, 'bin/php')
      try {
        res = await spawnPromiseWithEnv(bin, ['-r', phpIniPathScript()], {
          cwd: dirname(bin),
          shell: false,
          timeout: 30000
        })
        ini = parsePhpIniPath(res.stdout)
      } catch {}

      if (!ini) {
        const config = version.phpConfig || join(version.path, 'bin/php-config')
        try {
          res = await spawnPromiseWithEnv(config, ['--ini-path'], {
            cwd: dirname(config),
            shell: false,
            timeout: 30000
          })
          ini = res.stdout.trim()
          if (ini && existsSync(ini) && statSync(ini).isDirectory()) ini = join(ini, 'php.ini')
        } catch {}
      }

      if (!isWindows()) {
        const iniFor = (key: string) =>
          join(
            global.Server.PhpDir!,
            `php-${createHash('sha256').update(key).digest('hex').slice(0, 16)}`,
            'php.ini'
          )
        // A Homebrew point upgrade replaces the keg folder in version.bin. Key Homebrew kegs on
        // formula + major.minor so php.ini edits survive it; other installs keep the bin key.
        const keg = homebrewKeg(version.bin)
        const localIni = iniFor(keg ? join(keg.formulaDir, keg.series) : version.bin)
        if (!existsSync(localIni)) {
          await mkdirp(dirname(localIni))
          // Carry forward the php.ini earlier versions keyed on a keg's bin path. Kept old kegs
          // of this series may hold the user's edits, so take the most recently changed one.
          let previous = ''
          if (keg) {
            const binInKeg = relative(keg.kegDir, version.bin)
            let kegNames: string[] = []
            try {
              kegNames = readdirSync(keg.formulaDir)
            } catch {}
            let changed = 0
            for (const name of kegNames) {
              if (homebrewKeg(join(keg.formulaDir, name))?.series !== keg.series) continue
              const file = iniFor(join(keg.formulaDir, name, binInKeg))
              const mtime = existsSync(file) ? statSync(file).mtimeMs : 0
              if (mtime > changed) {
                changed = mtime
                previous = file
              }
            }
          }
          const source =
            previous && existsSync(previous)
              ? previous
              : ini && existsSync(ini) && !statSync(ini).isDirectory()
                ? ini
                : join(global.Server.Static!, 'tmpl/php.ini')
          await copyFile(source, localIni)
        }
        resolve(localIni)
        return
      }
      const iniFix = async (ini: string, cacheFile: string) => {
        let hasError = false
        try {
          await mkdirp(dirname(ini))
          await copyFile(cacheFile, ini)
          await chmod(ini, '0777')
        } catch {
          hasError = true
        }
        if (hasError) {
          try {
            await Helper.send('php', 'iniFileFixed', ini, cacheFile)
            await Helper.send('tools', 'chmod', ini, '777')
          } catch {}
        }
      }

      if (ini) {
        if (!existsSync(ini)) {
          if (!ini.endsWith('.ini')) {
            const baseDir = ini
            ini = join(baseDir, 'php.ini')
          }
          const tmpl = join(global.Server.Static!, 'tmpl/php.ini')
          const content = await readFile(tmpl, 'utf-8')
          await mkdirp(global.Server.Cache!)
          const cacheFile = join(global.Server.Cache!, `php.${uuid()}.ini`)
          await writeFile(cacheFile, content)
          await iniFix(ini, cacheFile)
          await remove(cacheFile)
        }
        if (existsSync(ini)) {
          if (statSync(ini).isDirectory()) {
            const baseIni = join(ini, 'php.ini')
            ini = join(ini, 'php.ini-development')
            if (!existsSync(baseIni)) {
              if (existsSync(ini)) {
                await iniFix(baseIni, ini)
              } else {
                const tmpl = join(global.Server.Static!, 'tmpl/php.ini')
                const content = await readFile(tmpl, 'utf-8')
                await mkdirp(global.Server.Cache!)
                const cacheFile = join(global.Server.Cache!, `php.${uuid()}.ini`)
                await writeFile(cacheFile, content)
                await iniFix(baseIni, cacheFile)
                await remove(cacheFile)
              }
            }
            ini = baseIni
          }
          if (existsSync(ini)) {
            const iniDefault = `${ini}.default`
            if (!existsSync(iniDefault)) {
              const content = await readFile(ini, 'utf-8')
              const parse = new IniParse(content)
              parse.set('user_ini.filename', 'user_ini.filename = ', 'PHP')
              parse.set('max_execution_time', 'max_execution_time = 120', 'PHP')
              parse.set('max_input_time', 'max_input_time = 120', 'PHP')
              parse.set('memory_limit', 'memory_limit = 256M', 'PHP')
              parse.set('post_max_size', 'post_max_size = 200M', 'PHP')
              parse.set('upload_max_filesize', 'upload_max_filesize = 200M', 'PHP')

              await writeFileByRoot(ini, parse.content)
              await iniFix(iniDefault, ini)
            }
            resolve(ini)
            return
          }
        }
      }
      reject(new Error(I18nT('common.error.phpiniNotFound')))
    })
  }

  getErrorLogPathFromIni(version: SoftInstalled, iniPath?: string) {
    return new ForkPromise(async (resolve) => {
      const iniFile = iniPath || (await this.getIniPath(version))
      console.log('getErrorLogPathFromIni iniFile ', iniFile)
      if (iniFile && existsSync(iniFile)) {
        const content = await readFile(iniFile, 'utf8')
        const config = iniParse(content)
        console.log('getErrorLogPathFromIni config ', config)
        resolve(config?.PHP?.error_log ?? config?.error_log ?? '')
        return
      }
      resolve('')
    })
  }

  extensionIni(item: any, version: SoftInstalled) {
    return new ForkPromise(async (resolve) => {
      const ini = await this.getIniPath(version)
      let content: string = (await readFileByRoot(ini)) as any
      content = content.trim()

      const name = item.soname
      const zend = ['opcache', 'xdebug']
      const type = zend.includes(name) ? 'zend_extension' : 'extension'
      if (item.installed) {
        const regex: RegExp = new RegExp(`^(?!\\s*;)\\s*${type}\\s*=\\s*"?(${name})"?`, 'gm')
        content = content.replace(regex, ``).trim()
        if (name === 'xdebug.so') {
          content = content
            .replace(/;\[FlyEnv-xdebug-ini-begin\]([\s\S]*?);\[FlyEnv-xdebug-ini-end\]/g, ``)
            .trim()
        }
      } else {
        content += `\n${type}=${name}`
        if (name === 'xdebug.so') {
          const output_dir = join(global.Server.PhpDir!, 'xdebug')
          await mkdirp(output_dir)
          content += `\n;[FlyEnv-xdebug-ini-begin]
xdebug.idekey = "PHPSTORM"
xdebug.client_host = localhost
xdebug.client_port = 9003
xdebug.mode = debug
xdebug.profiler_append = 0
xdebug.profiler_output_name = cachegrind.out.%p
xdebug.start_with_request = yes
xdebug.trigger_value=StartProfileForMe
xdebug.output_dir = "${output_dir}"
;[FlyEnv-xdebug-ini-end]`
        }
      }
      content = content.trim()
      await writeFileByRoot(ini, content)
      resolve(true)
    })
  }

  unInstallExtends(soPath: string) {
    return new ForkPromise(async (resolve, reject) => {
      try {
        if (existsSync(soPath)) {
          await removeByRoot(soPath)
        }
      } catch (e) {
        reject(e)
        return
      }
      resolve(true)
    })
  }

  _stopServer(version: SoftInstalled) {
    return new ForkPromise(async (resolve, reject, on) => {
      on({
        'APP-On-Log': AppLog('info', I18nT('appLog.stopServiceBegin', { service: this.type }))
      })
      try {
        const target = currentServiceStopContext()?.target
        if (target) {
          if (version.pid !== target.pid || version.bin !== target.bin)
            throw new Error('PHP stop target changed')
          const list = await StopProcessListFetch()
          const pids = await selectScopedPhpStop(target, list)
          if (pids.length) await this.stopUnixServicePids('-INT', pids, pids, 10_000, list)
          const remaining = await fetchStopProcessListLocal()
          if (
            remaining.some(
              (item) =>
                item.PID === target.pid || item.PPID === target.pid || pids.includes(item.PID)
            )
          )
            throw new Error('Cannot confirm registered PHP root and descendants stopped')
          await this.removeStoppedAppPid([...pids, target.pid])
          // Include an already absent root so main can retire that exact stale generation.
          resolve({ 'APP-Service-Stop-PID': [...new Set([...pids, target.pid])] })
          return
        }
        const v = version?.version?.split('.')?.slice(0, 2)?.join('') ?? ''
        const confPath = join(global.Server.PhpDir!, v, 'conf')
        // PHP 在 macOS 可把进程标题显示为 php-fpm master，不强制要求完整 exe 路径；
        // 按本版本配置标记确认父，不按共享 PHP 可执行文件全量扫描。
        // BaseDir 覆盖多个 PHP 版本；只用本实例配置、可执行文件和安装目录作归属证据。
        const markers = [confPath, version?.bin, version?.path]
        // 首次归属发现共用 main 短缓存；下面的 finalList 仍取停止后的新鲜快照。
        const plist = await StopProcessListFetch()
        const appPid = await this.readPidFromFile(this.appPidFile())
        const modulePid = await this.readPidFromFile()
        const candidates = new Set([appPid, modulePid, `${version?.pid ?? ''}`].filter(Boolean))
        const targets = new Set<string>()
        for (const pid of candidates) {
          const root = plist.find(({ PID }) => PID === pid)
          if (root) {
            // 当前候选不匹配/不可读时归属工具返回空树，继续处理其他有效候选。
            const ownedTree = ProcessOwnedPidsByPid(pid, plist, markers)
            ownedTree.forEach((item) => targets.add(item))
            continue
          }
          const directChildren = plist.filter(({ PPID }) => `${PPID}` === pid)
          if (!directChildren.length) continue
          const coveredChildren = directChildren.filter(
            ({ COMMAND }) =>
              !!COMMAND && markers.some((marker) => !!marker && COMMAND.includes(marker))
          )
          // 父缺席时只恢复具有独立配置证据的根，其余历史后代过滤，不能阻断它们。
          coveredChildren.forEach(({ PID }) =>
            ProcessOwnedPidsByPid(PID, plist, markers).forEach((item) => targets.add(item))
          )
        }
        // 只有 php 进程名且命中本版本配置标记的根可恢复；同机其他 PHP 版本不会入选。
        ProcessSearch('php', false, plist)
          .filter(
            (item) =>
              !!item.COMMAND &&
              markers.some((marker) => !!marker && item.COMMAND.includes(marker)) &&
              !item.COMMAND.includes(' grep ') &&
              !item.COMMAND.includes(' /bin/sh -c') &&
              !item.COMMAND.includes(' install ')
          )
          .forEach((item) =>
            ProcessOwnedPidsByPid(item.PID, plist, markers).forEach((pid) => targets.add(pid))
          )
        const arr = [...targets]
        if (arr.length) {
          // 已确认父的完整子树作为所有权单元。批量 INT 中若某 PID 自然退出报 ESRCH，
          // 仍核对整份原目标；全部消失才幂等成功，否则保留信号错误/报告残留。
          await this.stopUnixServicePids('-INT', arr, arr, 10_000, plist)
        }
        // 快照不存在的 PID 是旧登记；仍存活但不属于此版本的 PID 不能清除。
        const finalList = await fetchStopProcessListLocal()
        const stale = [...candidates].filter(
          (pid) =>
            !finalList.some(({ PID }) => PID === pid) &&
            !finalList.some(({ PPID }) => `${PPID}` === pid)
        )
        await this.removeStoppedAppPid([...arr, ...stale])
        const currentModulePid = await this.readPidFromFile()
        if (
          currentModulePid &&
          (arr.includes(currentModulePid) ||
            !finalList.some(({ PID }) => PID === currentModulePid)) &&
          !finalList.some(({ PPID }) => `${PPID}` === currentModulePid)
        ) {
          await remove(this.pidPath)
        }
        on({
          'APP-On-Log': AppLog('info', I18nT('appLog.stopServiceEnd', { service: this.type }))
        })
        resolve({ 'APP-Service-Stop-PID': arr })
      } catch (error) {
        reject(error)
      }
    })
  }

  startService(version: SoftInstalled) {
    return new ForkPromise(async (resolve, reject, on) => {
      if (!existsSync(version?.bin)) {
        reject(new Error(I18nT('fork.binNotFound')))
        return
      }
      if (!version?.version) {
        reject(new Error(I18nT('fork.versionNotFound')))
        return
      }
      try {
        await this._stopServer(version)
        const res = await this._startServer(version).on(on)
        await this._resetEnablePhpConf(version)
        resolve(res)
      } catch (e) {
        reject(e)
      }
    })
  }

  _resetEnablePhpConf(version: SoftInstalled) {
    return new ForkPromise(async (resolve) => {
      const v = version?.version?.split('.')?.slice(0, 2)?.join('') ?? ''
      const confPath = join(global.Server.NginxDir!, 'common/conf/enable-php.conf')
      const tmplPath = join(global.Server.Static!, 'tmpl/enable-php.conf')
      if (existsSync(tmplPath)) {
        let content = await readFile(tmplPath, 'utf-8')
        content = content.replace('##VERSION##', v)
        await writeFile(confPath, content)
      }
      resolve(true)
    })
  }

  _startServer(version: SoftInstalled) {
    return new ForkPromise(async (resolve, reject, on) => {
      on({
        'APP-On-Log': AppLog(
          'info',
          I18nT('appLog.startServiceBegin', { service: `${this.type}-${version.version}` })
        )
      })
      const bin = version.bin
      const v = version?.version?.split('.')?.slice(0, 2)?.join('') ?? ''
      const confPath = join(global.Server.PhpDir!, v, 'conf')
      const varPath = join(global.Server.PhpDir!, v, 'var')
      const logPath = join(varPath, 'log')
      const runPath = join(varPath, 'run')
      const pid = join(runPath, 'php-fpm.pid')
      await mkdirp(confPath)
      await mkdirp(varPath)
      await mkdirp(logPath)
      await mkdirp(runPath)
      const phpFpmConf = join(confPath, 'php-fpm.conf')
      if (!existsSync(phpFpmConf)) {
        const phpFpmConfTmpl = join(global.Server.Static!, 'tmpl/php-fpm.conf')
        let content = await readFile(phpFpmConfTmpl, 'utf-8')
        content = content.replace('##PHP-CGI-VERSION##', v)
        await writeFile(phpFpmConf, content)
      }

      const baseDir = global.Server.PhpDir!
      const execEnv = {}
      // `-F` (nodaemonize) keeps php-fpm in the foreground so the detached spawn owns
      // the master process directly; otherwise php-fpm forks and the parent exits,
      // which serviceStartSpawn would treat as a startup failure.
      const execArgs = ['-p', varPath, '-y', phpFpmConf, '-g', pid, '-F']
      if (!isWindows()) execArgs.push('-c', await this.getIniPath(version))

      try {
        const res = await serviceStartSpawn({
          version,
          pidPath: pid,
          baseDir,
          bin,
          execArgs,
          execEnv,
          on
        })
        resolve(res)
      } catch (e: any) {
        console.log('-k start err: ', e)
        reject(e)
        return
      }
    })
  }

  doObfuscator(params: any) {
    return new ForkPromise(async (resolve, reject) => {
      try {
        const cacheDir = global.Server.Cache!
        const obfuscatorDir = join(cacheDir, 'php-obfuscator')
        await remove(obfuscatorDir)
        const zipFile = join(global.Server.Static!, 'zip/php-obfuscator.zip')
        await compressing.zip.uncompress(zipFile, obfuscatorDir)
        const bin = join(obfuscatorDir, 'yakpro-po.php')
        let command = ''
        if (params.config) {
          const configFile = join(cacheDir, 'php-obfuscator.cnf')
          await writeFile(configFile, params.config)
          command = `${params.bin} ${bin} --config-file ${configFile} ${params.src} -o ${params.desc}`
        } else {
          command = `${params.bin} ${bin} ${params.src} -o ${params.desc}`
        }
        await execPromise(command)
        resolve(true)
      } catch (e) {
        reject(e)
      }
    })
  }

  fetchAllOnlineVersion() {
    return new ForkPromise(async (resolve) => {
      try {
        const all: OnlineVersionItem[] = await this._fetchOnlineVersion('php')
        all.forEach((a: any) => {
          const dir = join(global.Server.AppDir!, `static-php-${a.version}`, 'sbin/php-fpm')
          const zip = join(global.Server.Cache!, `static-php-${a.version}.tar.gz`)
          a.appDir = join(global.Server.AppDir!, `static-php-${a.version}`)
          a.zip = zip
          a.bin = dir
          a.downloaded = existsSync(zip)
          a.installed = existsSync(dir)
          a.name = `PHP-${a.version}`
        })
        resolve(all)
      } catch {
        resolve({})
      }
    })
  }

  installSoft(row: any) {
    return new ForkPromise(async (resolve, reject, on) => {
      const refresh = () => {
        row.downloaded = existsSync(row.zip)
        row.installed = existsSync(row.bin)
      }

      const cliZIP = join(dirname(row.zip), `static-php-${row.version}-cli.tar.gz`)
      if (existsSync(row.zip) && existsSync(cliZIP)) {
        let success = false
        try {
          let bin = join(row.appDir, 'bin')
          await mkdirp(bin)
          await unpack(cliZIP, bin)

          bin = join(row.appDir, 'sbin')
          await mkdirp(bin)
          await unpack(row.zip, bin)

          success = true
        } catch {}
        if (success) {
          refresh()
          row.downState = 'success'
          row.progress = 100
          on(row)
          resolve(true)
          return
        }
      }
      const proxy = this.getAxiosProxy()
      let p0 = 0
      let p1 = 0
      const downFPM = (): Promise<boolean> => {
        return new Promise((resolve) => {
          axios({
            method: 'get',
            url: row.url,
            proxy,
            responseType: 'stream',
            onDownloadProgress: (progress) => {
              if (progress.total) {
                p0 = (progress.loaded * 100.0) / progress.total
                row.progress = Math.round(((p0 + p1) / 200.0) * 100.0)
                on(row)
              }
            }
          })
            .then(function (response) {
              const stream = createWriteStream(row.zip)
              response.data.pipe(stream)
              stream.on('error', (err: any) => {
                console.log('stream error: ', err)
                try {
                  if (existsSync(row.zip)) {
                    unlinkSync(row.zip)
                  }
                } catch {}
                resolve(false)
              })
              stream.on('finish', async () => {
                try {
                  if (existsSync(row.zip)) {
                    const sbin = join(row.appDir, 'sbin')
                    await mkdirp(sbin)
                    await unpack(row.zip, sbin)
                  }
                } catch {}
                resolve(true)
              })
            })
            .catch((err) => {
              console.log('down error: ', err)
              try {
                if (existsSync(row.zip)) {
                  unlinkSync(row.zip)
                }
              } catch {}
              resolve(false)
            })
        })
      }
      const downCLI = (): Promise<boolean> => {
        return new Promise((resolve) => {
          const url = row.url.replace('-fpm-', '-cli-')
          axios({
            method: 'get',
            url,
            proxy,
            responseType: 'stream',
            onDownloadProgress: (progress) => {
              if (progress.total) {
                p1 = (progress.loaded * 100.0) / progress.total
                row.progress = Math.round(((p0 + p1) / 200.0) * 100.0)
                on(row)
              }
            }
          })
            .then(function (response) {
              const stream = createWriteStream(cliZIP)
              response.data.pipe(stream)
              stream.on('error', (err: any) => {
                console.log('stream error: ', err)
                try {
                  if (existsSync(cliZIP)) {
                    unlinkSync(cliZIP)
                  }
                } catch {}
                resolve(false)
              })
              stream.on('finish', async () => {
                try {
                  if (existsSync(cliZIP)) {
                    const bin = join(row.appDir, 'bin')
                    await mkdirp(bin)
                    await unpack(cliZIP, bin)
                  }
                } catch {}
                resolve(true)
              })
            })
            .catch((err) => {
              console.log('down error: ', err)
              try {
                if (existsSync(cliZIP)) {
                  unlinkSync(cliZIP)
                }
              } catch {}
              resolve(false)
            })
        })
      }

      Promise.all([downFPM(), downCLI()]).then(async ([res0, res1]: [boolean, boolean]) => {
        if (res0 && res1) {
          row.downState = 'success'
          refresh()
          on(row)
          resolve(true)
          return
        }
        await remove(row.appDir)
        row.downState = 'exception'
        refresh()
        on(row)
        setTimeout(() => {
          resolve(false)
        }, 1500)
      })
    })
  }

  allInstalledVersions(setup: any) {
    return new ForkPromise(async (resolve) => {
      const base = '/opt/local/'
      const allSbinFile = await getAllFileAsync(join(base, 'sbin'), false)
      const fpms = allSbinFile.filter((f) => f.startsWith('php-fpm')).map((f) => `sbin/${f}`)
      let versions: SoftInstalled[] = []
      Promise.all([
        versionLocalFetch(setup?.php?.dirs ?? [], 'php-fpm', 'php'),
        versionMacportsFetch(fpms)
      ])
        .then(async (list) => {
          versions = list.flat()
          versions = versionFilterSame(versions)
          const all = versions.map((item) => {
            const command = `"${item.bin}" -n -v`
            const reg = /(\s)(\d+(\.\d+){1,4})([-\s])/g
            return TaskQueue.run(versionBinVersion, item.bin, command, reg)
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
              enable: version !== null,
              error
            })
          })
          for (const item of versions) {
            if (item.flag === 'macports') {
              const v = item.bin.split('sbin/php-fpm').pop() ?? ''
              Object.assign(item, {
                phpBin: `/opt/local/bin/php${v}`,
                phpConfig: `/opt/local/bin/php-config${v}`,
                phpize: `/opt/local/bin/phpize${v}`
              })
            }
          }
          resolve(versionSort(versions))
        })
        .catch(() => {
          resolve([])
        })
    })
  }

  brewinfo() {
    return new ForkPromise(async (resolve, reject) => {
      try {
        let all: Array<string> = ['php', 'shivammathur/php/php']
        const command = 'brew search -q --formula "/^(php|shivammathur/php/php)@[\\d\\.]+$/"'
        all = await brewSearch(all, command)
        all = [...new Set(all.map(qualifyHomebrewCoreFormula))]
        const info = await brewInfoJson(all, { tapAware: true })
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
        `"^php\\d*$"`,
        (f) => {
          return f.includes('lang www') && f.includes('PHP: Hypertext Preprocessor')
        },
        (name) => {
          return existsSync(join('/opt/local/bin/', name))
        }
      )
      resolve(Info)
    })
  }

  disableFunctionGet(version: SoftInstalled, iniPath?: string) {
    return new ForkPromise(async (resolve) => {
      const iniFile = iniPath || (await this.getIniPath(version))
      console.log('disableFunctionGet iniFile ', iniFile)
      if (iniFile && existsSync(iniFile)) {
        const content = await readFile(iniFile, 'utf8')
        const config = iniParse(content)
        console.log('disableFunctionGet config ', config)
        const funtions: string = config?.PHP?.disable_functions ?? config?.disable_functions ?? ''
        const list = funtions
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
        resolve({
          iniFile,
          list
        })
        return
      }
      resolve({})
    })
  }

  getConfigFiles(version?: SoftInstalled): Array<{ name: string; path: string }> {
    const base = version?.path ? version.path : global.Server.BaseDir!
    return [
      { name: 'php.ini', path: join(base, 'etc', 'php.ini') },
      { name: 'php.ini', path: join(base, 'php.ini') }
    ]
  }

  getLogFiles(version?: SoftInstalled): Array<{ name: string; path: string }> {
    const base = version?.path ? version.path : global.Server.BaseDir!
    return [
      { name: 'php-fpm.error.log', path: join(base, 'var', 'log', 'php-fpm.log') },
      { name: 'php-fpm.access.log', path: join(base, 'var', 'log', 'fpm-access.log') }
    ]
  }
}
export default new Php()
