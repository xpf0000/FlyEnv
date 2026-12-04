import { randomBytes } from 'node:crypto'

export const defaultConfig = (): string =>
  [
    '# frps 配置（TOML）。修改后保存，服务运行中保存会自动重启。',
    'bindAddr = "127.0.0.1"',
    'bindPort = 7000',
    '',
    '# 鉴权：frpc 必须配置相同的 token',
    'auth.method = "token"',
    `auth.token = "${randomBytes(24).toString('hex')}"`,
    '',
    '# 管理面板 http://127.0.0.1:7500',
    'webServer.addr = "127.0.0.1"',
    'webServer.port = 7500',
    'webServer.user = "admin"',
    `webServer.password = "${randomBytes(18).toString('hex')}"`,
    '',
    '# 日志输出到 stdout，由 FlyEnv 收集',
    'log.to = "console"',
    'log.level = "info"',
    '# 关闭 ANSI 颜色码，否则日志查看器会残留 1;34m / 0m 之类的转义片段',
    'log.disablePrintColor = true',
    'log.maxDays = 3',
    ''
  ].join('\n')
