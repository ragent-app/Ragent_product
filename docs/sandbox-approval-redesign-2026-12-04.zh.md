# Ragent 权限、沙箱与审核机制重设计方案（路线 B + 三档对齐）

> 状态：设计定稿并进入分阶段实施（2026-12-04）  
> 适用范围：Windows / Linux / macOS 本地与远程会话控制面、Runner 执行器、Codex / Claude Code / Agy 适配器

## 1. 背景与根因

此前机制在日常开发（尤其 Windows 安装版）中频繁阻塞，根本原因有三条：

1. **Windows 执行身份错位**：控制面 `Ragent-ControlPlane` 与执行器 `Ragent-RunnerSupervisor` 均以 Session 0 虚拟服务账户（`NT SERVICE\*`）运行，且 `ControlPlane` 在 fork / 探测路径（如 `chat/codex-app-server-client.mjs`）中会直接拉起全机复用的 `codex-app-server-broker`。虚拟服务账户对用户目录（如 `%LOCALAPPDATA%\Android\Sdk`、`adb.exe`、`~/.gradle`、`~/.android`）默认无访问权限，导致即使配置了正确环境变量也会返回 `拒绝访问`。
2. **三档策略与审批门倒挂**：`full-auto` 与 `recommended` 在 `chat/provider-contract.mjs` 中都被强制切入受控审批模式，且只要静态 AST / 白名单无法完整解析命令（`unknown` / `complete = false`，如 `node -e`、`python -c`、`./gradlew`、变量展开、管道、重定向或非内置工具），`chat/windows-approval-gate.mjs` / `chat/approval-policy.mjs` 就返回 `prompt`，随后 `chat/runner-sidecar.mjs` 在无人值守（`full-auto`）下把 `prompt` 统一翻转为 `ragent_auto_deny`——结果是本应替用户自动放行的 `full-auto` 反而替用户自动拒绝了大量正常开发命令。
3. **沙箱边界与档位错配**：`conservative-auto` 以外的档位未明确“仅 `conservative-auto` 锁定工作区写入”，Linux `bwrap` 默认关闭且无 macOS / Windows 统一沙箱语义，迫使审批门用静态 AST 充当伪沙箱。

## 2. 设计目标

1. **桌面用户会话执行（路线 B）**：`Ragent-ControlPlane` 留在服务态保管 `config/` 控制面密钥；所有 Runner 与共享 `codex-app-server-broker` 统一运行在当前登录机主（`ownerSid`）的非提权桌面会话（Medium Integrity）中，天然具备用户工具链、SDK 与构建缓存访问权限。
2. **对齐 Codex / Claude Code 的三档边界**：保留现有账号/会话三档（`full-auto`、`approval` → `recommended`、`conservative-auto`）与正交 `plan` / `read-only` 模式，消除“用户需要理解两套安全模型”的心智负担。
3. **保留 `full-auto` 的 `on-request` 自动兜底能力**：`full-auto` 保留 Provider 审批回调，由 Ragent 自动放行 Codex / Claude Code 本身会暂停或拒绝的跨工作区构建、缓存写入与普通工具调用；只在极少数硬红线拦截。
4. **只有 `conservative-auto`（及只读模式）强制 `workspace-write` 沙箱，且 `conservative-auto` 允许联网**。

## 3. 三档权限 × 沙箱 × 审核矩阵

| 档位（`account-policy` / `riskMode`） | Provider 模式与回调 | 执行身份（路线 B） | OS 沙箱（Write / Read / Net） | Ragent 审核门（Gate & Review）行为 |
|---|---|---|---|---|
| **`full-auto`**<br>（自主执行） | **Codex**: `on-request` + `danger-full-access`<br>**Claude**: `default`<br>**Agy**: `default` | 桌面登录用户 `ownerSid`（Medium Integrity） | **无 `workspace-write` 限制**（Full Access）；<br>允许自由联网与用户级读写；<br>OS ACL 继续保护控制面 `config/` 密钥 | **默认 `auto-allow`**（包括跨工作区读写、权限扩张请求、未建模命令、`node -e`/`python -c`/管道/变量、`gradlew`/`adb`、常规 MCP）；<br>仅拦截 **硬红线**：控制面受保护路径（`Ragent\config`）、灾难性根/系统/主目录整根擦除、未授权的 Broker 宿主机服务变更；<br>`AskUserQuestion` / `ExitPlanMode` 透传给用户 |
| **`approval` → `recommended`**<br>（请求审批） | **Codex**: `on-request` + `danger-full-access`<br>**Claude**: `default`<br>**Agy**: `default` | 桌面登录用户 `ownerSid`（Medium Integrity） | **无 `workspace-write` 限制**（Full Access 作用域）；<br>允许自由联网；<br>OS ACL 继续保护控制面 `config/` 密钥 | **常规开发操作直接 `auto-allow`**（普通读写、构建/测试、脚本/管道、用户缓存写入不再因为 AST 未覆盖而弹卡）；<br>**仅明确高危动作弹审批卡 (`prompt`)**：工作区外删除/递归破坏、`git push --force`、系统目录写入、`sudo`/提权/Broker 服务控制、高敏凭据（`.ssh`/`.aws`/`.gnupg`）读取外传、权限扩张请求、未知高危外部 MCP 写入；<br>`approval-context-review` 仅作模糊高危项的辅助研判 |
| **`conservative-auto`**<br>（含兼容别名 `safe`） | **Codex**: `untrusted` + `workspace-write`（`networkAccess: true`）<br>**Claude**: `auto` + OS 沙箱<br>**Agy**: `default` + OS 沙箱 | 桌面登录用户 `ownerSid`（Medium Integrity） | **唯一启用 `workspace-write` 沙箱**：<br>• **写**：仅工作区 + Run 隔离临时目录<br>• **读**：系统与用户工具链/SDK 可读；隐藏/拒绝控制面 `config/` 与敏感凭据目录<br>• **网**：**允许联网** | **沙箱内常规开发 `auto-allow`**（含沙箱内读写、构建、测试、联网拉包）；<br>**沙箱外写入、权限扩张、提权、`sudo`/Broker 副作用操作、灾难性破坏或未确认越界写**：无人值守直接 **拒绝 (`ragent_auto_deny`)** 并返回明确 `reasonCode` |

> **正交模式 `plan` / `read-only`**：任意档位进入只读或计划模式时，OS 沙箱强制收窄为 `read-only`（禁止写入且只读模式下可断网），`ExitPlanMode` 始终等待用户确认。

## 4. 审核流统一状态机（4 步收敛）

所有来自 Codex (`item/*/requestApproval`)、Claude (`can_use_tool`)、Agy (`session/request_permission`) 的权限请求统一进入以下流水线：

1. **交互门（`AskUserQuestion` / `ExitPlanMode`）**：无条件 `PASS` 给前端界面，绝不静默自动回答或丢弃。
2. **硬红线检查（所有档位强制生效）**：
   - 目标触及 Ragent 控制面受保护配置/密钥目录（如 `ProgramData\Ragent\instances\owner\config`、`/var/lib/ragent/config`、`/etc/ragent`）；
   - 灾难性删除（文件系统根目录、系统目录 `C:\Windows` / `/usr` / `/etc`、用户主目录整目录递归删除）；
   - 命中硬红线：`full-auto` / `conservative-auto` 直接拒绝，`recommended` 强制弹卡或拒绝。
3. **按 `riskMode` 判定**：
   - `full-auto`：除步骤 1、2 及未授权的 Broker 宿主提权外，其余一律 `AUTO_ALLOW`（彻底移除 `unknown` / `complete = false` → `ragent_auto_deny`）。
   - `recommended`：命中高危特征（工作区外删除、系统目录写、`sudo`/提权、`force_push`、权限扩张、敏感凭据访问、未知外部写入 MCP）→ `PROMPT`（可选附带 `approval-context-review` 风险摘要）；普通工作区与用户级开发/构建命令（即使复杂管道或脚本）→ `AUTO_ALLOW`。
   - `conservative-auto`：目标必须在 `workspace-write` 边界内（允许联网，禁止工作区外写与权限扩张/提权）；边界内常规工作区操作 `AUTO_ALLOW`，越界或未确认写操作 `DENY`。
4. **审计留痕**：每次自动放行、弹卡与自动拒绝继续通过 `ragent.approval_decision` / `ragent.approval_response` 写入 Run spool，保持可观测与可回溯。

## 5. 路线 B 执行架构与三端沙箱设计

### 5.1 Windows 路线 B：服务控制面 + 用户会话执行面

```text
[Session 0] Ragent-ControlPlane (NT SERVICE\Ragent-ControlPlane)
  ├── 持有 config/ (auth, keys, session store) —— Runner 不可读
  ├── 禁止直接拉起 codex-app-server-broker / claude / agy
  └── 通过 owner-scoped Named Pipe 向用户会话派发 Run / Fork / 探测请求
         ▲
         │ 由 Ragent.PrivilegedBroker (acquireOwnerSessionToken) 拉起或桌面会话常驻
         ▼
[Desktop Session > 0] User Runner Host (ownerSid, Medium Integrity, 非提权)
  ├── 启动并托管 codex-app-server-broker.mjs (Codex 共享进程归属 ownerSid)
  └── 启动各次 Run 的 runner-sidecar.mjs
        ├── full-auto / recommended ──► ownerSid 普通非提权令牌 + Job Object
        └── conservative-auto       ──► OS workspace-write 沙箱 (允许联网)
```

关键约束：
- `lib/windows-execution-identity.mjs` 收紧：普通 Run 的执行令牌禁止 `isService === true`（`NT SERVICE\*` 服务账户 SID `S-1-5-80-*` 不再允许充当 Runner 身份），必须为当前机主非提权桌面用户令牌。
- `chat/codex-app-server-client.mjs` 中的 fork / 探测请求在服务模式下统一转发到用户会话 Runner Host / 用户态 Broker 通道，不再在 `Ragent-ControlPlane` 进程内直接 `ensureCodexAppServerBroker`。
- 若机主当前无任何交互式桌面会话（WTS 无可用 `ownerSid` 会话），显式返回可诊断错误，不降级回 `NT SERVICE\*`。

### 5.2 跨平台 `conservative-auto` OS 沙箱

| 平台 | Codex (`codex-app-server`) | Claude Code / Agy / 通用执行器 |
|---|---|---|
| **Windows** | Codex 原生 Windows Sandbox（`workspace-write` + `networkAccess: true` + `CodexSandboxUsers`） | `Job Object (KILL_ON_JOB_CLOSE)` + 基于用户令牌派生的 **Restricted Token / 沙箱写边界**（仅放行 `workspace` 与 Run 临时目录写入，系统/SDK 只读，屏蔽控制面 `config/` 与高敏凭据，允许联网） |
| **Linux** | Codex 原生沙箱（`workspaceWrite` + `networkAccess: true`） | `lib/runner-sandbox.mjs` (`bubblewrap`)：`--ro-bind / /` + `--bind <workspace>` + `--tmpfs` 遮蔽 `/var/lib/ragent/config`、`/etc/ragent` 与敏感 dotdirs，**不加 `--unshare-net`**（`read-only` 模式保留 `--unshare-net`） |
| **macOS** | Codex 原生 Seatbelt（`workspaceWrite` + `networkAccess: true`） | `lib/runner-sandbox.mjs` 新增 `sandbox-exec`（Seatbelt profile）：允许读取系统与工具链，拒绝读写控制面配置与敏感凭据目录，只放行 `<workspace>` 与临时目录写入，允许 `network*`（`read-only` 禁止写入并禁网） |

## 6. 分阶段实施计划

1. **Phase 1 — 三档策略、审核流收敛与路线 B 用户态执行**：
   - 更新 `chat/provider-contract.mjs`、`chat/codex-app-server-protocol.mjs`、`chat/approval-policy.mjs`、`chat/windows-approval-gate.mjs`、`chat/privileged-gate.mjs`、`chat/runner-sidecar.mjs`、`chat/approved-action-policy.mjs`。
   - 落地路线 B：改造 `lib/windows-execution-identity.mjs`、`native/windows-privileged-broker/`、`chat/run-launcher.mjs`、`chat/runner-supervisor-daemon.mjs`、`chat/codex-app-server-client.mjs`、`packaging/windows/`，使服务模式下 Runner 与 Codex Broker 均运行在 `ownerSid` 桌面会话。
2. **Phase 2 — `conservative-auto` 三端 OS 沙箱闭环**：
   - 更新 `lib/runner-sandbox.mjs`（Linux `networkAccess` 参数化 + macOS `sandbox-exec` 适配器）及 Windows Restricted Token 沙箱包装并在 `runner-sidecar.mjs` 按 `conservative-auto` / `read-only` 自动启用。
3. **验证与边界检查**：
   - 更新并运行相关单元测试、回归测试与 `node scripts/check-public-boundary.mjs` / `node tests/test-public-boundary.mjs`。
