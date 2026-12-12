# Configuration / 配置

## Application environment / 应用环境变量

“Needed for” describes the feature that requires a value. The process can start without optional integrations, but readiness or remote-control features may then be unavailable.

“用途”说明缺少该值时受影响的功能。程序可以在部分集成未配置时启动，但就绪检查或远程控制功能可能不可用。

| Variable | Default | Needed for / 用途 |
| --- | --- | --- |
| `ADDR` | `:8080` | HTTP listen address / HTTP 监听地址 |
| `DATABASE_PATH` | `data/awsl-remotex.db` | SQLite file path / SQLite 文件路径 |
| `WEB_DIR` | `web/dist` | Built frontend directory / 前端构建目录 |
| `AUTH_USERNAME` | `admin` | Login username when authentication is enabled / 启用认证后的登录用户名 |
| `AUTH_PASSWORD` | empty | Enables password login alongside OIDC. Leading and trailing spaces are preserved. Whitespace-only values are rejected. / 可与 OIDC 同时启用。保留首尾空格，拒绝全空白密码 |
| `AUTH_SESSION_TTL` | `8h` | Login lifetime as a Go duration, at least `1s`. Set `168h` for seven days. Proxy JWT expiry still applies. / 登录有效期，最短 `1s`。七天可设为 `168h`，代理登录仍受上游 JWT 有效期限制 |
| `OIDC_PROVIDERS_<ID>_NAME` | provider ID | Optional sign-in button name / 可选的登录按钮显示名 |
| `OIDC_PROVIDERS_<ID>_ISSUER` | — | HTTPS issuer URL / OIDC 签发方 HTTPS 地址 |
| `OIDC_PROVIDERS_<ID>_CLIENT_ID` | — | Registered OIDC client ID / 已注册的 OIDC 客户端 ID |
| `OIDC_PROVIDERS_<ID>_CLIENT_SECRET` | — | Registered OIDC client secret / 已注册的 OIDC 客户端密钥 |
| `OIDC_PROVIDERS_<ID>_REDIRECT_URL` | — | Registered HTTPS callback URL / 已登记的 HTTPS 回调地址 |
| `CREDENTIAL_KEY` | empty | Required to save or decrypt credentials; exactly 64 hexadecimal characters / 保存或解密凭据必需，必须是 64 个十六进制字符 |
| `GUACAMOLE_JSON_SECRET` | empty | Required for remote sessions; exactly 32 hexadecimal characters and must equal Guacamole `JSON_SECRET_KEY` / 远程会话必需，必须是 32 个十六进制字符并与 Guacamole 一致 |
| `GUACAMOLE_UPSTREAM` | empty | Required for the Guacamole proxy, readiness, and remote sessions; Compose uses `http://guacamole:8080` / Guacamole 代理、就绪检查和远程会话必需；Compose 使用 `http://guacamole:8080` |
| `GUACD_ADDRESS` | `guacd:4822` | `guacd` readiness and connection testing / `guacd` 就绪检查与连接测试 |
| `SESSION_IDLE_TIMEOUT` | `24h` | Positive Go duration after which inactive remote tabs are disconnected / 无活动远程 Tab 自动断开的正数 Go 时长 |
| `GUACAMOLE_PUBLIC_PATH` | `/guacamole` | Compatibility setting used when issuing ticket URLs; the direct client and proxy currently require `/guacamole` / 票据 URL 兼容项；当前直连客户端与代理固定要求 `/guacamole` |

Generate independent secrets locally:

```bash
openssl rand -hex 16
openssl rand -hex 32
```

Use the 32-character output for `GUACAMOLE_JSON_SECRET` and the 64-character output for `CREDENTIAL_KEY`. Do not reuse either as `AUTH_PASSWORD`.

分别将 32 字符输出用于 `GUACAMOLE_JSON_SECRET`，64 字符输出用于 `CREDENTIAL_KEY`，不要复用为 `AUTH_PASSWORD`。

When password sign-in, OIDC, and proxy JWT sign-in are all unconfigured, application authentication is disabled. / 密码登录、OIDC 和代理 JWT 均未配置时，应用认证关闭。

## Compose values / Compose 参数

| Variable | Default | Purpose / 用途 |
| --- | --- | --- |
| `GUACAMOLE_SESSION_TIMEOUT_MINUTES` | `1440` | Passed to Guacamole as `API_SESSION_TIMEOUT`; it is not read by the Go application / 作为 `API_SESSION_TIMEOUT` 传给 Guacamole，Go 应用不会读取 |
| `AWSL_REMOTEX_IMAGE` | `awsl-remotex:local` | Image override used only by the repository's development Compose file / 仅用于仓库开发版 Compose 的镜像覆盖项 |
| `PVE_HOST` | empty | Required PVE API origin when the optional `pve` profile is enabled / 启用可选 `pve` profile 时必填的 PVE API 地址 |
| `PVE_INSECURE` | `false` | Skip PVE certificate verification; trusted private networks only / 跳过 PVE 证书校验，仅限可信私网 |
| `PVE_MAX_CONNS` | `256` | Maximum concurrent connections accepted by `pve-vnc-proxy` / PVE 代理最大并发连接数 |

The standalone Compose example in the root README uses published images. The checked-in [compose.yaml](../compose.yaml) additionally supports local source builds for development. Both provide internal upstream addresses and an optional `pve` profile; `.env` is excluded from Git and Docker build contexts.

根目录 README 的独立 Compose 示例直接使用发布镜像；仓库中的 [compose.yaml](../compose.yaml) 还支持开发时从源码构建。两者都已配置内部服务地址和可选的 `pve` profile，`.env` 不会进入 Git 或 Docker 构建上下文。

## Helm values / Helm 参数

The optional Helm examples require a local Awsl RemoteX chart supporting the value groups below. A chart is not bundled with this project; these values do not apply directly to Docker Compose.

可选的 Helm 示例要求本地已有支持以下参数的 Awsl RemoteX Chart。本项目未附带 Chart，这些参数不直接用于 Docker Compose。

| Values path | Purpose / 用途 |
| --- | --- |
| `auth.*` | Login credentials, encryption key, JSON secret, or an existing Secret / 登录凭据、加密密钥、JSON 密钥或已有 Secret |
| `image.*` | RemoteX image repository, tag, and pull policy / RemoteX 镜像配置 |
| `persistence.*` | SQLite PVC configuration / SQLite PVC 配置 |
| `resources` | RemoteX requests and limits / RemoteX 资源配置 |
| `guacamole.*` | Apache Guacamole image and resources / Guacamole 镜像与资源 |
| `guacd.*` | `guacd` image and resources; defaults to the PVE clipboard-compatible build / `guacd` 镜像与资源，默认使用兼容 PVE 剪贴板的构建 |
| `pveVncProxy.*` | Optional PVE sidecar image, environment, and resources / 可选 PVE Sidecar 配置 |
| `service.*`, `ingress.*` | Cluster exposure / 集群访问入口 |
| `sessionIdleTimeout` | Inactive RemoteX tab cleanup interval / 无活动远程 Tab 清理时间 |

The chart always renders one StatefulSet replica because SQLite is intentionally single-instance. See [Deployment](deployment.md) for complete commands and Secret handling.

## Persistent data / 持久数据

The container stores SQLite data under `/app/data` and runs as the non-root `awsl` user. Initialize a new bind-mounted data directory using the command in [Deployment](deployment.md#docker-compose). Keep `CREDENTIAL_KEY` unchanged after credentials have been saved. A missing or different key does not reveal plaintext; it makes existing encrypted credentials unusable.

容器以非 root 用户 `awsl` 运行，将 SQLite 数据保存在 `/app/data`。首次使用绑定挂载时，按[部署文档](deployment.md#docker-compose)中的命令初始化数据目录权限。保存凭据后必须保持 `CREDENTIAL_KEY` 不变；密钥缺失或变化不会泄露明文，但会使已有加密凭据不可用。

See [Operations](operations.md) for safe backup and restore procedures.

## Browser behavior / 浏览器行为

- Language, theme, sidebar state, open tabs, activity timestamps, and custom key combinations are stored in browser local storage.
- The soft-keyboard button is visible on detected touch devices. The send-keys menu is available on desktop and touch devices.
- RDP skips certificate verification by default for compatibility with self-signed hosts. On untrusted networks, use a trusted certificate and select “Verify RDP certificate” on the asset.
- RDP sessions start muted. Use the Audio button in the session toolbar when the remote desktop supports audio redirection. Muting stops playback immediately, and reconnecting starts muted again.
- Custom key combinations can be recorded from the active session, entered by name (`Ctrl+Shift+T`, `CapsLock`), or entered as raw X11 keysyms (`Ctrl+0x1008FF13`). The menu separately lists common special keys.
- While an active session is connected, the Guacamole keyboard listens at document level and routes capturable page keyboard input to that session. Opening a modal dialog suspends remote keyboard capture so its form controls receive input locally. Mouse clicks on surrounding controls keep their normal behavior.
- Browser- and operating-system-reserved shortcuts may not be recordable from the physical keyboard. Add those combinations by name or raw keysym and send them from the menu instead.
- The PWA checks for updates on registration, foreground return, and every 15 minutes. A new worker activates automatically. An open session or dialog defers the page update until the next navigation.
- On iOS/iPadOS, reinstall an existing PWA if manifest or status-bar metadata changes.
- iOS/iPadOS standalone PWAs use an invisible, theme-colored 11px fixed strip to work around the system-level top blur, based on this [WebKit fixed-edge investigation](https://zenn.dev/uakihir0/articles/260920-ios27-pwa-blur). This relies on WebKit behavior rather than a supported API, so OS updates may change its effectiveness. The strip does not add spacing or intercept input.

- 语言、主题、侧边栏、已打开 Tab、活动时间和自定义快捷键保存在浏览器本地存储中。
- 软键盘按钮在检测到触屏设备时显示；发送按键菜单在桌面端和触屏端均可用。
- 为兼容自签名主机，RDP 默认跳过证书验证。在不可信网络中，请使用可信证书，并在资产编辑弹窗中勾选“验证 RDP 证书”。
- RDP 会话默认静音。远端支持声音重定向时，可通过会话工具栏的声音按钮开启播放。关闭会立即静音，重连后恢复静音。
- 自定义快捷键可以从活动会话直接录制，也可输入名称（`Ctrl+Shift+T`、`CapsLock`）或原始 X11 keysym（`Ctrl+0x1008FF13`）；菜单会单独列出常用特殊键。
- 活动会话连接后，Guacamole 在文档级监听键盘，并将网页能捕获的输入路由到该会话；打开模态弹窗会暂停远程键盘捕获，使表单控件在本地接收输入。其他控件的鼠标点击行为不变。
- 浏览器或操作系统保留的快捷键可能无法从物理键盘录制；可改用按键名称或原始 keysym 添加，再从菜单发送。
- PWA 会在注册、回到前台以及每 15 分钟检查更新，并自动激活新版本。有会话或弹窗打开时，页面会在下次加载时更新。
- iOS/iPadOS 的清单或状态栏元数据变化后，应重新安装已有 PWA。
- iOS/iPadOS 独立 PWA 使用不可见、跟随主题的 11px 顶部固定元素，规避系统顶部模糊；它依赖 WebKit 的实现行为而非正式 API，系统更新可能影响效果，不增加间距或拦截输入。
