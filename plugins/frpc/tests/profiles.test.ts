import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Profiles } from '../fork/profiles'

test('loads the legacy active profile and notes from configs.json', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flyenv-frpc-'))
  try {
    await writeFile(join(root, 'frpc.toml'), '# default profile')
    await writeFile(join(root, 'office.toml'), '# office profile')
    await writeFile(
      join(root, 'configs.json'),
      JSON.stringify({
        active: 'office.toml',
        notes: { 'office.toml': 'Office' }
      })
    )
    const profiles = new Profiles(root)
    assert.equal(await profiles.active(), join(root, 'office.toml'))
    assert.equal((await profiles.list()).find((row) => row.active)?.note, 'Office')
    assert.equal(await profiles.remove('office.toml'), true)
    assert.equal(await profiles.active(), join(root, 'frpc.toml'))
    assert.equal(await readFile(join(root, 'frpc.toml'), 'utf8'), '# default profile')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('serializes competing writes and keeps one profile after a rejected operation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flyenv-frpc-'))
  try {
    const profiles = new Profiles(root)
    await profiles.run(() => profiles.create('office', 'Work'))
    const results = await Promise.allSettled([
      profiles.run(() => profiles.remove('frpc.toml')),
      profiles.run(() => profiles.remove('office.toml'))
    ])
    assert.deepEqual(
      results.map((result) => result.status),
      ['fulfilled', 'rejected']
    )
    assert.deepEqual(
      (await profiles.run(() => profiles.list())).map(({ name }) => name),
      ['office.toml']
    )
    await assert.rejects(profiles.run(() => profiles.create('../outside', '')))
    await profiles.run(() => profiles.create('test', ''))
    assert.equal((await profiles.run(() => profiles.list())).length, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
