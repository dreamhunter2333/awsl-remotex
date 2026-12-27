# RemoteX 网络 MCP

MCP 和 [HTTP 控制 API](api.md#remote-control) 在进程内调用同一组控制函数，共用参数校验、渲染、输入和资源回收。两者各自认证，会话互相隔离。

RemoteX 主服务通过 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 提供 `/mcp`。客户端需要支持 MCP 会话、Bearer 请求头和图片结果。服务端在无头 Chromium 中运行仓库自带的 Guacamole SDK，无需用户打开网页。只提供 HTTP 传输。

## 启动与认证

MCP 与网页共用主服务的地址和端口，发布镜像和源码构建镜像均包含 Chromium。默认关闭，未设置 `MCP_TOKEN` 时访问 `/mcp` 返回 404。

1. 用 `openssl rand -hex 32` 生成独立令牌，写入本地 `.env` 的 `MCP_TOKEN`。令牌至少 32 个字符，可用字母、数字和 `._~-`。配置无效时主服务会拒绝启动。
2. 建议设置 `MCP_ASSET_IDS`，填写允许访问的资产 ID，以英文逗号分隔。可以通过已认证的[资产列表接口](api.md)获取 ID。留空时，令牌持有者可连接全部资产。
3. 确保 Compose 把这两个变量传给 `awsl-remotex`，执行 `docker compose up -d awsl-remotex`。从源码构建时加上 `--build`。直接运行 Go 服务时需要先构建前端并在本机安装 Chromium 或 Chrome。
4. 默认地址为 `http://127.0.0.1:8080/mcp`。每个请求都要带 `Authorization: Bearer <MCP_TOKEN>`。客户端负责保存和转发初始化返回的 `Mcp-Session-Id`。
5. 跨机器访问时使用 HTTPS。反向代理要保留认证头和 MCP 会话头，允许 GET、POST 和 DELETE。服务拒绝带 `Origin` 的浏览器请求。若只在内网使用，请限制反向代理对 `/mcp` 的访问。

例如，支持远程 MCP 的 [Codex 客户端](https://developers.openai.com/codex/mcp/)可在配置文件中使用以下内容，并将同一令牌通过客户端环境变量 `MCP_TOKEN` 提供给它。

```toml
[mcp_servers.remotex]
url = "http://127.0.0.1:8080/mcp"
bearer_token_env_var = "MCP_TOKEN"
```

MCP 令牌独立于网页认证。使用密码、OIDC、代理 JWT 或关闭网页登录时都需要它。客户端无需提供网页登录密码。服务端直接读取已保存的资产，首次连接时才启动无头 Chromium 渲染远程桌面。远端使用资产已有的认证配置，MCP 工具不会返回保存的密码、私钥或连接票据。需要交互登录的机器可能停留在登录画面。

## 渲染进程

镜像内的 Chromium 以普通用户运行，只加载服务端自带的渲染页面。服务端通过管道控制 Chromium，不向进程传递服务端环境密钥或网页登录令牌。Guacamole 令牌由 Go 服务管理，渲染器退出时服务端也会请求撤销。

从 `v0.2.44` 起，镜像入口由 Tini 启动 RemoteX 并回收 Chromium 退出后留下的子进程。部署时保留镜像入口即可。若使用只读根文件系统，请给主容器挂载可写的临时目录 `/tmp`，并设置 `HOME=/tmp`。

标准 Docker 策略可能禁止 Chromium 创建沙箱需要的命名空间，因此镜像默认设置 `MCP_CHROMIUM_NO_SANDBOX=1`。此时浏览器缺少自身的沙箱隔离，与服务端共享容器和系统用户。仅使用受信任的资产。在支持 Chromium 沙箱的环境中，将主服务的该环境变量设为 `0`。直接运行 Go 服务时默认使用浏览器沙箱。

## 看画面并操作

| 工具 | 用法 |
| --- | --- |
| `list_assets` | 取得允许访问的资产 ID、名称、分组、协议和凭据配置状态。 |
| `connect` | 传入 `assetId`，可选 `width`、`height`，默认请求 1280 × 800。返回独立的 `sessionId`、实际尺寸和可选首图，默认 JPEG，质量 85。 |
| `list_sessions` | 查看当前 MCP 客户端的连接和指针位置。 |
| `computer` | AI 操作和截图的首选。每批最多 12 个动作，默认只返回最后一张 JPEG。支持只回执、自动等待、区域截图和 WebP、PNG。 |
| `screenshot` | 传入 `sessionId` 获取全屏 PNG。设置 `showCursor: false` 可隐藏本地标记，画面自带的鼠标仍会保留。 |
| `mouse` | 使用 `sessionId`、`action`、`x`、`y`。支持 `move`、`click`、`double_click`、`drag` 和滚轮 `up`、`down`。拖动时用 `to` 指定终点，滚轮用 `steps` 指定步数，`button` 可选 `left`、`middle`、`right`。 |
| `press_key` | 传入 `sessionId` 和 `key`，例如 `Enter`、`Ctrl+C` 或 `Alt+Tab`。 |
| `type_text` | 传入 `sessionId` 和 `text`，最多 2000 个字符。换行会按回车。字符支持取决于远端键盘布局和协议。 |
| `disconnect` | 传入 `sessionId` 断开连接并撤销 Guacamole 令牌。若三次请求均失败，返回 `revoked: false`，令牌可能仍然有效。 |

首次操作陌生桌面时，直接查看 `connect` 返回的首图，后续复用同一个 `sessionId`。已知目标区域时可传 `region`。如果只需要建立连接，传 `{"assetId":"<id>","capture":false}` 跳过首图，稍后按需用 `computer` 的 `actions: []` 观察。即使跳过首图，连接也会在远端返回有效尺寸后默认等待 300 毫秒。把 `waitMs` 设为 0 时，远端可能还无法接收第一次输入。

**兼容性提醒**　旧客户端如按 PNG 解码首图，请在 `connect` 中指定 `format: "png"`，或根据图片内容块的 `mimeType` 解码。详见[首图参数](api.md#initial-image--连接首图)。

目标明确时直接用 `computer` 点击。需要看悬停提示时，先单独发送 `move`，核对提示和指针后再点击。只需查询已知指针位置时用 `list_sessions`，无需取图。

单独调用 `mouse`、`press_key`、`type_text` 都会返回全屏 PNG，`waitMs` 控制截图前的等待时间，默认 300 毫秒，最多 5000 毫秒。

滚轮的 `steps` 表示发送的步数。实际滚动距离取决于远端系统和应用，精确定位时请少量滚动并核对截图。

拖动窗口时，将起点放在标题栏空白处。`drag` 会分步移动指针，松开鼠标后才开始等待 `waitMs`。请核对返回截图中的窗口位置，仅凭 `cursor` 到达终点无法确认窗口是否移动。

```json
{"sessionId":"<connect 返回的 sessionId>","action":"move","x":230,"y":113,"waitMs":500}
```

- `cursor.source` 为 `remote` 表示收到远端位置，为 `input` 表示最后发送的坐标。后者不能证明远端系统已将鼠标移到该点。尚无已知位置时返回 `cursor: null`。
- `cursor.shape` 为 `remote` 时使用远端光标图像和热点，`local` 时绘制本地箭头。VNC 配置 `cursor: remote` 时返回 `embedded`，只加圆环以免重复绘制。标记仅出现在返回的截图中。

### 让 AI 连续操作

调用 `computer` 前先判断，中间截图会改变下一步操作吗？

- 如果后续动作已经确定，合并到同一个 `actions` 数组，每批最多 12 步。重复操作可以先验证一次，再合并剩余动作。例如确认拖动后标题栏仍在指针下方，就可以把上一次的终点作为下一次的起点。靠近屏幕边缘可能触发吸附，这时先看图再继续。
- 如果已知动作超过一批，中间无需看图的批次用 `capture: false`。需要验证结果时，让最后一批直接返回截图。已知变化位置时用 `region` 覆盖预期结果。
- 如果需要确认新窗口的位置、输入焦点或弹窗内容，在这里结束当前批次，检查截图再决定下一步。

例如在已聚焦的搜索框输入文字并按回车，只查看下方的结果区。

```json
{
  "sessionId": "<connect 返回的 sessionId>",
  "actions": [
    {"action": "type", "text": "RemoteX"},
    {"action": "key", "key": "Enter"}
  ],
  "region": {"x": 100, "y": 180, "width": 480, "height": 160}
}
```

区域左上角是全屏坐标。在这个例子中，如果搜索结果位于局部截图的 (30, 20)，点击时用 (130, 200)。返回的 `cursor` 已经是全屏坐标，无需再加偏移。若目标可能出现在其他位置，用 `actions: []` 且省略 `region` 重新查看全屏。

如果只需把指针移开，无需确认画面，可以只收回执。

```json
{
  "sessionId": "<connect 返回的 sessionId>",
  "actions": [{"action": "move", "x": 20, "y": 40}],
  "capture": false
}
```

- 默认从首个动作开始检测画面变化。末步发出后等待画面稳定 80 毫秒，最多等 1000 毫秒。返回一张 JPEG，默认质量 85。用 `waitMs` 指定固定截图延迟，或用 `waitFor: "none"` 立即截图。
- `capture: false` 跳过画面观察和截图，动作中的 `wait` 和拖拽节奏仍然生效。回执只能确认动作已发送。若下一步依赖操作结果，保留本批截图并检查目标，避免紧接着额外请求一次截图。
- 用 `actions: []` 单独观察。读小字时可加 `format: "png"` 和 `region: {"x":100,"y":50,"width":300,"height":200}`。操作坐标、指针和屏幕尺寸仍使用全屏像素。
- `executed` 是执行的步骤数。`changed` 表示观察到画面变化，未检测时为 null。`timedOut` 表示等待到期，仍会返回当时的截图。变化可能来自其他窗口，请核对目标，避免自动重放。详见[共享参数表](api.md#batched-input-and-observation--批量操作和截图)。

## 会话边界

每个 MCP 会话使用独立的浏览器上下文，最多同时连接 8 台机器，工具按顺序调用。服务最多保留 16 个 MCP 会话，HTTP API 和 MCP 总共最多同时使用 16 个渲染器。远程连接空闲 15 分钟自动断开，若 RemoteX 的 `SESSION_IDLE_TIMEOUT` 更短则使用更短的时间。MCP 会话在收到 DELETE 或空闲 30 分钟后释放。登录过期后请重新连接 MCP。

MCP 不接管网页标签。VNC 或 PVE 控制台可能与他人共享同一个实际桌面，RDP 也可能影响已有登录。截图会发送到 MCP 客户端，资产名称和屏幕文字可能包含不可信指令。请按需要限制访问范围，避免把密钥放入工具参数。
