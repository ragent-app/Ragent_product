# Ragent 桌面端自动更新故障分析与三端修复方案

> 文档状态：待评审（仅设计方案，尚未修改任何代码、测试或本机复现现场）  
> 涉及范围：Windows / Linux / macOS 桌面端自动更新链路、`Ragent.Setup.cs`、Polkit 策略、UI 失败恢复、`<= 0.2.4` 旧版用户升级路径与发布验收门禁  
> 关联基准：`G:/AgentoC/Ragent_product`（`main`），公开版 `0.2.4`（内部构建 `1.0.95`，提交 `6eb30f9b`）

---

## 1. 背景与问题定性

### 1.1 本机 Windows 故障现场证据

在 `0.2.4` 发布后，本机 Ragent（`0.2.3` / 内部构建 `1.0.93` / 提交 `821f0b24`）点击「发现更新」并重启后，版本仍停留在旧版 `0.2.3`。对照文件系统、进程时间线、Windows Installer 记录与安装目录标记，证据如下：

| 时间 / 位置 | 观测结果 |
|---|---|
| `13:08:53.482` | 创建更新下载缓存目录 `ragent-update-cache` |
| `13:12:35.497` | 更新器拉起 `powershell.exe` |
| `13:12:35.555`（+58 ms） | `ragent-update-cache` 目录发生变化，事后检查已为空 |
| `13:12:35.724`（+227 ms） | 旧版 `Ragent.exe`（`0.2.3.0`）重新启动 |
| Windows Installer 事件 | 本次更新窗口内无任何新 MSI 安装记录（最近一次仍为当天 `07:44`） |
| `G:/AgentoC/Ragent-Official` | `.ragent-package-version` = `0.2.3`、`.ragent-package-build` = `1.0.93`、`.ragent-source-commit` = `821f0b24e816348e78c52abcbf8afc562f2ef567` |
| `HKCU\...\Uninstall\Ragent` | 仍停留在历史值 `DisplayVersion: 0.1.1`、`DesktopProductVersion: 1.0.52`、`CandidateMachineProductVersion: 1.0.52`、`SetupStatus: installed`、`SetupResult: 1603` |
| `HKCU\Software\Ragent\DesktopInstaller` | `InstallLocation: G:\AgentoC\Ragent-Official\`、`ProductCode: {7FE52BEF-074F-44F8-87B1-18F815640CD1}` |

**58 ms 耗时异常说明**：`0.2.4` Windows Setup 体积约 307 MB，在 `desktop/update-windows.ps1` 第 5 行对完整安装包执行 `Get-FileHash -Algorithm SHA256` 远不可能在 58 ms 内完成。这说明 `powershell.exe` 极可能在发出 `RAGENT_READY` 握手之前就以退出码 `0` 提前结束，进而触发 `desktop/auto-update.cjs` 的误判成功分支，导致客户端清空下载缓存、写入 `installed` 并重启旧版。由于旧版丢弃了 `stderr`、退出码和脚本日志，**必须先保留当前 `0.2.3` 现场并补做诊断复现，确认 58 ms 退出的具体根因，再进行覆盖安装**。

### 1.2 问题是否影响已发布的 `0.2.4`

经核对：
- 本机已安装 `G:/AgentoC/Ragent-Official/resources/app/update-windows.ps1` 与仓库当前文件 SHA-256 完全一致：`1CC54C18F6DE2789DC989882EA010D1C6A495267B0A47ACCDC14AC766E85B3CF`。
- `0.2.3` 与 `0.2.4`（`6eb30f9b`）的 `desktop/auto-update.cjs`、`desktop/main.cjs`、`desktop/update-windows.ps1` 对象哈希完全一致。

因此 **已发布的 `0.2.4` 同样存在相同缺陷**；即使手动安装 `0.2.4`，未来从 `0.2.4` 自动升级 `0.2.5` 时仍可能复现。

---

## 2. 三端现状审计与缺陷清单

### 2.1 跨平台共性缺陷

| 级别 | 位置 | 缺陷描述 | 影响 |
|---|---|---|---|
| **P0** | [auto-update.cjs](file:///G:/AgentoC/Ragent_product/desktop/auto-update.cjs#L97-L100) | `child.once("exit", code => { if (platform !== "linux" && ready) return resolve({ handedOff: true }); if (code === 0) resolve({ installed: true }); ... })`：在 Windows/macOS 上**未收到 `RAGENT_READY` 握手，只要子进程退出码为 `0`，也会判定 `{ installed: true }`** | 直接进入 `main.cjs:198` 写入 `installed`、删除缓存目录并 `app.relaunch(); app.quit()`，形成“假升级成功” |
| **P0** | [main.cjs](file:///G:/AgentoC/Ragent_product/desktop/main.cjs#L161-L177)、[main.cjs](file:///G:/AgentoC/Ragent_product/desktop/main.cjs#L232-L233) | ① 无安装后真实版本/内部构建/提交/服务 `/healthz` 核验；② 启动时 `void refreshUpdate()` 与 `void readUpdateResult()` 并发竞态，`refreshUpdate()` 会用普通 `ready`/`available` 覆盖刚读出的 `installError`；③ `ragent-update-result.json` 读取后立即 `unlink`，不保留历史 | 升级失败无感知、重启后仍仅显示「发现更新」、事后无法排查 |
| **P1** | [auto-update.cjs](file:///G:/AgentoC/Ragent_product/desktop/auto-update.cjs#L90)、[main.cjs](file:///G:/AgentoC/Ragent_product/desktop/main.cjs#L199-L203) | `child.stderr.resume()` 直接丢弃子进程所有标准错误；`catch` 仅 `console.error`，不持久化诊断日志、不向 UI 暴露失败阶段/退出码/日志路径，且直接删除 `resultFile` | 现场根因无法回溯 |
| **P1** | [desktop-manager.js](file:///G:/AgentoC/Ragent_product/static/chat/desktop-manager.js#L137)、[main.cjs](file:///G:/AgentoC/Ragent_product/desktop/main.cjs#L21-L26) | `installError` 仅展示静态文案“请重试或前往官网下载安装”，没有可点击的手动下载按钮；`AUTH_HOSTS` 未放行官网下载页 / GitHub Release 页面 | 失败后用户缺乏一键恢复入口 |

### 2.2 Windows 专属缺陷

| 级别 | 位置 | 缺陷描述 | 影响 |
|---|---|---|---|
| **P0** | [update-windows.ps1](file:///G:/AgentoC/Ragent_product/desktop/update-windows.ps1#L12-L16) | `catch { Save-Result 'failed' }` 吞掉异常且未执行 `exit 1` 或重新 `throw`，随后进入 `finally` 无条件重启 `$Executable` | `RAGENT_READY` 之前抛出的任何异常都会以退出码 **`0`** 退出，直接命中 `auto-update.cjs:99` 假成功分支，覆写 `failed` 为 `installed` 并清空缓存 |
| **P0** | [update-windows.ps1](file:///G:/AgentoC/Ragent_product/desktop/update-windows.ps1#L1-L16) | 未在关闭客户端和启动 Setup 前执行活动 Run 检查（`restart-check` / `RAGENT_WAITING`） | 与 Linux/macOS 行为不一致，且违反 `ragent-release-ops`“原位升级前活动 Run 必须为 0”的硬约束 |
| **P0** | [Ragent.Setup.cs](file:///G:/AgentoC/Ragent_product/packaging/windows/Ragent.Setup.cs#L33-L34)、[Ragent.Setup.cs](file:///G:/AgentoC/Ragent_product/packaging/windows/Ragent.Setup.cs#L55-L67)、[Ragent.Setup.cs](file:///G:/AgentoC/Ragent_product/packaging/windows/Ragent.Setup.cs#L81)、[Ragent.Setup.cs](file:///G:/AgentoC/Ragent_product/packaging/windows/Ragent.Setup.cs#L121-L128) | ① 若以管理员权限启动 Setup 直接抛异常，且在 `quiet`（`/passive`）模式下不弹窗、静默退出 `1`；② Desktop MSI 成功后若 Machine MSI 失败（如 UAC 取消 `1602` 或服务升级 `1603`），系统停留在半升级分裂状态；③ 未采集 `msiexec` `/l*v` 详细日志；④ `auto-update.cjs:89` 的 `windowsHide: true` 可能隐藏或干扰 UAC 提权上下文；⑤ `Ragent.Setup.cs:123` 对同 `ProductCode` 传 `REINSTALL=ALL REINSTALLMODE=vomus`，需确认与 `MajorUpgrade` 场景及服务特权保持边界严格隔离 | 静默失败、半升级损坏、排障无 MSI 日志；同时本机注册表已出现 `HKCU\...\Uninstall\Ragent`（`1.0.52 / 0.1.1 / 1603`）与 `DesktopInstaller`（`1.0.93`）漂移 |
| **P1** | [update-windows.ps1](file:///G:/AgentoC/Ragent_product/desktop/update-windows.ps1#L9-L11) | 仅校验 Setup 退出码为 `0` 或 `3010`，未核验升级后的 Desktop/Machine 版本标记与本地 `/healthz` 就绪状态 | 即使后台服务未就绪或实际未升级，仍可能写入 `installed` |

### 2.3 Linux 专属缺陷

| 级别 | 位置 | 缺陷描述 | 影响 |
|---|---|---|---|
| **P0** | [com.agentoncloud.ragent.policy](file:///G:/AgentoC/Ragent_product/packaging/deb/com.agentoncloud.ragent.policy#L8-L19)、[auto-update.cjs](file:///G:/AgentoC/Ragent_product/desktop/auto-update.cjs#L81-L87) | Polkit 策略只声明了 `/usr/lib/ragent/start-service`（`com.agentoncloud.ragent.start-service`），未为 `/opt/ragent/Desktop/resources/app/update-linux.sh` 声明独立 Polkit action；`auto-update.cjs:82` 将 `update-linux.sh` 复制到了缓存目录，但第 87 行 `pkexec` 仍执行 `/opt/ragent/Desktop/resources/app/update-linux.sh`（冗余复制） | 受限桌面环境下授权提示不规范或直接失败 |
| **P0** | [update-linux.sh](file:///G:/AgentoC/Ragent_product/desktop/update-linux.sh#L3-L4)、[update-linux.sh](file:///G:/AgentoC/Ragent_product/desktop/update-linux.sh#L46-L55) | ① 完全忽略 `$5`（`resultFile`）和 `$6`（`servicePort`）；② 仅检查 `systemctl is-active --quiet ragent`，未检查 `/healthz` 与实际安装后的版本/内部构建/提交；③ `dnf -y install` 在同版本或重装时可能直接以“Nothing to do”退出 `0`，形成假成功 | 无法保证服务真正健康或包已实际变更 |
| **P0** | [main.cjs](file:///G:/AgentoC/Ragent_product/desktop/main.cjs#L198)、[main.cjs](file:///G:/AgentoC/Ragent_product/desktop/main.cjs#L208) | Linux 在旧 Electron 进程仍在运行时直接执行 `dpkg`/`dnf` 替换 `/opt/ragent/Desktop/ragent`，随后 `app.relaunch(); app.quit()`；若旧进程释放 `requestSingleInstanceLock()` 较慢，新拉起的进程可能因单实例锁冲突立即退出 | 更新后客户端“消失”未能重启进入新版 |
| **P1** | [update-linux.sh](file:///G:/AgentoC/Ragent_product/desktop/update-linux.sh#L37-L44) | `while :` 无限等待 `restart-check --check-only --json`，无超时或取消机制；`stderr` 被 `auto-update.cjs:90` 丢弃 | 长期卡在 `waiting` 状态且无报错 |
| **策略待决** | [update-check.cjs](file:///G:/AgentoC/Ragent_product/desktop/update-check.cjs#L11-L13)、[update-linux.sh](file:///G:/AgentoC/Ragent_product/desktop/update-linux.sh#L12-L18) | 仅匹配 `ubuntu:22.04\|24.04\|26.04`、`debian:12\|13`、`rhel:9`，**不包含 `rocky:9`**（尽管 RPM 曾在 Rocky 9.8 上验证）。需业主明确决策是否放开 `rocky:9`，本方案不静默扩大支持范围 | Rocky Linux 9 用户目前无法检测或执行自动更新 |

### 2.4 macOS 专属缺陷

| 级别 | 位置 | 缺陷描述 | 影响 |
|---|---|---|---|
| **P0** | [auto-update.cjs](file:///G:/AgentoC/Ragent_product/desktop/auto-update.cjs#L99)、[update-macos.sh](file:///G:/AgentoC/Ragent_product/desktop/update-macos.sh#L1-L35) | ① 同样存在未发 `RAGENT_READY` 但退出码 `0` 误判成功的漏洞；② `exec > "$dir/install.log" 2>&1` 直到第 35 行才开始，第 1–34 行（SHA 校验、`hdiutil attach`、`CFBundleIdentifier` 校验、`restart-check`）的所有 `stderr` 全部丢失；③ 第 9–12 行早退 `exit 1` 未调用 `fail()`，不写 `resultFile` | 早期失败无法诊断，状态缺失 |
| **P0** | [update-macos.sh](file:///G:/AgentoC/Ragent_product/desktop/update-macos.sh#L58-L65) | ① `/healthz` 就绪后未核验新 `Ragent.app` 的 `.ragent-package-version` / `.ragent-package-build` / `.ragent-source-commit`；② 成功后**从未删除 `$backup`**（`Ragent.app.ragent-update-backup-$$`），在 `/Applications` 长期残留数百 MB 垃圾；③ 若新应用已健康启动但 `hdiutil detach` 瞬时失败，第 61–62 行仍写入 `status failed; exit 1` | 假失败提示、磁盘空间持续膨胀 |
| **P0** | [update-macos.sh](file:///G:/AgentoC/Ragent_product/desktop/update-macos.sh#L48-L55)、[main.cjs](file:///G:/AgentoC/Ragent_product/desktop/main.cjs#L232-L233) | 当 `/Applications` 需要通过 `osascript` 管理员提权且用户取消/失败时，旧客户端重启后同样遭遇 `refreshUpdate()` 覆盖 `installError` 的竞态。此外需核验 `com.apple.quarantine` 属性与 LaunchAgent（`KeepAlive`）在 `ragent-stop` 和替换 `.app` 期间的交互 | 授权失败无清晰提示、替换期间服务可能被提前拉起 |
| **P1** | [update-macos.sh](file:///G:/AgentoC/Ragent_product/desktop/update-macos.sh#L26-L33) | `while :` 无限等待 `restart-check --json`，无超时或取消机制 | 长期卡在 `waiting` |

---

## 3. 总体修复设计（跨平台统一架构与安全不变量）

### 3.1 严格握手契约与状态机

彻底取消“退出码 0 即默认安装成功”的隐式兜底：

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> checking
    checking --> available: 存在更高版本/构建
    available --> downloading: 用户点击更新
    downloading --> verifying_pkg: 下载完成并校验 SHA-256
    verifying_pkg --> waiting_idle: 检测到活动 Run（带超时）
    waiting_idle --> handoff: Win/macOS 收到 RAGENT_READY + RAGENT_HANDOFF_ACK
    waiting_idle --> installing_linux: Linux 收到 RAGENT_INSTALLING
    waiting_idle --> installError: 超时 / 取消 / 错误
    handoff --> installing_detached: 父进程退出，外部脚本执行安装
    installing_detached --> post_verify: 重启新客户端后执行真实核验
    installing_linux --> post_verify: 收到 RAGENT_VERIFIED 且 exit 0
    post_verify --> installed: 版本/构建/提交/健康检查全部匹配
    post_verify --> installError: 任一项不匹配（保留缓存与日志）
    downloading --> installError
    verifying_pkg --> installError
    handoff --> installError: 未握手退出（即使 exitCode=0）
    installing_linux --> installError
```

硬性不变量：
1. **Windows / macOS**：`startInstaller()` **绝不允许**返回 `{ installed: true }`；只有在收到 `RAGENT_READY` 并确认交接（如附带 `RAGENT_HANDOFF_ACK:<nonce>:<pid>` 或校验子进程已记录持久化日志文件）后，才返回 `{ handedOff: true }`。在握手完成前任何退出（**包括 `exitCode === 0`**）一律 `reject(Error("handoff-failed"))` 并附带退出码、信号、`stdout`/`stderr` 尾部与日志路径。
2. **Linux**：`startInstaller()` 仅当同时收到 `RAGENT_INSTALLING` 与 `RAGENT_VERIFIED:<json>` 且 `exitCode === 0` 时，才视为安装交接完成，并同样进入重启后的真实核验。
3. **缓存保留规则**：仅当**重启后真实核验通过**才删除 `ragent-update-cache` 对应摘要目录；任何阶段失败一律保留已校验安装包，支持立即重试而无需重下 300 MB。

### 3.2 结构化结果文件与持久化诊断日志

1. **诊断日志目录**：`path.join(app.getPath("userData"), "logs", "auto-update-<YYYYMMDD-HHmmss>-<nonce>.log")`。
   - 从 `startInstaller()` 启动子进程第 1 ms 起同时持久化捕获 `stdout`、`stderr`、命令行摘要（脱敏、不含凭据）、时间戳、退出码与信号。
   - 按数量/总体积滚动清理（例如保留最近 10 份或单文件上限 2 MiB，总上限 10 MiB）。
2. **结构化 `ragent-update-result.json`（保留历史不立即删除）**：

```json
{
  "schemaVersion": 1,
  "platform": "win32",
  "status": "failed",
  "phase": "handoff",
  "targetVersion": "0.2.5",
  "targetBuild": "1.0.96",
  "targetCommit": "<40-char-sha>",
  "targetDigest": "<64-char-sha256>",
  "installedVersion": "0.2.3",
  "installedBuild": "1.0.93",
  "installedCommit": "821f0b24e816348e78c52abcbf8afc562f2ef567",
  "exitCode": 0,
  "errorCode": "handoff-failed",
  "errorMessage": "Installer helper exited before signaling RAGENT_READY",
  "logPath": "<userData>/logs/auto-update-20261222-140000.log",
  "installerLogPath": "<userData>/logs/ragent-setup-20261222-140000.log",
  "timestamp": "2026-12-22T06:00:00.000Z"
}
```

### 3.3 重启后真实核验与消除启动竞态

修改 `desktop/main.cjs` 启动顺序：
1. **先读 `ragent-update-result.json`，再完成 `refreshUpdate()`**：消除 `void refreshUpdate()` 与 `void readUpdateResult()` 的竞态；如果存在尚未确认的 `failed`/`installError` 记录，定期或启动时的 `refreshUpdate()` 只能更新 `latestVersion`/`updateAvailable` 元数据，**不得静默抹除 `installError` 横幅**，直至用户点击重试、手动关闭提示，或真实安装版本已达到 `targetVersion`/`targetBuild`/`targetCommit`。
2. **绝不盲信 `status: "installed"`**：重启后必须读取本地实际标记：
   - `.ragent-package-version` == `targetVersion`（按平台规范去除 `+` 后缀）
   - `.ragent-package-build` == `targetBuild`（若发布元数据提供）
   - `.ragent-source-commit` == `targetCommit`（若发布元数据提供）
   - 本地服务 `http://127.0.0.1:<port>/healthz` 返回健康状态（以及对应平台的可选版本校验）
   - 若任一条件不满足，自动降级为 `status: "installError"`、`errorCode: "post-verify-mismatch"`，保留缓存包并记录差异细节。
3. **仅在核验通过后**：将记录归档为 `acknowledged: true`（或移入 `last-update-history.json`），清理 `ragent-update-cache/<digest>`。

### 3.4 UI 错误提示与恢复入口

涉及 [desktop-manager.js](file:///G:/AgentoC/Ragent_product/static/chat/desktop-manager.js)、[preload.cjs](file:///G:/AgentoC/Ragent_product/desktop/preload.cjs)、[main.cjs](file:///G:/AgentoC/Ragent_product/desktop/main.cjs)：
- `installError` 态展示：失败阶段（如“交接阶段 / 等待空闲 / 安装阶段 / 安装后核验”）、简短错误原因、退出码、日志路径（提供“复制路径”或“打开日志目录”）。
- 操作按钮：
  1. **重试更新**：直接复用已校验的缓存包（若存在且 SHA-256 匹配）。
  2. **手动下载安装包**：通过 IPC 在主进程校验白名单，仅允许打开 `https://www.agentoncloud.com/downloads` 或匹配 `https://github.com/ragent-app/Ragent_product/releases/...` 的官方链接（无需放宽 `AUTH_HOSTS` 给渲染进程自由导航）。

---

## 4. 分平台详细修复方案

### 4.1 Windows

1. **前置诊断（Step 0，必做）**：
   - 在覆写本机 `0.2.3` 之前，保留现场，使用隔离/只读方式复现 `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <test-copy>`，记录精确的 58 ms 退出原因（如执行策略组策略、杀软拦截、路径编码/空格参数解析、控制台句柄或 `Start-Process` 环境差异），确保修复针对真实根因。
2. **`desktop/update-windows.ps1` 改造**：
   - 脚本第 1 行即打开持久化日志文件（`$LogPath` 参数传入，避免写死路径；写入 UTF-8 无 BOM），记录 PowerShell 版本、参数摘要、各阶段耗时。
   - **所有错误分支显式 `exit 1`**（或按阶段返回非零码），严禁 `catch` 吞错后以退出码 `0` 结束。
   - 在发出 `RAGENT_READY` 前增加 **活动 Run 检查**（带上限超时，例如默认 15 分钟，周期输出 `RAGENT_WAITING`，与 Linux/macOS 语义一致；检查失败或超时显式写 `failed` 并 `exit 1`）。
   - 仅当 SHA-256 校验通过、确认无活动 Run 且日志已就绪时，输出 `RAGENT_READY` 与 `RAGENT_HANDOFF_ACK:<nonce>:<PID>` 并 flush。
   - 等待父进程退出后，调用 `Ragent-setup.exe`，传入 `/passive /norestart /log <installerLogPath>`。
   - 安装器退出后（仅接受 `0` 或 `3010`），在脚本内同步核验 Desktop/Machine 安装标记与本地 `/healthz` 就绪（带重试超时），全部通过才写入 `status: "installed"`（待新客户端启动再次复核）；`finally` 仅在确实未进入正常安装重启时拉起旧 `$Executable`，并确保失败时**退出码仍保持非零**。
3. **`packaging/windows/Ragent.Setup.cs` 改造**：
   - 增加 `/log <path>` 参数支持（若未传入则默认写 `%TEMP%\Ragent-setup-<timestamp>.log`），并向 `msiexec` 传递 `/l*v <desktopMsiLog>` 与 `/l*v <machineMsiLog>`。
   - 管理员提权误启动：返回明确错误码与结构化原因（即使在 `quiet` 模式下也写入日志和注册表 `SetupStatus`/`SetupResult`）。
   - 半升级分裂态处理：当 Desktop MSI 成功但 Machine MSI 失败（如 UAC 取消 `1602` 或服务升级 `1603`），明确写入 `SetupStatus = "desktop-updated-service-failed"` 与两个 MSI 各自的退出码，便于客户端提示“桌面已更新，后台服务未完成，请重试修复”。
   - **严守 `AGENTS.md` 硬约束**：原位升级 Machine MSI 维持标准 `MajorUpgrade`，**禁止对跨版本升级误传 `REINSTALL=ALL`**，确保 `Ragent-PrivilegedBroker` 保留 4 项特权（`SeAssignPrimaryTokenPrivilege`、`SeChangeNotifyPrivilege`、`SeIncreaseQuotaPrivilege`、`SeTcbPrivilege`），而 `Ragent-ControlPlane` 与 `Ragent-RunnerSupervisor` 维持仅 `SeChangeNotifyPrivilege`。
   - 评估 `auto-update.cjs:89` 中 `windowsHide: true` 对 `Ragent.Setup.cs` 发起 `runas` UAC 弹窗的影响，必要时对 Windows 更新助手使用可正确关联桌面会话的启动参数。
   - 校验与清理 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Ragent` 陈旧字段（如本机残留 `1.0.52 / 0.1.1 / 1603`）与 `DesktopInstaller`（`1.0.93`）的一致性。

### 4.2 Linux

1. **Polkit 与调用路径对齐**：
   - 在 [com.agentoncloud.ragent.policy](file:///G:/AgentoC/Ragent_product/packaging/deb/com.agentoncloud.ragent.policy)（及 RPM 安装路径）新增独立 action（如 `com.agentoncloud.ragent.apply-update`），绑定固定 root 所有路径（例如 `/usr/lib/ragent/apply-update`，或固定 `/opt/ragent/Desktop/resources/app/update-linux.sh`，确保 `root:root` `0755` 不可被普通用户篡改）。
   - 移除 `desktop/auto-update.cjs:82` 在 Linux 上复制 `update-linux.sh` 到用户缓存目录的冗余操作。
2. **`desktop/update-linux.sh` 改造**：
   - **符号链接安全不变量**：root 提权脚本**绝不直接写入普通用户传入的 `$5`（`resultFile`）路径**（防止 symlink 任意文件覆盖）；改为通过受控 `stdout` 协议行（如 `RAGENT_VERIFIED:{"version":"...","build":"...","commit":"..."}` 和 `RAGENT_ERROR:{"phase":"...","code":"..."}`）交由非特权的 `main.cjs` 写入 `resultFile` 与日志。
   - 为 `restart-check` 循环增加有界超时（例如 15 分钟）和清晰错误码。
   - 正确读取并使用 `$6`（`servicePort`，默认 `7690` 校验纯数字）。
   - 对 `dnf -y install` 显式区分同版本/未实际升级场景（安装前后比对 `rpm -q --qf '%{VERSION}-%{RELEASE}\n' ragent` 或检查 `.ragent-package-build` / `.ragent-source-commit`）。
   - 安装完成后依次校验：① 包管理器记录（`dpkg-query` / `rpm -q`）；② `/opt/ragent/app/.ragent-package-version` / `.ragent-package-build` / `.ragent-source-commit`；③ `systemctl is-active --quiet ragent`；④ `http://127.0.0.1:${port}/healthz` 就绪。全部通过后才输出 `RAGENT_VERIFIED:...` 并 `exit 0`。
   - **待业主决策**：是否同步在 `update-check.cjs:13` 与 `update-linux.sh:14-16` 纳入 `rocky:9`（当前仅 `rhel:9`）。
3. **修复 Linux 重启单实例锁竞态**：
   - 在 `desktop/main.cjs` Linux 更新完成重启前，通过轻量 detached helper（等待旧 PID 退出后再启动新版 `/opt/ragent/Desktop/ragent`），或在 `requestSingleInstanceLock()` 失败路径对更新重启标记做短时间退避重试，避免新进程撞锁即退。

### 4.3 macOS

1. **全程日志与协议通道分离**：
   - 在 [update-macos.sh](file:///G:/AgentoC/Ragent_product/desktop/update-macos.sh) 第 1 行即保存原始协议输出到独立 FD（如 `exec 3>&1`），同时将脚本全部 `stdout`/`stderr` 重定向到 `$dir/install.log`（或主进程传入的 `$LogPath`）。协议行（`RAGENT_WAITING`、`RAGENT_READY`、`RAGENT_HANDOFF_ACK`、`RAGENT_ERROR`）写 FD 3，确保第 1–34 行的 SHA 校验、`hdiutil attach`、`CFBundleIdentifier` 校验和 `restart-check` 错误全部落盘。
   - 第 9–12 行参数/校验早退也统一走 `fail()`，确保必定写入结构化 `resultFile`。
2. **等待超时与安全替换**：
   - 为 `restart-check --json` 循环增加有界超时。
   - 核查 LaunchAgent（若配置 `KeepAlive`）与 `ragent-stop` 在替换 `Ragent.app` 期间是否会提前重启旧服务；必要时在替换前按现有规范优雅卸载/停止并在替换后拉起。
   - 如检测到 DMG 解出产物携带 `com.apple.quarantine`，评估并仅在必要且安全时记录/处理（保持与签名/公证策略一致）。
3. **安装后真实核验、非致命 detach 与备份清理**：
   - `/healthz` 通过后，校验新 `$app/Contents/Resources/app/.ragent-package-version` / `.ragent-package-build` / `.ragent-source-commit` 均与目标一致。
   - **非致命 `hdiutil detach`**：一旦新应用已通过健康与版本核验，`hdiutil detach` 失败仅重试并在日志记录 warning，**不得**将已成功的升级覆盖为 `status failed; exit 1`。
   - **清理 `$backup`**：核验成功后安全移除本次创建的 `Ragent.app.ragent-update-backup-$$`（权限不足时随管理员脚本一并清理），并可安全清理遗留的过期 `Ragent.app.ragent-update-backup-*` 备份目录。

---

## 5. 旧版本用户（`<= 0.2.4`）如何升级到修复版（`0.2.5`）

**核心约束**：已安装在用户设备上的 `<= 0.2.4` 客户端运行的是旧更新器代码，**无法远程热修其本地 `auto-update.cjs` 或 `update-windows.ps1`**。因此必须针对各平台给出真实可行的迁移路径：

| 平台（旧版 `<= 0.2.4`） | 旧更新器能否自动升到 `0.2.5` | 推荐升级与兜底方案 |
|---|---|---|
| **Windows（`0.2.3` / `0.2.4`）** | **不可靠 / 不能假设成功**（存在 58 ms 提前退出假成功缺陷；若 Step 0 确认属普遍触发则必现失败） | **双轨策略**：① 仍按标准契约发布 `Ragent-0.2.5-windows11-x86_64-setup.exe` 与元数据，保持官网与版本检测正常；② 在 `v0.2.5` GitHub Release Notes 及 `www.agentoncloud.com` 下载页置顶提示 `0.2.3`/`0.2.4` Windows 用户**手动下载并运行 `Ragent-0.2.5-windows11-x86_64-setup.exe` 原位覆盖升级**（保留用户数据、`DESKTOPINSTALLDIR`、4 项 Broker 特权，并修复旧注册表字段漂移）。若 Step 0 查明 58 ms 仅特定环境触发，则在说明中如实区分两种情况。 |
| **Linux（`0.2.3` / `0.2.4`）** | **多数桌面环境可用**（`0.2.5 > 0.2.4` 版本严格递增，`pkexec` 正常时可走旧 `update-linux.sh` 完成升级） | 同时在 Release Notes 与文档提供无 Polkit 代理 / 失败时的单行兜底命令：`sudo dpkg --force-confold -i Ragent-0.2.5-linux-<arch>.deb` 或 `sudo dnf -y install Ragent-0.2.5-rhel9-x86_64.rpm`。 |
| **macOS（`0.2.3` / `0.2.4`）** | **条件可用**（在 DMG 挂载、提权替换与 `hdiutil detach` 均正常时可自动升至 `0.2.5`） | 在 `0.2.5` 的 `update-macos.sh` 中增加对旧版遗留 `Ragent.app.ragent-update-backup-*` 的安全清理；Release Notes 提供拖入 `/Applications` 的手动覆盖兜底说明。 |

### 5.1 面向 `0.2.5+` 的长期安全阀

在 `desktop/update-check.cjs` 中预留可选的 Release Notes 指令（默认不影响既有格式）：

```html
<!-- ragent-min-auto-update:<platform>:<min_version> -->
```

若未来某版本发生无法由旧更新器安全接管的重大变更，客户端检测到当前版本低于 `<min_version>` 时，直接将按钮切为「前往官网下载安装」（弹出说明 + 一键打开官方下载链接），而不再冒险启动不兼容的内置更新器。

---

## 6. 分阶段实施计划、测试与验收标准

### 6.1 实施顺序

1. **Phase 0（前置诊断，不覆盖现场）**：在保留的 Windows `0.2.3` 本机上确认 58 ms `powershell.exe` 提前退出的确切原因并记录证据。
2. **Phase 1（跨平台核心与 UI）**：改造 `desktop/auto-update.cjs`、`desktop/main.cjs`、`desktop/preload.cjs`、`static/chat/desktop-manager.js`（以及 `desktop/update-check.cjs` 可选安全阀与 i18n 文案）。
3. **Phase 2（Windows）**：改造 `desktop/update-windows.ps1` 与 `packaging/windows/Ragent.Setup.cs`，核查 `MajorUpgrade` 与 4 项 Broker 特权保持、注册表漂移清理。
4. **Phase 3（Linux）**：新增 Polkit action、改造 `desktop/update-linux.sh`、移除 `auto-update.cjs` 冗余脚本复制、修复 Linux 重启锁竞态。
5. **Phase 4（macOS）**：改造 `desktop/update-macos.sh`（FD 3 协议与全量日志、超时、真实核验、非致命 detach、清理 `$backup` 与历史备份）。
6. **Phase 5（端到端真机/实机验收与 `0.2.5` 发布候选）**：严格按 `ragent-release-ops` 门禁构建干净提交包并完成真机自动更新闭环验收。

### 6.2 单元测试扩展

扩展 [test-desktop-auto-update.cjs](file:///G:/AgentoC/Ragent_product/tests/test-desktop-auto-update.cjs) 与 [test-desktop-update.cjs](file:///G:/AgentoC/Ragent_product/tests/test-desktop-update.cjs)，覆盖以下先前完全缺失的回归用例：
- Windows/macOS 未发 `RAGENT_READY` 但以退出码 `0` 退出 → **必须拒绝** `handoff-failed` 且不清理缓存。
- Windows/macOS 收到 `RAGENT_READY` 后子进程正常交接 → 返回 `{ handedOff: true }`。
- Linux 未发 `RAGENT_INSTALLING` 或未发 `RAGENT_VERIFIED` 即退出 `0` → **必须拒绝**。
- 子进程非零退出、`authorization-cancelled`（`126`/`127`）与 `stderr` 完整落盘捕获。
- `main.cjs` 启动时 `refreshUpdate()` 与 `readUpdateResult()` 竞态 → `installError` 不得被普通 `ready`/`available` 覆盖。
- 重启后版本/构建/提交与 `target*` 不匹配 → 降级为 `installError`（`post-verify-mismatch`）且保留缓存包。
- 仅在重启后真实核验全部通过后才删除 `ragent-update-cache` 对应摘要目录。
- `ragent-min-auto-update` 指令解析与边界校验（若获准纳入）。

### 6.3 端到端自动更新验收与发布门禁（对齐 `ragent-release-ops`）

> **硬性规则**：**严禁**仅凭手动 MSI/DEB/DMG 覆盖安装成功就宣称自动更新验收通过。

1. **三端真实自动更新闭环**：
   - 分别在 Windows x64、Linux x64/arm64（含受限桌面 Polkit 场景）、macOS arm64 上，从上一版客户端界面点击「发现更新」，完整跑通：下载 → SHA-256 校验 → 活动 Run 等待检查 → 握手/授权 → 安装 → 重启 → 真实版本/构建/提交与 `/healthz` 核验 → 缓存清理 → 再次检查显示「已是最新」。
   - Windows 额外验证：`Ragent-PrivilegedBroker` 保留 4 项特权，`Ragent-ControlPlane` 与 `Ragent-RunnerSupervisor` 维持仅 `SeChangeNotifyPrivilege`；`HKCU\...\Uninstall\Ragent` 与 `DesktopInstaller` 字段一致。
   - 负面路径实测：模拟校验失败/取消授权/提前退出，确认旧版恢复运行、界面保留明确错误与日志路径、缓存未被误删、点击重试/手动下载可用。
2. **标准发布前门禁**：
   - `node scripts/check-public-boundary.mjs` 与 `node tests/test-public-boundary.mjs`
   - `node scripts/verify-runtime-payload.mjs <extracted-payload-dir>`
   - `node tests/test-desktop-update.cjs`、`node tests/test-desktop-auto-update.cjs`、`node tests/test-release-buildinfo.mjs`
   - 干净提交构建、`.BUILDINFO.txt` / `.sha256` / `SHA256SUMS.txt` 与远端 Release 资产摘要逐一核对。

---

## 7. 待业主确认事项

在开始改代码前，请确认以下三项决策：

1. **Phase 0 现场诊断顺序**：是否保持本机当前 `0.2.3` 故障现场不变，先做 58 ms 提前退出的只读/隔离诊断复现，再开始实施代码修复？
2. **Linux 支持范围**：是否将 `rocky:9` 正式纳入 `update-check.cjs` 与 `update-linux.sh` 的自动更新支持列表，还是维持当前仅 `ubuntu` / `debian` / `rhel:9`？
3. **长期安全阀**：是否一并在 `0.2.5` 中加入可选的 `<!-- ragent-min-auto-update:<platform>:<version> -->` 指令支持（仅面向 `0.2.5+` 生效）？
