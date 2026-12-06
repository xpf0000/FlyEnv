import assert from 'node:assert/strict'
import test from 'node:test'
import { createFrpT } from '../../frp-shared/lang'
import { defaultConfig, normalizeProxy } from '../config'

test('follows the active locale for labels, validation and newly generated config comments', () => {
  let locale = 'en-US'
  const t = createFrpT(() => locale)
  assert.equal(t('proxies'), 'Proxies')
  assert.match(defaultConfig(t), /Use the same auth.token/)
  assert.throws(() => normalizeProxy({ name: 'web', localPort: 0 }, t), /Local port must be/)

  locale = 'zh-Hant'
  assert.equal(t('proxies'), '代理')
  assert.match(defaultConfig(t), /必须与 frps/)
  assert.throws(() => normalizeProxy({ name: 'web', localPort: 0 }, t), /本地端口必须是/)

  locale = 'zhhant'
  assert.equal(t('profiles'), '配置列表')

  locale = 'es'
  assert.equal(t('profiles'), 'Profiles')
  assert.equal(t('deleteProxy', { name: 'preview' }), 'Delete the proxy “preview”?')
})
