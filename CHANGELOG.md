# Changelog

All notable user-facing changes are recorded here. Versions follow the repository's `vMAJOR.MINOR.PATCH` tags.

## v0.2.50 - 2026-12-27

- HTTP `POST /api/control/sessions` and MCP `connect` now return a JPEG at quality 85 by default. Clients that require PNG must request `format: "png"`. Other clients can decode the image using `mimeType`.
- Skip the first image with `capture: false` or request a region, WebP, custom quality or cursor visibility. The default 300 ms delay before the first input still applies. Interactive web sessions and standalone screenshot and input endpoints are unchanged.

## v0.2.49 - 2026-12-27

- Help MCP clients decide when to batch predictable actions and use `capture: false` for intermediate batches. The updated guidance explains when to pause for a visual check and how to verify repeated drags.

## v0.2.48 - 2026-12-27

- Guide MCP clients to reuse the first screenshot, batch known actions with `computer`, and request only the region they need to inspect. Use `capture: false` when a dispatch receipt is enough.
- Clarify how to translate cropped coordinates and check the screen before retrying input. Existing tools, HTTP endpoints and interactive web sessions keep their current behavior.

## v0.2.47 - 2026-12-27

- Run up to 12 actions per request with the HTTP control API and MCP `computer` tool. Return one JPEG, PNG or WebP screenshot, capture a region, or skip capture for an input receipt. Existing single-action tools keep their PNG responses.
- Wait for visible changes and a short period of stability. If `timedOut` is true, the last rendered image may still be missing a pending update. Check the screen again before repeating input.
- Improve double-click timing and VNC scrolling in automated sessions. The interactive web client keeps its existing input and display paths.

## v0.2.46 - 2026-12-26

- Update the frontend and Go dependencies, including Vite 8.4.6 to address the development server security advisory. Source builds now use Go 1.27.5, Node.js 26 and pnpm 12.31.0. Both container images use Alpine 3.25.
- Verify real window drags over VNC and RDP in the shared container tests. HTTP API and MCP runs check each window position and save GIFs in the CI artifact.

## v0.2.45 - 2026-12-26

- Fix intermittent RDP window drags through the HTTP API and MCP. The shared renderer now spaces out mouse events so the remote window manager can start and finish the drag before the button is released.

## v0.2.44 - 2026-12-26

- Reap Chromium and Crashpad child processes after HTTP API and MCP sessions close. Both container images now include Tini, so Kubernetes and Docker deployments can use the image entrypoint without a separate init process.

## v0.2.43 - 2026-12-26

- Control saved SSH, RDP and VNC machines without opening the web app. The [HTTP API](docs/api.md#remote-control) and [network MCP endpoint](docs/mcp.md) share the same controls in the RemoteX server.
- Capture PNG screenshots, move the pointer, click, drag, scroll, send shortcuts and type text. Screenshots mark the pointer position and use a local arrow when the remote desktop supplies no cursor image.
- Use a login JWT for the HTTP API. MCP stays disabled until you set `MCP_TOKEN`. Restrict its access with `MCP_ASSET_IDS`.
- Keep Guacamole tokens out of session revocation URLs in both the web app and the server.

## v0.2.42 - 2026-12-13

- Fix one-tap connections when the viewport changes during startup. Short landscape touch screens now use the asset drawer without changing the desktop sidebar preference.
- Keep the Connect button and clipboard feedback visible in short windows. Give asset fields more space and show password and single sign-on options side by side when space allows.

## v0.2.41 - 2026-12-13

- Restore compact desktop tabs, protocol labels, toolbar buttons and a narrower sidebar to leave more room for remote sessions. Keep automatic scrolling to the active tab and larger touch controls on narrow screens.

## v0.2.40 - 2026-12-13

- Preview connection details before connecting on desktop. Tap once to connect and close the asset drawer on narrow screens.
- Keep the active tab and form actions visible in tight spaces. Restore the active session first without reordering tabs.
- Exit fullscreen when the last tab closes. Reload each window with its own tabs without overwriting the latest workspace when an older window closes.
- Avoid background clipboard alerts when the browser blocks reads. Manual clipboard actions still show feedback.

## v0.2.39 - 2026-12-12

- Resume sign-in with the last successful OIDC provider when a session expires or the app reopens. Signing out clears the preference.
- Revalidate the reverse proxy JWT on expiry and reconnect eligible remote tabs after sign-in.
- Configure the RemoteX login lifetime with `AUTH_SESSION_TTL` (default `8h`). A proxy session still cannot outlive its upstream JWT.

## v0.2.38 - 2026-12-12

- Restore RDP connections to self-signed hosts by default. Select “Verify RDP certificate” only when you want strict verification for an asset. See the [upgrade notes](docs/operations.md).
- The v0.2.37 tag was created without publishing a container image. Upgrade directly from v0.2.36 to v0.2.38.

## v0.2.36 - 2026-12-12

- Verify RDP certificates by default for new and existing assets. See [upgrade notes](docs/operations.md) for self-signed certificates and password handling.
- Require fresh credentials when the target or username changes. Use the same private key and passphrase rules for testing and saving.
- Restore remote keyboard input after asset edits, pause clipboard sync during local asset entry and clear cancelled forms.
- Show the connected asset in live tabs, time out stalled connections and preserve saved tabs when loading fails.
- Defer PWA reloads during sessions, report connection latency without the stability wait and check the Guacamole connector on readiness.

## v0.2.35 - 2026-12-04

- Refresh the sign-in page and give each OIDC provider its own full-width button with a centered icon and label.

## v0.2.34 - 2026-12-03

- Offer password sign-in and named OIDC providers together on the sign-in page.
- Configure each OIDC provider with `OIDC_PROVIDERS_<ID>_*` variables and register `/auth/callback/<id>` as its callback path.

## v0.2.33 - 2026-12-02

- Add optional automatic sign-in after a reverse proxy provides a signed JWT. RemoteX verifies the assertion with configured JWKS and issues its own session.
- Support proxy JWT sign-in and Tinyauth OIDC on the same instance. Container tests cover automatic proxy sign-in, the OIDC path, and a protected SSH session.

## v0.2.32 - 2026-12-01

- Fix API and Guacamole requests behind Cloudflare Access by allowing the browser to send the same-origin Access cookie alongside RemoteX's Bearer JWT.

## v0.2.31 - 2026-11-24

- Show the Audio button for connected RDP sessions. Playback starts muted, and users can toggle it without reconnecting.
- Keep audio controls available for the current RDP connection after editing the saved protocol. The new protocol takes effect on reconnect.
- Verify xrdp audio playback and live protocol edits in both directions between SSH and RDP with container end-to-end tests.

## v0.2.30 - 2026-11-23

- Report RDP reachability separately from desktop sign-in and clear stale connection-test results when connection settings change.
- Improve clipboard synchronization, remote input cleanup, and workspace session handling.
- Read each asset and its saved credentials together and make schema and asset updates atomic.
- Build releases with Go 1.26.11, which includes standard-library security fixes, and remove implicit trust in client IP headers.
- Update the HTTP router and frontend build and test dependencies to patched versions.
- Add Docker end-to-end coverage for SSH, VNC, xrdp, and Tinyauth in GitHub Actions.

## v0.2.29 - 2026-11-23

- Replaced application session cookies with signed Bearer JWTs and one-time WebSocket tickets. Sessions expire after eight hours and close their remote connections on expiry or logout. Sign in again after upgrading.
- Added OpenID Connect sign-in, including support for Tinyauth.
- Made the empty workspace button expand and collapse the asset sidebar.

## v0.2.27 - 2026-10-12

- Added an iOS/iPadOS standalone-PWA workaround for the system-level top blur, following the selected theme without changing layout or intercepting input.

## v0.2.26 - 2026-09-11

- Added revocable login sessions with a 30-day lifetime; restarting the server requires signing in again.
- Fixed connection cancellation, reconnection, and logout cleanup, including request timeouts.
- Preserved live sessions when renaming assets and improved deletion error handling.
- Added keyboard navigation, empty-session guidance, and mobile layout and accessibility improvements.
- Added per-session audio controls with immediate mute.
- Tightened Guacamole readiness checks and clarified Docker, PVE, and backup documentation.

## v0.2.25 - 2026-09-03

- Fixed VNC advanced-setting menus being hidden behind the asset dialog.
- Added an optional per-asset UTF-8 clipboard encoding override.

## v0.2.24 - 2026-09-03

- Added event-driven bidirectional clipboard synchronization with success and failure notifications.
- Added a live clipboard dialog that keeps keyboard input local while open.
- Disabled connection-dependent session controls until the remote session is ready.

## v0.2.19 - 2026-08-29

- Held Caps Lock briefly before release so VNC-to-HID targets, including macOS, accept the key press.

## v0.2.18 - 2026-08-29

- Added recorded and raw-keysym custom key combinations with backward-compatible browser storage.
- Added common system combinations and an expandable special-key list.
- Kept keyboard focus local while operating session controls and prevented stuck remote modifiers when recording.

## v0.2.17 - 2026-08-29

- Added per-asset VNC server-rendered cursor and wheel-direction settings.
- Kept existing cursor and scrolling behavior unchanged for assets without overrides.

## v0.2.16 - 2026-08-29

- Added optional per-asset VNC encoding and color-depth settings for servers requiring Tight JPEG.
- Kept Guacamole VNC defaults unchanged unless the override is explicitly enabled.

## v0.2.15 - 2026-08-29

- Documentation synchronized with the direct Guacamole SDK architecture and current operations.
- Suspended remote keyboard capture while a modal dialog is open so form input remains local.

## v0.2.14 - 2026-08-28

- Prevented duplicate local and remote mouse cursors by using the remote hardware cursor when supported and a software fallback otherwise.

## v0.2.13 - 2026-08-28

- Routed page-level keyboard input to the active remote session.
- Preserved key ownership across tab switches to avoid stuck modifiers.

## v0.2.12 - 2026-08-28

- Replaced the embedded Guacamole web application iframe with the official Guacamole 1.6.0 SDK, direct Canvas rendering, and a WebSocket tunnel.
- Added direct clipboard, keyboard, mouse, resize, and detailed connection failure handling.

## v0.2.11 - 2026-08-25

- Avoided remote-display resize races during session setup.

## v0.2.10 - 2026-08-25

- Improved remote-session resize reliability.

## v0.2.9 - 2026-08-24

- Added the workspace preview and refined login setup documentation.
