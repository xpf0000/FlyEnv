# frps

FlyEnv 服务插件，用于管理 frps 版本、配置、启停、日志和管理面板。

新建配置默认监听 127.0.0.1:7000，管理面板默认监听 127.0.0.1:7500。插件为每份新配置生成随机 auth.token 和管理面板密码。使用本机 frpc 时，将服务端的 auth.token 填入客户端配置。需要跨机器连接时，按部署环境配置监听地址并使用独立凭据。

原有 frps.toml 保持原样。从早期插件升级时，如仍在使用模板里的固定 token 或面板密码，请在服务端和连接的客户端同步更新。管理面板支持按配置打开 HTTP 或 HTTPS 地址。

插件运行时从 frp 官方 GitHub Releases 选择当前平台的归档。开发和打包可使用 yarn plugin:dev frps 和 yarn plugin:build frps。
