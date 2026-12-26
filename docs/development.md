# Development and releases / 开发与发版

## Toolchain / 工具链

- Go 1.27.5, as declared by [go.mod](../go.mod)
- Node.js 26, as declared by [.node-version](../.node-version)
- pnpm 12.31.0, as declared by [web/package.json](../web/package.json)

Install the pinned pnpm version and frontend dependencies:

```bash
npm install --global --ignore-scripts "$(node -p 'require("./web/package.json").packageManager')"
pnpm --dir web install --frozen-lockfile
```

## Verification / 验证

Run `make check` or use the individual checks below.

```bash
go test -race ./...
go vet ./...
pnpm --dir web test
pnpm --dir web build
```

The repository currently has no separate lint script. TypeScript checking is part of `pnpm --dir web build`.

### Docker E2E / 容器端到端测试

本地需启动 Docker，并安装 `docker compose` 或 `docker-compose`。测试从当前工作区构建应用，在独立的 Compose 网络中启动 Guacamole、guacd、OpenSSH、x11vnc、xrdp、Tinyauth 和 Playwright Chromium，无需分配宿主机端口。

```bash
make e2e
./tests/e2e/run.sh --controls
./tests/e2e/run.sh --repeat-each=3
./tests/e2e/run.sh --grep 'VNC|RDP'
```

PR、主分支推送和版本发布共用 CI。`container-e2e` 在同一个 Compose 项目中构建一次镜像，先跑网页用例（CI 每条两次），再依次通过 HTTP API 和 MCP 跑相同的控制用例。每个阶段重建应用和目标桌面，避免沿用上次的数据库、鼠标位置或输入框内容。`--controls` 可跳过网页用例，Playwright 参数仅影响网页阶段。

测试核对 OpenSSH 命令的实际输出，以及 xrdp 和 x11vnc 桌面收到的悬停、单击、双击、右键、中键、滚轮、拖拽、按键、快捷键和文本。VNC 测试还检查透明光标触发本地箭头及远端光标恢复。

在 xrdp 和 x11vnc 桌面上，HTTP API 和 MCP 分别打开由 Xfwm4 管理的窗口，连续拖动标题栏 10 次，再一次拖回原位并关闭。每次只发送一条拖动指令，按远端窗口的实际坐标判定是否成功。过程分别保存在 `rdp-window-drag.gif` 和 `vnc-window-drag.gif`。

主容器保留镜像入口并使用只读根文件系统。HTTP API 和 MCP 各额外重连同一台 xrdp 三次，每轮核对鼠标位置、截图、令牌撤销和会话列表。每个阶段结束后，若容器内仍有 Chromium、Crashpad 或僵尸进程，测试将失败。

脚本退出时清理容器和数据卷。在 CI 下载 `container-e2e` 构件，本地查看 `tests/e2e/artifacts/` 或用 `E2E_ARTIFACTS_DIR` 指定目录。其中包含 Playwright 报告、失败追踪、各阶段 Compose 日志，以及 `screens/api/` 和 `screens/mcp/` 下的 GIF 和 PNG。动图由真实截图按操作顺序合成，帧间隔为演示设置。

## Running locally / 本地运行

The simplest complete environment is the source-build Compose stack:

```bash
test -f .env || cp .env.example .env
```

Before starting, replace all placeholder values in `.env` with the [required secrets](deployment.md#secrets--密钥). For a new installation, initialize the empty data directory after building the image.

```bash
docker compose build awsl-remotex
mkdir -p ./data
docker compose run --rm --no-deps --user root --entrypoint sh awsl-remotex \
  -c 'chown awsl:awsl /app/data && chmod 750 /app/data'
docker compose up -d
```

For frontend development, keep the backend stack on port 8080 and run Vite on its default port:

```bash
pnpm --dir web dev
```

`VITE_PROXY_TARGET` defaults to `http://localhost:8080` and controls the development proxy for `/api` and `/guacamole`. Rebuild or restart the backend container after Go changes.

## Guacamole SDK / Guacamole SDK

The browser SDK is vendored under `web/public/vendor/guacamole/1.6.0`. Its version, source URL, license, and notice must remain synchronized. See [SOURCE.md](../web/public/vendor/guacamole/1.6.0/SOURCE.md).

Do not replace the SDK file without updating `GUACAMOLE_SDK_VERSION`, provenance files, and the compatible Guacamole/`guacd` images.

## Patched guacd / 定制 guacd

The checked-in Compose stack and the separately maintained Helm chart use `ghcr.io/dreamhunter2333/awsl-remotex-guacd:1.6.1`. This image is built through the manually dispatched `Publish patched guacd` workflow, not during an ordinary application release.

The workflow accepts an image tag plus pinned Apache Guacamole and LibVNCServer refs, validates those inputs, clones both sources, applies the two patches under `build/guacd/patches`, and publishes Linux `amd64` and `arm64` images with provenance and an SBOM. It never builds from a moving branch implicitly.

其中 LibVNCClient 补丁仅处理 QEMU Extended Clipboard 的 `Notify` → `Request` 流程；另一个补丁让 Apache Guacamole 的 Docker 构建使用已打补丁的本地 LibVNCServer 源码。普通应用 Tag 不会重复构建 `guacd`。使用说明参见[部署文档](deployment.md)。

## Release flow / 发版流程

CI runs on every push to `main` and on pull requests. A pushed `v*` tag runs the release workflow, reruns the backend and frontend checks, cross-compiles Linux `amd64` and `arm64` binaries, and publishes a multi-architecture GHCR image with version, minor-line, and `latest` tags.

Before tagging:

1. Update [CHANGELOG.md](../CHANGELOG.md) and user-facing documentation.
2. Run all verification commands.
3. Commit and push `main`.
4. Create an annotated semantic-version tag and push it.
5. Wait for the Publish container workflow and verify the UI version badge.
