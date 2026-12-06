import { t } from './lang/fork'
import axios from 'axios'
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Base } from '@fork/module/Base'
import { serviceStartSpawn } from '@fork/util/ServiceStart'
import { versionCheckBin } from '@fork/util/Version'
import { unpack, zipUnpack } from '@fork/util/Zip'
import { ForkPromise } from '@shared/ForkPromise'
import { compareVersions } from '@shared/compare-versions'
import type { SoftInstalled } from '@shared/app'

const project = 'fatedier/frp'
const releasesUrl = `https://github.com/${project}/releases`
const versionPattern = /^\d+\.\d+\.\d+$/
const archiveLimit = 64 * 1024 * 1024

export function releaseTarget(platform: NodeJS.Platform, arch: string) {
  const platforms: Partial<Record<NodeJS.Platform, string>> = {
    darwin: 'darwin',
    linux: 'linux',
    win32: 'windows'
  }
  const architectures: Partial<Record<string, string>> = {
    arm64: 'arm64',
    x64: 'amd64',
    arm: 'arm_hf',
    ia32: '386'
  }
  const os = platforms[platform]
  const cpu = architectures[arch]
  if (!os || !cpu || (arch === 'arm' && platform !== 'linux')) return
  return {
    executableSuffix: os === 'windows' ? '.exe' : '',
    platformName: `${os}_${cpu}`,
    archiveExtension: os === 'windows' ? '.zip' : '.tar.gz'
  }
}

const target = releaseTarget(process.platform, process.arch)

type Asset = { name: string; browser_download_url: string; size: number; digest?: string }
type Release = { tag_name: string; draft: boolean; prerelease: boolean; assets: Asset[] }
type Download = { version: string; archive: string; url: string; size?: number; digest?: string }

function stableVersion(version: string) {
  return versionPattern.test(version) && compareVersions(version, '0.52.0') >= 0
}

export class FrpService extends Base {
  private releaseRequest?: Promise<Download[]>
  private releases: Download[] = []
  private installing = new Set<string>()

  constructor(protected readonly frpModule: 'frpc' | 'frps') {
    super()
    this.type = frpModule
  }

  protected get dataDir() {
    return join(global.Server.BaseDir!, this.frpModule)
  }

  private get appDir() {
    return join(global.Server.AppDir!, this.frpModule)
  }

  private versionPaths(version: string) {
    const appDir = join(this.appDir, version)
    return { appDir, bin: join(appDir, `${this.frpModule}${target?.executableSuffix ?? ''}`) }
  }

  private installedVersion(version: unknown) {
    if (!target || typeof version !== 'string' || !versionPattern.test(version)) return
    const paths = this.versionPaths(version)
    if (versionCheckBin(paths.bin)) return { ...paths, version, path: paths.appDir, enable: true }
    return undefined
  }

  private row(release: Download) {
    const paths = this.versionPaths(release.version)
    const installed = !!this.installedVersion(release.version)
    return {
      ...release,
      ...paths,
      mVersion: release.version.split('.').slice(0, 2).join('.'),
      typeFlag: this.frpModule,
      name: `${this.frpModule} ${release.version}`,
      installed,
      downloaded: installed
    }
  }

  private downloadFor(version: string, host: NonNullable<typeof target>) {
    const archive = `frp_${version}_${host.platformName}${host.archiveExtension}`
    const url = `${releasesUrl}/download/v${version}/${archive}`
    return { version, archive, url }
  }

  private onlineVersions() {
    const host = target
    if (!host) return Promise.resolve([])
    this.releaseRequest ??= axios
      .get<Release[]>(`https://api.github.com/repos/${project}/releases`, {
        params: { per_page: 100 },
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'flyenv-frp-plugin' },
        timeout: 30_000,
        proxy: this.getAxiosProxy()
      })
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new Error(t('invalidReleaseList'))
        return data.flatMap((release) => {
          if (!release) return []
          const version = release.tag_name?.slice(1) ?? ''
          if (
            release.draft ||
            release.prerelease ||
            !release.tag_name?.startsWith('v') ||
            !stableVersion(version)
          )
            return []
          const download = this.downloadFor(version, host)
          const asset =
            Array.isArray(release.assets) &&
            release.assets.find(
              (item) =>
                item?.name === download.archive && item.browser_download_url === download.url
            )
          if (
            !asset ||
            !Number.isSafeInteger(asset.size) ||
            asset.size <= 0 ||
            asset.size > archiveLimit
          )
            return []
          return [{ ...download, size: asset.size, digest: asset.digest }]
        })
      })
      .catch((error: unknown) => {
        if (
          axios.isAxiosError(error) &&
          (error.response?.status === 403 || error.response?.status === 429)
        ) {
          return this.publicReleaseAssets(host)
        }
        throw error
      })
      .then((releases) => {
        this.releases = releases.sort((a, b) => compareVersions(b.version, a.version))
        return this.releases
      })
      .finally(() => {
        this.releaseRequest = undefined
      })
    return this.releaseRequest
  }

  private async publicReleaseAssets(host: NonNullable<typeof target>) {
    const options = { responseType: 'text' as const, timeout: 15_000, proxy: this.getAxiosProxy() }
    const { data } = await axios.get<string>(`${releasesUrl}.atom`, options)
    const versions = [
      ...new Set(
        [...data.matchAll(/\/fatedier\/frp\/releases\/tag\/v(\d+\.\d+\.\d+)(?=")/g)]
          .map((match) => match[1])
          .filter(stableVersion)
      )
    ].slice(0, 10)
    if (!versions.length) throw new Error(t('noReleases'))
    const responses = await Promise.allSettled(
      versions.map(async (version) => {
        const download = this.downloadFor(version, host)
        const { data } = await axios.get<string>(
          `${releasesUrl}/expanded_assets/v${version}`,
          options
        )
        const relative = new URL(download.url).pathname
        const asset = data.split('</li>').find((item) => item.includes(`href="${relative}"`))
        if (!asset) return []
        return [{ ...download, digest: asset.match(/sha256:[a-f0-9]{64}\b/)?.[0] }]
      })
    )
    const releases = responses.flatMap((response) =>
      response.status === 'fulfilled' ? response.value : []
    )
    if (!releases.length) {
      const failed = responses.find((response) => response.status === 'rejected')
      if (failed) throw failed.reason
    }
    return releases
  }

  fetchAllOnlineVersion() {
    return new ForkPromise(async (resolve) => {
      resolve((await this.onlineVersions()).map((release) => this.row(release)))
    })
  }

  allInstalledVersions() {
    return new ForkPromise(async (resolve) => {
      const dirs = await readdir(this.appDir, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return []
        throw error
      })
      resolve(
        dirs
          .flatMap((entry) => {
            const item = entry.isDirectory() && this.installedVersion(entry.name)
            return item ? [item] : []
          })
          .sort((a, b) => compareVersions(b.version, a.version))
      )
    })
  }

  installSoft(request?: { version?: unknown }) {
    return new ForkPromise<boolean>(async (resolve, reject, on) => {
      const version = request?.version
      let admitted = false
      try {
        if (!target) throw new Error(t('unsupportedPlatform'))
        if (typeof version !== 'string' || !versionPattern.test(version)) {
          throw new Error(t('invalidVersion'))
        }
        if (this.installing.has(version)) throw new Error(t('alreadyInstalling'))
        if (this.installedVersion(version)) return resolve(true)
        this.installing.add(version)
        admitted = true
        const release =
          this.releases.find((item) => item.version === version) ??
          (await this.onlineVersions()).find((item) => item.version === version)
        if (!release) throw new Error(t('versionMissing'))
        const row = this.row(release)
        await this.install(row, (progress) => on({ ...row, progress }))
        on({ ...row, installed: true, downloaded: true, progress: 100, downState: 'success' })
        resolve(true)
      } catch (error) {
        on({ downing: false, downState: 'exception' })
        reject(error)
      } finally {
        if (admitted && typeof version === 'string') this.installing.delete(version)
      }
    })
  }

  private async install(row: ReturnType<FrpService['row']>, progress: (percent: number) => void) {
    const host = target!
    const { data } = await axios.get<ArrayBuffer>(row.url, {
      responseType: 'arraybuffer',
      timeout: 120_000,
      maxContentLength: archiveLimit,
      proxy: this.getAxiosProxy(),
      onDownloadProgress: ({ loaded, total = row.size }) => {
        if (total) progress(Math.min(99, Math.round((loaded / total) * 100)))
      }
    })
    const archive = Buffer.from(data)
    if (row.size && archive.length !== row.size) throw new Error(t('sizeMismatch'))
    if (
      row.digest &&
      row.digest !== `sha256:${createHash('sha256').update(archive).digest('hex')}`
    ) {
      throw new Error(t('checksumMismatch'))
    }
    await mkdir(this.appDir, { recursive: true })
    const stage = await mkdtemp(join(this.appDir, '.install-'))
    try {
      const archivePath = join(stage, row.archive)
      const payload = join(stage, 'payload')
      await writeFile(archivePath, archive)
      await mkdir(payload)
      if (host.executableSuffix) await zipUnpack(archivePath, payload)
      else await unpack(archivePath, payload)
      const binary = `${this.frpModule}${host.executableSuffix}`
      const source = join(payload, `frp_${row.version}_${host.platformName}`, binary)
      const stagedBinary = join(stage, binary)
      await copyFile(source, stagedBinary)
      if (!host.executableSuffix) await chmod(stagedBinary, 0o755)
      await mkdir(row.appDir, { recursive: true })
      await rename(stagedBinary, row.bin)
    } finally {
      await rm(stage, { recursive: true, force: true }).catch((error: unknown) => {
        console.warn('[frp] Could not clean installation staging:', error)
      })
    }
  }

  _linkVersion() {
    return new ForkPromise<boolean>((resolve) => resolve(true))
  }

  protected _stopSearchName() {
    return this.frpModule
  }

  protected ownedProcessMarkers(version: SoftInstalled) {
    // The installed binary stays fixed when the active client profile changes.
    if (!version.version || !versionPattern.test(version.version)) return []
    const { bin } = this.versionPaths(version.version)
    return bin === version.bin ? [bin] : []
  }

  protected async launch(
    version: SoftInstalled,
    configPath: string,
    on: (message: unknown) => void
  ) {
    const installed = this.installedVersion(version.version)
    if (!installed || version.bin !== installed.bin)
      throw new Error(t('notInstalled', { module: this.frpModule }))
    return serviceStartSpawn({
      version,
      baseDir: this.dataDir,
      bin: installed.bin,
      execArgs: ['-c', configPath],
      outFile: join(this.dataDir, `${this.frpModule}.log`),
      errFile: join(this.dataDir, `${this.frpModule}-start-error.log`),
      on
    })
  }

  getLogFiles() {
    return [`${this.frpModule}.log`, `${this.frpModule}-start-error.log`].map((name) => ({
      name,
      path: join(this.dataDir, name)
    }))
  }
}
