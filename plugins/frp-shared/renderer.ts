import { t } from './lang/render'
import IPC from '@/util/IPC'
import { forkTerminalRequest } from '@/util/ForkTerminalRequest'

export async function forkRequest<T>(moduleId: string, method: string, ...args: unknown[]) {
  const result = await forkTerminalRequest(
    `app-fork:${moduleId}`,
    [method, ...args],
    t('timeout'),
    30_000
  )
  if (result.code !== 0) throw new Error(result.msg || t('operationFailed'))
  return result.data as T
}

export function privateForkRequest<T>(moduleId: string, method: string, ...args: unknown[]) {
  return request<T>(`app-fork:${moduleId}`, [method, ...args], true)
}

export function nodeRequest<T>(group: string, method: string, ...args: unknown[]) {
  return request<T>('App-Node-FN', [group, method, ...args], false)
}

function request<T>(command: string, args: unknown[], fork: boolean) {
  return new Promise<T>((resolve, reject) => {
    const call = IPC.sendSensitive(command, ...args)
    const cleanup = () => {
      clearTimeout(timer)
      IPC.off(call.key)
    }
    const timer = setTimeout(
      () => {
        cleanup()
        reject(new Error(t('timeoutRefresh')))
      },
      fork ? 30_000 : 300_000
    )
    try {
      call.then((_key: string, res: any) => {
        if (fork && res?.code === 200) return
        cleanup()
        if (!fork) resolve(res as T)
        else if (res?.code === 0) resolve(res.data as T)
        else reject(new Error(res?.msg || t('operationFailed')))
      })
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}
