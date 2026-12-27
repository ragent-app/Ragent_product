# 官方账号与模型提供商全链路稳定性方案（Windows / Linux / macOS）

> 状态：2026-12-27，已公开发布 [v0.2.6](https://github.com/ragent-app/Ragent_product/releases/tag/v0.2.6)。GitHub 发布见 §6.11，Google Play 生产轨道见 §6.12，原版客户端升级实测见 §6.13，Windows 自动更新修复见 §6.14，Runner 卸载见 §6.15，Broker 授权回归见 §6.16，签名夹具见 §6.17，连接契约见 §6.18，Android 演示账号登录循环与发布复核见 §6.19。P0、P1 已实施，P2 决策见 §6.4。源码集成和候选验收见 §6.5–6.6，Windows 专项见 §6.7–6.8，Linux ARM64 安装见 §6.9，发布前复核见 §6.10。
> 范围：AgY、Codex、Claude Code 的官方账号及适用的 API Key 中转站。运行平台为 Windows x64、Linux x86_64 / arm64、macOS arm64，客户端包括桌面端与 Android。

## 1. 目标与现状

用户删除账号后可以主动重新登录，删除前启动的任务不能恢复账号。打开模型选择器后，即使没有缓存，用户也能看到发现进度和最终结果。网络短暂中断时可以查看同一账号的历史数据，凭据失效时能明确知道需要重新登录。代理启动或换端口后，新请求能够恢复，活跃对话不被强制中断。

### 1.1 Phase 1 基线（P0 实施前）

| 环节 | 当时的实现 | 当时发现的缺口 |
|---|---|---|
| 登录与删除 | `chat/native-provider-management.mjs` 的 `commitCredentialMutation` 支持显式 `rotate`，`provisionNativeProvider` 和 AgY `finalizeOAuthJob` 已接入。新建 AgY 账号在凭据提交失败时尝试清理 | 补偿范围有限。旧 OAuth 回调、已有账号失败恢复、跨存储中断恢复仍需处理 |
| AgY 运行环境 | 登录、`lib/agy-manager.mjs` 的直接命令和 `lib/provider-runtime/quota.mjs` 的额度查询已接入代理解析 | 系统代理归属、缓存过期、长驻进程更新和 Linux 存储路径仍需实机确认 |
| AgY 额度 | 有界采集 stderr（8 KiB），识别认证错误，`auth_failed` 不回退为旧成功快照。检测临时目录中令牌变化，回写成功后重算额度绑定 | 并发刷新、重算期间换号及冲突后的数据归属仍需约束 |
| AgY 模型 | 清洗 ANSI、表头与空提示，支持强刷、过滤禁用账号、并发上限 2、失败短冷却、令牌回写和登录后后台刷新。管理与路由层已有失效调用 | 当时通过整条 `upsertProviderProfile` 持久化发现结果，可能覆盖配置或重建已删账号。P0 先移除此写入路径 |
| Codex 模型 | 官方目录已有账号绑定、独立持久化和返回前的账号复核。官方发现调用已显式传入 20 秒 | 默认选择器无缓存时可能没有发起发现。调整底层 8 秒默认值不能修复这条路径 |
| Claude Code | 已有 setup-token 发现与请求复用，额度依赖运行时事件 | 默认选择器限制发现，隔离环境缺代理和部分 PATH，持久化及状态投影待补齐 |

上表来自静态审阅。并发覆盖、旧回调重建、服务身份差异等属于代码路径或部署方式揭示的风险，不能据此判定线上发生频率。既有检查记录与未决项见第 6 节。

### 1.2 状态归属

| 数据 | 权威来源 | 允许的写入 |
|---|---|---|
| 账号是否存在、是否启用、默认模型、手工模型和别名 | Provider Registry | 显式账号管理操作与受控同步。探测不得创建账号、修改偏好或触发配置同步 |
| 凭据实例、版本、删除标记 | Credential Ledger 与 SecretStore | 显式登录、替换、删除以及通过版本校验的刷新 |
| 自动发现的模型与上次成功时间 | 按账号绑定的独立目录缓存 | 仅当前绑定且仍有效的探测结果。历史数据不授予运行权限 |
| 额度与错误状态 | 绑定账号的 Quota Store | 当前账号的查询或运行事件。认证错误优先于历史成功 |
| 代理配置及进程环境 | 受控解析器与 Broker 所有者 | 解析器更新配置，所有者决定新建、复用或安全退役 |

## 2. 实施顺序与验收索引

每个编号对应第 5 节同编号的验收标准。优先级表示实施顺序，具体依赖如下。

| 编号 | 工作项 | 主要落点 |
|---|---|---|
| P0-1 | 阻止旧登录任务越过删除边界，保护显式重登 | `chat/native-provider-management.mjs`、`lib/provider-runtime/credential-mutation.mjs` |
| P0-2 | 取消后台整条配置写回，分离目录缓存，拦截过期任务 | `chat/models.mjs`、`chat/codex-model-persistent-cache.mjs`、`lib/provider-runtime/registry.mjs` |
| P0-3 | 修复 Codex 无缓存冷启动，提供可观察的账号级发现状态 | `chat/models.mjs`、`chat/router-control-routes.mjs` |
| P0-4 | 统一代理来源、TTL、子进程注入与 Broker 安全更新 | `lib/network-proxy.mjs`、`chat/codex-app-server-client.mjs`、Broker 启动与退役路径 |
| P0-5 | 统一 Linux Broker 所有者与连接身份校验 | `chat/codex-app-server-client.mjs`、runner 生命周期管理 |
| P0-6 | 打通 Claude 默认发现、隔离环境和账号过滤 | `chat/claude-model-discovery.mjs`、`chat/models.mjs` |
| P1-1 | 完善登录失败补偿、恢复与手动替换凭据 | `chat/native-provider-management.mjs`、Registry、SecretStore、同步账本 |
| P1-2 | 协调 AgY Run、模型与额度的令牌刷新 | `chat/session-manager.mjs`、`lib/provider-runtime/agy-account-lock.mjs`、`agy-credential-sync.mjs`、`quota.mjs`、`chat/models.mjs` |
| P1-3 | 统一强刷、失败冷却、缓存失效与请求去重 | `chat/models.mjs`、账号管理与同步入口 |
| P1-4 | 补齐 AgY、Claude 空目录状态及桌面端、Android 轮询 | 模型路由、选择器、Android `RuntimeModels.kt` |
| P1-5 | 明确 Linux Codex 额度冷启动与各家额度语义 | `lib/provider-runtime/quota.mjs`、runner、账号页面 |
| P2-1 | 评估 Linux AgY 文件存储，保留已验证的隔离路径 | `lib/agy-runtime.mjs`、`scripts/agy-runtime-launcher.mjs` |
| P2-2 | 有条件地增加登录后额度预热 | 登录完成回调、额度调度 |
| P2-3 | 按调用链复核尚使用默认超时的请求 | `chat/codex-app-server-client.mjs` 及其调用方 |

先完成 P0-1、P0-2 的账号边界，再将新发现入口接入持久化。P0-3 的 Linux 启动路径依赖 P0-5，P0-6 复用 P0-4 的代理解析。P1-2 完成前不增加自动额度预热。P2 可独立延期，未启用的优化应注明现行行为。

## 3. 账号、凭据与缓存一致性

### 3.1 登录任务必须绑定发起时的账号状态（P0-1、P1-1）

- 删除通过 `deleteNativeProvider` 写入 `deletedAt`。普通 `submit` 遇到墓碑仍返回 `tombstoned`，轮换后旧实例或旧版本仍须被拒绝。同步、后台探测和令牌刷新均无权复活账号。
- 创建 OAuth 任务时记录操作类型、目标 Provider、已知的账号绑定和删除代次。账号只能在回调时确定的登录，应保留发起时的账本变更位置或等价的可比较标记，回调时按真实账号核对期间是否发生删除。仅在回调时读取最新墓碑无法判断用户意图。
- 删除、取消、换号或新登录取代旧任务时，使旧任务失效。提交时在同一受控写入边界检查任务有效性和预期实例、版本或删除代次。删除先提交时旧回调不得写入，回调先提交时后续删除仍生效。不能仅依赖取消子进程。
- 删除后新发起的显式本地登录命中同一墓碑时，允许 `rotate` 生成新 `credentialInstanceId`，版本从 1 开始并清除删除标记。AgY 区分固定目标与新建随机 ID，Codex 按真实 ChatGPT `accountId` 识别同一账号。新建不同 ID 成功不能证明原墓碑已轮换。
- Claude setup-token 和 API Key 仅在用户明确提交新凭据、目标仍存在且绑定未变时允许处理历史墓碑。保留旧 Claude OAuth 迁移的显式轮换语义。编辑名称或模型配置不能触发复活。

**失败恢复。** 新建和替换共用凭据提交流程。应在首个账号或凭据写入前区分新建与替换，保存可恢复的原状态引用。提交前失败时，仅清理本任务创建的记录，已有账号恢复原配置与凭据，不覆盖后续成功写入。凭据已提交而同步通知失败时，记录可重试状态并幂等补发，避免重复轮换。进程中断后依据账本提交状态完成恢复，无法判定时标记待处理，禁止盲删。恢复信息不得保存明文凭据。

### 3.2 自动发现与配置分开存储（P0-2）

原 AgY 探测在等待 CLI 后用旧 `profile` 执行整条 upsert，可能重建已删除记录，或在默认模型暂时缺失时改选首项。P0 已移除此写法。AgY 与 Claude setup-token 的自动发现结果写入独立目录。Codex API Key 普通创建不再自动改写偏好，仅显式要求导入模型时才在创建流程复核账号和配置修订后保存。

1. 参考 `chat/codex-model-persistent-cache.mjs` 的独立目录、格式校验、大小上限和原子替换。按配置根、工具、Provider、认证类型及账号绑定分区。中转站还需区分端点和协议。仅保存必要的模型元数据、绑定摘要和真实获取时间，禁止保存令牌、API Key、原始认证输出或含凭据的代理地址。
2. 账号绑定覆盖账号身份、凭据实例及影响可见性的配置修订。请求另记凭据版本、失效代次和请求序号。正常续期只有在确认同一账号、同一实例的受控版本推进后才可沿用结果。无法确认归属时丢弃并重新发现。
3. 完成时按账号串行校验与发布，确保账号仍存在、启用、绑定一致且结果未被更新请求取代。涵盖内存、磁盘、失败状态和响应投影。跨进程写入需通过同一所有者或等价的条件提交协调，避免复核后到写入前再次发生变更。
4. 删除、禁用、换号或替换凭据时先使旧代次失效，再清理相应缓存及任务引用。重启后也不能重新命中旧绑定。清理失败可重试，不允许因此恢复可见性。
5. 保留用户配置的 `modelPolicy.models`、默认模型和别名。对已有混合字段不做推断性删除或自动迁移，来源不明的数据不能作为新账号已验证的上游结果。默认模型缺失时提示用户，临时展示选择不得落盘改变偏好。

### 3.3 AgY 令牌刷新与额度归属（P1-2）

Run、模型发现、额度查询共享账号级协调机制。活跃 Run 优先，手动请求可等待同一项在途结果，后台探测可延后。不同操作不能复用彼此的业务结果，但凡可能轮换令牌的 CLI 操作都须避免同一账号并发刷新。不同账号仍可有限并行。

在独立临时目录中执行 CLI，清理前比较 `antigravity-oauth-token` 指纹，变化时通过 `reconcileAgyRunCredential` 按源指纹及预期实例、版本回写。仅在 `synced` 且最新绑定对应这次提交时允许按新绑定写额度。禁止把旧查询结果无条件挂到重新读取的当前账号。冲突时保留较新凭据，丢弃归属不明的结果，能使用同绑定历史数据时标记陈旧，避免反复告警。所有退出路径释放任务持有的锁并清理临时目录。

## 4. 运行环境与客户端行为

### 4.1 代理与 Broker 生命周期（P0-4、P0-5）

**解析顺序。** 每次先检查显式代理环境变量，再读取当前运行身份适用的系统配置，最后使用受控本地探测。保留用户的绕过规则，合并回环直连 `127.0.0.1,localhost,::1`。沿用显式禁用设置。系统读取设置超时，校验协议、主机和端口，拒绝异常或含凭据的自动配置，不把任意监听端口视为代理。

| 环境 | 解析和隔离要求 |
|---|---|
| Windows 服务 | 区分服务身份与交互用户。仅在归属明确时采用 WinINET 的 `ProxyEnable`、`ProxyServer` 和绕过规则。服务不能假定自己的 HKCU 属于桌面用户。不可见时通过授权的用户侧通道或受控回环握手发现，无法解析则给出可诊断状态 |
| Linux systemd | 支持显式服务配置和可验证的本地代理。现有 `/proc/net/tcp` 只能提供候选端口。分离用户环境按实际 runner 的可达性和权限判定 |
| macOS LaunchAgent | 受控执行 `scutil --proxy`，处理 HTTP、HTTPS、SOCKS 启用状态、地址、端口及例外。未支持的 PAC 等配置须明确标记，不当作已生效的静态代理 |

**缓存与进程。** `proxyDiscoveryCache` 按运行身份和解析上下文隔离，命中缓存 60 秒，未命中缓存 5–10 秒，过期后首次请求重探，同一上下文复用在途探测。显式配置优先于缓存。区分代理未配置、读取失败和握手失败，临时读取失败不能被当作用户明确关闭代理。

AgY 登录、模型、额度和 Run，Codex `resolveCodexToolInvocation` 及其他实际启动入口，Claude 隔离发现均使用同一解析契约。Broker 所有者记录启动时的有效代理配置摘要，复用前比较当前摘要，包含绕过规则变化。配置变化后空闲实例受控退役并重建。活跃实例完成在途对话后再退役，期间新请求按所有权约束使用新实例或明确返回等待状态。不能把解析器缓存过期当作已运行进程的环境更新。

**Linux 身份。** 将 Broker 启动、`requestCodexModelListFromBroker`、`requestCodexCapabilityCatalogFromBroker` 和额度连接使用的身份策略对齐。同用户模式校验当前 UID。分离模式从可信 runner 所有权信息确认预期身份，保留 socket 权限、对端与账号验证。身份无法确认时拒绝连接并报告原因。控制平面不得抢占 runner 的 Broker 或绕过 cgroup 约束。

### 4.2 首次发现与强刷（P0-3、P0-6、P1-3）

- **Codex 官方账号。** 默认 `GET /api/models?tool=codex` 未指定账号且未强刷时走 `fast`。`readOfficialCodexCatalog` 已移除必须先有旧模型的条件。已验证且启用的账号在无缓存时也能发起受控发现。需要 runner 启动时走所有者路径，不能启动时返回明确原因。保留 `catalogAccountKey` 复核和独立磁盘缓存。
- **Claude Code。** 移除 `refreshAllowed: Boolean(providerProfile)` 对默认选择器的限制。启用的 setup-token 账号在无缓存或过期时后台发现，受并发上限约束。禁用账号及已停用的旧 OAuth 模式不展示可运行模型。隔离环境仅合并受控代理和必要 PATH，按平台补齐可执行文件目录、`/opt/homebrew/bin`、`/usr/local/bin`、可信用户的 `~/.local/bin`。去重并保持凭据、插件和 Node 启动参数隔离。
- **AgY。** 保留输出清洗、按账号隔离临时目录、并发上限 2 和后台发现。全量请求与单账号请求按实际账号合并工作，避免同一账号因不同查询范围重复拉起 CLI。
- **API Key 中转站。** Codex 和 Claude 均将 `force` 传到 `fetchProviderModelList`，区分端点、协议、账号和凭据绑定。只放开 `allowNetwork` 仍可能命中旧缓存。

| 请求或事件 | 目标行为 |
|---|---|
| 普通快速读取 | 新鲜缓存直接返回。过期或缺失时立即返回同绑定旧数据或空目录状态，并在允许时发起后台发现 |
| `refresh=1` / `force: true` | 跳过顶层投影、工具缓存、磁盘新鲜度和失败冷却。同绑定已有真实上游请求时可复用。不能绕过禁用、身份验证、账号锁或上游明确限流 |
| 成功 | 以实际成功时间计时，优先沿用已确认的成功 TTL，AgY 为 120 秒。失败和展示旧数据不能延长成功时间 |
| 可重试失败或异常空结果 | 可重试故障冷却 10 秒，从失败完成时起算。只影响失败账号，保留同绑定且未超龄的上次成功结果。账号目录不进入顶层 60 秒静态投影缓存 |
| 账号管理、OAuth 完成或同步变更 | 对应绑定失效，覆盖全量视图、单账号视图、工具别名、磁盘与在途任务。普通刷新可保留同绑定历史数据，身份改变不得复用 |
| 并发请求 | 相同绑定、相同操作只执行一次上游请求。过期任务不能回填数据、写入失败状态或清掉新任务的引用 |

失效检查范围包括 `toolCatalogCache`、`agyModelsCache`、`claudeSetupModelsCache`、`officialCodexModelListCache`、`providerModelListCache`、各自的在途任务表和持久化目录。优先按绑定失效，避免一个账号变更引起所有账号重新探测。

### 4.3 目录状态、降级与轮询（P1-4）

服务端先按启用账号建立状态记录，再投影模型条目。零条模型时仍返回对应的 `catalogs[]` 项。指定账号或仅有一个目录时同步提供 `catalog`，多账号客户端按 `providerProfileId` 选择。保留原有 `models`、推理等级和默认模型字段。

| 场景 | 服务端与客户端契约 |
|---|---|
| 无数据，发现已启动 | 账号级 `refreshing: true`、`retryAfterMs: 1000`，允许空模型数组。前端显示获取中 |
| 有同绑定旧数据，正在刷新 | 显示历史模型并标记 `source: stale-cache`，保留真实 `fetchedAt`，后台成功后更新 |
| 网络超时、代理或上游暂时故障 | 有效期内允许同绑定历史数据，标注错误和上次成功时间。无历史数据时显示不可用和重试入口 |
| 认证明确失效 | 清晰提示重新登录，不把旧模型或额度显示为当前可用。历史模型如展示仅供查看，运行前仍须验证身份 |
| Broker 未启动且暂时无法预热 | 返回 `broker_not_running` 及恢复条件。没有进行中的任务时不得一直显示获取中 |
| 删除、禁用、换号、绑定不明或缓存超龄 | 旧数据不可见，不作为运行依据。删除或禁用的账号不进入目录 |
| 上游成功但全部被产品规则过滤 | 明确区分已过滤与网络失败，避免重复拉取或重新展示被过滤条目 |

持久化历史数据沿用 Codex 现有最长 7 天上限，AgY 和 Claude setup-token 已采用同一上限。过期、损坏或格式不匹配时视为无缓存。认证失败、账号撤销和身份不匹配始终优先于时间上限。

桌面端与 Android 均需处理空目录和已有旧数据两种刷新。Android `RuntimeModels.kt` 优先按目标账号匹配 `catalogs[]`，兼容单个 `catalog`，采用有上限的退避，沿用现有约 35 秒等待预算。成功、终态错误、切换账号或离开页面时停止旧轮询。超时显示可重试状态，不能无限等待或用其他账号的结果填充。

### 4.4 额度与可选优化（P1-5、P2）

- Codex 在 Linux 生命周期管理环境中使用 `existingBrokerOnly` 时，区分无 Broker、身份校验失败、方法不支持和实际 RPC 故障。手动刷新优先请求 runner 受控启动，不能启动则说明首次运行后同步或提供连接入口。
- Claude setup-token 保持 `claude_usage_only`，通过运行时 `rate_limit_event` 更新，界面标明“运行时自动更新”。API Key 额度按已有 adapter 能力展示。AgY 认证失败保持 `error / auth_failed`，暂时网络故障允许同绑定历史额度并标注陈旧。
- Linux AgY 目前使用临时 D-Bus 与 keyring。仅在目标 CLI 版本实机证明 `SSH_CONNECTION` 路径只读写隔离目录、续期后可恢复且不访问宿主密钥环后，才按版本或开关启用文件存储。否则保留原隔离路径。
- AgY 登录后额度预热以 P1-2 为前提，按账号去重、可跳过、不阻塞登录或活跃 Run。
- Codex 官方发现已传入 20 秒预算。仅对仍使用 `DEFAULT_MODEL_LIST_TIMEOUT_MS = 8_000` 的调用方依据现有耗时证据决定是否调整，分别记录启动、握手、RPC 与前端等待时间。

## 5. 验收标准

### 5.1 按任务判定

以下为目标行为。第 6 节将代码实现、已有检查和未验证项分开记录。每项记录适用平台、构建提交、运行身份、Provider 与 CLI 版本、实际观察、证据位置和结论。结果区分通过、失败、未验证、不适用，后两者注明原因。涉及账号与环境的信息仅保留脱敏摘要。

| 编号 | 通过条件 | 主要证据 |
|---|---|---|
| P0-1 | AgY 同一目标、Codex 同一账号删除后新发起登录，提交时新实例版本为 1 且无墓碑。删除前的任务迟到、取消后的回调和旧链提交均不能复活账号 | 登录任务时间线、账本实例与版本、Registry 和 SecretStore 的存在性 |
| P0-2 | 探测期间删除、禁用、换号或修改默认模型，旧任务结束及服务重启后仍保持用户最新操作。正常发现不改配置修订、不产生配置同步写入，旧账号结果不可见 | 配置前后差异、同步记录、缓存绑定及重启后目录 |
| P0-3 | Codex 无内存及磁盘缓存时，默认选择器无需先发对话或指定账号即可触发发现。可连接时出现真实模型，受限时给出明确状态，不能静默空列表 | 默认模型 API 首次及后续响应、Broker 调用记录 |
| P0-4 | 显式代理优先且回环直连。服务早于代理时，空缓存到期后首次请求重探，最长缓存 10 秒。换端口后命中缓存最长 60 秒，重探后空闲 Broker 使用新配置，活跃对话不中断并在结束后完成切换 | 解析来源、脱敏配置摘要、Broker 进程代次、对话完成与下一次上游请求结果 |
| P0-5 | Linux 同用户及 `RAGENT_RUNNER_SAME_USER=0` 下，合法所有者的模型、能力、额度访问均通过身份检查。错误或不可确认的身份被拒绝，无越权启动 | runner 所有权、连接判定、启动位置与错误分类 |
| P0-6 | Claude 默认入口可发现启用账号的真实模型，禁用账号不触发 CLI。仅有系统代理及精简 PATH 时仍能执行，隔离目录未引入宿主插件或凭据 | 默认目录、实际启动路径和隔离记录 |
| P1-1 | 凭据提交前失败不残留本次新建记录，原账号可恢复。提交后通知失败可重试且不重复轮换。中断恢复不覆盖新写入。Claude 手动替换可处理历史墓碑，普通配置编辑不能复活 | 失败阶段、恢复状态、凭据版本与同步结果 |
| P1-2 | 同一 AgY 账号的 Run、额度与模型探测不会并发轮换令牌。成功续期后 SecretStore 和额度绑定一致。冲突或换号时旧结果不得落入新绑定 | 账号锁占用、回写状态、版本变化与额度归属 |
| P1-3 | 三家及适用中转站的强刷均触达真实上游或复用同绑定在途请求。等价并发读取不重复探测，失败冷却后可恢复，失效后的旧任务不污染新结果 | 按账号和操作归类的请求次数、完成时间及各层缓存状态 |
| P1-4 | 单账号、多账号、空目录、旧目录均能识别目标账号状态。桌面端和 Android 能看到成功、认证失败、等待受阻或超时，并停止旧轮询。离线重启仅显示有效同绑定历史数据及原获取时间 | API 状态序列、客户端展示和轮询终止记录 |
| P1-5 | Linux Codex 首次对话前能取得额度或明确显示未启动原因。AgY 失效凭据不显示旧成功，Claude 清晰标注运行时更新，网络失败与认证失败可区分 | 额度快照、错误分类、页面状态 |
| P2-1 | 两种 Linux 架构上的目标 AgY 版本均有隔离存储、多轮续期和重启证据后再扩大启用范围。缺证据的平台保持现状 | CLI 版本、隔离路径及宿主密钥环访问情况 |
| P2-2 | 预热不阻塞登录、不重复查询、不与活跃 Run 争抢刷新，预热失败不改变登录成功状态 | 登录完成时间与账号任务时间线 |
| P2-3 | 列明仍使用默认值的调用方与实际超时阶段。只有证据支持时调整并复核等待上限，未调整时记录依据 | 调用链、分段耗时与最终超时配置 |

### 5.2 平台覆盖与完成边界

| 平台 | 适用重点 |
|---|---|
| Windows x64 服务 | 服务身份与桌面用户代理来源、仅系统代理、代理晚启动和换端口、Broker 复用与安全退役 |
| Linux x86_64 / arm64 systemd | 两种架构分别记录，同用户与分离用户身份校验、runner 启动权限、冷启动额度、AgY 存储隔离 |
| macOS arm64 LaunchAgent | 精简 PATH、npm shim 查找 Node、`scutil --proxy`、代理变化后的进程更新 |
| 桌面端与 Android | 对照服务端账号级状态核对登录、选择器、额度提示和轮询终止，区分默认入口与指定账号入口 |

三种服务环境均需覆盖适用的账号删除重登、默认选择器冷启动、断网重启、恢复联网、认证失效和真实对话。交互终端成功不能替代服务身份下的证据。TTL 是下次重探的时间边界，不承诺在该时间内完成上游连接或中断活跃任务。

**阶段结论。** P0 逐项核对账号隔离和首次可用性，P1 再核对并发、恢复与客户端状态。未验证的平台或路径单列，不能宣称全平台完成。发现账号复活、跨账号数据、覆盖用户偏好或身份校验退化时，相关项判失败。P2 按实际启用范围独立验收。

## 6. 现有证据、未决项与发布边界

### 6.1 P0 实施进度与验收结论（2026-12-22）

基线为 `main` 的 `a145bdbf` 加共享工作树改动，未制作候选包。执行环境为 Windows x64 与本机 WSL Ubuntu 22.04 x86_64，Node.js 均为 v24.12.0。下表“通过”仅指列出的既有检查，六项均有尚未验证的实机条件。检查名称对应 `tests/test-<名称>.mjs`。

| 编号 | 已实施的行为 | 通过的既有检查与证据 | 未验证的验收条件 |
|---|---|---|---|
| P0-1 | 发起时记录账本版本与目标修订，回调先复核，凭据写锁内再次核对。删除、同步、取消和取代操作串行化。显式重登可轮换，旧提交仍受墓碑限制 | `agy-stability` 覆盖 AgY 同目标和 Codex 同账号重登后的实例、版本与墓碑，`credential-mutation`、`provider-sync`、`agy-provider-management`、`native-provider-management`、`native-oauth-managed-harness` 通过。WSL 的 `native-provider-oauth-login` 覆盖 CLI 登录与重新关联 | 真实授权在删除或取消后迟到、跨进程提交相撞的最终账本与注册表状态。完整中断恢复留给 P1-1 |
| P0-2 | 自动探测不再 upsert AgY 配置。三家官方目录按 Provider 分槽，文件内核对账号绑定与修订。受控续期复核实例和版本，发布前加锁，失效代次阻止迟到的内存写入。删除清理对应目录文件 | `agy-stability` 验证配置未变、禁用过滤、缓存清空后磁盘回退、强刷与冷却。`codex-model-persistent-cache`、`models-codex-merged`、`models-agy-normalization`、`agy-refresh-conflict`、`native-models-api` 通过 | 探测在途时同时删除、禁用、换号、修改偏好及重启的组合场景。现有断言未直接覆盖 Claude 换号后的磁盘隔离 |
| P0-3 | 默认快速读取没有历史模型时也排队发现。按账号复用任务，限制并发，空目录携带刷新状态或明确错误。模型枚举只读本地 Harness 安装状态 | `codex-model-less-catalog`、`codex-model-cache-policy`、`codex-catalog-projection-recovery`、`models-codex-managed-home`、`models-codex-merged` 通过，分别覆盖无默认模型准备、错误分类、投影恢复与绑定目录 | 未使用真实新账号完整观察默认 API 从零缓存到首批模型的响应序列。分离用户下无所属 Broker 时返回 `BROKER_NOT_RUNNING`，控制面不会代启动 |
| P0-4 | 正缓存 60 秒、空缓存 5 秒。WinINET 通过当前用户或已认证的 owner host 读取，macOS 读取静态系统代理。Broker 按配置摘要复核，空闲时受控交接，忙时等待现有连接与任务结束后退役 | `network-proxy`、`windows-owner-runner-host`、`codex-app-server-broker`、`codex-broker-retire`、`codex-broker-retirement-client` 通过。WSL 的 `agy-runtime-isolation`、`agy-direct-command-isolation` 通过 | 实际 WinINET 跨身份桥接、macOS 系统代理、晚启动和换端口的 TTL 边界、活跃对话切换未实测。仅连接已有 Broker 的调用发现代理改变会返回等待状态，由所有者下次获取时处理退役 |
| P0-5 | `chat/codex-broker-identity.mjs` 统一解析 UID。分离模式通过受信任的 `privileged-peercred` 在同一连接读取内核对端 UID，随后核对账号与策略。无法认证则关闭连接，控制面禁止代建 | `codex-proxy-account-binding`、`codex-workbench-broker-policy`、`codex-windows-broker-pipe-security`、`provider-quota` 通过，仅支持一般连接绑定、策略和额度回归。静态核对 Linux 打包脚本已安装该辅助程序 | Linux systemd 两种用户模式下真实模型、能力、额度访问，合法与错误 UID 及 helper 不可用时的拒绝路径。Windows 管道检查不能证明 Linux 对端身份 |
| P0-6 | Claude 默认入口后台发现 setup-token 模型，限制并发并跳过禁用账号和旧 OAuth。隔离环境仅补充代理、运行时与 CLI 目录及平台 PATH，不复制宿主凭据或插件 | `claude-model-contract`、`models-claude-reasoning` 通过，覆盖模型选择与能力投影。静态核对默认入口及隔离环境构造 | 真实 setup-token 首次返回、禁用账号无进程启动、macOS LaunchAgent 精简 PATH 与代理联动，以及宿主环境隔离仍待实机确认 |

### 6.2 检查记录与适用限制

- Windows 上表列出 26 个不同的既有检查文件，WSL 另有 3 个。修改涉及的 20 个 JavaScript 模块和检查文件通过 `node --check`，已跟踪的相关改动通过 `git diff --check`。已运行 `node scripts/check-public-boundary.mjs` 与 `node tests/test-public-boundary.mjs`，均通过。公开边界扫描以 Git 可见文件为准，新增未跟踪文件在纳入提交后仍应复核。
- Windows 上复现过 `test-native-models-api.mjs` 的 `2 !== 1`。原检查统计全局 fetch，完整 Harness 定义查询还会请求远程策略。模型枚举改用受管命令解析器直接检查本地安装状态后，原调用次数断言通过。不能据此推断此前重复访问了两次中转站。
- 经授权，`test-agy-stability.mjs` 的旧持久化断言改为比较探测前后完整配置，沿用原缓存回退断言。`test-agy-direct-command-isolation.mjs` 将原脚本放入隔离的受管 Harness 目录，替代已不生效的命令覆盖变量，保留原断言。没有新增测试数据或测试文件。
- 独立目录只接受匹配当前绑定的缓存。旧格式目录或来源不明的配置不会转换为已验证结果，首次使用可能需要重新联网。PAC 脚本不执行，无法表达的系统绕过规则返回诊断状态。代理 TTL 表示重探时间，不保证上游响应时间。
- WSL 检查未覆盖独立 systemd 服务、Linux arm64、真实 macOS、真实 Windows 服务升级或 Android 客户端。真实账号与代理切换未操作，尚无这些场景的端到端通过结论。P1 后续检查单列于 §6.3。

### 6.3 P1 实施进度与逐项验收（2026-12-22）

本轮已修改五项对应的产品代码。下表按第 5 节逐项列出证据。检查名省略 `tests/test-` 前缀和 `.mjs` 后缀。复验阶段经授权调整两项既有检查的隔离条件，保留所有原断言。

| 项目 | 已实施与检查结果 | 尚未证实或受限的部分 |
|---|---|---|
| P1-1 登录与恢复 | 账号和凭据首写前在账本锁内复核原修订，记录配置、指纹和 SecretStore 备份引用。新建和替换共用回滚逻辑。启动与同步周期检查提交版本，已提交的同步重试沿用已分配版本，归属不明的记录保留待处理。显式提交 API Key 或 setup-token 可轮换墓碑。仅改配置不写凭据。Windows 的 `native-provider-management`、`agy-provider-management`、`credential-mutation`、`provider-sync`、`native-oauth-managed-harness`、`native-oauth-lock`、`agy-stability` 和 WSL 的 `native-provider-oauth-login` 通过 | 既有检查覆盖失败回滚、重登、锁和同步基础行为。未在每个写入点强杀进程，未实测补发期间再次断电、并发新写入或 Claude 手动清墓碑。启动日志中的 pending 数量需跟踪，禁止按数量自动删除 |
| P1-2 AgY 互斥 | Run、目录、额度共用账号锁。认领和释放受短期锁保护，并校验持有者。续期回写核对原认证修订和源指纹，额度入库复核实例、版本与新指纹。修复续期返回值缺少认证 ID 和实例 ID 导致新快照被拒绝的问题。`agy-account-lock`、`agy-refresh-conflict`、`agy-multi-account-runtime`、`agy-stability`、`provider-quota` 和 WSL 的 `agy-direct-command-isolation` 通过 | 未用真实账号并发运行三种操作。探测进程异常退出后，其 CLI 子进程可能仍在运行，Run 恢复不会自动抢占探测锁。异常残锁需确认进程树已退出后人工处理 |
| P1-3 刷新与失效 | 移除 Codex 合并缓存。CLI、官方 Codex 和适用中转站按绑定复用请求，失败冷却 10 秒。强刷绕过常规缓存，HTTP 中转站遵守明确的 Retry-After。单账号修改按 ID 失效，批量同步保守失效。旧任务不能清除新任务引用。`native-models-api`、`models-codex-merged`、`models-claude-reasoning`、`models-agy-normalization`、`codex-catalog-projection-recovery`、`model-catalog-origins` 通过 | 桥接目录检查已通过，尚未执行真实 OpenCode、OpenHands CLI。未逐家实测并发请求次数、10 秒边界、限流与失效竞态 |
| P1-4 目录与轮询 | 账号状态独立于模型条目。桌面与 Android 按目标账号读取，可先展示旧目录及获取时间，再按服务端间隔轮询，等待预算约 35 秒。切换或关闭时停止旧请求更新界面。明确认证失败时隐藏旧模型。`router-model-catalog-route`、`chat-model-catalog-ui`、`chat-composer-runtime-model-bar`、`chat-i18n-coverage`、`claude-model-contract`、`model-catalog-gate` 通过，Android 工作台编译通过 | Claude 离线回退复验通过，真实端点认证拒绝仍需单独确认。桌面和 Android 尚未完成离线重启、快速换号、旧模型刷新、终态错误与超时的交互验收 |
| P1-5 额度语义 | Linux 生命周期服务当前没有单独预热 Broker 的 RPC。额度查询仅连接已有 Broker，未启动时提示先运行 Codex 会话，保留身份与代理核验。区分未启动、绑定异常、方法不支持、RPC 失败、网络和认证异常。Claude 标明运行时自动更新，AgY 认证失败不沿用旧成功。`provider-quota`、`agy-stability` 和 Android `ProviderQuotaTest` 通过 | 采用 §5 允许的首次运行提示路径。未新增 runner 预热接口。未实测 Linux 独立服务身份下首次会话前后额度变化、真实代理重连和 Claude 运行事件 |

**P1 两项失败检查复验通过**

- `bridged-harness-model-catalog` 原先依赖宿主预装 OpenCode 和 OpenHands，受管解析器在本机找不到启动器，因而提前返回空列表。现使用脚本原有临时目录，隔离受管和随包路径，按平台放置两个空启动器文件。脚本只检查路径与模型目录，不执行占位文件。原有协议筛选、账号范围及 OpenHands 服务声明断言全部通过。产品的安装检查保持不变。
- `claude-native-model-scope` 原先将假密钥发送到真实服务，无法保证触发离线回退。两个模型探测地址已改用仓库已有的保留域名 `catalog.invalid`。配置模型、上下文窗口、别名解析和用量事件断言全部通过。原失败未记录 HTTP 状态，无法追溯为确定的 401。产品仍在明确认证拒绝时隐藏旧模型。

**检查范围。** P1 首轮 Windows 上 23 个不同的既有脚本通过，复验补齐上述 2 个，累计 25 个通过。WSL Ubuntu 22.04 上 2 个既有脚本通过。Android 离线执行 `:feature:workbench:compileDebugKotlin` 和 `:feature:workbench:testDebugUnitTest --tests "*ProviderQuotaTest"` 成功。17 个相关 JavaScript 模块通过语法检查，相关已跟踪改动通过 `git diff --check`。公开边界脚本及其既有测试通过。方案文件当前未跟踪，未计入公开边界扫描。未打包、部署、推送或使用真实账号登录。

### 6.4 P2 实施进度与验收结论（2026-12-22）

| 项目 | 实施与证据 | 结论 |
|---|---|---|
| P2-1 Linux AgY 存储 | `lib/agy-runtime.mjs` 在各平台先清除宿主 D-Bus 地址和 GNOME keyring 变量，修复 Windows 继承宿主总线地址的问题。Linux 仍设私有总线地址，`scripts/agy-runtime-launcher.mjs` 在可用时启动临时 D-Bus 与私有 keyring，缺少 dbus-run-session 时保留不可达地址。Windows 和 macOS 继续沿用已有 SSH 环境策略。Windows 的 `agy-account-isolation`、`agy-session-storage` 和 WSL 的 `agy-runtime-isolation`、`agy-account-isolation` 通过 | 隔离回归通过。缺少 Linux x86_64、arm64 目标 CLI 多轮续期、重启与宿主密钥环访问证据，保持现有 Linux 策略，不主动注入 SSH_CONNECTION |
| P2-2 AgY 登录后额度预热 | 控制面环境变量 `RAGENT_AGY_QUOTA_PREWARM=1` 可启用，默认关闭。登录完成后异步等待该账号模型探测成功并释放锁，再校验 Provider 修订、启用状态和凭据实例。复用额度队列、有效期、冷却、限流和绑定去重。队列满、账号忙或绑定变化时跳过，持锁后复核绑定。抢锁失败不写额度错误快照。预热结果不改变登录状态 | 已实现，保守启用。Windows 的 `agy-account-lock`、`agy-stability`、`agy-refresh-conflict`、`agy-multi-account-runtime`、`provider-quota`、`native-provider-management`、`router-model-catalog-route` 和 WSL 的 `native-provider-oauth-login` 通过。既有检查覆盖依赖路径，尚未记录开关开启时真实登录、预热、并发 Run 的时间线，不宣称端到端通过 |
| P2-3 Codex 超时 | 全仓核对 `listCodexAppServerModels`。产品入口 `chat/models.mjs` 和运维脚本 `scripts/review-provider-warmup.mjs` 均显式传入 20 秒。仅 `tests/test-codex-app-server-broker.mjs` 省略参数并使用默认 8 秒，既有检查通过。内部 `requestCodexModelListFromBroker` 唯一调用方传入剩余预算 | 调用链复核完成。未发现依赖 8 秒默认值的产品调用方，未取得支持调参的真实分段耗时，保留当前配置 |

**超时阶段。** 客户端从解析命令和启动或连接 Broker 前开始计时。启动路径向 Broker 传递请求预算，随后减去已用时间，给连接、身份握手、初始化和多页 `model/list` 留出合计至少 1 秒。仅连接已有 Broker 时，代理解析发生在计算剩余预算之后。20 秒不能视为严格的端到端上限。选择器冷启动最多等待约 1 秒后可返回后台刷新状态，客户端轮询预算约 35 秒。这些是代码中的等待策略，未测得实际耗时分布。

**复验边界。** 本轮 Windows 共 12 个不同业务检查脚本、WSL Ubuntu 22.04 共 3 个通过。20 个 JavaScript 文件通过语法检查，已跟踪相关差异检查、公开边界脚本及其既有测试通过。预检时 G 盘约剩 3.37 GiB，低于构建门槛。本轮未构建安装包，未安装、部署或发布。

### 6.5 第一轮跨平台集成验收（2026-12-23）

本轮使用共享 main 工作树，基线为 `a145bdbf`，包含未提交改动。只读预检未发现阻断项，G 盘可用约 79.3 GiB。启动时工作树有 234 项未提交改动，未从该工作树制作发布包。现有安装的健康状态只说明主机可用，不能证明当前改动已在服务身份下运行。

| 平台 | 本轮证据 | 待验事项 |
|---|---|---|
| Windows x64 | 已安装服务健康端点返回 200，观察到的 Run 和后台队列均为 0。当前源码通过 10 个既有脚本，包含隔离进程启动、HTTP 会话切换和退出 | 新版本服务账号的系统代理、换端口、Broker 退役与真实对话 |
| Linux x86_64，Node 22.23.2 | 7 个脚本通过。现有控制面、生命周期和监督服务均在运行，健康端点返回 200。控制面与监督服务使用同一用户 | 分离用户的 runner 权限、首次额度和真实 CLI 续期 |
| Linux arm64，Node 24.12.0 | 7 个脚本通过。仅为本轮命令选择既有 Node 工具链。未发现目标桌面服务单元，7690 端口未取得 HTTP 响应 | 尚无对应 systemd 服务验收，未变更主机服务 |
| macOS arm64，Node 24.21.0 | 7 个脚本通过。本机健康端点返回 200，未确认监听进程由目标 LaunchAgent 托管 | LaunchAgent 精简 PATH 和系统代理变更 |
| Android | 工作台、选择器和领域层共 8 个测试类，44 个用例通过，失败、错误和跳过均为 0 | ADB 未发现设备，未发现已配置的 AVD。未执行安装和界面交互 |

**Windows 检查。** `network-proxy`、`codex-broker-retirement-client`、`codex-broker-retire`、`codex-broker-turn-activity`、`codex-proxy-account-binding`、`codex-windows-broker-pipe-security`、`http-provider-sync-routes`、`provider-management-list-route`、`http-session-provider-profile-isolation`、`models-codex-managed-home` 均通过。公开边界脚本及其测试通过。

`http-session-provider-profile-isolation` 原先把 Provider 运行目录放在配置目录内，Windows 拒绝启动。调整为同级目录，并使用平台 PATH 分隔符。退出等待同时识别退出码和终止信号，启动失败也进入清理流程。所有原有业务断言保留，验证了切换账号后清空旧模型、其他会话保持原账号、新建会话绑定和拒绝未知账号。成功消息移至清理结束后。

**三个远端平台的共同检查。** 每台主机使用独立临时目录、独立 HOME 和当前工作树的 31 个相关文件。运行 `network-proxy`、`agy-account-lock`、`agy-runtime-isolation`、`agy-refresh-conflict`、`agy-session-storage`、`codex-broker-turn-activity` 和 `native-oauth-lock`。三台主机共 21 次脚本检查通过，临时目录已清理。锁持有进程退出后的接管检查不能证明凭据事务在所有写入阶段均可恢复。

**阶段结论。** 本轮覆盖源码集成、隔离 HTTP 服务和客户端本地逻辑。正式验收仍需使用可追溯的候选版本、专用测试账号和 Android 设备，逐项记录删除重登、多账号并发、断网重启、认证失败、凭据提交中断、预热时序和真实对话。未操作现有账号，未启用预热，未覆盖安装或发布。

### 6.6 候选版构建与覆盖安装（2026-12-23）

**源码范围。** 候选包固定使用 `main` 的 `5167090cdcd57e210af9080166a0198a8981c35c`，共 48 个文件。各平台从该提交导出，未带入并发任务的工作树改动。§6.2 提到的 `test-agy-stability.mjs` 原本整份未跟踪，其中获准更新的断言只在共享工作树中，未计入候选提交的回归结果。

**提交复核。** 干净源码通过公开边界扫描和规则测试、桌面更新与发布元数据测试、聊天翻译覆盖检查和 §6.5 所列 10 项 Windows 检查。首次运行时缺少 npm 依赖，按锁文件安装后，受影响的 4 项检查全部通过。

**平台记录。** 公开版本由 0.2.5 升至 0.2.6，桌面内部构建号由 1.0.96 升至 1.0.97。下表按安装、服务健康和业务场景分别判定。各包完整 SHA-256 见对应候选目录的校验文件。

| 平台 | 产物与安装 | 验收证据与限制 |
|---|---|---|
| Windows x64 | Setup 和两份 MSI，未签名。两份 MSI 均原位升级成功，未单独执行 Setup | 最终 Machine MSI 解包扫描 8,763 个文件，无发现。服务和桌面版本、提交完全一致。健康端点 HTTP 200、ready，Owner 激活就绪 |
| Ubuntu 24.04.4 x86_64 | DEB 通过 dpkg 原位升级，退出码 0 | 升级前无阻塞 Run，升级后 4 项服务 active，健康端点返回 ok、ready。未覆盖分离用户场景 |
| Linux arm64 | 在 Ubuntu 24.04.4 构建 DEB，核对架构与内部版本 | 首轮未安装，后续隔离验收见 §6.9。未变更线上服务 |
| RHEL 9 x86_64 | 首轮已构建 RPM | 未进行目标系统验收，后续已停止维护，不纳入发布 |
| macOS arm64 | DMG，ad-hoc 签名，未公证。已覆盖安装 | 升级前无阻塞 Run，安装后核对 Bundle ID、版本及深度严格签名校验，健康端点恢复 ready。扫描安装目录 9,716 个文件，无未处理发现。登录启动未启用，未验证 LaunchAgent 精简 PATH |
| Android | GitHub APK，`com.agentoncloud.android`，0.2.6 / 245，证书 SHA-256 与 GitHub 渠道一致 | 按用户指定使用 API 35 x86_64 模拟器，先装同签名 0.2.5 / 244，再用 `adb install -r` 覆盖成功。启动 MainActivity 后显示首次连接页，未配对或登录 |

**Linux 包检查。** 两份 DEB 和一份 RPM 的本地 SHA-256 均与构建主机一致。分别解包扫描，每包 9,274 个文件，无发现。x86_64 构建机 Node 22 产生版本要求警告，包内运行时为 Node 24.24.0。历史 RPM 构建曾报告缺少 build-id 和重复文件条目，未验证影响。

**产物追溯。** 本轮产物位于 `G:/AgentoC/release-candidates/` 下的 `{windows,linux,macos,android}-0.2.6-1.0.97-5167090c` 四个目录。Windows 保留 `.build.json` 和 `installation-evidence.json`，其余平台按最终文件名保存 BUILDINFO。仓库生成器不支持 APK，APK 的 BUILDINFO 按更新器的标记格式单独生成。Android 安装版本以 versionCode 245 为准。

**Windows 原位升级。** 升级前运行任务和后台队列为零。Machine MSI 通过管理员管道执行标准 MajorUpgrade，返回 0。Desktop MSI 经管理员身份执行时，目录保护检查拒绝，返回 1603。按 `Ragent.DesktopGuard.cs` 的非提权要求改由当前普通用户在原目录安装，返回 0，未绕过保护。升级后只读复核确认身份复用、数据布局及服务令牌通过。三个服务均自动启动且运行中，ControlPlane 和 RunnerSupervisor 仅有 `SeChangeNotifyPrivilege`，LocalSystem Broker 另有 `SeAssignPrimaryTokenPrivilege`、`SeIncreaseQuotaPrivilege`、`SeTcbPrivilege`。

**Windows 桌面。** 在已升级的客户端打开“模型提供商”，进入“添加模型提供商”，确认 Codex、官方登录、API Key 及默认模型字段可见，取消后返回提供商页面。未提交表单，未验证首次登录、真实模型列表或额度。

**业务验收。** 本轮未对个人账号执行删除、撤销凭据、断网或付费对话。§5.2 中的专用账号删除重登、多账号并发、首次额度、认证失效、凭据提交中断、系统代理变化及真实对话仍需逐平台验证。预热保持 §6.4 的决策。

### 6.7 Windows Owner 激活超时复核（2026-12-23）

**故障现场。** 1.0.97 在安装后通过即时检查，随后控制面日志于本机时间 17:26:28 记录 `OSV_HELPER_TIMEOUT`。18:21 复查仍为同一 PID 218448，服务处于 Running，`/healthz` 返回 503，CLI 降级，Owner 激活为 failed。首次安装成功不能作为持续运行通过的依据。18:25 在确认任务和后台队列为空后重启旧控制面以恢复升级准入，该次恢复不计入新版结果。

**原因与修复。** 只读身份检查的原生辅助进程有 5 秒等待上限。原有逻辑识别外层检查超时，遗漏了辅助进程超时，导致监听循环退出后不再恢复。系统事件未证明首次超时由内存压力引起，也没有证据确认管道曾阻塞。修复提交 `00326c7de0099376fbc79f382e1bd5132de0905e` 同时读取标准输出和错误流，保留超时上限，终止后确认退出。空闲检查或请求检查超时时，仅在确认清理及权限撤销安全后退避重检。不会重放原请求、续期或直接签发权限。身份、安装绑定、辅助进程退出或撤销不能确认时仍拒绝恢复。

**回归依据。** 原有激活测试的两个参数列表纳入本次错误码，验证关闭、退避、重新检查和恢复监听。同步修正既有测试与历史提交 `4d6a2237` 的两处不一致，传输失败沿用安全恢复断言，服务快照同时核对 ready 和 activationReady。干净提交通过 9 项激活、21 项生命周期、6 项管理信任、28 项原生检查及服务 HTTP 集成。通过公开边界扫描及规则测试、桌面更新和构建元数据检查。

**重新构建与覆盖安装。** Windows 候选版改用 0.2.6 / 1.0.98，取代 §6.6 的 Windows 1.0.97。目录为 `G:/AgentoC/release-candidates/windows-0.2.6-1.0.98-00326c7d`。Setup SHA-256 为 `49ed47509ccd952d866ce33fd7f5af68153383e528d926916f5146a6e1997f1a`。最终 Machine MSI 解包扫描 8,763 个文件，无发现。包内及安装后的两个修复文件均与 Git 对象一致。通过管理员管道执行 Machine MajorUpgrade，普通用户升级 Desktop MSI，两者均返回 0。两个安装目录版本和提交一致，身份复用、数据布局、服务令牌、三个服务的运行状态及 §6.6 所列特权配置均通过复核。未单独运行 Setup，仍无 Authenticode 签名。

**持续运行结果。** 本机时间 18:34:20 至 18:46:20，每约 2 秒采集一次 `/healthz`，原始记录见候选目录的 `health-samples.csv`，安装记录见 `installation-evidence.json`。

| 项目 | 实测 | 结论 |
|---|---|---|
| 持续失败与重启 | 359 次均为 PID 98388，无 failed，无辅助进程超时错误。服务日志复查仅见旧版的超时 | 12 分钟内未复现持续降级，结束后复查为 200、ready、listening |
| 连续可用性 | 347 次 200，12 次 503 均为 inspecting、无错误码。每次下一采样均已恢复 200，采样间隔 2.004 至 2.017 秒 | 未达到全程 200。原生监听器空闲 30 秒后关闭管道并重检，期间确有短暂不可用。采样间隔不能当作精确故障时长 |
| 超时后自动恢复 | 现有测试验证超时分支和恢复安全检查，实机观察期间没有新的超时 | 未在安装实例强制制造超时，尚无实机超时恢复或长时间高负载运行证据 |

### 6.8 Windows 常驻监听与按请求核验（2026-12-23）

**实现。** 提交 `3eb04d38b542c008ed40ee2f8cd0fd2b53bf1e00` 取消空闲 30 秒主动关闭管道的行为。原生辅助进程在管道就绪后等待连接，父进程输入关闭时退出。Node.js 仅在收到就绪通知后解除启动计时。连接建立时开始计算 30 秒绝对期限，后续握手不重置该期限。每个连接仍只处理一次请求，处理完成或异常退出后重新建立监听。

**身份与授权。** 每次激活都重新检查对端进程、创建时间、SID、会话、安装权限及辅助程序信任信息。复用或签发权限前，将当前发布清单、完整安装记录及可执行文件路径与启动时的记录比较。保留防重放、回执、撤销和恢复安全检查。空闲等待不创建授权。

**构建与覆盖安装。** 干净提交构建 Windows 0.2.6 / 1.0.99，产物和验收记录位于 `G:/AgentoC/release-candidates/windows-0.2.6-1.0.99-3eb04d38`。Setup SHA-256 为 `1a9067163525a9fa9253e0209dd4cbb53ff2707aa3350c0be6ad907e328f618a`。最终 Machine MSI 解包扫描 8,763 个文件，无发现。管理员管道执行 Machine MajorUpgrade，当前普通用户执行 Desktop MSI，两者均返回 0。两个安装目录版本及提交一致。已核对安装后的四个运行时模块、原生辅助程序哈希、服务令牌及 §6.6 所列服务权限。Setup 未单独运行，仍未签名。

**回归检查。** 9 项激活、21 项生命周期、6 项管理信任、28 项原生检查和服务 HTTP 集成通过。已同步修改隔离服务验收脚本中依赖空闲重建的次数与等待条件，未运行该双服务隔离套件。以下实机结果来自已安装的 Windows 服务。

**实机验收。** 首次采样因采集进程中断而停止，单独保留在 `idle-health.csv`，不拼接计时。重新连续采样从本机时间 19:38:04.465 至 20:08:07.843，共 30 分 3 秒。相邻采样间隔最大 2.16 秒。下表所列文件均在本节候选目录中。

| 验收项 | 结果与依据 |
|---|---|
| 至少 30 分钟空闲，无周期性 503 | 通过。`idle-health-continuous.csv` 共 888 次，全部 HTTP 200，控制面、CLI 均为 ready，Owner 均为 listening。结论限于采样窗口 |
| 空闲期间不重建监听 | 通过。控制面 PID 235476，监听器 PID 131040，全部采样一致。首尾核对监听器创建时间均为 19:29:17，首次连接前未发布临时 CLI 管道 |
| 空闲后首次连接 | 通过。20:08:18 使用已安装 CLI 执行只读 `managed-process list`，约 3.63 秒完成，退出码 0。请求后出现临时管道，监听器按连接轮换。仅记录脱敏状态，见 `first-connection.txt` |
| 每次请求验证身份 | 代码审查及回归通过。两次独立 CLI 调用均成功，各自触发一次监听轮换。逐次检查对端、安装绑定与权限的依据为调用链和既有测试，未在正式实例伪造身份 |
| 原授权到期且不因复用续期 | 通过。第二次调用成功，`reuse.txt` 与首次记录的截止时间均为 20:08:49.629。20:08:51 复查临时管道及其辅助进程均已撤下，见 `expired.txt`。该期限针对本地引导授权，不代表所有应用会话的有效期 |
| 异常退出和重启无残留 | 通过。确认无活动任务、无临时授权后终止空闲监听器 243408，原控制面自动恢复，仅有监听器 241352。随后重启控制面，新 PID 242220，仅有监听器 243632。再次调用 CLI 成功，授权到期后仅剩监听器 243072，健康检查为 200。见 `after-listener-exit.txt`、`after-restart.txt`、`reconnect.txt`、`final-state.txt` |
| 健康状态真实反映可用性 | 通过。未改动健康端点或就绪判定。用原生进程身份、临时管道和真实 CLI 请求交叉核验。未单独模拟父进程崩溃或高负载超时 |

### 6.9 Ubuntu ARM64 隔离安装验收（2026-12-23）

**对象与边界。** 使用原生 aarch64 主机上的独立 Ubuntu 24.04 systemd 容器，私有 cgroup 命名空间和独立 cgroup2 挂载。验收期间不映射宿主端口、不安装到宿主。旧版 `0.2.5 / 1.0.96` 和候选版 `0.2.6 / 1.0.97` 均核对包摘要。候选文件为 `Ragent-0.2.6-linux-arm64.deb`，提交 `5167090cdcd57e210af9080166a0198a8981c35c`。差量传输后核对完整包 SHA-256 为 `157e5d16e51ca5af3aabfb18535a65a50e1015072d975072bdef11f1c88c3085`，与发布候选目录和 BUILDINFO 一致。

**验收通过（Ubuntu 24.04.5 LTS arm64 容器）。** 为运行 systemd，临时容器增加 SYS_ADMIN 能力并放宽 seccomp 和 AppArmor 限制，验收时禁用外部网络。未验证默认容器安全策略、宿主内核兼容性、整机重启、桌面显示或真实 Provider 对话。

| 步骤 | 实测结果 |
|---|---|
| 安装与覆盖升级 | apt 安装旧版后升级候选包成功，dpkg 显示 `install ok installed`、arm64、1.0.97 |
| 服务与 Owner | 四项服务、两个套接字 active，存储清理定时器 waiting。回环地址 `/healthz` 成功，新建本地会话返回 `role=owner` |
| 重启主服务 | 重启后 `/healthz` 恢复成功响应 |
| 普通卸载 | apt remove 后主服务 inactive，dpkg 显示 `deinstall ok config-files`。未执行 purge |
| 重装候选包 | 服务、套接字、定时器和健康检查恢复。升级、卸载和重装后 `auth.json` 与 `ragent.env` 的摘要均与升级前一致 |

脱敏记录保存在候选目录 `linux-0.2.6-1.0.97-5167090c/ARM64-UBUNTU24-ACCEPTANCE.txt`。本次容器、临时镜像和远端任务目录已清理。

### 6.10 发布边界

**维护范围。** 自 2026-12-23 起停止维护 RHEL 9 和 Rocky Linux 9 的 RPM。历史验收与资产保留。新版本发布清单、摘要、构建标记和验收门禁均排除 RPM，不得直接将含旧 RPM 的整个候选目录作为上传清单。Linux 桌面继续维护 Ubuntu 和 Debian 的 x86_64、arm64 DEB。

**2026-12-23 复核。** Windows 常驻监听专项通过，采用 §6.8 的 1.0.99（`3eb04d38`）替代 1.0.98。Linux、macOS 和 Android 保留 §6.6 的构建号与提交 `5167090c`。四个候选目录的摘要、公开边界、桌面更新与构建标记检查通过。两份 DEB 已逐一匹配原始摘要和 BUILDINFO，另存 `SHA256SUMS-DEB.txt` 供汇总。发布时逐资产使用实际提交和摘要，并披露 Windows 未签名、macOS 临时签名且未经公证。

**暂缓全平台正式发布。** Ubuntu 24.04 x86_64 原位升级与 arm64 容器安装已有证据，发布说明应区分两者的覆盖范围。其他 Ubuntu 版本和 Debian 组合未完成本版安装验收，不得添加对应验证标记。§6.6 的专用账号与真实对话场景仍待验证。远端 Latest 为 `v0.2.5`，未发现 `v0.2.6` 标签。

截至 12 月 23 日验收结束，尚未推送、打标签或公开发布。后续获准按已验收范围发布，结果见下节。

### 6.11 公开发布与自动更新复核（2026-12-25）

GitHub 于 00:50:44 UTC 将 [v0.2.6](https://github.com/ragent-app/Ragent_product/releases/tag/v0.2.6) 发布为 Latest。标签指向 `bc88eb3f9e272f219117936f27052b00d2b77400`。安装包各自的构建提交以 BUILDINFO 为准。发布前公开边界、桌面更新、发布标记、Windows Owner 服务与激活、HTTP 会话 Provider 隔离检查通过。

| 公开资产 | 验收范围与限制 | 更新复核 |
|---|---|---|
| Windows 11 x64 Setup | 1.0.99，`3eb04d38`。覆盖升级、激活、过期、重启及 30 分钟空闲观察通过。未签名 | 0.2.5 可发现更新。发布说明保留 0.2.3、0.2.4 手动升级提示 |
| macOS Apple silicon DMG | 1.0.97，`5167090c`。覆盖安装、签名完整性与服务恢复通过。临时签名，未公证 | 0.2.5 可发现更新 |
| Ubuntu 24.04 x86_64 DEB | 1.0.97，`5167090c`。原位升级和服务检查通过 | 匹配 `ubuntu:24.04:x64` |
| Ubuntu 24.04 ARM64 DEB | 1.0.97，`5167090c`。仅 §6.9 所述容器验收 | 匹配 `ubuntu:24.04:arm64` |
| Android GitHub APK | versionCode 245，`5167090c`。GitHub 证书匹配，API 35 模拟器从 244 升级并启动 | Android 使用的公开发布列表包含正确的 APK 地址、摘要及版本码 245 |

**远端核对通过。** 五个安装包、五份独立校验文件、五份 BUILDINFO 和 [SHA256SUMS.txt](https://github.com/ragent-app/Ragent_product/releases/download/v0.2.6/SHA256SUMS.txt) 共 16 项，发布前后逐项核对名称、大小和 GitHub SHA-256，均与本地一致。五个公开下载地址跟随重定向后 HEAD 均返回 HTTP 200。未包含 RPM、PRoot 或 Google Play 构建。

**更新验证边界。** 使用与 0.2.5 相同的桌面更新器读取线上 GitHub 列表，按四个桌面目标检查，均返回 `updateAvailable=true`，目标版本、构建、提交、摘要、大小和下载地址匹配。本轮未通过客户端自动安装或重启，Android 仅核对发布元数据。其他 Linux 组合未添加验证标记。§6.6 中专用账号及真实对话等未验收场景仍保留。

### 6.12 Google Play 生产发布（2026-12-25）

发布前查询到生产版本为 0.2.5（244），已上传 APK 和 AAB 的最高版本码为 244。按正式版授权，从干净提交 `5167090cdcd57e210af9080166a0198a8981c35c` 导出并构建 Play 渠道的 `bundlePlayRelease`。bundletool 校验通过，包名 `com.agentoncloud.android`，版本 0.2.6（245）。JAR 验签和 Play 上传证书指纹匹配。AAB 的 SHA-256 为 `2712c02e7247c05da88c69619d107877ff4fb5178a2770ff13876b8e82249246`。

上传摘要匹配后，向 production 提交中英文说明并完成 validate、commit。另开 API 会话回读确认生产轨道为 0.2.6（245）、状态 `completed`，AAB 摘要一致。Alpha 和 internal 保持 165，beta 为空。北京时间 10:25 复查 [Google Play 美国区公开页](https://play.google.com/store/apps/details?id=com.agentoncloud.android&hl=en&gl=US)，中英文页面的版本字段均已从旧版切换为 0.2.6。其他地区与各设备的实际分发状态未核实。现有模拟器不含 Play 商店，未验证 Play 签名版本的应用内升级。

### 6.13 客户端从 0.2.5 升级至 0.2.6（2026-12-25）

使用公开旧版客户端发现更新、下载并交给系统安装。安装后核对版本、重启结果和健康状态。以下范围不含账号配对、真实 Provider 对话、整机重启或其他发行版。

| 平台 | 客户端下载、校验与安装 | 重启与健康结论 |
|---|---|---|
| Windows 11 x64 | 原机 Machine 与 Desktop 均已回到 0.2.5 / 1.0.96。桌面发现并下载 0.2.6，缓存 Setup 共 307,985,408 字节，SHA-256 与公开包一致 | **自动交接未通过**。客户端启动的 PowerShell 退出码为 0，未发出 `RAGENT_READY`，结果记录为 `handoff-failed`。详见下文 |
| macOS arm64 | 无阻塞 Run 并备份后回到 0.2.5。由桌面触发更新，交接日志出现 `RAGENT_READY`，记录摘要匹配公开 DMG，最终状态 `installed` | 通过。桌面和服务均为新进程，0.2.6 / 1.0.97、提交 `5167090c`，严格深度签名验证通过，`/healthz` HTTP 200 |
| Ubuntu 24.04 x86_64 | 0.2.5 / 1.0.96 在 systemd 启动后重新安装以补齐会话配置。通过 SSH 转发访问 GitHub，保留 HTTPS 和产品校验。点击更新，安装前独立复算缓存 DEB 摘要与 GitHub 一致，polkit 一次性授权成功 | 通过。更新记录 `installed`，dpkg 为 1.0.97，控制面 PID 2115 → 4180，四项服务 active，健康端点 ready，重新打开的桌面显示 0.2.6 已是最新版 |
| Ubuntu 24.04 arm64 | 从 0.2.5 / 1.0.96 点击更新，客户端完成下载及校验，pkexec 目标摘要匹配，polkit 认证安装成功。安装后缓存已清理，未另行复算 | 通过。dpkg 为 arm64 / 1.0.97，控制面 PID 1556 → 10193，健康端点 ready，重启后的桌面显示 0.2.6 已是最新版 |
| Android GitHub | API 35 x86_64 独立模拟器从 244 点击更新，授权未知来源并确认系统安装。已安装 APK 摘要匹配公开包，apksigner 证书匹配 GitHub 渠道 | 通过。安装完成后手动点 OPEN，245 / 0.2.6 的 MainActivity 在前台，欢迎页正常，未见崩溃或 ANR。未验证物理设备或配对后的后端 |

两种 Ubuntu 验收均使用隔离的 systemd 容器、Xvfb 和临时用户，放宽了容器运行限制，未覆盖默认沙箱策略或物理显示。Linux 验证标记范围保持不变。

**Windows 本机基线与失败点。** 确认无活动 Run 并通过安装准入后，首次卸载因 `ManagedRemove` 失败自动回滚。经授权清理已核实的残留 Runner 进程后，标准卸载和旧包重装成功，保留原 Owner 身份与数据。两套组件的 0.2.5 / 1.0.96 标记一致。原版桌面四次尝试均在交接时失败，包括从资源管理器重新启动后重试。日志均为 `code=0 ready=false installing=false verified=false`，未进入 UAC。客户端正确报告失败，首次下载的 Setup 摘要为 `1a9067163525a9fa9253e0209dd4cbb53ff2707aa3350c0be6ad907e328f618a`。

**Windows 分段恢复通过。** 手动启动随包更新脚本时，首次在校验阶段无法加载 `Get-FileHash`。仅对该次恢复进程限定 Windows PowerShell 系统模块路径后，脚本复核缓存包摘要并发出 `RAGENT_READY`。人工结束旧桌面进程，按本次授权由原生 UAC 确认安装。Desktop、Machine MSI 均返回 0，Machine 日志确认 `WIX_UPGRADE_DETECTED`。桌面自动重启，`last-update-result.json` 为 `installed` 且有 `verifiedAt`，两套组件均为 0.2.6 / 1.0.99 / `3eb04d38`。健康端点 HTTP 200，Owner 已监听，三项服务运行，Broker 四项特权与其余两服务各一项特权均符合要求。MSI 记录了待重启删除的临时回滚文件，本轮未重启宿主。手动启动时的模块错误不能解释原始零退出，自动交接根因仍待定位。

**结论。** 五个 GitHub 目标中四个通过上述客户端验收。Windows 仅分段恢复成功，暂不宣称其无人干预自动更新通过。Play 生产发布与商店可见性已核对，设备端升级单独待验。脱敏截图、安装日志和预检记录保存在本地发布目录的 `client-acceptance` 子目录，不作为公开资产上传。

### 6.14 Windows 自动更新交接修复与本机回归（2026-12-25）

**故障定位。** 在同一台 Windows 11 x64 主机上，`df5476cd` 直接以普通子进程启动 Windows PowerShell 5.1，能收到 READY，但桌面退出后助手随之消失，结果停在 pending。`7ceff28d` 保留管道并直接分离启动 PowerShell，约 118 ms 后退出码为 0，无脚本初始化日志、无 READY，重现 §6.13 的 `handoff-failed`。前者无法独立完成安装，后者未进入脚本。单独修复模块加载不足以解决交接问题。

**实施。** `bf0e870c` 将机器安装自带的 Node 运行时复制到更新缓存，分离启动该宿主，再由它以普通子进程启动系统 PowerShell。宿主跨越桌面退出继续运行，两个 MSI 的安装目录均不被宿主占用。助手从系统模块路径加载所需命令，重算摘要、检查活动任务后才发送 READY。桌面只触发一次退出，提前结束时等管道关闭再判定，即使退出码为 0 也必须有 READY。两端可同时追加诊断日志。

**首轮回归与补修。** `bf0e870c` 在日志 `030606-0be21b` 中完成交接、安装、健康检查和自动重启，但桌面继承缓存工作目录，首次启动后成功结果仍未归档。另行从正常入口启动后才清理缓存并归档。`681f0a56` 显式以桌面可执行文件所在目录重新启动。为重新验收回退时，ManagedRemove 曾失败并回滚，核实空闲的残留 Runner 并清理后重试成功。卸载遇到残留进程的风险仍需独立跟踪。

**最终验收边界。** 本机使用原版 0.2.5 / 1.0.96 机器服务（`2cefef14`），配套桌面由 `681f0a56` 按 0.2.5 / 1.0.96 重建。两份更新器文件与 1.0.100 候选负载逐字节一致。更新目标为 GitHub 已发布的 0.2.6 / 1.0.99（`3eb04d38`）。修复需要在发起更新的客户端生效，已发布的旧客户端无法通过尚未启动的目标安装包获得修复。未更换任何公开资产。

| 检查 | 本机证据与结论 |
|---|---|
| 发现、下载与校验 | 通过。确认目标缓存不存在后，从“发现更新”重新下载，共 307,985,408 字节。助手校验、独立复算与 GitHub 摘要均为 `1a9067163525a9fa9253e0209dd4cbb53ff2707aa3350c0be6ad907e328f618a` |
| 交接 | 通过。日志 `031957-1a3f4b` 记录 03:20:25 UTC 收到 READY，原桌面 PID 214084 退出，助手自动启动 Setup，桌面 MSI 返回 0 |
| 安装 | 通过。经用户确认原生 UAC 后机器 MSI 返回 0，Setup 于 03:24:43 UTC 返回 0。两份 MSI 均检测到旧产品，未使用 `REINSTALL=ALL` |
| 自动重启、版本和缓存 | 通过。桌面自动重启为 PID 303804，机器和桌面均为 0.2.6 / 1.0.99 / `3eb04d38`。关于页显示当前已是最新版本。03:24:44 UTC 的 `last-update-result.json` 已记录本轮 installed 和目标摘要，待处理结果及该摘要缓存目录均已清除，无需再次启动 |
| 升级后健康 | 通过。控制面 PID 311068 → 238032，`/healthz` 返回 HTTP 200、ok=true，Owner 已监听。三服务运行，Broker 保留四项必需特权，ControlPlane 和 RunnerSupervisor 各仅有 SeChangeNotifyPrivilege。准入检查确认复用原身份且未签发权限 |

**本机候选构建。** 由已提交的 `681f0a564fb8e0e6eb6c2b8bf86c90fd3e105d38` 构建 0.2.6 / 1.0.100，Setup SHA-256 为 `22321b968e0241be11053d1f410aef1c7c689216751717a1a2643a2ac1f676e7`。机器与桌面负载分别扫描 8,763 和 85 个文件，均无发现。产物摘要及 MSI 身份预检通过，Setup 和 MSI 均未做 Authenticode 签名。桌面自动更新、更新元数据、发布构建标记、公开边界及 HTTP 会话 Provider 隔离检查均通过。

**本机最终状态。** 自动升级验收完成后，另行通过管理员管道升级机器 MSI，并以普通用户升级桌面 MSI。两份 MSI 均为标准 MajorUpgrade，返回 0。机器和桌面均为 0.2.6 / 1.0.100 / `681f0a56`，关于页显示已是最新版。控制面 PID 291656，健康端点 HTTP 200，Owner 正常监听，原身份、三项服务和特权复核通过。MSI 日志记录了待系统重启删除的临时回滚文件，未重启 Windows。

**结论。** 带修复的本机 0.2.5 客户端到公开 0.2.6 的完整升级链路通过，所需人工操作为点击更新和系统 UAC 确认。§6.13 原版 0.2.5 的失败记录仍有效。1.0.100 只在本机安装，GitHub 和 Play 公开包未变更。已受影响的客户端可手动运行经核验的 Setup 完成升级，获取本次修复仍需安装包含修复的新构建。验收证据保存在本地候选目录 `windows-0.2.6-1.0.100-681f0a56/acceptance`。

### 6.15 Windows 卸载残留 Runner 与 ManagedRemove（2026-12-25）

**定位。** 旧版 MSI 日志可确认 ManagedRemove 返回 1 并产生 1722 / 1603、随后回滚，未记录内部错误码。卸载脚本在移除服务前会拒绝仍有产品进程的状态。旧 Broker 通过 CreateProcessAsUser 创建独立的 Owner Runner，仅保存进程句柄。关闭句柄不会停止进程，Broker 停止后宿主和下游进程可能继续占用安装目录。本机升级后的进程记录证实了这一点。

**修复。** 提交 `49e1a5df` 让 Broker 在创建宿主时通过 `PROC_THREAD_ATTRIBUTE_JOB_LIST` 将其原子地纳入专属、不可继承的匿名 Job。服务停止先等待 IPC 工作线程结束，再终止该 Job 并在 5 秒内核对活动进程数归零。启动失败、失效宿主替换也会回收 Job，异常退出由 `KILL_ON_JOB_CLOSE` 兜底。管道短时繁忙或无法确认会话时不销毁正在工作的宿主。保留原有卸载保护和回滚，不按映像名、命令行或路径批量终止进程。

**旧版边界。** 新 Job 无法追溯管理升级前已经脱离 Broker 的进程。1.0.100 → 1.0.101 后，按既有授权逐一核实旧版 3 个宿主的所有者、创建时间、父进程消失、子树、空闲和连接状态，再一次性清理。未清理 1.0.101 的运行中宿主。存量机器若有同类遗留仍需单独核实，未知进程继续阻止卸载。

| 实机检查 | 证据与结论 |
|---|---|
| 1.0.100 → 1.0.101 | 通过。机器和桌面版本及提交一致，健康端点 HTTP 200，Owner 正常监听 |
| 1.0.101 完整卸载 | 通过。卸载前 Broker PID 311276、Runner PID 308080 仍在运行。12:00:51 进入 ManagedRemove，12:00:56 进入 DeleteServices。机器和桌面 MSI 首次均返回 0，未手动结束新版 Runner。卸载后产品服务和产品路径进程均为 0，旧 PID 已退出，机器 Node 和桌面可执行文件均移除，保留 ProgramData 用户数据 |
| 1.0.101 重装 | 通过。两份 MSI 均返回 0，原 Owner 身份和数据布局验证通过，控制面 PID 311828，HTTP 200，Owner listening，Broker 四项特权，其余两项服务各仅 SeChangeNotifyPrivilege |
| 带 Codex 子树再次卸载 | 通过。无活动 Run 时保留实际启动的 Runner 及后代共 9 个进程，含 Node、cmd、conhost、PowerShell 和 Codex。12:05:33 进入 ManagedRemove，12:05:38 进入 DeleteServices，两份 MSI 返回 0。Broker 与上述 9 个 PID 全部消失，产品服务及安装路径进程均为 0，未手工清理新版进程 |
| 再次重装与 1.0.101 → 1.0.102 | 通过。重装后 HTTP 200，Owner listening。随后按管理员管道执行机器 MajorUpgrade，桌面 MSI 以普通用户执行。两份升级 MSI 返回 0，未使用 REINSTALL=ALL。旧 Broker 155712 和含 Codex 的 9 个进程全部退出，新 Broker 302484 创建 Runner 313076 和新子树 |
| 最终状态 | 通过。机器与桌面均为 0.2.6 / 1.0.102 / `49e1a5df`，关于页显示已是最新版。控制面 PID 311892，HTTP 200，Owner 已监听，原身份及数据布局核对通过，三项服务运行，权限仍为 4 / 1 / 1 |

**范围。** 在本机 Windows 11 x64、无活动 Run 下，通过分离的机器和桌面 MSI 完成上述验收。未对 1.0.102 的 Setup 交互界面、异常杀死 Broker、活动任务中断或跨 Broker 重启的任务恢复做实机验收。Broker 生命周期结束会回收其 Job 内所有后代，不能据此承诺活动任务跨 Broker 重启存活。

**公开发包复核。** 本机安装回归通过，暂不放行公开替换。1.0.102 的 Setup SHA-256 为 `3c872aeed6d0a23defa1dcdcb551028d554ee1e0222f4f053d342006c1ef5d03`，已按现有 Windows 资产格式生成校验文件和构建标记。Setup 与 MSI 未做 Authenticode 签名。两版机器及桌面负载扫描无发现，安装包预检、公开边界、桌面更新、发布标记、会话隔离、Owner IPC、Node/Go Owner 互操作、Runner、Job 和受管 MSI 检查通过。

干净提交的 Broker 全套检查仍有 `TestApprovalContractGoldenVectors`、`TestMSIInstallGrantJSONMatchesControlPlane`、`TestServiceControlGrantBindsExactOperation` 三项失败。共享工作树另有前后两项的并发测试修改，未纳入候选。中间一项在修复前 `e42246a4` 也能复现，JS 的 `test-windows-msi-auto-install.mjs` 与 Go 输出一致但均与旧断言不同。品牌切换提交 `05dc1de0` 同步更改过两端前缀。本轮未修改预期摘要。发布前需独立核对并解决这些检查，在拟发布提交上重跑。GitHub 公开 Windows 包仍为 1.0.99，未变更 GitHub 或 Play。证据位于本地候选目录 `windows-0.2.6-1.0.101-49e1a5df/acceptance` 与 `windows-0.2.6-1.0.102-49e1a5df/acceptance`。

### 6.16 Broker 授权向量与 Windows 发包复核（2026-12-25）

**定位及修正。** 品牌切换 `05dc1de0` 更新了注册、审批、服务控制和 MSI 安装签名使用的域前缀及相关 QA 目标名称，部分固定测试向量仍沿用旧值。提交 `f2d599fe` 仅更新六份测试中的 21 个预期值，包含经授权合入的四份重叠测试修改。未改生产签名逻辑、测试输入、字段顺序、过期与拒绝规则。前节记录的三项失败在该提交上全部解除。

| 既有回归 | 核对依据与结果 |
|---|---|
| `TestApprovalContractGoldenVectors` | 通过。Go 与 Android 的设备及 Broker 注册、注册码、双方审批共 5 个摘要和 1 个固定验证码一致 |
| `TestServiceControlGrantBindsExactOperation` | 通过。Go 的 4 个预期摘要与已提交的 JS 向量一致，Android 对应审批断言通过；保留操作绑定、篡改和时效检查 |
| `TestMSIInstallGrantJSONMatchesControlPlane` | 通过。Go 与 JS 在同一既有向量上得到相同摘要，包含中文路径和特殊字符的序列化检查及后续状态查询、重放检查通过 |
| Broker 完整回归 | Windows 从提交导出运行 `go test -count=1 -v ./...`，126 项通过、23 项条件跳过、0 项失败。跳过项包括需要专用系统身份、服务、安装夹具或在线目录的检查 |
| 相关 Node 脚本 | 17 个脚本中 16 个通过，`test-windows-broker-pipe-server-identity.mjs` 因需隔离服务宿主跳过。另在提交导出中复跑 MSI 与服务授权脚本，均通过 |
| Android 认证模块 | 提交态 Broker 协议、远端审批和服务控制 3 个测试类共 13 项通过。完整模块 161 项中 153 项通过，临时访问 5 项与临时配对 3 项在签名验证时失败。只替换并发任务中的两份临时访问、配对签名夹具后对照运行 161 项通过。两份夹具未纳入本次提交，对照结果不作为提交态全绿证据 |
| 其他门禁 | `npm run test:approval-gates` 成功，含 Claude 与 Codex sidecar 决策。POSIX 专属检查及两个需显式启用的本地集成检查跳过。公开边界及其测试、桌面更新、发布构建标记、HTTP 会话 Provider 隔离均通过 |

**发包结论。** Windows 1.0.102 候选的三项 Broker 阻塞已解除，可进入 Windows 单平台发布审批。与候选源码 `49e1a5df` 相比只有测试和文档差异，未重建、未改写产物来源。沿用 §6.15 的两次真实卸载、重装和覆盖升级证据。本轮复核安装标记一致、HTTP 200、Owner ready，Setup 与 MSI 摘要及包身份检查通过。仍须披露未做 Authenticode 签名、旧版遗留进程需要单独核实、旧客户端交接限制及未覆盖的实机场景。当前不作跨平台整体放行，Android 临时访问及配对夹具需由对应任务独立合入并回归。GitHub Windows 公开包摘要仍与 1.0.99 一致，本轮未推送、打标签或替换资产。脱敏结果保存在候选目录 `windows-0.2.6-1.0.102-49e1a5df/acceptance/broker-f2d599fe`。

### 6.17 Android 签名夹具与发布复核（2026-12-26）

**实施。** 经授权，提交 `6cb17580` 仅合入连接引导、临时访问、临时配对三份既有离线签名夹具和配对测试的一行来源说明。生产代码、验证条件及测试断言不变。

| 既有测试 | 原提交 2738d780 | 修正后 6cb17580 |
|---|---|---|
| Android `:core:auth:testDebugUnitTest` | 161 项中 8 项失败，涉及临时访问和配对 | 161 项全部通过 |
| Android `:core:protocol:testDebugUnitTest` | 58 项中 11 项失败，其中连接引导 2 项、临时访问 1 项、临时连接 3 项、临时配对 5 项 | 58 项全部通过，含连接引导 4 项 |

两个 Android 模块在同一隔离导出中切换上述四个文件做对照，并从提交恢复文件后复跑。219 项无跳过。Node 的临时配对、临时连接及交付三个脚本在主工作树复跑，40 项全部通过。§6.16 记录的 Android 夹具问题已解除。

**未覆盖项。** 独立的 `tests/test-connection-bootstrap.mjs` 启动时找不到 `docs/ragent-android-core-contract.schema.json`，尚未运行契约断言。当前仓库及可见历史未找到该文件，未生成替代契约。需恢复权威文件后再复核这项检查，不能用 Android 签名测试代替。

**发布复核。** Windows 0.2.6 / 1.0.102 候选仍可进入单平台审批。相对构建提交 `49e1a5df` 仅测试及文档有变化。产物校验、MSI 身份、本机安装一致性、HTTP 200 和 Owner 就绪均通过，保留 §6.16 的签名及旧客户端限制。未重建、推送或替换公开包。GitHub Windows 公开摘要仍对应 1.0.99。本轮不作跨平台整体放行。脱敏结果见本地 `public-0.2.6/client-acceptance/pairing-20261226`。

### 6.18 Android 连接引导契约与发布复核（2026-12-26）

**来源与实施。** 初始公开提交已引用缺失的契约文件，新旧路径的可见 Git 历史中均未找到原件。经授权，提交 `62554e10` 依据现行服务端 v2 构造及上报逻辑、Android DTO 与验签器补写 [JSON Schema](./ragent-android-core-contract.schema.json)。该文件是现行协议的结构说明，不是找回的历史原件。未改生产逻辑、原测试样例或断言。

根级校验面向账号设备的签名契约。首个候选必须为 TURN，后续可有一个 WebRTC 候选；初始承载必须为 TURN，fallback 必须为空。回执区分首次写入和重复上报。签名真实性、密钥绑定、初始承载与候选 ID 的一致性、时效和配额仍由运行时代码检查。

| 既有验证 | 结果 |
|---|---|
| `test-android-core-contract-schema.mjs` | 通过。覆盖契约、候选、初始承载、公钥、回执及不支持的模式、候选、回退和传输 |
| `test-connection-bootstrap.mjs` | 8 项通过，0 项失败。覆盖签名篡改、TURN 凭据和配额、缺失 TURN 时拒绝、鉴权引导、迁移上报及幂等性 |
| `test-connection-bootstrap-direct-ice.mjs` | 全部断言通过 |
| 公开边界 | 扫描和规则回归均通过 |

**结论。** §6.17 的 Schema 缺失项已关闭，沿用该节 Android 219 项及 Node 40 项通过的证据。该结果仅覆盖本轮契约和既有回归，未重新验收各平台分发或 Play 设备端升级。Windows 1.0.102 的运行时代码未变，仍可单独进入发布审批，保留 §6.16 的签名、旧版交接与实机范围限制。本轮没有推送源码或更换公开包。检查摘要保存在本地 `public-0.2.6/client-acceptance/pairing-20261226`。

### 6.19 Android 演示账号登录后返回登录页（2026-12-27）

Google Play 0.2.6（245，源码 `5167090c`）的账号密码入口收到登录循环反馈。Accounts 日志显示演示登录和手机绑定均返回 200，自动连接电脑时创建意图返回 201，随后授权返回 403。同期记录到 6 次 `owner_auth_account_join_mismatch`。发布版源码中，绑定使用账号专属密钥，自动连接却提交默认密钥的公钥和签名。服务端核对绑定指纹后拒绝授权，客户端又将此拒绝当作账号凭据失效，清除了登录状态。

- 会话创建、恢复和刷新均保留绑定密钥的作用域。自动连接用同一密钥提交公钥和签名，核对目标、手机和指纹，授权前检查账号和设备是否切换。已验证连接上的手机凭据续期也按匹配的设备选择密钥。
- 该 403 仅提示电脑连接不可用，保留账号会话并允许重试。账号凭据失效或撤销仍要求重新登录。未修改线上服务、签名校验、授权时限或用户数据。

**本地回归。** 认证模块 161 项、协议模块 58 项、Play Debug 应用层 143 项，共 362 项通过，零失败、零跳过。沿用既有夹具验证演示登录后恢复会话、刷新、自动连接公钥与签名、403 后保留登录并重试成功，以及界面错误分类。现有续期测试通过，未实测账号专属密钥在设备端续期。公开边界扫描及规则回归通过。

**发布结论。** 修复只在源码中，Play 0.2.6（245）仍受影响。本轮未连接到 Android 设备，未用真实演示账号验收。下一版公开发布前，须用 Play 签名候选覆盖安装，验证账号密码登录、自动连接演示电脑、重启后恢复和凭据续期，确认无重复登录。未推送或上传新包。
