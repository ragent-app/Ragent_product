# Ragent 公网域名远程控制电脑实例完整实施方案

> **编写日期**：2026-12-02  
> **状态**：已确认并进入实施阶段  
> **已确认决策**：
> 1. 统一公网入口域名采用同源挂载 `https://app.agentoncloud.com`（`/` 静态 Web 控制面、`/accounts/*` 反代 Accounts、`/signal` 反代信令）。
> 2. 首期数据面专注 **WebRTC DataChannel（DTLS 端到端加密，同局域网优先直连 + Cloudflare TURN 兜底）+ E2E 加密附件中继**，云端反向隧道留待 Phase 4 按需扩展。
> 3. 浏览器远程会话与手机端共用现有 `phones` 客户端 TURN 并发配额（不改动现有付费套餐 schema）。

---

## 一、总体架构与核心原则

1. **端到端加密、云端零业务明文（Zero-Knowledge Data Plane）**：用户的对话内容、代码、本地文件与审批指令走 WebRTC DTLS（或 E2E AES-256-GCM 附件中继），云端服务器仅负责账号身份认证、设备目录、Rendezvous 协调、信令转发与密文中继，永远不解密业务数据。
2. **最大化复用既有底座**：复用现有 `accounts/`、`infrastructure/turn-broker/`、`p2p/signaling-server.mjs`、桌面 Go Sidecar 的 `pion/webrtc/v4` 引擎、`Trusted Device` 短期能力凭证（`Bearer rda_...`）以及 `accounts/attachment-relay.mjs`。
3. **身份证明与长期控制权分离**：Google ID Token 仅作登录证明；Accounts 会话走 `HttpOnly` Cookie（前端 JS 全程不接触 `rac_`）；电脑控制权绑定到浏览器 WebCrypto 不可导出 P-256 私钥（`extractable: false`，持久化于 IndexedDB）与电脑本地可独立吊销的受信任设备记录。
4. **静态前端由云端托管，电脑只吐 API 与事件流**：前端通过 `GET /api/capabilities` 与电脑后端协商版本与能力位。
5. **Transport 可插拔**：前端收口在统一 `window.RagentTransport` 接口下，本地直连走 `LocalHttpTransport`，公网域名走 `RemoteWebRtcTransport`。

### 域名与路由拓扑

| 域名 / 路径 | 承载组件 | 职责与安全边界 |
| :--- | :--- | :--- |
| `https://app.agentoncloud.com/` | 静态 Web App（Caddy / CDN 托管） | 登录页、实例选择器、打包后的 Ragent Web 工作台外壳；严格 CSP、`no-store` HTML、带 Hash 静态资源 `immutable` 缓存 |
| `https://app.agentoncloud.com/accounts/*` | `ragent-accounts`（`accounts/server.mjs`） | Web 登录会话（`HttpOnly` Cookie + CSRF）、设备列表、Rendezvous 协调、TURN 租约配额、E2E 加密附件中继 |
| `wss://app.agentoncloud.com/signal` | `ragent-signaling`（`p2p/signaling-server.mjs`） | HMAC-SHA256 签名信令转发（`offer`/`answer`/`candidate`/`ice_restart_offer`） |
| `https://sandbox.agentoncloud.com`（可选二期） | 独立无 Cookie 静态域 | 不可信 HTML/SVG 产物隔离预览；首期一律强制下载 |

---

## 二、模块一：云端 Accounts 服务与 Caddy 网关改造

### 2.1 数据库迁移（`accounts/migrations/050_web_browser_sessions.{up,down}.sql`）

- 新增 `web_browser_sessions`（`session_id`, `session_hash`, `csrf_hash`, `account_id`, `device_id`, `key_fingerprint`, `user_agent_label`, `credential_ciphertext` / 内部关联凭证, `created_at`, `last_seen_at`, `expires_at`, `revoked_at`）与 `web_login_challenges`（`challenge_id`, `nonce_hash`, `browser_state_hash`, `created_at`, `expires_at`, `used_at`）。
- 遵循 additive 迁移规范，代码回滚时保留新表不动。

### 2.2 Accounts 端点设计与 Cookie 鉴权桥接

- `POST /v1/owner-auth/web/session/challenge`：创建登录挑战并种 `ragent_web_login_state`（HttpOnly）+ `ragent_web_csrf` Cookie。
- `POST /v1/owner-auth/web/session/google` 与 `POST /v1/owner-auth/web/session/password`：校验账号身份 + 校验浏览器 P-256 SPKI 公钥与签名证明 → 注册/复用浏览器设备（`deviceId: "webdev_..."`，`clientSurface: "browser"`，配额沿用 `phone` 槽位）→ 签发 `ragent_web_session`（`HttpOnly; Secure; SameSite=Lax; Path=/`）与 `ragent_web_csrf`。
- `GET /v1/owner-auth/web/session/me`：返回账号信息、当前浏览器设备信息与 CSRF Token。
- `POST /v1/owner-auth/web/session/logout`：吊销 Web 会话、释放活跃 TURN 租约并清除 Cookie。
- `POST /v1/owner-auth/web/rendezvous`：单次 RTT 原子完成 `createAccountRendezvous` + `authorizeAccountJoinIntent`。
- **Cookie 鉴权桥接**：对既有 `/v1/owner-auth/account/*`、`/v1/owner-auth/rendezvous*`、`/v1/owner-auth/account-intents/*/authorize` 以及 `/v1/owner-auth/account/attachment-relay/*`，在缺少 `Authorization: Bearer rac_...` 时，支持自动解析同源 `ragent_web_session` Cookie（所有非 GET/HEAD 请求强制校验 `Origin` + `X-Ragent-CSRF`）。
- **电脑在线状态投影**：在 Accounts 维护 `instancePresence`（基于 `POST /v1/owner-auth/rendezvous/inbox` 长轮询活跃度），在 `GET /v1/owner-auth/account/devices` 返回 `online`、`reachability` 与 `lastSeenAt`。

---

## 三、模块二：WebCrypto 密钥与签名对齐

- 浏览器生成 P-256 `ECDSA` 非对称密钥对（`extractable: false`），`CryptoKey` 持久化到 IndexedDB `ragent-web-identity`。
- **IEEE P1363 → ASN.1 DER 转换**：WebCrypto `crypto.subtle.sign` 输出 64 字节 IEEE P1363 `(r || s)`，而 `lib/device-auth-protocol.mjs` 使用 Node `crypto.verify('sha256', ...)` 验证 ASN.1 DER 签名。浏览器侧使用纯 JS `ecdsaP1363ToDer()` 转换后 Base64 提交，与现有 Accounts 及桌面端 100% 字节级兼容。

---

## 四、模块三：桌面端 Host 与 Go Sidecar 改造

- `chat/trusted-devices.mjs`：兼容 `platform: "web"` / `deviceKind: "browser"` 元数据展示与吊销。
- `chat/router.mjs`：新增 `GET /api/capabilities`，返回协议版本与能力位列表供云端静态前端协商。
- `lib/p2p-host-agent.mjs` 与 `p2p/cmd/ragent-p2p-host/main.go`：
  - 调优 Pion WebRTC ICE 超时（`disconnected=15s, failed=45s, keepalive=3s`）以适配浏览器后台标签页节流；
  - 新增 `ice_restart_offer` / `ice_restart_answer` 原地重协商，避免切网/回前台重建 PeerConnection 与丢失推送状态；
  - 完整复用现有 3 通道、`AGR2` 二进制 gzip 响应、`AGB3` 二进制分块上传、`dc_push_invalidation_v1` 与 `turn-handoff`。

---

## 五、模块四：浏览器传输内核与前端改造

- `static/web-remote/device-key-store.js`：IndexedDB 不可导出 P-256 密钥库、SPKI PEM/指纹导出、`ecdsaP1363ToDer`。
- `static/web-remote/p2p-transport-v2.js`：3 DataChannel 隔离（`ragent-http` / `ragent-http-bulk` / `ragent-http-bg`）、`AGR2` + `DecompressionStream('gzip')`、`AGB3` 事件驱动背压分块上传、`dc_push_v1` 推送回调、`dc_ping` 保活、`visibilitychange` 探活与 `ice_restart_offer`、`pagehide` `sendBeacon` 释放租约、WebCrypto AES-256-GCM 256 KiB 分块加密对接 `attachment-relay`。
- `static/chat/` 改造：
  - 引入统一 `window.RagentTransport` 抽象，收口 `session-http-helpers.js`、`p2p.js`（移除 `document.cookie` 透传）、`async-questions-ui.js`、`account-policy.js`、`cross-device-panel.js`、`sidebar-ui.js`、`settings-ui.js`、`device-bar.js`、`session-http.js`、`analytics.js`、`target-runtime-client.js`；
  - 解耦 `static/chat/realtime.js` 支持本地 `/ws` 与远程 DataChannel 推送双模式；
  - 图片/附件在远程模式下使用带 LRU 回收的受控 `Blob URL`。
- `static/web-remote/` 云端外壳 + `scripts/build-web-remote.mjs` 独立静态打包脚本（保留 `static/chat/*.js` 源码真值，兼容既有烟雾测试）。

---

## 六、验证与发布门禁

- 密码学交叉测试（WebCrypto P-256 P1363→DER ↔ Node `verifyDeviceAuthSignature`；WebCrypto AES-256-GCM ↔ Node `decryptRelayStream`）。
- Accounts Web Session / CSRF / Origin / Rendezvous / 在线状态与吊销单测。
- Go Sidecar `go test ./...`（含 `ice_restart_offer` 回归）。
- 既有门禁：`node scripts/check-public-boundary.mjs`、`node tests/test-public-boundary.mjs`、`node tests/test-chat-split-frontend-smoke.mjs`、`node tests/test-chat-loader-versioned-assets.mjs`。
- 特性开关 `RAGENT_ACCOUNTS_WEB_REMOTE_ENABLED=1` 控制线上放量，静态包发布至 `/var/www/ragent-web-remote/releases/<commit>` 原子切换。
