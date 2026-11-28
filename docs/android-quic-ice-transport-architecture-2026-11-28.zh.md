# Android 去 WebRTC 化与 Go `ICE + QUIC` 双引擎传输架构与协议规范

- **编写日期**：2026-11-28
- **仓库基线**：`Ragent_product`（主分支 `main`，基于 `p2p/go.mod` `go 1.26.0`、`pion/webrtc/v4 v4.2.17`、`pion/ice/v4 v4.3.0`、`quic-go v0.66.0` 与 `android/` `compileSdk = 37`、`targetSdk = 36`）
- **关联文档**：[docs/architecture.md](architecture.md)、[docs/network-connection-and-ux-optimization-plan-2026-11-27.zh.md](network-connection-and-ux-optimization-plan-2026-11-27.zh.md)
- **覆盖范围**：Android 端传输内核（`android/core/p2p`、`android/core/network`、`android/app`、`p2p/mobile`）、桌面端 Go Sidecar（`p2p/cmd/ragent-p2p-host`）、Node 宿主代理（`lib/p2p-host-agent.mjs`）、信令转发（`p2p/signaling-server.mjs`）以及工具链构建与 16 KB 页对齐门禁。
- **文档定位**：为彻底消除 Android 端 WebRTC 原生包体膨胀、切后台误杀断连与 DataChannel 分片/Base64 开销，同时完整保留浏览器端 WebRTC 远程访问与既有线上 `accounts` / `turn-broker` 契约，制定可执行、可灰度、可回滚的完整架构设计与线缆协议规范。

---

## 一、现状诊断与剥离动机

### 1.1 WebRTC 原生库体积实测（APK v167）

对发布候选包 APK v167（`android-167-f89d59b0` 构建的 `Ragent-0.0.1-android8plus-universal.apk`，整包大小 `79,875,305` 字节，即 `79.88 MB` 十进制 / `76.18 MiB`）内的全部原生共享库（`lib/*.so`）进行实测统计，结果如下：

| 原生库文件（`lib/<abi>/`） | `arm64-v8a`（未压缩 / 压缩） | `armeabi-v7a`（未压缩 / 压缩） | `x86`（未压缩 / 压缩） | `x86_64`（未压缩 / 压缩） | 4 ABI 合计（未压缩 / 压缩） |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `libjingle_peerconnection_so.so` | `11,541,096 B` / `5,440,314 B` | `6,574,072 B` / `3,938,810 B` | `12,337,128 B` / `5,321,282 B` | `12,819,952 B` / `5,415,538 B` | **`43,272,248 B` (`43.27 MB` / `41.27 MiB`)** / **`20,115,944 B` (`20.12 MB` / `19.18 MiB`)** |
| 其余所有 `.so` 合计（`libbarhopper_v3.so` 等 5 个库 × 4 ABI） | `5,000,952 B` / `2,129,836 B` | `3,284,996 B` / `1,807,699 B` | `6,182,888 B` / `2,520,466 B` | `5,979,012 B` / `2,475,867 B` | `20,447,848 B` (`20.45 MB` / `19.50 MiB`) / `8,933,868 B` (`8.93 MB` / `8.52 MiB`) |
| 全部 `lib/*.so` 总计 | `16,542,048 B` / `7,570,150 B` | `9,859,068 B` / `5,746,509 B` | `18,520,016 B` / `7,841,748 B` | `18,798,964 B` / `7,891,405 B` | `63,720,096 B` (`63.72 MB` / `60.77 MiB`) / `29,049,812 B` (`29.05 MB` / `27.70 MiB`) |

**关键结论**：
- Android 客户端仅使用 WebRTC **DataChannel** 传输 HTTP 隧道与控制消息，完全不使用音视频采集、编解码（VP8/VP9/AV1/H264/Opus）、AEC/AGC/NS 音频处理管线及 RTP/RTCP 引擎；
- 但 `io.getstream:stream-webrtc-android:1.3.10`（`android/gradle/libs.versions.toml`）将整套 Chromium `libjingle_peerconnection_so.so` 打包进 APK，仅这一个库在 4 个 ABI 下即占 **`43.27 MB` 未压缩 / `20.12 MB` 压缩**，占全量 `.so` 未压缩体积的 **67.91%**、压缩体积的 **69.25%**，占通用 APK 整包压缩体积的 **25.18%**；
- 此外，`android/app/build.gradle.kts` 当前因兼容历史打包设置启用了 `packaging.jniLibs.useLegacyPackaging = true`，导致安装期在设备本地额外解压上述 `~11.5 MB`（arm64）原生库，进一步放大安装耗时与存储占用。

### 1.2 Android 切后台断连的根因链路与 DataChannel 协议负担

切后台后极短时间断连或回前台黑等重建，并非单一超时引起，而是系统省电约束与客户端/Host 侧多层激进断连门限叠加触发的级联雪崩：

```mermaid
flowchart TB
  BG["App 退后台 -> Android 14+ App Freezer / 国产 ROM 10-30s 冻结进程且无普通聊天态 FGS"] --> FREEZE["协程挂起 / WebRTC 定时器暂停 / Socket STUN 收发停滞"]
  FREEZE --> H_ICE["Host 侧 pion/webrtc 默认 ICE DisconnectedTimeout 5s / FailedTimeout 25s -> 5s 判 Disconnected、25s 判 Failed"]
  FREEZE --> A_WD["Android 侧 IceDisconnectWatchdog graceMs=2.5s -> 触发 DISCONNECTED 后 2.5s 直接 failConnection 拆链"]
  FREEZE --> A_BG["后台 15s 周期探活 CARRIER_HEALTH_INTERVAL_MS=15000ms -> 2.5s + 500ms + 2.0s 连续 2 次失败主动拆链"]
  BG --> FG["切回前台 RagentApplication.onStart -> BoundTargetConnection.verifyForegroundCarrier"]
  FG --> A_FG["FOREGROUND_FAST_PROBE 800ms + 700ms 双探活失败 -> 直接 handleUnexpectedTurnClose / handleUnexpectedP2PClose"]
  H_ICE --> REBUILD["全量拆链 -> 重走 Accounts Rendezvous + 签发 TURN + 唤醒 Sidecar 重建"]
  A_WD --> REBUILD
  A_BG --> REBUILD
  A_FG --> REBUILD
```

逐环节代码定位与实测参数如下：

1. **Android 14+ App Freezer 与无普通聊天态 FGS 约束**：
   - `android/app/build.gradle.kts` 设定 `targetSdk = 36`、`minSdk = 26`。
   - `android/app/src/main/AndroidManifest.xml` 仅声明基础 `android.permission.FOREGROUND_SERVICE`，故意不声明 `FOREGROUND_SERVICE_DATA_SYNC`（参见 `android/app/src/androidTest/java/com/andysagent/ragent/BackgroundDeliveryPlatformBoundaryTest.kt`），且通过 `android/app/src/main/res/values-v34/background_delivery.xml` 将 `background_delivery_legacy_service_enabled` 设为 `false`，API 34+ 禁用旧 `dataSync` 前台服务。
   - 在无合规常驻连接服务的情况下，Android 14+ Cached Apps Freezer 与国产 ROM（MIUI/ColorOS/OriginOS 等）会在切后台约 10–30 秒后冻结应用进程、暂停协程与套接字收发。
2. **Android 侧 `IceDisconnectWatchdog` 2.5 秒硬杀**：
   - `android/core/p2p/src/main/kotlin/com/andysagent/ragent/core/p2p/IceDisconnectWatchdog.kt` 默认 `graceMs: Long = 2_500L`。
   - 当 `WebRTCDataChannelTransport` 的 `PeerConnection.Observer.onIceConnectionChange` 收到 `IceConnectionState.DISCONNECTED`（例如短暂切网或冻结恢复前瞬态丢包）时，Watchdog 仅等待 **2.5 秒**即执行 `failConnection("ICE connection remained disconnected")`，直接关闭 `PeerConnection` 与全部 DataChannel，连系统恢复余地都不留。
3. **Host 侧 Pion WebRTC 默认 5 秒断连 / 25 秒失败超时**：
   - `p2p/cmd/ragent-p2p-host/main.go` 当前调用 `webrtc.NewPeerConnection(config)` 时未配置自定义 `webrtc.SettingEngine.SetICETimeouts(...)`。
   - 经核对 `pion/ice/v4 v4.3.0`（`agent_config.go`），其默认值为：`defaultKeepaliveInterval = 2 * time.Second`、`defaultDisconnectedTimeout = 5 * time.Second`、`defaultFailedTimeout = 25 * time.Second`。一旦手机被系统冻结超过 **5 秒**未能响应 STUN Consent/Keepalive，Host 侧即率先进入 `Disconnected`，并在 **25 秒**后进入 `Failed` 彻底销毁连接与房间内 Peer 状态。
4. **后台 15 秒周期探活连续 2 次失败主动拆链**：
   - `android/core/network/src/main/kotlin/com/andysagent/ragent/core/network/ConnectivitySupervisor.kt` 在 `!isForeground()` 时将 `effectiveIntervalMs` 设为 `BACKGROUND_CARRIER_HEALTH_INTERVAL_MS = 15_000L`。
   - 一旦发生系统挂起/刚解冻瞬间 RTT 抖动，`scheduleCarrierHealthCheckLocked()` 先等待 `CARRIER_HEALTH_TIMEOUT_MS = 2_500L`，失败后 `failures++` 经 `CARRIER_HEALTH_RETRY_DELAY_MS = 500L` 再试 `CARRIER_HEALTH_RETRY_TIMEOUT_MS = 2_000L`，一旦连续 `failures >= 2` 直接调用 `handleUnexpectedTurnClose(session, "health-probe-failed")` 或 `handleUnexpectedP2PClose(session, "health-probe-failed")` 主动拆链。
5. **前台 `800ms + 700ms` 快速探活失败直接全量拆链**：
   - `android/app/src/main/java/com/andysagent/ragent/RagentApplication.kt` 在 `AndroidRuntimeGraph.onStart()` 中调用 `controller?.verifyForegroundCarrier(...)`；
   - `android/app/src/main/java/com/andysagent/ragent/BoundTargetConnection.kt` 为 `ConnectivitySupervisor` 注入 `foregroundProbeTimeoutMs = FOREGROUND_FAST_PROBE_TIMEOUT_MS`（`800L`）与 `foregroundProbeRetryTimeoutMs = FOREGROUND_FAST_PROBE_RETRY_TIMEOUT_MS`（`700L`）。
   - 切回前台时，只要 `session.lastInboundFrameElapsedMs >= 1_500L`（`FOREGROUND_RECENT_INBOUND_SKIP_MS`），就依次发起 `800ms` 与 `700ms` 两次 `dc_ping`；如果此时 NAT 映射已过期或对端待恢复，**既不先尝试 `restartIce(2500)`**，直接触发 `handleUnexpectedTurnClose(session, "foreground-probe-failed")` 全量拆链并重走完整 Rendezvous + TURN 签发链路。
6. **现行 DataChannel / SCTP 协议栈的附加结构性负担**：
   - **双重 Base64 与 JSON 封包**：除已实现的 `AGR2`/`AGB3` 二进制扩展外，普通请求/响应体仍采用 `P2PHttpRequest.bodyBase64` / `http_response` JSON 承载；旧路径 `http_response_stream_v1` 甚至将含 `bodyBase64` 的 JSON 再次 Base64 切片，产生 ~77% 膨胀。
   - **Store-and-Forward 内存全缓冲**：`p2p/cmd/ragent-p2p-host/main.go` 中 `proxyRequestBody()` 必须通过 `io.LimitReader(response.Body, maxResponseBodyBytes+1)`（`8 << 20` 即 8 MiB）执行 `io.ReadAll`，等本地响应彻底读完后再经 `response_stream.go` 切为 24 KiB `AGR2` 分块发送。
   - **三通道复杂隔离与轮询背压**：`P2PDataChannelTransport.kt` 为规避单条有序 SCTP DataChannel 队头阻塞，被迫维护 `ragent-http`、`ragent-http-bulk`、`ragent-http-bg` 三条通道、`PrimaryLaneGate`、`BulkChannelRetryGate` 及 `10ms` 轮询/缓冲水位机制。

### 1.3 保留浏览器 WebRTC 与 Android 彻底去 WebRTC 的可行性边界

#### 为什么必须保留浏览器端 WebRTC 远程访问

- **浏览器平台沙箱限制**：Web 浏览器（`static/p2p/ragent-p2p-client.js` 中的 `RagentP2PClient`）无法创建原始 UDP/TCP 套接字，无法运行裸 `pion/ice` 与原生 QUIC（RFC 9000），也无法通过浏览器的 WebTransport 穿透对称 NAT（WebTransport 仅能 C/S 直连有公网 IP + TLS 证书的服务端）。因此浏览器远程访问桌面 Ragent **只能**依赖浏览器原生 `RTCPeerConnection` + `RTCDataChannel` 经过 `offer`/`answer`/`candidate` 与 TURN 中继建连。
- **浏览器细粒度授权与隐私边界**：浏览器会话依赖 `lib/browser-connection-grant.mjs` 签发的 `bca1` Ed25519 Connection Grant 与 P-256 `ES256` 临时私钥 PoP 质询（`client_auth_init_v1` → `server_challenge` → `client_auth_v1` → `auth_ok`），在 `p2p/cmd/ragent-p2p-host/main.go` 内由 `browserAuthConfig` / `browserAuthSession` 强制校验、`relayOnlyPolicy` 锁定 `ICETransportPolicyRelay`（绝不暴露主机局域网/公网 IP）、并由 `lib/connectivity-policy-engine.mjs` 将权限收窄至授权范围（如 `remote.read.health`）。
- **主机间协同同步依赖**：`p2p/cmd/ragent-p2p-host/provider_sync_peer.go`（`RAGENT_P2P_PROVIDER_SYNC=1`，由 `lib/provider-runtime/peer-transport.mjs` 调起）当前同样复用 `pion/webrtc/v4` 建立 `ragent-provider-sync-v1` DataChannel，暂保持不动。

#### Android 彻底去 WebRTC 的干净边界

经过代码级依赖扫描，Android 工程内 WebRTC 的边界极其收敛：
- **生产代码模块隔离**：整个 Android 仓库中，**仅有 `android/core/p2p/build.gradle.kts` 在 `implementation` 引入了 `libs.stream.webrtc.android`**；`android/core/p2p` 对外暴露的边界是纯粹的传输抽象接口 `P2PSession` 与 `P2PSessionFactory`（`android/core/p2p/src/main/kotlin/com/andysagent/ragent/core/p2p/P2PDataChannelTransport.kt`）。
- **上层调用方零 WebRTC 耦合**：
  - `android/core/network`（`ConnectivitySupervisor`、`OkHttpRagentTransport`、`TurnLeaseSession`、`TurnSessionSlot`、`ConnectionBootstrap.kt`）仅持有 `P2PSession` 与 `P2PSessionFactory`；
  - `android/core/auth`（`TemporaryCarrierConnector`）仅持有 `P2PSession` 与 `P2PSessionFactory`；
  - `android/app` 仅在三处工厂装配点实例化 `WebRTCDataChannelTransport`：`BoundTargetConnection.kt`、`TemporaryAccessRuntime.kt`、`TemporaryControlRuntime.kt`。
- **测试代码影响范围清晰**：
  - `android/core/p2p/src/webrtc-stubs/kotlin/org/webrtc/WebRTCStubs.kt` 仅服务于 JVM 单测；
  - `android/app/build.gradle.kts` 仅在 `androidTestImplementation(libs.stream.webrtc.android)` 引入，直接依赖 `org.webrtc.*` 的仪器测试仅 4 个文件：`RagentWebRtcRuntimeSmokeTest.kt`、`CarrierNetworkStatsLiveTest.kt`、`BulkChannelLiveAcceptanceTest.kt`、`CarrierRemoteErrorDispatchTest.kt`（以及 `core/p2p/src/test` 中的 `WebRtcOfferTest.kt`、`P2PDataChannelTransportTest.kt`）。
- **结论**：只需在 `android/core/p2p` 实现基于 `gomobile` 导出内核的 `QuicIceSessionTransport : P2PSession`，通过灰度开关完成三处装配点切换并迁移上述测试，即可在最终阶段安全移除 `stream-webrtc-android` 依赖与 `libjingle_peerconnection_so.so`。

---

## 二、双引擎目标架构（单 Sidecar 双引擎 + Android Go `ICE + QUIC` 内核）

### 2.1 总体架构图

```mermaid
flowchart LR
  subgraph BrowserSide["Browser Client"]
    JS["static/p2p/ragent-p2p-client.js\nRTCPeerConnection + RTCDataChannel\nbrowserAuth ES256 PoP"]
  end

  subgraph AndroidSide["Android App (Zero WebRTC)"]
    APP["BoundTargetConnection / Temporary*Runtime\nConnectivitySupervisor + OkHttpRagentTransport"]
    OKHTTP["SharedOkHttpClient\nHTTP/2 + ConnectionPool + 50MB Cache"]
    QTRANS["QuicIceSessionTransport : P2PSession\nP2PSignalingClient (HMAC-SHA256)"]
    BRIDGE["Go Loopback HTTP Bridge 127.0.0.1:0\nX-Ragent-Bridge-Token 256-bit"]
    GOMOB["p2p/mobile (gomobile libgojni.so)\npion/ice/v4 + icePacketConn + quic-go\nEd25519 mTLS Pinning"]
    APP --> OKHTTP
    APP --> QTRANS
    OKHTTP -- "HTTP over 127.0.0.1:0" --> BRIDGE
    QTRANS <-- "Session / SessionListener (JNI)" --> GOMOB
    BRIDGE --> GOMOB
  end

  subgraph Infra["Existing Cloud Infrastructure (100% Unchanged)"]
    ACCTS["Accounts + turn-broker\nConnectionBootstrapContractDto v2"]
    SIG["ragent-signaling (/signal)\nHMAC-SHA256 Room Relay"]
    TURN["Cloudflare Realtime TURN\nudp / tcp / tls"]
  end

  subgraph HostSide["Desktop / Linux / macOS / PRoot Host"]
    AGENT["lib/p2p-host-agent.mjs\nSignal Router + browserAuth Guard\nLoopback Gateway Policy Proxy"]
    subgraph Sidecar["p2p/cmd/ragent-p2p-host (Single Binary Dual-Engine)"]
      ENG_RTC["Engine A: pion/webrtc/v4\nSCTP DataChannel + AGR2/AGB3"]
      ENG_QUIC["Engine B: pion/ice/v4 + quic-go\n0x01 HTTP / 0x02 Ping / 0x03 Push"]
    end
    CHAT["chat-server (127.0.0.1:7690)"]
    AGENT -- "stdin/stdout JSON" --> ENG_RTC
    AGENT -- "stdin/stdout JSON" --> ENG_QUIC
    ENG_RTC -- "HTTP Proxy" --> AGENT
    ENG_QUIC -- "HTTP Streaming Client" --> AGENT
    AGENT --> CHAT
  end

  JS <-- "type: offer / answer / candidate" --> SIG
  QTRANS <-- "type: quic_offer / quic_answer / quic_candidate / quic_restart_*" --> SIG
  SIG <-- "HMAC-SHA256 Envelope" --> AGENT
  JS -. "DTLS/SCTP via TURN Relay" .-> TURN
  GOMOB -. "ICE + QUIC via Host/SRFLX or TURN" .-> TURN
  TURN -. "UDP/TCP Relayed Packets" .-> ENG_RTC
  TURN -. "UDP/TCP Relayed Packets" .-> ENG_QUIC
  ACCTS -. "Signed Contract v2 + Quotas" .-> APP
  ACCTS -. "Signed Contract v2 + Quotas" .-> AGENT
```

### 2.2 100% 复用现有基础设施策略

| 现有组件与契约 | 复用方式 | 变更情况 |
| :--- | :--- | :--- |
| **`ConnectionBootstrapContractDto`（v2）** | 保持 `contractVersion = 2`、`connectionMode = "turn-first"`、`candidates` 中 `kind = "webrtc"`（提供 `endpoint = signalingUrl`、`metadata.roomId`）与 `kind = "turn"`（提供 `iceServers`、`connectionId`）、`turnAuthorization`、`initialCarrier`、`allowDirectIce` 与 Ed25519 `signature`（域分隔 `ragent-connection-bootstrap-v2`）原封不动。 | **零字段变更** |
| **`accounts/` 与 `infrastructure/turn-broker/`** | 完全复用 Rendezvous 协商、TURN 租约配额（`turn-account-quota-v1`）、Cloudflare Realtime TURN 短期凭证签发、`/api/device-auth/turn/handoff/{request,plan,commit}` 平滑续租与 `/api/device-auth/turn/release` 租约释放。 | **零线上服务改动** |
| **`ragent-signaling`（`p2p/signaling-server.mjs`）** | 仅校验 `validRoom`（40 位 hex）、`validRole`（`host`/`mobile`/`browser`）和 `browser` 角色的 `authorizeJoin`；对 `{ type: "signal", roomId, envelope }` 内部 `envelope.payload` 完全透传，天然支持新 `quic_*` 信令类型。 | **零代码改动** |
| **`lib/p2p-signal-protocol.mjs` 与 `P2PProtocol`** | 沿用 `{ v: 1, roomId, seq, timestamp, payload, mac }` 的 HMAC-SHA256 签名与双 canonical（Android `slashEscape: true` / Node `slashEscape: false`）验签机制。 | **仅新增 payload 构造器** |

#### 为什么复用现有 `turn-broker` / `bootstrap` 契约而不重写线上账号服务

1. **协议语义同源**：`ConnectionBootstrapContractDto` 中的 `kind: "webrtc"` 候选在传输上只是一组**信令房间坐标**（`signalingEndpoint` + `roomId`），而 `turn.iceServers` 承载的是 RFC 5389/5766/8445 标准 STUN/TURN URL 与短期账密。`pion/ice/v4` 消费这组参数的方式与 `pion/webrtc/v4` 完全一致，无需发明新的 `kind: "quic"` 契约字段。
2. **线上控制面强一致性**：线上 `accounts`（PostgreSQL 配额状态机与并发事务锁）与独立的 `infrastructure/turn-broker`（唯一持有 Cloudflare TURN API Token 的节点）已经过跨实例授权、Ed25519 合约验签与 `handoff/commit` 幂等回执验证；任何对契约结构的破坏性修改都会导致旧版 App、桌面端与线上账号服务之间出现版本耦合故障。
3. **无停机灰度与零成本回滚**：保持 `accounts` 与 `turn-broker` 零修改，使得**旧版 Android（发 `offer`）、新版 Android（发 `quic_offer`）与 Web 浏览器（发 `offer` + `browserAuth`）**可以共享同一套线上账户体系与桌面 Sidecar 二进制，回滚仅需切换客户端 `P2PSessionFactory` 开关即可在秒级生效。

### 2.3 Go `pion/ice/v4` + `quic-go` 内核桥接设计（`icePacketConn`）

在 Go 侧，`pion/ice/v4` 的 `agent.Dial(...)` / `agent.Accept(...)` 返回的是实现 `net.Conn`（面向已选定候选对收发数据报）的 `*ice.Conn`，而 `quic-go v0.66.0` 的 `quic.Transport{Conn: net.PacketConn}` 要求底层承载实现 `net.PacketConn` 接口（`ReadFrom`、`WriteTo`、`LocalAddr`、`SetDeadline` 等）。为此在 `p2p/internal/quicice`（桌面端与 `p2p/mobile` 共享内部包）实现轻量适配器 `icePacketConn`：

- **统一对端虚拟地址**：`icePacketConn` 暴露固定不可变伪地址 `icePeerAddr{}`（实现 `net.Addr`，`Network() == "ice"`, `String() == "ice-peer"`），向 `quic-go` 提供恒定的四元组抽象。
- **`ReadFrom(p []byte)`**：直接调用 `iceConn.Read(p)` 并返回 `(n, icePeerAddr{}, err)`。因 `ice.Conn` 内部已完成 STUN/TURN 解封装（Strip ChannelData / Data Indication 并将非 STUN 数据包写入 `agent.buf`），`quic-go` 收到的就是纯净的 QUIC UDP 载荷。
- **`WriteTo(p []byte, _ net.Addr)`**：忽略地址变动，直接调用 `iceConn.Write(p)` 经当前 `agent.getSelectedPair()` 写出。
- **`quic-go` 适配细节（基于 `quic-go v0.66.0/internal/udp/conn.go`）**：`udp.Wrap(t.Conn)` 检测到 `icePacketConn` 非 `OOBCapablePacketConn` 时自动降级为 `&basicConn{PacketConn: pc, supportsDF: false}`，不依赖 Linux `recvmmsg`/GSO/DF OOB 接口，可跨 Android/Windows/Linux/macOS 统一运行。
- **与 `ice.Agent.Restart` 的天然兼容性**：经核对 `pion/ice/v4@v4.3.0/transport.go` 与 `agent.go:1931`，`*ice.Conn` 在 `Write` 时动态读取 `agent.getSelectedPair()`、在 `Read` 时持续从 `agent.buf` 读取，因此在执行 `agent.Restart(ufrag, pwd)` + `SetRemoteCredentials` + `GatherCandidates` 完成切网迁移后，**`*ice.Conn` 与上层 `quic.Transport` / `quic.Conn` 保持同一连接句柄不断开**，正在飞行的 HTTP 请求流可由 QUIC 丢包重传自动接续完成。

---

## 三、信令线缆协议规范（HMAC-SHA256 兼容）

### 3.1 信令外层信封与防重放约束

所有新建 QUIC+ICE 信令消息均沿用既有的 WebSocket 房间信封格式（`p2p/signaling-server.mjs` + `lib/p2p-signal-protocol.mjs` + `P2PProtocol.kt`）：

```json
{
  "type": "signal",
  "roomId": "<40-char lowercase hex>",
  "envelope": {
    "v": 1,
    "roomId": "<40-char lowercase hex>",
    "seq": 1,
    "timestamp": 1764300000000,
    "payload": { "...": "..." },
    "mac": "<base64url HMAC-SHA256>"
  }
}
```

- **Canonical 签名计算**：密钥为房间共享 `secret`，签名输入严格保持键序 `{"v":1,"roomId":...,"seq":...,"timestamp":...,"payload":...}`；Android 端兼容 `org.json` 正斜杠转义（`/` → `\/`），Host 端 `verifyP2PSignal` 同时校验普通 JSON 与斜杠转义双形态。
- **时效与单调防重放**：`maxSkewMs = 600_000`（±10 分钟）；`envSeq > incomingSeq` 单调递增；当信令服务器下发新的发送方 `joinId` 时，接收方重置 `incomingSeq = 0` 以支持客户端重连后从低序号重发 `quic_offer`。
- **禁止日志泄露凭据**：`lib/p2p-host-agent.mjs` 严禁将 `ufrag`、`pwd`、candidate IP/port 写入日志。

### 3.2 新增 5 类信令载荷（Payload）规范

#### 1. `quic_offer`（Mobile → Host）

Android 端创建 `ice.Agent`（生成本地 `ufrag`/`pwd`）与内存临时 Ed25519 自签证书后，在 `joined` 就绪时发送：

```json
{
  "type": "quic_offer",
  "ufrag": "ragent7f2a",
  "pwd": "k8mP2xQ9vN4sL1wZ6cR3tB7y",
  "certSha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "alpn": "ragent-quic-v1",
  "handoffId": "0123456789abcdef0123456789abcdef"
}
```

| 字段 | 类型 | 必填 | 约束与说明 |
| :--- | :--- | :--- | :--- |
| `type` | `string` | 是 | 固定 `"quic_offer"`。 |
| `ufrag` | `string` | 是 | ICE 用户名片段，至少 24 bit 熵（建议 ≥ 4 字符 ASCII 安全集，由 `ice.Agent.GetLocalUserCredentials()` 生成）。 |
| `pwd` | `string` | 是 | ICE 密码，至少 128 bit 熵（建议 ≥ 22 字符）。 |
| `certSha256` | `string` | 是 | 客户端本次会话临时 Ed25519 X.509 证书裸 DER（`cert.Raw`）的 SHA-256，必须严格匹配 `^[a-f0-9]{64}$`。 |
| `alpn` | `string` | 是 | 固定 `"ragent-quic-v1"`，非此值直接拒绝建连。 |
| `handoffId` | `string` | 否 | 仅平滑轮换（Carrier Handoff）时携带，须匹配 `^[a-f0-9]{32}$`；Host 侧按既有 `handoffId` 代际校验门禁。 |

#### 2. `quic_answer`（Host → Mobile）

Host 端收到合法 `quic_offer` 并初始化引擎 B 后，生成 Host 端本次会话临时 `ufrag`/`pwd` 与临时 Ed25519 证书指纹回传：

```json
{
  "type": "quic_answer",
  "ufrag": "h9xQ3mK2",
  "pwd": "p5vW8nJ1rT4zL7bC2dF6gH9k",
  "certSha256": "4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a",
  "alpn": "ragent-quic-v1"
}
```

| 字段 | 类型 | 必填 | 约束与说明 |
| :--- | :--- | :--- | :--- |
| `type` | `string` | 是 | 固定 `"quic_answer"`。 |
| `ufrag` | `string` | 是 | Host 本次会话 ICE `ufrag`。 |
| `pwd` | `string` | 是 | Host 本次会话 ICE `pwd`。 |
| `certSha256` | `string` | 是 | Host 本次会话临时 Ed25519 X.509 证书裸 DER 的 SHA-256（`^[a-f0-9]{64}$`）。 |
| `alpn` | `string` | 是 | 固定 `"ragent-quic-v1"`。 |

#### 3. `quic_candidate`（双向 Trickle ICE）

```json
{
  "type": "quic_candidate",
  "candidate": "candidate:123456789 1 udp 2122260223 192.168.1.20 51820 typ host generation 0"
}
```

| 字段 | 类型 | 必填 | 约束与说明 |
| :--- | :--- | :--- | :--- |
| `type` | `string` | 是 | 固定 `"quic_candidate"`。 |
| `candidate` | `string` | 是 | 标准 RFC 5245/8445 ICE candidate 字符串（非空）。约定统一以 `"candidate:"` 为前缀序列化（由 `ice.Candidate.Marshal()` 加前缀拼装），以兼容 `lib/p2p-host-agent.mjs` 日志脱敏正则及 `ice.UnmarshalCandidate()`（自动 `TrimPrefix("candidate:")`）。注：不使用 SDP `sdpMid`/`sdpMLineIndex` 字段。 |

#### 4. `quic_restart_offer`（Mobile → Host）

默认网络切换（Wi-Fi ↔ 5G）或前台恢复探活触发原位 ICE Restart 时发送，**复用当前已认证会话与 QUIC 连接，不轮换 TLS 证书**：

```json
{
  "type": "quic_restart_offer",
  "ufrag": "ragent_r2a9",
  "pwd": "z3N8qL5wX2vB7mK1pD4cF6yT",
  "handoffId": "0123456789abcdef0123456789abcdef"
}
```

| 字段 | 类型 | 必填 | 约束与说明 |
| :--- | :--- | :--- | :--- |
| `type` | `string` | 是 | 固定 `"quic_restart_offer"`。 |
| `ufrag` | `string` | 是 | 客户端 `ice.Agent.Restart` 后生成的新 `ufrag`（必须不同于当前旧 `ufrag`）。 |
| `pwd` | `string` | 是 | 客户端 `ice.Agent.Restart` 后生成的新 `pwd`。 |
| `handoffId` | `string` | 否 | 校验规则同 `quic_offer`；若处于旧代际则被 Host 丢弃。 |

#### 5. `quic_restart_answer`（Host → Mobile）

Host 在现有 `quicHostSession` 上调用 `agent.Restart("", "")` + `agent.SetRemoteCredentials(offer.Ufrag, offer.Pwd)` + `agent.GatherCandidates()` 后回传：

```json
{
  "type": "quic_restart_answer",
  "ufrag": "h_r8k2M4",
  "pwd": "a7S2dF9gH4jK1lP6qW3eR8tY"
}
```

| 字段 | 类型 | 必填 | 约束与说明 |
| :--- | :--- | :--- | :--- |
| `type` | `string` | 是 | 固定 `"quic_restart_answer"`。 |
| `ufrag` | `string` | 是 | Host 重启 ICE 后的新 `ufrag`。 |
| `pwd` | `string` | 是 | Host 重启 ICE 后的新 `pwd`。 |

### 3.3 建连与原位重启信令时序图

```mermaid
sequenceDiagram
  autonumber
  participant M as "Android (p2p/mobile)"
  participant S as "ragent-signaling (/signal)"
  participant N as "Node (p2p-host-agent.mjs)"
  participant G as "Go Sidecar (Engine B: ICE+QUIC)"

  M->>S: "join (role=mobile)"
  S-->>M: "joined"
  M->>M: "Gen Ed25519 Ephemeral Cert + ICE Agent"
  M->>S: "signal(quic_offer: ufrag, pwd, certSha256, alpn)"
  S->>N: "signal(quic_offer)"
  N->>N: "Verify HMAC-SHA256 & browserAuth==null"
  alt "onDemand child not spawned"
    N->>G: "spawn ragent-p2p-host + write buffered quic_offer"
  else "child alive"
    N->>G: "stdin: quic_offer"
  end
  G->>G: "Gen Ed25519 Ephemeral Cert + New ICE Agent"
  G-->>N: "stdout: quic_answer"
  N->>S: "signal(quic_answer)"
  S-->>M: "signal(quic_answer)"
  par "Trickle ICE Candidates"
    M->>S: "signal(quic_candidate)"
    S->>N: "signal(quic_candidate)"
    N->>G: "stdin: quic_candidate"
  and
    G-->>N: "stdout: quic_candidate"
    N->>S: "signal(quic_candidate)"
    S-->>M: "signal(quic_candidate)"
  end
  M-->>G: "ICE Selected Pair + QUIC TLS 1.3 mTLS (ALPN ragent-quic-v1)"
  G-->>N: "stdout: datachannel_open (label=ragent-quic, activeChannels=1)"
  M->>G: "0x01 HTTP /api/auth/me"
  G->>N: "Loopback HTTP Proxy -> chat-server"
  Note over M,G: "Wi-Fi <-> 5G Change or Foreground Probe Trigger ICE Restart"
  M->>M: "ice.Agent.Restart() + GatherCandidates()"
  M->>S: "signal(quic_restart_offer: new ufrag, new pwd)"
  S->>N: "signal(quic_restart_offer)"
  N->>G: "stdin: quic_restart_offer (Keep pushEligible & QUIC Conn)"
  G->>G: "ice.Agent.Restart() + SetRemoteCredentials() + GatherCandidates()"
  G-->>N: "stdout: quic_restart_answer"
  N->>S: "signal(quic_restart_answer)"
  S-->>M: "signal(quic_restart_answer)"
  M-->>G: "ICE Re-converged on New Pair, QUIC Conn Migrated Seamlessly"
```

### 3.4 `lib/p2p-host-agent.mjs` 与 `main.go` 分流逻辑及 `browserAuth` 安全隔离

#### 1. `lib/p2p-host-agent.mjs` 改造契约

- **类型识别扩展**：
  - 将当前第 734–735 行的 offer 判定扩展为：
    - `isOffer = p?.type === 'offer' || p?.type === 'quic_offer'`
    - `isIceRestartOffer = p?.type === 'ice_restart_offer' || p?.type === 'quic_restart_offer'`
  - 当 `isOffer` 命中且通过 `browserAuth` 与 `handoffId` 校验时，照常调用 `clearInvalidationPush()` 并清零 `openDataChannelCount`；当 `isIceRestartOffer` 命中时，保留 `invalidationAuthenticated` 与通道计数，仅刷新 `armIdleTimer(activeInstance)`。
  - 在 `onDemand` 模式下（第 754–770 行），`p?.type === 'quic_offer'` 与 `p?.type === 'offer'` 享受完全同等的 `pendingSignals` 清空重建与懒启动 `ensureChildSpawned()` 待遇，`quic_candidate` 与 `quic_restart_offer` 在 `childSpawnPromise || pendingSignals.length > 0` 期间正常入队缓冲（上限 `MAX_PENDING_ON_DEMAND_SIGNALS = 128`）。
- **严格 `browserAuth` 安全隔离（Node 层第一道防线）**：
  - 只要 `Boolean(browserAuth)` 为真（无论 `browserAuth` 对象来自 `chat/web-connectivity-acceptance.mjs` 还是正式浏览器远程访问会话），**任何 `quic_offer`、`quic_restart_offer`、`quic_candidate` 均属非法越权信令**！
  - Node 层在 HMAC 验签之后、`handoffId` 检查之前直接拒绝并丢弃：触发安全日志 `[host-agent] signal rejected reason=quic_forbidden_under_browser_auth`（不缓冲、不触发 `ensureChildSpawned()`、不写入 Go Sidecar `stdin`）。
  - 原因：浏览器远程连接必须受 `client_auth_v1`（`bca1` grant + ES256 PoP）与 `relayOnly` 双重约束，且策略引擎 `createConnectivityPolicyEngine` 仅在通过 `browserPrincipal` 鉴权后才授予受限范围（如 `remote.read.health`），绝不允许任何攻击者持房间 `secret` 或劫持流程尝试改发 `quic_offer` 绕过浏览器身份状态机。
- **Stdout 日志脱敏复用**：
  - 在第 562 行的 `stdout` 转发分支中，同时对 `signalType === 'candidate' || signalType === 'quic_candidate'` 应用正则表达式脱敏提取 `candidate_type` 和 `transport`，对 `quic_offer` / `quic_answer` / `quic_restart_*` 仅记录 `type`，不记录 `ufrag` / `pwd`。
  - 第 706–728 行的 7 重 debug HMAC 诊断仅保留于 `!verified` 分支（并建议后续按环境变量或采样节流，避免错误泛洪日志）。

#### 2. `p2p/cmd/ragent-p2p-host/main.go` 双引擎分流与生命周期互斥（Go 层第二道防线）

- **双层防御**：Go 侧 `main.go` 同样校验 `if browserAuth != nil` 时，对收到的 `quic_offer`、`quic_restart_offer`、`quic_candidate` 直接记录 `stderr` 告警并 `continue` 忽略，确保即便单独调用二进制进程也无法绕过 `browserAuth` 隔离。
- **单房间独占状态机（`peerGeneration` 互斥）**：
  - 主循环同时管理两个可替换引擎槽位：`webrtcPeer *webrtc.PeerConnection` 与 `quicSession *quicHostSession`，两者共享同一 `peerGeneration atomic.Uint64`：
    - 收到 `offer`：递增 `peerGeneration`，关闭旧 `webrtcPeer` 与旧 `quicSession`，构建 Engine A（WebRTC）。
    - 收到 `quic_offer`（且 `browserAuth == nil`）：递增 `peerGeneration`，关闭旧 `webrtcPeer` 与旧 `quicSession`，构建 Engine B（`quicHostSession`，使用 `iceServers` 与 `relayOnly` 策略）。
    - 收到 `ice_restart_offer`：仅当 `webrtcPeer != nil` 且活跃时响应，否则忽略；收到 `quic_restart_offer`：仅当 `quicSession != nil` 且未关闭时执行 `quicSession.restartICE(...)`，否则忽略。
    - 收到 `candidate` 路由至 `webrtcPeer`，收到 `quic_candidate` 路由至 `quicSession`。
- **与 `p2p-host-agent.mjs` 空闲计时的状态事件联动**：
  - 当 Engine B 完成 QUIC TLS 1.3 握手并进入接收流状态时，向 `stdout` 输出 `{"type":"datachannel_open","label":"ragent-quic","activeChannels":1}` 与 `{"type":"state","state":"connected"}`；
  - 当 Engine B 关闭或 ICE `Failed`/`Closed` 时，输出 `{"type":"datachannel_close","label":"ragent-quic","activeChannels":0}` 与 `{"type":"state","state":"closed"}`；
  - 由此 100% 复用 `p2p-host-agent.mjs` 既有的 `idleTimer`（`DEFAULT_ON_DEMAND_IDLE_TIMEOUT_MS = 180_000`）、`onDataChannelIdle` 退场钩子以及 `lib/p2p-host-registry.mjs` 的 `retireHost` 逻辑，Node 控制面无需理解 QUIC 状态。
- **Push Invalidation 激活打通**：
  - 当 `push_invalidation`（`main.go:1142`）到来时，若 `browserAuth == nil`，除检查既有 WebRTC `pushState` 外，若当前活跃引擎为 `quicSession`（且已建立 `0x03` 推送流），直接通过 `quicSession.sendPushInvalidation(message.Payload)` 下发，无需等待额外 `client_ready` 文本协商（或由客户端打开连接后默认启用 `0x03` 接收协程）。

---

## 四、加密安全、MTU 与 3 类 QUIC 流帧格式

### 4.1 临时 Ed25519 自签证书 + 信令指纹钉扎（mTLS）

为在跳过传统 CA 链的同时达到与 WebRTC DTLS-SRTP 完全等价的端到端安全保证，双端执行严格的**双向证书指纹钉扎 mTLS**：

1. **会话级临时密钥与证书生成**：
   - 每次会话启动（Mobile 在构造 `quic_offer` 前，Host 在收到 `quic_offer` 后），各自在内存中调用 `crypto/ed25519.GenerateKey(rand.Reader)` 与 `crypto/x509.CreateCertificate(...)` 生成一次性自签 X.509 v3 证书（不落盘、不复用跨会话私钥）。
   - 证书参数：`SerialNumber` 128-bit 随机正整数、`NotBefore = now - 5m`、`NotAfter = now + 24h`、`KeyUsage = x509.KeyUsageDigitalSignature`、`ExtKeyUsage = [ExtKeyUsageServerAuth, ExtKeyUsageClientAuth]`、`DNSNames = ["ragent.p2p.local"]`、`BasicConstraintsValid = true`。
   - 计算裸 DER 指纹：`digest := sha256.Sum256(cert.Raw)`，编码为 64 位小写十六进制字符串 `certSha256`。
2. **TLS 1.3 配置与双向钉扎验证**：
   - **Host 端（QUIC Server）**：
     - `MinVersion: tls.VersionTLS13`
     - `Certificates: []tls.Certificate{hostCert}`
     - `NextProtos: []string{"ragent-quic-v1"}`
     - `ClientAuth: tls.RequireAnyClientCert`
     - `VerifyPeerCertificate`: 校验 `len(rawCerts) == 1` 且 `parsedCert, err := x509.ParseCertificate(rawCerts[0])` 有效（有效期与签名自洽）且 `subtle.ConstantTimeCompare(sha256(rawCerts[0]), expectedClientCertSha256Bytes) == 1`。
   - **Android 端（QUIC Client）**：
     - `MinVersion: tls.VersionTLS13`
     - `Certificates: []tls.Certificate{clientCert}`
     - `NextProtos: []string{"ragent-quic-v1"}`
     - `ServerName: "ragent.p2p.local"`
     - `InsecureSkipVerify: true`（跳过系统 CA 校验，改由 `VerifyPeerCertificate` 执行强钉扎）
     - `VerifyPeerCertificate`: 同上校验 `len(rawCerts) == 1` 且 `subtle.ConstantTimeCompare(sha256(rawCerts[0]), expectedHostCertSha256Bytes) == 1`。
   - **握手后 ALPN 断言**：`Dial` / `Accept` 返回后检查 `conn.ConnectionState().TLS.NegotiatedProtocol == "ragent-quic-v1"`，不符则立即 `CloseWithError`。
3. **抗 MITM 安全等价性**：
   - 信令通道持有房间预共享密钥 `secret`，所有 `quic_offer`/`quic_answer` 均由 HMAC-SHA256 认证并防重放，任何第三方（包括信令服务器本身与 Cloudflare TURN 中继节点）无法篡改信令中携带的 `certSha256`。
   - 即使攻击者在路径中劫持 TURN 流量并伪造 TLS 握手，因无法拥有匹配 `certSha256` 公钥对应的 Ed25519 私钥完成 `CertificateVerify` 签名，TLS 1.3 握手必被 `VerifyPeerCertificate` 与 TLS 密码学验证双双拒止。安全性等价于 WebRTC SDP `a=fingerprint:sha-256` 的 DTLS 双向验证。

### 4.2 MTU 防护与 PMTUD 黑洞规避

经实际网络链路特征与 `quic-go v0.66.0` 源码核查：
- **底层开销叠加**：移动蜂窝网（LTE/5G GTP-U 封装）与部分 PPPoE/VPN 链路真实 Path MTU 常在 `1280–1420` 字节之间；再叠加 `pion/ice` 与 Cloudflare TURN 封装（ChannelData 4 字节或 Send/Data Indication 36+ 字节，外层再经 UDP/TLS 转发），可用的内层 QUIC UDP 负载预算被进一步压缩。
- **`quic-go` 默认探测风险**：`quic-go v0.66.0/interface.go` 默认 `InitialPacketSize == 0` 时首包尝试 `1280` 字节，随后 DPLPMTUD（RFC 8899）会主动探测更大包（如 `1350`–`1452` 字节）。在基于 `icePacketConn`（`basicConn` 无内核 `IP_MTU_DISCOVER` DF 标志及 ICMP PTB 反馈）的 TURN 隧道上，大探测包极易触发**静默丢包黑洞**或 UDP 分片重传风暴。
- **强制 `quic.Config` MTU 安全配置**：
  ```go
  &quic.Config{
      InitialPacketSize:       1200, // RFC 9000 MinInitialPacketSize，严禁放大
      DisablePathMTUDiscovery: true, // 禁止 DPLPMTUD 探测大包导致 TURN/蜂窝黑洞
      MaxIdleTimeout:          3 * time.Minute,
      KeepAlivePeriod:         0,    // 关闭 QUIC PING，由 pion/ice 10s Keepalive 统一承担
      MaxIncomingStreams:      256,
      MaxIncomingUniStreams:   16,
  }
  ```
- 同时在进程初始化阶段（`p2p/mobile` 与 `ragent-p2p-host`）设置或抑制非 `*net.UDPConn` 引起的 `quic-go` UDP buffer 告警（如校验 `udp.Wrap` 逻辑），保持日志洁净。

### 4.3 3 类 QUIC 流协议精确帧格式

利用 QUIC 原生并发独立双向/单向流（无跨流 HOL 队头阻塞、自带流级/连接级信用窗口流控），**彻底淘汰** WebRTC 时代的所有应用层分片与转码负担：
- 淘汰 Base64 body 编码/解码（请求与响应全流程节省 33%–77% 带宽与大量 CPU/GC）；
- 淘汰 `http_request_stream_v1`、`http_request_stream_v2_init/chunk/end/abort`、`AGB3`；
- 淘汰 `http_response_stream_v1`、`http_response_binary_v2_head`、`AGR2`（24 KiB 分块）及 `io.ReadAll` 8 MiB 全缓冲；
- 淘汰 `ragent-http` / `ragent-http-bulk` / `ragent-http-bg` 三 DataChannel 拆分、`PrimaryLaneGate`、`BulkChannelRetryGate` 与 10ms 轮询等待。

每条 QUIC 流在打开并写入首字节 **Stream Type Byte** 后即进入对应语义：

| 流类型字节 | 方向与流类型 | 语义 | 生命周期 |
| :--- | :--- | :--- | :--- |
| **`0x01`** | Client → Host 双向流（`OpenStreamSync`） | Streaming HTTP 请求/响应（1 Request = 1 Stream） | 短流，请求体写完发 FIN，响应体读完 EOF 关闭 |
| **`0x02`** | Client → Host 双向流（`OpenStreamSync`） | Keepalive Ping/Pong 链路探活 | 长驻复用或按需创建 |
| **`0x03`** | Host → Client 单向流（`OpenUniStreamSync`） | Host 主动推送失效/状态事件（替代 `dc_push_invalidation_v1`） | 会话期内长驻，单向流式追加帧 |

#### 类型 `0x01`：Streaming HTTP 双向流

```
Client -> Host (Request Stream):
+--------+-------------------+----------------------------+-----------------------------+
| 0x01   | reqHeaderLen (4B) | RequestHeader JSON (UTF-8) | Raw HTTP Request Body       |
| (1 B)  | uint32 big-endian | (<= 65536 bytes)           | (0..N bytes until FIN/EOF)  |
+--------+-------------------+----------------------------+-----------------------------+

Host -> Client (Response Stream):
+-------------------+-----------------------------+-----------------------------+
| respHeaderLen (4B)| ResponseHeader JSON (UTF-8) | Raw HTTP Response Body      |
| uint32 big-endian | (<= 65536 bytes)            | (0..N bytes until FIN/EOF)  |
+-------------------+-----------------------------+-----------------------------+
```

- **RequestHeader JSON 结构**：
  ```json
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "method": "POST",
    "path": "/api/assets/fasset_0123456789abcdef01234567/upload",
    "headers": {
      "Authorization": "Bearer rda_...",
      "Content-Type": "application/octet-stream",
      "Content-Length": "4194304",
      "X-Ragent-Upload-Sha256": "..."
    }
  }
  ```
  - 安全校验：`reqHeaderLen` 上限 `64 KiB`（`65536`）；`path` 必须以 `"/"` 开头，严禁携带相对主机跳转；若请求存在 `Content-Length`，Host 侧通过 `io.LimitReader` 限制或直接透传 `req.Body` 流（`net/http` 流式读取，零全量缓冲）。
  - 请求体写完后客户端**必须**调用 `stream.Close()`（仅关闭写端发送 QUIC FIN，读端仍保持打开接收响应）。
- **ResponseHeader JSON 结构**：
  ```json
  {
    "status": 200,
    "headers": {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Encoding": "gzip",
      "ETag": "\"sha1-...\""
    },
    "error": ""
  }
  ```
  - 若上游本地代理不可达、超时或发生传输/协议级错误（而非 HTTP 4xx/5xx 业务状态码），`status` 为 `0`、`error` 填固定类别字符串（如 `"upstream_unavailable"`、`"asset_upload_local_timeout"` 等，对齐既有 `proxyRequestBody` 错误语义），写完头后直接 `stream.Close()`。
  - **Host 端零缓冲流式响应透传**：彻底移除 `io.ReadAll(response.Body)` 的 8 MiB 全缓冲限制！Host 读取 `upstreamRes` 状态码和响应头后，**立即**写入 `respHeaderLen` + `ResponseHeader JSON`，随后用 `io.Copy(stream, upstreamRes.Body)` 边收边发直达 `EOF` 后 `stream.Close()`。同时为防止本地异常响应无限占用，可设置合理单响应流上限或依赖上游 `Content-Length` / Context 取消；如果上游在写出 Body 中途异常中断（已发头无法回滚），Host 立即调用 `stream.CancelWrite(0x01)` 发送 QUIC `RESET_STREAM`，客户端读取立即报错而不误认截断响应为完整 200！
  - **支持原生 HTTP 压缩与 SSE/长轮询**：因为 Response Header 与 Body 均原样透传（保留 `Content-Encoding: gzip/br`、`ETag`、`Cache-Control`），Android `OkHttp` 原生透明解压与磁盘缓存可无缝衔接；长轮询（`/api/sessions/:id/events/wait`）仅占用一条轻量阻塞流，绝对不会阻塞其他 API 的并发 `0x01` 流！

#### 类型 `0x02`：Keepalive Ping/Pong 双向流

```
Stream Init:
+--------+
| 0x02   |
| (1 B)  |
+--------+

Ping Frame (Client -> Host) & Pong Frame (Host -> Client), fixed 17 bytes per message:
+------------+-------------------+------------------------+
| op (1 B)   | pingId (8 B)      | timestampMs (8 B)      |
| 0x01=PING  | uint64 big-endian | int64 big-endian       |
| 0x02=PONG  |                   |                        |
+------------+-------------------+------------------------+
```

- 客户端可复用单条持久 `0x02` 流（加轻量互斥锁串行或按 `pingId` 映射等待回包），亦可按需发起短流；Host 收到 `op == 0x01` 立即原样回写 `op = 0x02`、`pingId`、`timestampMs`。
- **优势**：单次探活线缆开销仅 **17 字节**（无 JSON 序列化/反序列化，无 `/api/auth/me` HTTP 解析与 `node:sqlite` Auth 查询开销），精确映射 `P2PSession.probeLiveness(timeoutMs)`。

#### 类型 `0x03`：Host 主动单向推送失效事件流

```
Stream Init (Host opens via OpenUniStreamSync):
+--------+
| 0x03   |
| (1 B)  |
+--------+

Repeated Push Event Records:
+-------------------+-------------------------------+
| payloadLen (4 B)  | Event Payload JSON (UTF-8)    |
| uint32 big-endian | (1..262144 bytes, <= 256 KiB) |
+-------------------+-------------------------------+
```

- Host 端 `Accept`/`Handshake` 完成后在 `browserAuth == nil` 条件下主动 `OpenUniStreamSync` 并写入字节 `0x03`，随后将 `lib/p2p-host-agent.mjs` 发来的 `push_invalidation` JSON 载荷按 `[4B len][JSON]` 帧持续写入。
- Android 端收到 `0x03` 流后循环按 `[4B len][JSON]` 读取并通过 `SessionListener.OnInvalidationPush(payloadJson)` 投递给 `OkHttpRagentTransport.parseInvalidation(...)`。
- 载荷与既有 `dc_push_v1` 内部 `payload` 完全一致（如 `{"type":"sessions_invalidated"}`、`{"type":"session_invalidated","sessionId":"...","latestSeq":42}`、`{"type":"target_runtime_summary_invalidated"}`），上层 `RoomSessionRepository` 与 `AndroidRuntimeGraph` 零改动兼容。

---

## 五、Android 端认证 Loopback HTTP 桥接与 `gomobile` 边界

### 5.1 进程内 `127.0.0.1:0` 认证 HTTP 桥接设计

为彻底避免大请求/响应体及分片在 `gomobile` JNI 边界（Go `[]byte` ↔ JVM `byte[]`）来回拷贝导致的内存抖动与流式截断，在 Go `p2p/mobile` 会话内部启动一个仅绑定回环网卡的本地 HTTP 服务器：

```mermaid
flowchart LR
  OK["OkHttpRagentTransport\nSharedOkHttpClient (Pool + 50MB Cache)"]
  TOK["Header: X-Ragent-Bridge-Token\n(256-bit crypto/rand, memory-only)"]
  SRV["Go p2p/mobile Loopback Server\n127.0.0.1:0 (Ephemeral Port)"]
  QUIC["quic-go Stream (0x01)\nStreaming Request & Response Body"]
  HOST["ragent-p2p-host -> Localhost Proxy -> chat-server"]

  OK -- "Standard HTTP/1.1\ncleartext permitted for 127.0.0.1 only" --> SRV
  TOK -.-> SRV
  SRV -- "subtle.ConstantTimeCompare\nStrip Token Header\nio.Copy Streaming" --> QUIC
  QUIC <--> HOST
```

#### 安全强制校验与网络安全策略契合

1. **进程内随机令牌认证**：每次创建 Go `Session` 时，由 `crypto/rand` 生成 32 字节（256-bit）随机密钥编码为 64 位 hex（或 base64url）作为 `bridgeToken`，仅保存在 Go `Session` 内存与 Kotlin `QuicIceSessionTransport` 内存字段中。
2. **常量时间校验与防本机越权**：`http.Server` 仅监听 `127.0.0.1:0`；Handler 对每个请求第一行即使用 `subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Ragent-Bridge-Token")), expectedTokenBytes) == 1` 校验；不通过立即返回 `403 Forbidden` 并关闭连接，确保同设备上的其他进程/恶意 App 即使扫描本地回环端口也无法调用远端电脑 API。校验通过后**立即从转发 Header 中删除 `X-Ragent-Bridge-Token`**，绝不发送到远端 Host。
3. **Host 伪造防护**：同时校验 `Host` 头（仅允许 `127.0.0.1:<port>`）且禁止任意绝对 URL 代理（仅接受 origin-form 路径），防止 DNS Rebinding 或开放代理风险。
4. **Android `NetworkSecurityConfig` 零冲突**：经核查 `android/app/src/main/res/xml/network_security_config.xml`，项目已配置：
   - `<base-config cleartextTrafficPermitted="false" />`
   - `<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config>`
   因此使用 `http://127.0.0.1:<port>`（务必使用 `127.0.0.1` 而非 `localhost`）可直接在 `targetSdk = 36` 下通过系统网络安全校验，无需放开任何外部域名明文限制。

#### 与 `OkHttpRagentTransport` / `SharedOkHttpClient` 的集成优势

| 能力维度 | 旧架构（WebRTC DataChannel + JNI） | 新架构（Loopback HTTP Bridge + `SharedOkHttpClient`） |
| :--- | :--- | :--- |
| **内存拷贝与 GC** | `ByteArray` 进出 `org.webrtc.DataChannel.Buffer`、24KB 分片拼接、`ByteArrayOutputStream` 全量驻留内存（`MAX_CARRIER_RESPONSE_BYTES = 24 MB`） | Kotlin `OkHttp` 直接向本地 Loopback Socket 流式读写，Go 侧直接 `io.Copy` 进出 `quic.Stream`，**内存常驻开销从数十 MB 降至几十 KB 级别** |
| **大文件上传/下载** | 上传走 `AGB3` 24KB 分片；下载受 `AssetDownload.kt` 强约束为**串行 128 KiB HTTP `Range` 循环** | `StreamingRequestBody`（64 KiB buffer）与 `ResponseBody.byteStream()` 原生全双工流式直传；后续可将 `AssetDownload` 在 QUIC 载体下升级为单条流式大下载或并发管线，彻底消除 128 KiB 串行 RTT 惩罚 |
| **HTTP 缓存与 ETag/304** | `P2PHttpResponse` 绕过 `OkHttp` 拦截器与磁盘缓存，`SharedOkHttpClient` 的 `50 MB` `okhttp3.Cache` 对远程载体完全失效 | 所有 P2P/TURN 载体请求若经 `SharedOkHttpClient.newBuilder()` 派生客户端发往 `http://127.0.0.1:<port>`，可**直接复用 `50 MB` 磁盘缓存、标准 `If-None-Match` / `304 Not Modified`、Gzip 透明解压与 `ConnectionPool(16, 5m)`**（注意在缓存键上须通过自定义拦截器或实例前缀隔离不同 `instanceId`，防止跨电脑目标缓存串扰） |
| **超时与级联取消** | 仅移除 Kotlin `pending` Map，远端 Go 协程与本地代理仍继续读完最大 8 MiB 后丢弃 | Kotlin 调用 `call.cancel()` 关闭 Loopback TCP 连接 → Go `r.Context().Done()` 触发 → QUIC Stream 立即发 `CancelWrite`/`CancelRead` 中止远端传输 |

#### `P2PSession` 兼容与渐进式接入方式

为实现平缓落地而不必在首期改造 `OkHttpRagentTransport` 全部分支，Kotlin 侧新建 `QuicIceSessionTransport : P2PSession`（位于 `android/core/p2p`）：
- **Phase B（接口零破坏接入）**：`QuicIceSessionTransport` 内部持有由 `SharedOkHttpClient.newBuilder()` 派生的本地 Bridge 客户端（禁用系统代理 `.proxy(Proxy.NO_PROXY)`，仅保留连接池与按需超时配置，并自动注入 `X-Ragent-Bridge-Token`）：
  - `request(request, timeoutMs)` 与 `requestStream(...)` 直接通过 `OkHttp` 请求 `http://127.0.0.1:<port>${request.path}`，将响应映射回 `P2PHttpResponse(rawBodyBytes = ...)`；
  - `supportsKeepaliveProbe` 返回 `true`，`probeLiveness(timeoutMs)` 直接调用 Go `Session.ProbeLiveness(timeoutMs)`；
  - `supportsPushInvalidations` 返回 `true`，`invalidations` Flow 由 Go `SessionListener.OnInvalidationPush` 注入；
  - `supportsIceRestart` 返回 `true`，`restartIce(timeoutMs)` 调用 Go `Session.RestartICE(timeoutMs)`。
- **Phase C/D（释放全流式潜力）**：当完全移除 WebRTC 后，可在 `OkHttpRagentTransport` 中为支持 Loopback Bridge 的 `P2PSession` 开放直通流式上传/下载通道（`allowRelativeStreaming` 与大附件单流下载），并按 `instanceId` 启用 `50 MB` `okhttp3.Cache`。

### 5.2 `p2p/mobile` 的 `gomobile` 导出契约

`gomobile bind` 严格限制导出包的跨语言边界类型（仅允许基本类型、`string`、`[]byte`、`error`、接口、结构体指针；**禁止泛型、结构体切片、Go channel、函数闭包作为导出方法参数/返回值**）。据此定义 `p2p/mobile` 包的精简稳定 API：

```go
package mobile

// SessionListener 由 Kotlin/Java 实现，接收 Go 内核异步事件与待发送信令。
type SessionListener interface {
	// OnConnected 在 ICE + QUIC TLS 1.3 mTLS 握手全部就绪后回调。
	// carrierType 为 "p2p"（host/srflx/prflx）或 "turn"（relay）。
	OnConnected(carrierType string)

	// OnCarrierChanged 在候选对变更或 ICE Restart 完成后回调新的承载类型。
	OnCarrierChanged(carrierType string)

	// OnSuspect 在 ICE 进入 Disconnected 等非终态异常时回调（不直接拆链）。
	OnSuspect(reason string)

	// OnClosed 在 ICE Failed/Closed 或 QUIC 连接致命关闭时回调（终态，仅触发一次）。
	OnClosed(reason string)

	// OnSignalSend 由 Go 产出序列化后的 JSON payload（quic_offer / quic_restart_offer / quic_candidate），
	// 交由 Kotlin P2PSignalingClient 负责 HMAC-SHA256 签名并通过 WebSocket 发送。
	OnSignalSend(payloadJson string)

	// OnInvalidationPush 在收到 0x03 推送流事件时回调原始 JSON payload。
	OnInvalidationPush(payloadJson string)
}
```

```go
// Session 封装单次连接的 ice.Agent、quic.Transport/Conn 与本地 Loopback HTTP Bridge。
type Session struct { /* unexported fields */ }

// NewSession 解析 JSON 配置（iceServers、turnOnly、handoffId 等），
// 初始化本地 127.0.0.1:0 HTTP Bridge、临时 Ed25519 证书与 ice.Agent（尚未开始建连）。
func NewSession(configJson string, listener SessionListener) (*Session, error)

// Start 启动 ICE 收集并通过 listener.OnSignalSend 产出 quic_offer（由 Kotlin 在 signaling joined 后调用）。
// 建连就绪后触发 listener.OnConnected，或异步失败触发 listener.OnClosed。
func (s *Session) Start() error

// HandleSignal 喂入对端发来的已验签信令载荷 JSON（quic_answer / quic_restart_answer / quic_candidate）。
func (s *Session) HandleSignal(payloadJson string) error

// RestartICE 触发原位 ICE Restart，通过 listener.OnSignalSend 发出 quic_restart_offer，
// 在 timeoutMs 内等待新候选对收敛并恢复连接。成功返回 true，超时或已关闭返回 false。
func (s *Session) RestartICE(timeoutMs int64) (bool, error)

// ProbeLiveness 通过 QUIC 0x02 流执行单次 Ping/Pong 探活，timeoutMs 内收到有效 Pong 返回 true。
func (s *Session) ProbeLiveness(timeoutMs int64) bool

// BridgeBaseURL 返回本地回环桥接基址，例如 "http://127.0.0.1:49152"。
func (s *Session) BridgeBaseURL() string

// BridgeToken 返回本次会话唯一的 256-bit 随机 X-Ragent-Bridge-Token。
func (s *Session) BridgeToken() string

// CarrierType 返回当前选定候选对类型："p2p"、"turn" 或 "unknown"。
func (s *Session) CarrierType() string

// IsOpen 返回当前 QUIC 会话是否仍处于打开且未关闭状态。
func (s *Session) IsOpen() bool

// Close 幂等释放 Loopback HTTP Server、QUIC Conn、ice.Agent 及所有后台协程。
func (s *Session) Close() error
```

**边界职责划分要点**：
- **信令 WebSocket 留在 Kotlin**：`P2PSignalingClient`（`android/core/p2p`）继续负责连接 `/signal`、调用 `SharedOkHttpClient` 复用连接池、维护 `outgoingSeq`/`incomingSeq` 与 HMAC-SHA256 验签；Go `p2p/mobile` 只通过 `OnSignalSend` / `HandleSignal` 收发明文 `payloadJson`，从而避免 Go 与 Kotlin 维护两套 HMAC 逻辑与两套 WebSocket 连接。
- **`configJson` 结构**：
  ```json
  {
    "iceServers": [
      { "urls": ["turns:turn.cloudflare.com:443?transport=tcp"], "username": "...", "credential": "..." }
    ],
    "turnOnly": true,
    "handoffId": ""
  }
  ```

---

## 六、移动端后台防误杀与恢复策略

### 6.1 双端与浏览器侧超时参数对齐矩阵

| 层级 / 组件 | 参数项 | 现行默认值 / 行为 | 目标配置值 | 工程意图与依据 |
| :--- | :--- | :--- | :--- | :--- |
| **Android & Host `pion/ice/v4`** | `DisconnectedTimeout` | `5s`（`pion/ice` 默认） | **`45s`** | 容忍 App 切后台刚被冻结、短暂地铁进出或 Wi-Fi/蜂窝切换瞬态无包期，避免 5s 即触发 Disconnected 告警。 |
| **Android & Host `pion/ice/v4`** | `FailedTimeout` | `25s`（`pion/ice` 默认） | **`120s`** | 为“短切回微信/查资料 1–2 分钟内切回”保留完整的 ICE 候选对与 TURN 分配状态，回前台无需重走 Rendezvous。 |
| **Android & Host `pion/ice/v4`** | `KeepaliveInterval` | `2s`（`pion/ice` 默认） | **`10s`** | 远低于运营商 4G/5G NAT 映射超时（典型 30–60s），同时相比 2s 降低 80% STUN 唤醒频次与电量消耗。 |
| **Android & Host `quic-go`** | `MaxIdleTimeout` | `30s`（`quic-go` 默认） | **`3m`（180s）** | 大于 `FailedTimeout (120s)`，确保 ICE 短暂抖动或后台冻融恢复期间 QUIC 会话状态不被提前清理。 |
| **Android & Host `quic-go`** | `KeepAlivePeriod` | `0`（若未设则为 0，否则按需发送 PING） | **`0`（禁用）** | 防止 QUIC PING 与 ICE 10s Keepalive 叠加造成双倍射频唤醒；NAT 保活统一归口至 ICE 层。 |
| **Host WebRTC（浏览器侧）** | `SettingEngine.SetICETimeouts` | 默认 `5s / 25s / 2s` | **`SetICETimeouts(30s, 60s, 5s)`** | 防止桌面/移动浏览器切标签页触发 JS Timer Throttling 或网络轻微抖动时被 Host 侧 5s/25s 默认超时误杀。 |
| **Android `QuicIceSessionTransport`** | `IceDisconnectWatchdog` | `graceMs = 2_500L` 直接拆链 | **移除 2.5s 暴力拆链** | 收到 `OnSuspect` 仅透传 `carrierSuspectListener` 唤醒轻量探活，终态关闭完全交给 `ice.Agent`（120s）或显式关闭。 |

### 6.2 `ConnectivitySupervisor` 改造与状态恢复链

针对 `android/core/network/src/main/kotlin/com/andysagent/ragent/core/network/ConnectivitySupervisor.kt` 制定两项关键策略改造：

#### 1. 后台探活失败不主动拆链（Background Non-Destructive Probing）

- **现状问题**：`scheduleCarrierHealthCheckLocked()`（第 1130–1217 行）虽在 `!isForeground()` 时将探测间隔拉长至 `BACKGROUND_CARRIER_HEALTH_INTERVAL_MS = 15_000L`，但在第 1210–1214 行一旦连续 `failures >= 2` 仍无条件执行 `handleUnexpectedTurnClose` / `handleUnexpectedP2PClose` 拆链。在后台进程刚被解冻、或系统仅允许后台极低速率网络唤醒时，极易误杀本可自然恢复的载体。
- **目标改造**：
  - 在 `scheduleCarrierHealthCheckLocked()` 判定失败处增加前台门禁：
    - 当 `isForeground()` 为 **`false`** 时：如果 `session.isOpen` 仍为真（即底层 `ice.Agent` 尚未上报 `Failed`/`Closed` 终态），**禁止主动调用 `handleUnexpectedTurnClose` / `handleUnexpectedP2PClose` 拆链**；仅保持 `failures` 计数或记录诊断状态，等待后台恢复心跳成功（`failures` 归零）或等待回到前台时由 `verifyForegroundCarrier` 统一处理。
    - 仅当 `!session.isOpen`（Go 内核已确认 `OnClosed` 终态）或授权/合约签名窗口过期时，才立即清理状态。

#### 2. 切回前台恢复链：双探活失败后先 `restartIce(2500)` 再回退拆链

```mermaid
flowchart TB
  RESUME["RagentApplication.onStart -> verifyForegroundCarrier"] --> CHECK_RECENT{"lastInboundFrameElapsedMs < 1500ms?"}
  CHECK_RECENT -- "Yes" --> KEEP["跳过探活，直接保持 Connected"]
  CHECK_RECENT -- "No" --> PROBE1["第 1 次 0x02 Ping 探活 (800ms)"]
  PROBE1 -- "Alive / 新入向帧" --> KEEP
  PROBE1 -- "AuthDenied (401/403)" --> AUTH["handleAuthenticationRequired"]
  PROBE1 -- "Timeout / Failed" --> PROBE2["第 2 次 0x02 Ping 探活 (700ms)"]
  PROBE2 -- "Alive / 新入向帧" --> KEEP
  PROBE2 -- "Failed" --> CAN_RESTART{"session.supportsIceRestart\n且合约未过期?"}
  CAN_RESTART -- "Yes" --> RESTART["执行 session.restartIce(2500L)\n(reconnectNow -> quic_restart_offer)"]
  RESTART -- "true (成功迁移)" --> PROBE_AFTER["触发 onCarrierSuspect 确认可用并保持连接"]
  RESTART -- "false (超时/失败)" --> TEARDOWN["回退 handleUnexpectedTurnClose / P2PClose\n-> 重走 Rendezvous 重建"]
  CAN_RESTART -- "No" --> TEARDOWN
```

- **核心变化（`ConnectivitySupervisor.kt` 第 353–422 行）**：
  - 保留 `800ms + 700ms` 双快速探活（`FOREGROUND_FAST_PROBE_TIMEOUT_MS` + `FOREGROUND_FAST_PROBE_RETRY_TIMEOUT_MS`）用于快速发现半开/冻结后 NAT 映射已变更的通道，避免用户黑等 4 秒；
  - 当双探活均失败且 `session.isOpen` 时，**先尝试 `session.restartIce(2_500L)`**（并行唤醒 `P2PSignalingClient.reconnectNow()` 并发出 `quic_restart_offer`，在现有 QUIC 连接与会话上原位刷新 ICE 路径），并在 `restartIce` 成功后重置 `failures = 0` 继续沿用原会话；
  - 只有当 `supportsIceRestart == false` 或 `restartIce(2_500L)` 明确返回 `false` 时，才回退执行 `handleUnexpectedTurnClose` / `handleUnexpectedP2PClose` 走全量 Rendezvous 重建。
- **切网无损迁移验证**：`onDefaultNetworkChanged()`（第 233–256 行）已有 `activeSession.supportsIceRestart` 先试 `restartIce(2_500L)` 再 `teardownOnDefaultNetworkChange()` 的骨架；在 QUIC+ICE 下，`onDefaultNetworkChanged()` 触发的 `restartIce` 不再受制于旧 `PeerConnection` 单次协商限制或 `IceDisconnectWatchdog` 2.5s 竞态，Wi-Fi ↔ 5G 切换可在 1–2s 内完成迁移且不打断既有会话上下文。

---

## 七、工具链、16 KB 页对齐与分阶段落地 / 回滚 / 验收矩阵

### 7.1 Android NDK r27+ 16 KB 页对齐硬要求与构建环境规范

Google Play 自 Android 15/16 起对所有包含原生代码（`.so`）的应用强制要求 **16 KB ELF 页对齐**（`PT_LOAD` 段的 `p_align` 必须为 `0x4000` / `16384`，否则在 16 KB 页大小内核设备上触发 `dlopen` 失败并被 Play Console 拒收）。

#### 当前本地工作站工具链核查实况

- **Go 工具链**：已就位 `go version go1.27.0 windows/amd64`（`p2p/go.mod` 为 `go 1.26.0` 并已包含 `pion/ice/v4 v4.3.0` 与 `quic-go v0.66.0`）。
- **Android SDK 现状**：当前 `$ANDROID_HOME` 已配置 `platforms` 与 `build-tools/36.0.0`，**尚未安装 Android NDK（`ndk/` 目录缺失）与 `gomobile` / `gobind` 可执行文件**，落地 Phase B 前需先行按以下标准安装与配置。
- **缓存与临时目录约束**：所有 `GOCACHE`、`GOMODCACHE`、`GOPATH`、`GRADLE_USER_HOME` 与 `TEMP`/`TMP`/`TMPDIR` 必须显式指向仓库约定的缓存目录与临时目录。

#### `gomobile bind` + 16 KB 页对齐标准构建流程

1. **安装 NDK r27+ 与 `gomobile`**：
   ```bash
   # 1) 使用 Android SDK Manager 安装 NDK r27+（示例 r27c / r28）
   sdkmanager --install "ndk;27.2.12479018"

   # 2) 安装 gomobile 与 gobind 并初始化
   export GOPATH="$TOOL_CACHE/gopath"
   export GOCACHE="$TOOL_CACHE/go-build"
   export GOMODCACHE="$TOOL_CACHE/go-mod"
   go install golang.org/x/mobile/cmd/gomobile@latest
   go install golang.org/x/mobile/cmd/gobind@latest
   "$GOPATH/bin/gomobile" init
   ```
2. **交叉编译 4 ABI 16 KB 对齐 AAR**：
   - 显式传入 `CGO_LDFLAGS="-Wl,-z,max-page-size=16384"`（并指定 `ANDROID_NDK_HOME` 指向 NDK r27+），确保所有 4 个 ABI（`arm64-v8a`、`armeabi-v7a`、`x86`、`x86_64`）编译出的 `libgojni.so` 均满足 `0x4000` 段对齐：
   ```bash
   cd p2p
   export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
   export CGO_LDFLAGS="-Wl,-z,max-page-size=16384"
   "$GOPATH/bin/gomobile" bind \
     -target=android/arm64,android/arm,android/386,android/amd64 \
     -androidapi 26 \
     -ldflags="-s -w -buildid=" \
     -trimpath \
     -o ../android/core/p2p/build/outputs/gomobile/ragent-quic-mobile.aar \
     ./mobile
   ```
   - 产物落位与公共边界合规：`android/core/p2p/build/` 已被 `.gitignore` 与 `scripts/check-public-boundary.mjs`（正则 `build/`）覆盖，不会污染 Git 仓库；通过 Gradle `:core:p2p:preBuild` 任务可按源码指纹缓存触发重建或直接消费预构建产物。
   - **R8/ProGuard 保护**：若未来在 `release` buildType 开启 `isMinifyEnabled = true`，需在 `android/core/p2p/consumer-rules.pro` 中保留 `-keep class go.** { *; }` 与 `-keep class mobile.** { *; }`（`gomobile` AAR 内自带部分规则，消费模块仍应显式声明以防回调类被混淆）。
3. **16 KB 页对齐强制校验门禁（ELF 与 APK 双重核验）**：
   - **Step 1：校验 AAR 与 APK 内所有 ABI 的 `libgojni.so` ELF `LOAD` 段对齐**：
     ```bash
     # 解压 AAR 或最终 APK 至临时目录后，对每个 ABI 运行 NDK llvm-readelf：
     "$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/<host-tag>/bin/llvm-readelf" -lW \
       "<extracted>/jni/arm64-v8a/libgojni.so" | grep -E "LOAD|Align"
     # 验收标准：每一条 PT_LOAD 段的 Align 值必须 >= 0x4000（通常精确为 0x4000）
     ```
     需同时核验 `arm64-v8a`、`armeabi-v7a`、`x86`、`x86_64` 四个 ABI（重点强校验 64 位 `arm64-v8a` 与 `x86_64`）。
   - **Step 2：校验打包与 `zipalign` 对齐**：
     - 若保持 `android/app/build.gradle.kts` 中 `jniLibs.useLegacyPackaging = true`，原生库安装时解压到磁盘，只要 ELF 本身 `p_align == 0x4000` 即可兼容 16 KB 内核；
     - 若后续切换为 `useLegacyPackaging = false`（免解压直接 `mmap` APK 内的 `.so`，进一步减少设备存储占用），则**额外**要求 APK 内未压缩 `.so` 满足 16 KB Zip 条目对齐，使用 Build-Tools 36 校验：
       ```bash
       "$ANDROID_HOME/build-tools/36.0.0/zipalign" -c -P 16 -v 4 "<app-release.apk>"
       ```

### 7.2 分阶段实施、灰度与回滚策略

| 阶段 | 核心交付物 | 涉及模块 / 文件 | 灰度与回滚门禁 |
| :--- | :--- | :--- | :--- |
| **Phase A：Go Sidecar 双引擎与信令通道** | 1. 抽取公共包 `p2p/internal/quicice`（临时 Ed25519 证书钉扎、`icePacketConn`、`0x01`/`0x02`/`0x03` 帧编解码、MTU `1200` + `DisablePathMTUDiscovery: true`）。<br>2. `p2p/cmd/ragent-p2p-host` 接入 Engine B 并保持 `browserAuth` 严格隔离；为 WebRTC Engine A 加上 `SetICETimeouts(30s, 60s, 5s)`。<br>3. `lib/p2p-host-agent.mjs` 支持 `quic_offer`/`quic_restart_offer`/`quic_candidate` 路由与 `browserAuth != null` 硬拒绝。 | `p2p/go.mod`、`p2p/internal/quicice/*`、`p2p/cmd/ragent-p2p-host/main.go`、`lib/p2p-host-agent.mjs` | **零影响**：现有客户端仅发 `offer`，Engine A 完全照常工作；回滚仅需还原 Sidecar。 |
| **Phase B：Android `p2p/mobile` 内核与双栈灰度开关** | 1. 实现 `p2p/mobile`（`Session` / `SessionListener` / `127.0.0.1:0` + `X-Ragent-Bridge-Token` Loopback Bridge）。<br>2. 搭建 NDK r27+ `gomobile` 16 KB 对齐构建脚本与 `llvm-readelf` 门禁。<br>3. `android/core/p2p` 新增 `QuicIceSessionTransport : P2PSession` 与 `P2PSignalingClient` `quic_*` 解析回调。 | `p2p/mobile/*`、`android/core/p2p/src/main/kotlin/...`、`BoundTargetConnection.kt`、`TemporaryAccessRuntime.kt`、`TemporaryControlRuntime.kt` | **秒级回滚开关**：通过构建配置/本地特性开关切换 `P2PSessionFactory`（`QuicIceSessionTransport` vs `WebRTCDataChannelTransport`），无需服务端配合。 |
| **Phase C：`ConnectivitySupervisor` 防误杀与全链路压测** | 1. `ConnectivitySupervisor` 落地后台探活失败不主动拆链、前台双探活失败先 `restartIce(2500)` 再回退拆链。<br>2. 移除 `QuicIceSessionTransport` 内 `IceDisconnectWatchdog` 2.5s 暴力计时器。<br>3. 真机 4G/5G/Wi-Fi 切换、App Freezer 后台冻结恢复与浏览器并发共存验收。 | `ConnectivitySupervisor.kt`、`ConnectivitySupervisorTest.kt`、`ForegroundConnectionRecoveryTest.kt` | **单模块可回滚**：保留旧 `WebRTCDataChannelTransport` 作为对照基准对比指标（`ice_connect_ms`、`ice_restart_success_rate`、`foreground_resume_to_ready_ms`）。 |
| **Phase D：彻底剥离 `stream-webrtc-android` 与收尾** | 1. 迁走/重写 `androidTest` 中依赖 `org.webrtc.*` 的 4 个测试文件（改用 `P2PSession` 与 `QuicIceSessionTransport` 契约验证）。<br>2. 移除 `android/core/p2p/build.gradle.kts` 与 `android/app/build.gradle.kts` 中的 `libs.stream.webrtc.android` 及 `src/webrtc-stubs`。<br>3. 验证通用 APK 体积净减量（预期从 ~79.88 MB 显著下降；`libgojni.so` 4 ABI 预估仅约数 MB 到十余 MB，具体以实际构建测量为准）。 | `android/core/p2p/build.gradle.kts`、`android/app/build.gradle.kts`、`android/gradle/libs.versions.toml`、`android/app/src/androidTest/...` | 仅在 Phase C 连续两轮真机与全平台回归绿灯后执行。 |

### 7.3 自动化测试与真机验收清单

#### 1. 自动化测试矩阵

| 层级 | 测试目标与验证内容 | 拟执行命令 / 用例范围 |
| :--- | :--- | :--- |
| **Go 内核单元测试（`p2p/`）** | - `quicice` Ed25519 指纹钉扎正反校验（篡改证书必拒、ALPN 不符必拒）<br>- `0x01` HTTP 流式并发、请求体/响应体 > 8 MiB 流式传输、Cancel/Reset 中断、`0x02` Ping/Pong、`0x03` Push Invalidation 连续接收<br>- Loopback HTTP Bridge 缺省/错误 `X-Ragent-Bridge-Token` 返回 `403` 且转发时剥离 Token<br>- `main.go` `browserAuth != nil` 硬拒绝 `quic_offer`/`quic_restart_offer`/`quic_candidate`；单 Room `peerGeneration` 互斥与 `ice.Agent.Restart` 不中断在途流 | `cd p2p && go test -v ./...` |
| **Node 与控制面集成测试** | - `lib/p2p-host-agent.mjs` 对 `quic_offer` 懒启动、`onDemand` 缓冲、`quic_restart_offer` 不清 push 态、`browserAuth` 隔离拦截<br>- 公共边界与运行时载荷扫描零告警 | `node tests/test-public-boundary.mjs`<br>`node scripts/check-public-boundary.mjs`<br>新增 `tests/test-p2p-quic-host-agent.mjs` + 既有 `tests/test-browser-managed-channel.mjs` |
| **Android JVM 单元测试** | - `P2PProtocol` / `P2PSignalingClient` 新增 `quic_*` 载荷签名、斜杠转义兼容与回调分发<br>- `ConnectivitySupervisorTest` 新增：后台探活失败不主动拆链；切回前台 800+700ms 探活失败先调用 `restartIce(2500)` 成功保活、失败才回退拆链 | `./gradlew :core:p2p:testDebugUnitTest :core:network:testDebugUnitTest :app:testDebugUnitTest` |
| **产物与 16 KB 对齐检查** | - `llvm-readelf -lW` 确认全 4 ABI `libgojni.so` 所有 `PT_LOAD` 段 `Align == 0x4000`<br>- 确认最终 APK 中**零** `libjingle_peerconnection_so.so`（Phase D 完成后），并实测各 ABI `.so` 压缩/未压缩精确字节数 | NDK `llvm-readelf`、APK Zip 清单检查、`zipalign -c -P 16 -v 4`（若禁用 legacy packaging） |

#### 2. 真机验收清单（目标设备如 `SM-S9060` / `RFCT5155C1P`，Android 14/15/16）

- [ ] **冷启建连与浏览器并发共存**：同一桌面 Host 同时挂载一个 Owner Android（`quic_offer` 走 Engine B）与一个 Browser 验收客户端（`offer` + `browserAuth` 走 Engine A），两者独立收发互不抢占、互不污染权限。
- [ ] **短切后台防误杀（30s–90s）**：Android 进入已有会话并切至后台锁屏/切微信 30s 与 90s 后切回前台，核查抓包/日志确认未重走 Accounts 8 跳 Rendezvous，触发 `quic_restart_offer` 或直接沿原 QUIC 连接在 **≤ 1.5s** 内恢复可发消息状态。
- [ ] **长时间后台冻结恢复（3–5min）**：触发系统 App Freezer 后回到前台，核查 800+700ms 探活超时后优先尝试 `restartIce(2500)`，若超过 120s ICE `FailedTimeout` 则平滑降级重走 Rendezvous，UI 无卡死与错误状态残留。
- [ ] **Wi-Fi ↔ 5G 切网无缝迁移**：流式接收长回复或上传文件过程中关闭 Wi-Fi 切换至 5G（及反向切换），验证 `onDefaultNetworkChanged` 触发 `quic_restart_offer` 后 QUIC 连接不断流、请求成功收敛。
- [ ] **Cloudflare TURN 强制中继与 MTU 黑洞压测**：配置受限 NAT / 强制 `turnOnly` 走 Cloudflare TURN（含 UDP 与 TLS-TCP fallback），连续发送 20+ 并发 `0x01` 请求及传输 >10 MiB 大附件，验证无分片丢包卡死、流控背压正常且端到端 SHA-256 校验通过。
- [ ] **临时授权与临时控制回归**：验证 `TemporaryAccessRuntime` 与 `TemporaryControlRuntime` 通过新 `QuicIceSessionTransport` 完成扫码授权、文本任务提交与附件上传。
- [ ] **包体与内存收益对比记录**：实测对比改造前后（对比 APK v167 基线 `79,875,305 B`）通用 APK 体积、arm64 分发包体积、首次建连 RSS 峰值内存及大文件下载吞吐。
