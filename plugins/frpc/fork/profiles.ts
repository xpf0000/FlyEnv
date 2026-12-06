import { t } from '../../frp-shared/lang/fork'
import { mkdir, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { readIfPresent, writeConfig } from '../../frp-shared/files'
import { configName, defaultConfig, stateFileName } from '../config'

type ProfileState = { active: string; notes: Record<string, string> }
export type ConfigRow = { name: string; path: string; active: boolean; note: string }

function validName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    /^[\w.-]+\.toml$/i.test(name) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)
  )
}

export class Profiles {
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly directory: string) {}

  run<T>(action: () => Promise<T>): Promise<T> {
    const pending = this.tail.then(action)
    this.tail = pending.catch(() => undefined)
    return pending
  }

  private get statePath() {
    return join(this.directory, stateFileName)
  }

  private async snapshot() {
    await mkdir(this.directory, { recursive: true })
    const entries = await readdir(this.directory, { withFileTypes: true })
    const names = entries
      .filter((entry) => entry.isFile() && /\.toml$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort()
    const raw = await readIfPresent(this.statePath)
    const existing = raw === undefined ? {} : JSON.parse(raw)
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw new Error(t('invalidProfileState'))
    }
    if (!names.length) {
      await writeConfig(join(this.directory, configName), defaultConfig(t), true)
      names.push(configName)
    }
    const notes = Object.assign(
      Object.create(null) as Record<string, string>,
      Object.fromEntries(
        names.flatMap((name) => {
          const note = existing.notes?.[name]
          return typeof note === 'string' ? [[name, note]] : []
        })
      )
    )
    const active = names.includes(existing.active)
      ? existing.active
      : (names.find((name) => name === configName) ?? names[0])
    return { names, state: { active, notes } as ProfileState }
  }

  private writeState(state: ProfileState) {
    return writeConfig(this.statePath, `${JSON.stringify(state, null, 2)}\n`)
  }

  private find(names: string[], name: string) {
    if (!names.includes(name)) throw new Error(t('fileMissing'))
    return join(this.directory, name)
  }

  async active() {
    return (await this.get()).path
  }

  async get(name?: string) {
    const { names, state } = await this.snapshot()
    const selected = name ?? state.active
    return { name: selected, path: this.find(names, selected), active: selected === state.active }
  }

  async list(): Promise<ConfigRow[]> {
    const { names, state } = await this.snapshot()
    return names.map((name) => ({
      name,
      path: join(this.directory, name),
      active: state.active === name,
      note: state.notes[name] ?? ''
    }))
  }

  async create(rawName: unknown, rawNote: unknown) {
    const raw = typeof rawName === 'string' ? rawName.trim() : ''
    const name = raw.toLowerCase().endsWith('.toml') ? raw : `${raw}.toml`
    if (!validName(name)) throw new Error(t('invalidFileName'))
    const { names, state } = await this.snapshot()
    if (names.some((current) => current.toLowerCase() === name.toLowerCase())) {
      throw new Error(t('profileExists', { name }))
    }
    const note = String(rawNote ?? '').trim()
    const path = join(this.directory, name)
    await writeConfig(path, defaultConfig(t), true)
    if (note) {
      state.notes[name] = note
      try {
        await this.writeState(state)
      } catch (error) {
        await unlink(path).catch(() => {
          throw new Error(t('noteWriteFailed'))
        })
        throw error
      }
    }
  }

  async setNote(name: string, note: unknown) {
    const { names, state } = await this.snapshot()
    this.find(names, name)
    const text = String(note ?? '').trim()
    if ((state.notes[name] ?? '') === text) return
    if (text) state.notes[name] = text
    else delete state.notes[name]
    await this.writeState(state)
  }

  async activate(name: string) {
    const { names, state } = await this.snapshot()
    this.find(names, name)
    if (state.active === name) return false
    await this.writeState({ ...state, active: name })
    return true
  }

  async remove(name: string) {
    const { names, state } = await this.snapshot()
    const path = this.find(names, name)
    if (names.length <= 1) throw new Error(t('lastProfile'))
    const changed = state.active === name
    const notes = { ...state.notes }
    delete notes[name]
    const active = changed ? names.find((item) => item !== name)! : state.active
    const updateState = changed || Object.hasOwn(state.notes, name)
    if (updateState) await this.writeState({ active, notes })
    try {
      await unlink(path)
    } catch (error) {
      if (updateState) {
        await this.writeState(state).catch(() => {
          throw new Error(t('deleteFailed'))
        })
      }
      throw error
    }
    return changed
  }
}
