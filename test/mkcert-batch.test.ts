import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareBatch, finishBatch } from '../src/fork/module/MkCert/batch'

test('the visible terminal signs sites independently and commits only complete pairs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "FlyEnv mkcert's test "))
  t.after(() => rm(dir, { recursive: true, force: true }))
  // An isolated CA and input files keep all trust stores and existing sites untouched.
  const env = { ...process.env, CAROOT: join(dir, 'ca') }
  await mkdir(env.CAROOT)
  const hosts = ['first.test', 'bad name', '*.third.test'].map((name, id) => ({
    id,
    name,
    domains: [name],
    cert: join(dir, String(id), 'site.crt'),
    key: join(dir, String(id), 'site.key')
  }))
  await mkdir(join(dir, '1'))
  await writeFile(hosts[1].cert, 'original cert')
  await writeFile(hosts[1].key, 'original key')
  const bin = process.env.MKCERT_TEST_BIN
  if (!bin) return t.skip('Set MKCERT_TEST_BIN to an mkcert binary for the native signing test')
  const items = await prepareBatch(bin, hosts)
  const script = items.map((item) => item.command).join('\n')
  const win = process.platform === 'win32'
  const file = join(dir, win ? 'terminal.ps1' : 'terminal.sh')
  await writeFile(file, win ? '\ufeff' + script : script)
  execFileSync(
    win ? 'powershell.exe' : '/bin/sh',
    win ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file] : [file],
    { env, stdio: 'pipe' }
  )
  const result = await finishBatch(items)
  assert.deepEqual(
    result.map((r) => r.ok),
    [true, false, true]
  )
  assert.equal(await readFile(hosts[1].cert, 'utf8'), 'original cert')
  assert.equal(await readFile(hosts[1].key, 'utf8'), 'original key')
  for (const h of hosts)
    assert.deepEqual((await readdir(join(dir, String(h.id)))).sort(), ['site.crt', 'site.key'])
})

test('unexecuted, conflicting and identical certificate paths never replace existing files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'mkcert-cancel-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cert = join(dir, 'cert')
  const key = join(dir, 'key')
  await writeFile(cert, 'old')
  const host = { id: 1, name: 'one.test', domains: ['one.test'], cert, key }
  const work = await prepareBatch('mkcert', [
    host,
    { ...host, id: 2 },
    { ...host, id: 3, cert: key, key }
  ])
  assert.ok(work.every((item) => !item.command))
  const run = await prepareBatch('mkcert', [host])
  assert.ok(run[0].command)
  assert.deepEqual(
    (await finishBatch(run)).map((r) => r.ok),
    [false]
  )
  assert.equal(await readFile(cert, 'utf8'), 'old')
})

test('a failed second install restores the previous pair or removes the first new file', async (t) => {
  const { commitPair } = await import('../src/fork/module/MkCert/batch')
  const dir = await mkdtemp(join(tmpdir(), 'mkcert-rollback-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const existing of [true, false]) {
    const cert = join(dir, String(existing) + '.crt'),
      key = cert + '.key'
    const site = { id: 1, name: 'one.test', domains: ['one.test'], cert, key, stamp: 'rollback' }
    if (existing) {
      await writeFile(cert, 'previous cert')
      await writeFile(key, 'previous key')
    }
    await writeFile(cert + '.new-rollback', 'new cert')
    await assert.rejects(() => commitPair(site))
    if (existing) {
      assert.equal(await readFile(cert, 'utf8'), 'previous cert')
      assert.equal(await readFile(key, 'utf8'), 'previous key')
    } else {
      await assert.rejects(readFile(cert), { code: 'ENOENT' })
    }
  }
})

test('the controller preserves a running terminal across navigation and only enables signed sites', async () => {
  const { loadIsolated } = await import('../scripts/helpers/load-isolated')
  const hosts = [1, 2].map((id) => ({
    id,
    name: id + '.test',
    useSSL: false,
    ssl: { cert: 'c' + id, key: 'k' + id }
  }))
  const writes: number[] = []
  let started!: () => void
  let release!: () => void
  const running = new Promise<void>((resolve) => {
    started = resolve
  })
  class Terminal {
    ptyKey = 'visible'
    end = false
    dom?: object
    mount(dom: object) {
      this.dom = dom
      return Promise.resolve(true)
    }
    unmounted() {
      this.dom = undefined
    }
    async send() {
      started()
      await new Promise<void>((resolve) => {
        release = resolve
      })
      this.end = true
    }
    async stop() {
      this.end = true
      release()
    }
    destroy() {
      this.unmounted()
    }
  }
  const { default: store } = await loadIsolated('src/render/components/MkCert/MkCertStore.ts', {
    '@/util/Index': { reactiveBind: (x: unknown) => x },
    '@/util/XTerm': Terminal,
    '@/util/IPC': {},
    '@lang/index': { I18nT: (s: string) => s },
    '@/util/Element': { MessageError: assert.fail },
    '@/util/path-browserify': {},
    '@/store/app': { AppStore: () => ({ hosts }) },
    '@/util/Host': {
      hostDefaultSSLCert: (h: any) => h.ssl,
      hostAlias: (h: any) => [h.name],
      handleHost: async (h: any) => {
        assert.equal(h.useSSL, true)
        writes.push(h.id)
        return true
      }
    },
    '@/util/ForkTerminalRequest': {
      forkTerminalRequest: async (_: string, [method]: string[]) => ({
        code: 0,
        data:
          method === 'prepareCerts'
            ? [{ command: 'mkcert' }]
            : hosts.map((h) => ({ id: h.id, ...h.ssl, ok: h.id === 1 }))
      })
    }
  })
  const pending = store.generateCerts(hosts, { value: {} }, 'mkcert')
  await running
  const terminal = store.xterm
  store.onUnmounted()
  const replacement = {}
  store.attach(replacement)
  assert.equal(terminal.dom, replacement)
  await store.generateCerts(hosts, { value: {} }, 'mkcert')
  assert.equal(store.xterm, terminal)
  await store.taskCancel()
  await pending
  assert.equal(store.installEnd, true)
  await store.taskConfirm()
  assert.deepEqual(writes, [1])
  assert.equal(store.installing, false)
  assert.equal(store.bulkResults.length, 2)
})
