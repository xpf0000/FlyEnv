# frpc

FlyEnv 服务插件，用于管理 frpc 版本、启动配置、代理和服务日志。代理列表只读取当前启动配置。配置列表可以编辑其他配置，保存后会在切换到该配置时生效。

首次使用时在 TOML 中填写服务端地址、端口和对应的 auth.token。本机联调可以从同一台机器的 frps 配置复制 token。使用域名分流时，按代理类型在 frps 中启用对应的 vhostHTTPPort、vhostHTTPSPort 或 tcpmuxHTTPConnectPort。

代理表单支持 TCP、UDP、HTTP、HTTPS 和 TCP 域名分流。其他代理类型和自定义客户端插件可以在 TOML 编辑器中修改。原始配置支持保存前检查磁盘上的版本，避免覆盖其他编辑。更改运行中的启动配置或代理后，FlyEnv 会尝试重启服务，重启失败时会单独显示错误。

原有 frpc/*.toml 和 configs.json 可以继续使用。插件运行时从 frp 官方 GitHub Releases 选择当前平台的归档。

开发和打包可使用 yarn plugin:dev frpc 和 yarn plugin:build frpc。
