# HTTP API

All responses use JSON except successful `204 No Content` operations. Error responses have the shape `{"error":"message"}`. When login is enabled, asset and Guacamole HTTP requests require `Authorization: Bearer <JWT>`. The WebSocket handshake uses a one-time signed JWT in `remotex_ticket`, valid for up to 30 seconds.

除成功的 `204 No Content` 操作外，响应均为 JSON。错误格式为 `{"error":"message"}`。启用登录后，资产 API 和 Guacamole HTTP 请求需要 `Authorization: Bearer <JWT>`。WebSocket 握手通过 `remotex_ticket` 传递一次性签名 JWT，最长有效 30 秒。

## Health and authentication / 健康检查与认证

| Method | Path | Description / 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | Process liveness / 进程存活检查 |
| `GET` | `/api/ready` | SQLite, `guacd`, and Guacamole readiness / SQLite、`guacd` 与 Guacamole 就绪检查 |
| `GET` | `/api/auth/status` | Authentication state, `password`, `oidcProviders` (each with `id` and `name`), `proxyJWT` when selected, and session timing / 认证状态、登录方式与会话超时信息 |
| `POST` | `/api/auth/login` | Accepts `{"username":"...","password":"..."}` and returns `{"token":"<JWT>"}` / 密码登录并返回 JWT |
| `POST` | `/api/auth/oidc/start` | Accepts `{"provider":"<id>"}` and returns the authorization URL, callback URL, issuer, state, nonce, and PKCE verifier / 获取指定提供方的授权地址和回调校验参数 |
| `POST` | `/api/auth/oidc/exchange` | Accepts `provider`, `callbackUrl`, `code`, `verifier`, and `nonce`, then returns `{"token":"<JWT>"}` / 验证 OIDC 登录并返回 JWT |
| `POST` | `/api/auth/tunnel` | Exchanges the current Bearer JWT for `{"token":"<tunnel JWT>"}` / 用会话 JWT 换取一次性隧道 JWT |
| `POST` | `/api/auth/session` | Verifies the configured proxy header and returns `{"token":"<JWT>"}` / 验证代理请求头里的签名 JWT，并签发会话 JWT |
| `DELETE` | `/api/auth/session` | Revokes the current Bearer JWT session / 撤销当前 JWT 会话 |

## Asset shape / 资产结构

Writable requests use:

```json
{
  "name": "prod-web-01",
  "group": "Production",
  "protocol": "ssh",
  "host": "10.10.2.18",
  "port": 22,
  "username": "operator",
  "settings": {},
  "credentialType": "password",
  "password": "secret"
}
```

- `protocol`: `ssh`, `rdp`, or `vnc`; a zero port defaults to 22, 3389, or 5900.
- An empty `group` is stored as the default group.
- `credentialType`: `prompt`, `password`, or `private-key`; private keys are SSH-only.
- `private-key` requests use `privateKey` and optional `passphrase`.
- Tests and updates reuse saved credentials when secret fields are blank and the protocol, host, port, username and credential type are unchanged. Supply the passphrase with a replacement key. An empty passphrase on a new key means no passphrase. Switching to `prompt` removes the saved credential.
- RDP skips certificate verification by default. Set `settings.rdp.ignoreCert` to `false` to require verification. / RDP 默认跳过证书验证，设置 `settings.rdp.ignoreCert` 为 `false` 可启用严格校验。
- Responses never include credential plaintext; they expose `credentialType` and `credentialConfigured`.
- VNC assets may opt into `settings.vnc.encodings` (`tight`), `settings.vnc.colorDepth` (`8`, `16`, `24`, or `32`), `settings.vnc.cursor` (`remote`), `settings.vnc.clipboardEncoding` (`UTF-8`), and `settings.vnc.wheelDirection` (`reverse`). Wheel direction is applied in the browser. Omit `settings.vnc` to keep all defaults. / VNC 资产可按需设置 `settings.vnc.encodings`（`tight`）、`settings.vnc.colorDepth`（`8`、`16`、`24` 或 `32`）、`settings.vnc.cursor`（`remote`）、`settings.vnc.clipboardEncoding`（`UTF-8`）和 `settings.vnc.wheelDirection`（`reverse`）。滚轮方向由浏览器处理；省略 `settings.vnc` 时保留全部默认行为。
- Because updates replace the full asset, preserve the returned `settings` value unless the override should be removed. / 更新会完整替换资产；除非需要删除覆盖参数，否则应保留响应中的 `settings`。

## Asset endpoints / 资产接口

| Method | Path | Description / 说明 |
| --- | --- | --- |
| `GET` | `/api/assets` | List assets / 资产列表 |
| `POST` | `/api/assets` | Create an asset / 创建资产 |
| `PUT` | `/api/assets/{id}` | Full asset update, not a partial patch / 完整更新，不是局部 Patch |
| `DELETE` | `/api/assets/{id}` | Delete an asset / 删除资产 |
| `POST` | `/api/assets/{id}/connect?theme=dark` | Issue a short-lived connection ticket / 生成短期连接票据 |
| `POST` | `/api/assets/{id}/test` | Test a saved asset / 测试已保存资产 |
| `POST` | `/api/assets/test` | Test form values with `{"assetId":"optional","asset":{...}}` / 测试表单内容 |

A connection ticket includes `url`, `expiresAt`, `protocol` and the `asset` snapshot used for the ticket. Use that snapshot's name as the Guacamole connection identifier.

Invalid test input returns HTTP 400. A valid probe returns HTTP 200 even if the target is unreachable. Successful latency measures time through the first display sync and excludes the two-second stability check. Test responses contain `reachable`, `latencyMs`, and `message`. An RDP probe that reaches the server also returns `loginUnverified: true`. Open an RDP session to verify sign-in. List assets and select the exact ID to look up a single asset.

Guacamole itself is exposed through the authenticated `/guacamole/*` reverse proxy for the official browser SDK. That proxy is an implementation detail rather than a stable Awsl RemoteX API.

## Remote control

Use the existing login JWT in `Authorization: Bearer <JWT>` for all requests under `/api/control`. These endpoints require an active login even on a server that allows anonymous asset access. They work with MCP disabled. Each login has isolated connections. Logout or expiry closes them. MCP uses the same operations in process with its own token, asset scope and sessions.

控制接口使用现有登录 JWT。未配置登录时，控制接口返回 401。即使同一用户再次登录，也不能读取前一个登录会话的桌面。注销或登录过期会关闭关联的连接。HTTP API 无需配置 MCP，网页现有的资产连接票据接口保持不变。

| Method | Path | Body / 请求体 | MCP |
| --- | --- | --- | --- |
| GET | `/api/control/assets` | — | `list_assets` |
| GET | `/api/control/sessions` | — | `list_sessions` |
| POST | `/api/control/sessions` | `{"assetId":"<id>","width":1280,"height":800}` | `connect` |
| POST | `/api/control/sessions/{id}/screenshot` | `{"showCursor":true,"waitMs":300}` or `{}` | `screenshot` |
| POST | `/api/control/sessions/{id}/computer` | `{"actions":[{"action":"key","key":"Alt+Tab"}]}` | `computer` |
| POST | `/api/control/sessions/{id}/mouse` | `{"action":"move","x":230,"y":113}` | `mouse` |
| POST | `/api/control/sessions/{id}/key` | `{"key":"Ctrl+C"}` | `press_key` |
| POST | `/api/control/sessions/{id}/text` | `{"text":"hello"}` | `type_text` |
| DELETE | `/api/control/sessions/{id}` | — | `disconnect` |

Use the asset ID to connect, then put the returned `sessionId` in the path. Lists return JSON arrays. Connect returns `sessionId`, `assetId`, `name`, `protocol`, `width`, `height`, `cursor` and, by default, a Base64 JPEG in `image`. Decode it according to `mimeType`. **PNG-only clients must request `"format": "png"` when connecting.** The separate screenshot and single-input endpoints still return PNG.

Disconnect returns `{"disconnected":true,"revoked":true}`. If all three revocation attempts fail, `revoked` is false and the upstream token may remain usable until expiry.

连接时传资产 ID，后续请求将返回的 `sessionId` 放在 URL 路径中。连接尺寸可选，宽 640–2560，高 480–1600，默认 1280 × 800。截图和输入可指定 `waitMs`（0–5000 毫秒，默认 300）。文本最长 2000 个字符，换行会按回车。

`drag` 会分步移动指针，整个动作约需 330 毫秒。`waitMs` 从松开鼠标后开始计算。拖动窗口后可核对截图中的窗口位置，仅凭指针坐标无法确认窗口是否移动。

鼠标坐标以完整屏幕左上角为原点。`action` 支持 `move`、`click`、`double_click`、`drag`、`up` 和 `down`。拖动需要终点 `to: {x, y}`，滚轮步数 `steps` 为 1–20，按钮 `button` 可选 `left`、`middle`、`right`。`cursor` 可能为 null，非空时包含 `x`、`y`、`source` 和 `shape`。`source: input` 表示最后发送的位置，`remote` 表示远端上报的位置。截图默认标注热点，远端未提供光标图像时绘制本地箭头。`showCursor: false` 隐藏叠加标记。

```sh
base=https://remotex.example.com/api/control
auth="Authorization: Bearer $JWT"
curl -fsS -H "$auth" "$base/assets"
id=$(curl -fsS -H "$auth" --json "{\"assetId\":\"$ASSET_ID\",\"capture\":false}" "$base/sessions" | jq -r .sessionId)
curl -fsS -H "$auth" --json '{"action":"move","x":230,"y":113}' "$base/sessions/$id/mouse" \
  | jq -r .image | base64 -d > hover.png
curl -fsS -H "$auth" -X DELETE "$base/sessions/$id"
```

Each login supports eight remote connections and one operation at a time. Idle connections expire after 15 minutes or `SESSION_IDLE_TIMEOUT`, whichever is shorter. HTTP and MCP share up to 16 renderers. The container runs Chromium without its own sandbox by default. Use trusted targets and review the [renderer settings](mcp.md#渲染进程).

参数错误返回 400，资产或会话不可用返回 404，同一登录并发操作返回 409，渲染器容量不足返回 503。请使用 HTTPS，不要将截图或令牌写入公开日志。

### Initial image / 连接首图

`POST /api/control/sessions` and MCP `connect` share the same options. Use `capture: false` to skip image encoding and transfer. The response omits `image`, `mimeType` and `region`. Request an image later with `computer` and `actions: []`.

After the remote display reports its dimensions, connect waits `waitMs` (0–5000 ms, default 300) even with capture disabled. Setting this to zero can return before the desktop is ready for input.

默认首图为全屏 JPEG，质量 85。需要无损截图可指定 `format: "png"`，也支持 `"webp"`。连接时可以使用下表的 `quality`、`region` 和 `showCursor`。区域必须在实际协商的屏幕内。截图会返回请求的 `region`，宽高和指针仍以完整屏幕为准。连接时不支持 `waitFor` 和 `timeoutMs`。

```json
{
  "assetId": "<id>",
  "format": "webp",
  "quality": 75,
  "region": {"x": 0, "y": 0, "width": 480, "height": 120}
}
```

### Batched input and observation / 批量操作和截图

`POST /api/control/sessions/{id}/computer` runs up to 12 actions in order and returns at most one screenshot. MCP `computer` takes the same body plus `sessionId`. Only group steps that need no intermediate visual decision.

```json
{
  "actions": [
    {"action": "key", "key": "Ctrl+L"},
    {"action": "type", "text": "/home"},
    {"action": "key", "key": "Enter"}
  ],
  "timeoutMs": 1500
}
```

| Field | Behavior |
| --- | --- |
| `actions` | Required. Use the mouse actions above, `key` with `key`, `type` with `text` (2000 characters total), or `wait` with `ms` (1–1000). An empty list takes a screenshot immediately by default. |
| `capture` | Defaults to true. False skips observation and encoding. The receipt confirms dispatch only. |
| `format`, `quality` | `jpeg` (default), `webp` or `png`. Quality is 1–100, default 85, ignored for PNG. |
| `region`, `showCursor` | Optional `{"x":100,"y":50,"width":300,"height":200}` within the screen. The pointer overlay defaults to visible. Input and cursor coordinates always use the full screen. |
| `waitFor`, `timeoutMs` | `auto` tracks changes in the region or full screen from the first action and waits for 80 ms of stability after the last input. Deadline after the last action is 1–5000 ms, default 1000. Use `none` to capture immediately, or explicit `auto` with an empty list to watch for a change. |
| `waitMs` | Fixed delay (0–5000 ms) before capture. Overrides automatic waiting. |

The result includes session and cursor information, `executed`, `changed` (null when automatic observation was skipped), and `timedOut`. Captures add `mimeType`, Base64 `image` and the requested `region` if any. Width and height always describe the screen. A timeout returns the latest frame. The local pointer overlay is excluded from change detection.

动作按顺序执行，参数、按键和坐标会在发送前检查。需要根据画面决定下一步时请拆成两批。默认只在末尾返回一张 JPEG。裁剪后的坐标加上区域左上角的偏移即可还原为全屏坐标。自动等待只判断像素变化，动画、光标闪烁和分阶段加载都可能影响判断。请核对结果图。连接中断或超时时，操作可能已生效，请先用 `{"actions":[]}` 观察，避免重复提交。
