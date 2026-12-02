"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { execFile } = require("node:child_process");

const WINDOWS_CONTROL_SERVICE = "Ragent-ControlPlane";
const WINDOWS_SUPERVISOR_SERVICE = "Ragent-RunnerSupervisor";
const LINUX_MAIN_SERVICE = "ragent.service";
const LINUX_START_HELPER = "/usr/lib/ragent/start-service";
const WINDOWS_CONTROL_LOG_HINT = "C:\\ProgramData\\Ragent\\instances\\owner\\config\\logs\\service-control.log";

function execFileAsync(file, args, options = {}, execFileImpl = execFile) {
  return new Promise((resolve) => {
    execFileImpl(file, args, { windowsHide: true, encoding: "utf8", timeout: 15000, ...options }, (error, stdout = "", stderr = "") => {
      resolve({
        ok: !error,
        code: error && typeof error.code === "number" ? error.code : error ? 1 : 0,
        errnoCode: error && typeof error.code === "string" ? error.code : "",
        stdout: String(stdout || ""),
        stderr: String(stderr || ""),
        error: error || null,
      });
    });
  });
}

function parseScQuery(output) {
  const stateMatch = /^\s*STATE\s*:\s*(\d+)\s+([A-Z_]+)/m.exec(output);
  const win32Match = /^\s*WIN32_EXIT_CODE\s*:\s*(\d+)/m.exec(output);
  const svcMatch = /^\s*SERVICE_EXIT_CODE\s*:\s*(\d+)/m.exec(output);
  return {
    stateCode: stateMatch ? Number(stateMatch[1]) : 0,
    stateName: stateMatch ? stateMatch[2] : "UNKNOWN",
    win32ExitCode: win32Match ? Number(win32Match[1]) : 0,
    serviceExitCode: svcMatch ? Number(svcMatch[1]) : 0,
  };
}

function extractExecutableFromScQc(output) {
  const match = /^\s*BINARY_PATH_NAME\s*:\s*(.+)$/m.exec(output);
  if (!match) return "";
  const raw = match[1].trim();
  if (!raw) return "";
  if (raw.startsWith('"')) {
    const endQuote = raw.indexOf('"', 1);
    return endQuote > 1 ? raw.slice(1, endQuote) : "";
  }
  const exeMatch = /^(.+?\.exe)(?:\s|$)/i.exec(raw);
  return exeMatch ? exeMatch[1] : raw.split(/\s+/)[0];
}

function isValidWindowsServiceHostPath(candidate) {
  if (!candidate || typeof candidate !== "string") return false;
  if (/[\u0000-\u001f]/.test(candidate)) return false;
  if (!path.win32.isAbsolute(candidate)) return false;
  return path.win32.basename(candidate).toLowerCase() === "ragent.servicehost.exe";
}

function parseSystemctlShow(output) {
  const map = Object.create(null);
  for (const line of String(output || "").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return map;
}

function parseJsonLine(output) {
  const lines = String(output || "").trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (parsed && typeof parsed === "object") return parsed;
    } catch { /* ignore non-JSON lines */ }
  }
  return null;
}

function createServiceManager({
  platform = process.platform,
  env = process.env,
  appPath = "",
  port = 7690,
  execFileImpl = execFile,
  existsSyncImpl = fs.existsSync,
  getuid = typeof process.getuid === "function" ? () => process.getuid() : () => 1000,
} = {}) {
  const run = (file, args, options) => execFileAsync(file, args, options, execFileImpl);

  function resolveWindowsServiceHostFallback() {
    const programFiles = env.ProgramFiles || env.ProgramW6432 || "C:\\Program Files";
    return path.win32.join(programFiles, "Ragent", "Ragent.ServiceHost.exe");
  }

  function resolveMacEnsureScript() {
    if (!appPath) return "";
    // Desktop manager runs at Ragent.app/Contents/Resources/Ragent.app/Contents/Resources/app
    return path.posix.resolve(appPath, "../../../..", "ragent-ensure-service");
  }

  async function getWindowsStatus() {
    const scExe = path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "sc.exe");
    const [controlQuery, supervisorQuery] = await Promise.all([
      run(scExe, ["queryex", WINDOWS_CONTROL_SERVICE]),
      run(scExe, ["queryex", WINDOWS_SUPERVISOR_SERVICE]),
    ]);

    const combined = `${controlQuery.stdout}\n${controlQuery.stderr}`;
    if (!controlQuery.ok && /\b1060\b|does not exist|指定的服务未安装/i.test(combined)) {
      return {
        state: "not-installed",
        canStart: false,
        message: "本机未安装 Ragent 系统服务，请重新运行 Ragent 安装包完成安装。",
      };
    }

    const control = parseScQuery(controlQuery.stdout);
    const supervisor = parseScQuery(supervisorQuery.stdout);

    if (control.stateName === "START_PENDING" || control.stateName === "STOP_PENDING" || supervisor.stateName === "START_PENDING") {
      return {
        state: "starting",
        canStart: false,
        message: "正在启动本地 Ragent 服务，请稍候…",
      };
    }

    if (control.stateName === "RUNNING") {
      return {
        state: "starting",
        canStart: false,
        message: "Ragent 服务已启动，正在等待本地接口就绪…",
      };
    }

    if (control.stateName === "STOPPED") {
      const exitCode = control.win32ExitCode || control.serviceExitCode || supervisor.win32ExitCode || supervisor.serviceExitCode;
      if (exitCode !== 0) {
        return {
          state: "failed",
          canStart: true,
          exitCode,
          message: `Ragent 服务上次异常退出（退出码 ${exitCode}）。`,
          logHint: WINDOWS_CONTROL_LOG_HINT,
        };
      }
      return {
        state: "stopped",
        canStart: true,
        message: "本地 Ragent 服务未运行。",
      };
    }

    return {
      state: "stopped",
      canStart: true,
      message: "本地 Ragent 服务未连接，可尝试启动服务。",
    };
  }

  async function resolveWindowsServiceHostBinary() {
    const scExe = path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "sc.exe");
    const qc = await run(scExe, ["qc", WINDOWS_CONTROL_SERVICE]);
    const fromQc = qc.ok ? extractExecutableFromScQc(qc.stdout) : "";
    if (isValidWindowsServiceHostPath(fromQc) && existsSyncImpl(fromQc)) {
      return fromQc;
    }
    const fallback = resolveWindowsServiceHostFallback();
    if (isValidWindowsServiceHostPath(fallback) && existsSyncImpl(fallback)) {
      return fallback;
    }
    return "";
  }

  async function startWindowsService({ interactive }) {
    const status = await getWindowsStatus();
    if (status.state === "not-installed" || status.state === "starting") {
      return status;
    }
    if (!interactive) {
      return status;
    }

    const powershellExe = path.win32.join(
      env.SystemRoot || "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const serviceHostExe = await resolveWindowsServiceHostBinary();
    let supportsNativeStart = false;
    if (serviceHostExe) {
      const probe = await run(serviceHostExe, ["--start-services", "--check"], { timeout: 8000 });
      const info = parseJsonLine(probe.stdout);
      supportsNativeStart = Boolean(probe.ok && info && info.supported === true);
    }

    const psEscape = (value) => `'${String(value).replace(/'/g, "''")}'`;
    const launchCommand = supportsNativeStart
      ? `$p = Start-Process -FilePath ${psEscape(serviceHostExe)} -ArgumentList @('--start-services') -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode`
      : `$p = Start-Process -FilePath ${psEscape(powershellExe)} -ArgumentList @('-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',"Start-Service -Name 'Ragent-RunnerSupervisor' -ErrorAction Stop; Start-Service -Name 'Ragent-ControlPlane' -ErrorAction Stop") -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode`;

    const script = [
      "$ErrorActionPreference = 'Stop'",
      "try {",
      `  ${launchCommand}`,
      "} catch [System.ComponentModel.Win32Exception] {",
      "  if ($_.Exception.NativeErrorCode -eq 1223) { exit 1223 }",
      "  [Console]::Error.WriteLine($_.Exception.Message)",
      "  exit 1",
      "} catch {",
      "  [Console]::Error.WriteLine($_.Exception.Message)",
      "  exit 1",
      "}",
    ].join("; ");

    const result = await run(powershellExe, ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script], {
      timeout: 70000,
    });

    if (result.ok) {
      return {
        state: "starting",
        canStart: false,
        message: "正在连接本地 Ragent 服务…",
      };
    }
    if (result.code === 1223) {
      return {
        state: "permission-required",
        canStart: true,
        message: "需要管理员授权才能启动 Ragent 服务（你取消了 UAC 授权）。",
      };
    }

    const after = await getWindowsStatus();
    if (after.state === "starting") return after;
    const detail = (result.stderr || result.stdout || "").trim().split(/\r?\n/)[0] || "";
    return {
      state: "failed",
      canStart: true,
      message: detail ? `无法启动 Ragent 服务：${detail}` : "Ragent 服务未能成功启动。",
      logHint: WINDOWS_CONTROL_LOG_HINT,
    };
  }

  async function runMacEnsureScript(args) {
    const script = resolveMacEnsureScript();
    if (!script || !existsSyncImpl(script)) {
      return {
        state: "not-installed",
        canStart: false,
        message: "应用内的服务启动脚本缺失，请重新安装完整的 Ragent 应用。",
      };
    }
    const result = await run(script, ["--json", ...args], {
      timeout: 45000,
      env: { ...env, CHAT_PORT: String(port) },
    });
    const parsed = parseJsonLine(result.stdout);
    if (parsed && typeof parsed.state === "string") {
      return {
        state: parsed.state,
        canStart: parsed.canStart !== false && parsed.state !== "not-installed" && parsed.state !== "starting" && parsed.state !== "ready",
        message: parsed.message || "",
        logHint: parsed.logHint || "",
      };
    }
    if (result.ok) {
      return { state: "starting", canStart: false, message: "Ragent 服务已启动，正在连接…" };
    }
    return {
      state: "failed",
      canStart: true,
      message: (result.stderr || "").trim() || "本地 Ragent 服务未能启动。",
    };
  }

  async function getMacStatus() {
    return runMacEnsureScript(["--status-only"]);
  }

  async function startMacService({ interactive }) {
    if (!interactive) {
      return getMacStatus();
    }
    return runMacEnsureScript(["--restart-if-mismatch"]);
  }

  async function getLinuxStatus() {
    const show = await run("systemctl", [
      "show",
      LINUX_MAIN_SERVICE,
      "--property=LoadState,ActiveState,SubState,Result,ExecMainStatus",
      "--no-pager",
    ]);
    if (!show.ok && show.errnoCode === "ENOENT") {
      return {
        state: "not-installed",
        canStart: false,
        message: "当前环境未检测到 systemd，请通过命令行启动 Ragent 服务。",
      };
    }
    const props = parseSystemctlShow(show.stdout);
    if (props.LoadState === "not-found" || !props.LoadState) {
      return {
        state: "not-installed",
        canStart: false,
        message: "未找到 ragent.service 系统服务，请重新安装 Ragent 软件包。",
      };
    }
    if (props.ActiveState === "activating" || props.ActiveState === "reloading" || props.ActiveState === "deactivating") {
      return {
        state: "starting",
        canStart: false,
        message: "正在启动本地 Ragent 服务，请稍候…",
      };
    }
    if (props.ActiveState === "active") {
      return {
        state: "starting",
        canStart: false,
        message: "ragent.service 正在运行，等待本地接口就绪…",
      };
    }
    if (props.ActiveState === "failed" || (props.Result && props.Result !== "success")) {
      const code = props.ExecMainStatus && props.ExecMainStatus !== "0" ? `（退出码 ${props.ExecMainStatus}）` : "";
      return {
        state: "failed",
        canStart: true,
        message: `ragent.service 上次运行失败${code}。`,
        logHint: "journalctl -u ragent.service -n 50",
      };
    }
    return {
      state: "stopped",
      canStart: true,
      message: "本地 ragent.service 服务未运行。",
    };
  }

  async function startLinuxService({ interactive }) {
    const status = await getLinuxStatus();
    if (status.state === "not-installed" || status.state === "starting") {
      return status;
    }
    if (!interactive) {
      return status;
    }

    const useHelper = existsSyncImpl(LINUX_START_HELPER);
    const isRoot = getuid() === 0;
    const command = isRoot
      ? (useHelper ? LINUX_START_HELPER : "systemctl")
      : "pkexec";
    const args = isRoot
      ? (useHelper ? [] : ["start", LINUX_MAIN_SERVICE])
      : (useHelper ? [LINUX_START_HELPER] : ["systemctl", "start", LINUX_MAIN_SERVICE]);

    const result = await run(command, args, { timeout: 60000 });
    if (result.ok) {
      return {
        state: "starting",
        canStart: false,
        message: "正在连接本地 Ragent 服务…",
      };
    }
    if (!isRoot && result.code === 126) {
      return {
        state: "permission-required",
        canStart: true,
        message: "需要管理员授权才能启动 ragent.service（已取消授权）。",
      };
    }
    if (!isRoot && result.code === 127) {
      return {
        state: "permission-required",
        canStart: true,
        message: "系统未完成 Polkit 授权（pkexec 不可用或认证失败），可在终端执行 sudo systemctl start ragent.service。",
      };
    }

    const after = await getLinuxStatus();
    if (after.state === "starting") return after;
    const detail = (result.stderr || "").trim().split(/\r?\n/)[0] || "";
    return {
      state: "failed",
      canStart: true,
      message: detail ? `无法启动 ragent.service：${detail}` : "ragent.service 未能成功启动。",
      logHint: "journalctl -u ragent.service -n 50",
    };
  }

  async function getServiceStatus() {
    if (platform === "win32") return getWindowsStatus();
    if (platform === "darwin") return getMacStatus();
    if (platform === "linux") return getLinuxStatus();
    return {
      state: "stopped",
      canStart: false,
      message: `当前平台（${platform}）暂不支持从桌面端自动拉起服务。`,
    };
  }

  let startPromise = null;

  async function ensureServiceStarted({ interactive = false } = {}) {
    if (startPromise) return startPromise;
    startPromise = (async () => {
      if (platform === "win32") return startWindowsService({ interactive });
      if (platform === "darwin") return startMacService({ interactive });
      if (platform === "linux") return startLinuxService({ interactive });
      return getServiceStatus();
    })().finally(() => {
      startPromise = null;
    });
    return startPromise;
  }

  return {
    getServiceStatus,
    ensureServiceStarted,
  };
}

module.exports = {
  createServiceManager,
  parseScQuery,
  extractExecutableFromScQc,
  isValidWindowsServiceHostPath,
  parseSystemctlShow,
  parseJsonLine,
};
