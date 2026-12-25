"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { spawn } = require("node:child_process");
const { createWriteStream, createReadStream } = require("node:fs");
const { releaseAssetUrl, version: parseVersion, compare: compareVersions } = require("./update-check.cjs");
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_STDERR_TAIL = 4096;
const HOSTS = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com"]);
const ERROR_FIELDS = ["errorPhase", "errorCode", "errorMessage", "exitCode", "logPath", "installerLogPath"];

function normalizeMarkerVersion(value) {
  return String(value || "").trim().replace(/^v/i, "").split("+")[0];
}

function verifyInstalledIdentity({ actualVersion = "", actualBuild = "", actualCommit = "", targetVersion = "", targetBuild = "", targetCommit = "" } = {}) {
  const normTargetVer = normalizeMarkerVersion(targetVersion);
  const normActualVer = normalizeMarkerVersion(actualVersion);
  if (normTargetVer) {
    if (!normActualVer) return { ok: false, reason: "missing-installed-version" };
    const tv = parseVersion(normTargetVer);
    const av = parseVersion(normActualVer);
    if (tv && av ? compareVersions(tv, av) !== 0 : normTargetVer !== normActualVer) {
      return { ok: false, reason: `version-mismatch:${normActualVer}!=${normTargetVer}` };
    }
  }
  const normTargetBuild = normalizeMarkerVersion(targetBuild);
  const normActualBuild = normalizeMarkerVersion(actualBuild);
  if (normTargetBuild && normActualBuild) {
    const tb = parseVersion(normTargetBuild);
    const ab = parseVersion(normActualBuild);
    if (tb && ab ? compareVersions(tb, ab) !== 0 : normTargetBuild !== normActualBuild) {
      return { ok: false, reason: `build-mismatch:${normActualBuild}!=${normTargetBuild}` };
    }
  }
  const normTargetCommit = String(targetCommit || "").trim().toLowerCase();
  const normActualCommit = String(actualCommit || "").trim().toLowerCase();
  if (normTargetCommit && normActualCommit) {
    if (normTargetCommit !== normActualCommit) {
      return { ok: false, reason: `commit-mismatch:${normActualCommit.slice(0, 8)}!=${normTargetCommit.slice(0, 8)}` };
    }
  }
  return { ok: true };
}

function mergeUpdateState(currentState, incomingState) {
  const current = currentState && typeof currentState === "object" ? currentState : {};
  if (!incomingState || typeof incomingState !== "object") return current;
  const clearError = incomingState.clearError === true || ["downloading", "waiting", "installing", "installed"].includes(incomingState.status);
  const next = { ...current, ...incomingState };
  delete next.clearError;
  if (current.status === "installError" && incomingState.status === "ready" && !clearError) {
    next.status = "installError";
    for (const field of ERROR_FIELDS) {
      if (current[field] !== undefined && incomingState[field] === undefined) next[field] = current[field];
    }
  } else if (clearError) {
    for (const field of ERROR_FIELDS) delete next[field];
  }
  return next;
}

async function pruneUpdateLogs(logsDir, maxFiles = 10) {
  try {
    const entries = await fs.readdir(logsDir);
    const logs = [];
    for (const name of entries) {
      if (!/^auto-update-.*\.log$/.test(name)) continue;
      const fullPath = path.join(logsDir, name);
      const stat = await fs.stat(fullPath).catch(() => null);
      if (stat && stat.isFile()) logs.push({ fullPath, mtimeMs: stat.mtimeMs });
    }
    logs.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const entry of logs.slice(maxFiles)) {
      await fs.unlink(entry.fullPath).catch(() => {});
    }
  } catch (error) {
    if (error.code !== "ENOENT") { /* best-effort log pruning */ }
  }
}

function cacheName(digest, platform, arch) {
  if (!/^[a-f0-9]{64}$/.test(digest || "") || !/^(win32|darwin|linux)$/.test(platform) || !/^(x64|arm64)$/.test(arch)) throw Error("invalid-cache-identity");
  return `${platform}-${arch}-${digest}`;
}
async function clearCachedPackage(cacheRoot, digest, platform = process.platform, arch = process.arch) {
  const root = await fs.lstat(cacheRoot).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (!root) return;
  if (!root.isDirectory() || root.isSymbolicLink()) throw Error("invalid-cache-directory");
  await fs.rm(path.join(cacheRoot, cacheName(digest, platform, arch)), { recursive: true, force: true });
}
async function matchingPackage(file, info) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || !stat.size || stat.size > MAX_BYTES || (info.packageSize && stat.size !== info.packageSize)) return false;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest("hex") === info.packageSha256;
  } catch (error) { if (error.code === "ENOENT") return false; throw error; }
}
async function downloadPackage(info, { fetchImpl = fetch, tempRoot = os.tmpdir(), cacheRoot = path.join(tempRoot, "ragent-update-cache"), onProgress = () => {}, platform = process.platform, arch = process.arch, target } = {}) {
  if (!releaseAssetUrl(info.downloadUrl, platform, arch, target) || !/^[a-f0-9]{64}$/.test(info.packageSha256 || "")) throw Error("missing-verified-release-metadata");
  if (platform === "win32" && !new URL(info.downloadUrl).pathname.toLowerCase().endsWith("-setup.exe")) throw Error("unsupported-windows-installer");
  if (info.packageSize != null && (!Number.isSafeInteger(info.packageSize) || info.packageSize <= 0 || info.packageSize > MAX_BYTES)) throw Error("invalid-package-size");
  await fs.mkdir(cacheRoot, { recursive: true, mode: 0o700 });
  const rootStat = await fs.lstat(cacheRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw Error("invalid-cache-directory");
  const name = cacheName(info.packageSha256, platform, arch);
  const directory = path.join(cacheRoot, name);
  const packageName = platform === "win32" ? "Ragent-setup.exe" : platform === "darwin" ? "Ragent.dmg" : new URL(info.downloadUrl).pathname.toLowerCase().endsWith(".rpm") ? "Ragent.rpm" : "Ragent.deb";
  const file = path.join(directory, packageName);
  const existing = await fs.lstat(directory).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) throw Error("invalid-cache-directory");
    if (await matchingPackage(file, info)) { onProgress(info.packageSize || (await fs.stat(file)).size, info.packageSize); return { directory, file, reused: true }; }
    await clearCachedPackage(cacheRoot, info.packageSha256, platform, arch);
  }
  const staging = await fs.mkdtemp(path.join(cacheRoot, ".download-"));
  const stagedFile = path.join(staging, packageName);
  let handle;
  try {
    let url = info.downloadUrl, response;
    for (let redirects = 0; redirects <= 5; redirects++) {
      const u = new URL(url);
      if (u.protocol !== "https:" || !HOSTS.has(u.hostname) || u.port || u.username || u.password || u.hash) throw Error("unsafe-download-redirect");
      response = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(15 * 60 * 1000) });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      if (redirects === 5 || !response.headers.get("location")) throw Error("too-many-redirects");
      url = new URL(response.headers.get("location"), url).href;
    }
    if (!response?.ok || !response.body) throw Error("download-failed");
    handle = await fs.open(stagedFile, "wx", 0o600);
    const hash = createHash("sha256"); let bytes = 0, last = 0;
    for await (const chunk of response.body) {
      const data = Buffer.from(chunk); bytes += data.length;
      if (bytes > MAX_BYTES || (info.packageSize && bytes > info.packageSize)) throw Error("package-too-large");
      hash.update(data); await handle.writeFile(data);
      if (Date.now() - last > 250) { onProgress(bytes, info.packageSize); last = Date.now(); }
    }
    await handle.close(); handle = null;
    if (!bytes || (info.packageSize && bytes !== info.packageSize) || hash.digest("hex") !== info.packageSha256) throw Error("package-checksum-mismatch");
    onProgress(bytes, info.packageSize);
    await fs.rename(staging, directory);
    return { directory, file, reused: false };
  } catch (error) { if (handle) await handle.close().catch(() => {}); await fs.rm(staging, { recursive: true, force: true }).catch(() => {}); throw error; }
}

function parseProtocolJson(line, prefix) {
  if (!line.startsWith(prefix)) return null;
  const payload = line.slice(prefix.length).trim();
  if (!payload) return {};
  try {
    const parsed = JSON.parse(payload);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch { return {}; }
}

async function spawnInstaller(command, args, options) {
  if (process.platform !== "win32") return spawn(command, args, options);
  // A detached Windows PowerShell can exit before loading its script. A normal
  // child belongs to Electron's kill-on-exit job. Detach a copy of our runtime
  // instead, so neither MSI needs to replace an executable still in use.
  const runtime = path.join(process.env.ProgramFiles || "C:\\Program Files", "Ragent", "payload", "node.exe");
  const host = path.join(options.cwd, "update-host.exe");
  await fs.copyFile(runtime, host);
  const relay = `
    const child = require("node:child_process").spawn(process.argv[1], process.argv.slice(2), {
      windowsHide: true, stdio: ["pipe", "inherit", "inherit"]
    });
    child.stdin.end();
    child.on("close", code => { process.exitCode = code ?? 1; });
  `;
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  return spawn(host, ["-e", relay, "--", command, ...args], { ...options, env });
}

async function startInstaller({ file, directory, appRoot, executable, resultFile, packageSha256, servicePort = 7690, targetVersion = "", targetBuild = "", targetCommit = "", logFile = "", installerLogFile = "", onStatus = () => {}, onReadyToQuit = () => {}, platform = process.platform, spawnImpl = spawnInstaller }) {
  if (!/^[a-f0-9]{64}$/.test(packageSha256 || "")) throw Error("missing-verified-release-metadata");
  const script = platform === "win32" ? "update-windows.ps1" : platform === "darwin" ? "update-macos.sh" : "update-linux.sh";
  const resolvedLogFile = logFile || path.join(directory, "auto-update.log");
  const resolvedInstallerLogFile = installerLogFile || (platform === "win32" ? path.join(directory, "ragent-setup.log") : "");
  let copied = "";
  if (platform !== "linux") {
    copied = path.join(directory, script);
    await fs.copyFile(path.join(__dirname, script), copied);
  }
  const common = [file, appRoot, executable, String(process.pid), resultFile, String(servicePort), packageSha256, String(targetVersion || ""), String(targetBuild || ""), String(targetCommit || "")];
  let command, args;
  if (platform === "win32") {
    command = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", copied, ...common, resolvedLogFile, resolvedInstallerLogFile];
  } else if (platform === "darwin") {
    command = "/bin/bash";
    args = [copied, ...common, resolvedLogFile];
  } else if (platform === "linux") {
    command = "/usr/bin/pkexec";
    args = ["/opt/ragent/Desktop/resources/app/update-linux.sh", ...common];
  } else throw Error("unsupported-platform");

  let logStream = null;
  try {
    await fs.mkdir(path.dirname(resolvedLogFile), { recursive: true, mode: 0o700 });
    logStream = createWriteStream(resolvedLogFile, { flags: "a", mode: 0o600 });
    logStream.on("error", () => {});
  } catch { logStream = null; }
  const writeLog = (label, text) => {
    if (!logStream) return;
    logStream.write(`[${new Date().toISOString()}] [${label}] ${text}${text.endsWith("\n") ? "" : "\n"}`);
  };
  const closeLog = () => new Promise(done => {
    if (!logStream || logStream.destroyed) return done();
    logStream.once("finish", done);
    logStream.once("error", done);
    logStream.end();
  });
  writeLog("start", `platform=${platform} command=${command} targetVersion=${targetVersion} targetBuild=${targetBuild} targetCommit=${targetCommit}`);

  // Windows PowerShell needs valid standard handles during startup. Keep the
  // helper separate from the install directory and close stdin without input.
  let child;
  try {
    child = await spawnImpl(command, args, platform === "win32"
      ? { cwd: directory, detached: true, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
      : { detached: platform === "darwin", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    writeLog("error", error.message || String(error));
    await closeLog();
    throw error;
  }
  if (platform === "win32") child.stdin?.end();
  let ready = false, installing = false, verified = false, verifiedInfo = null, structuredError = null;
  let stdoutBuffer = "", stderrTail = "";
  const handleStdoutLine = (rawLine) => {
    const line = String(rawLine || "").trim();
    if (!line) return;
    if (line === "RAGENT_WAITING") { onStatus("waiting"); return; }
    if (line === "RAGENT_INSTALLING") { installing = true; onStatus("installing"); return; }
    if (line === "RAGENT_READY" && !ready && platform !== "linux") {
      ready = true;
      onStatus("installing");
      onReadyToQuit();
      return;
    }
    if (line === "RAGENT_VERIFIED" || line.startsWith("RAGENT_VERIFIED:")) {
      verified = true;
      verifiedInfo = line.startsWith("RAGENT_VERIFIED:") ? parseProtocolJson(line, "RAGENT_VERIFIED:") : {};
      return;
    }
    if (line.startsWith("RAGENT_ERROR:")) {
      structuredError = parseProtocolJson(line, "RAGENT_ERROR:");
    }
  };
  if (child.stdout) {
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", text => {
      writeLog("stdout", text);
      stdoutBuffer += text;
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop();
      for (const line of lines) handleStdoutLine(line);
    });
  }
  if (child.stderr) {
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", text => {
      const chunk = String(text || "");
      writeLog("stderr", chunk);
      stderrTail = (stderrTail + chunk).slice(-MAX_STDERR_TAIL);
    });
  }

  const makeError = (message, code, phase, exitCode, signal) => {
    const err = Error(message);
    err.code = code;
    err.phase = phase;
    err.exitCode = exitCode;
    err.signal = signal || null;
    err.logFile = resolvedLogFile;
    if (resolvedInstallerLogFile) err.installerLogFile = resolvedInstallerLogFile;
    if (stderrTail) err.stderrTail = stderrTail;
    return err;
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    child.once("error", async error => {
      if (settled) return;
      settled = true;
      writeLog("error", error.message || String(error));
      await closeLog();
      error.logFile = resolvedLogFile;
      if (resolvedInstallerLogFile) error.installerLogFile = resolvedInstallerLogFile;
      reject(error);
    });
    // 'exit' can precede the final bytes on the diagnostic and protocol pipes.
    child.once(platform === "win32" ? "close" : "exit", async (code, signal) => {
      if (settled) return;
      settled = true;
      if (stdoutBuffer.trim()) handleStdoutLine(stdoutBuffer);
      writeLog("exit", `code=${code} signal=${signal || "none"} ready=${ready} installing=${installing} verified=${verified}`);
      await closeLog();
      if (platform !== "linux") {
        if (ready) return resolve({ handedOff: true, logFile: resolvedLogFile });
        if (code === 126 || code === 127) {
          return reject(makeError("authorization-cancelled", "authorization-cancelled", structuredError?.phase || "handoff", code, signal));
        }
        const errCode = code === 0 ? "handoff-failed" : (structuredError?.code || "installation-failed");
        const errPhase = structuredError?.phase || "handoff";
        return reject(makeError(structuredError?.message || errCode, errCode, errPhase, code, signal));
      }
      if (code === 0 && installing && verified) {
        return resolve({ installed: true, verified: true, verifiedInfo, logFile: resolvedLogFile });
      }
      if (code === 126 || code === 127) {
        return reject(makeError("authorization-cancelled", "authorization-cancelled", structuredError?.phase || "install", code, signal));
      }
      const errCode = code === 0 ? "installation-unverified" : (structuredError?.code || "installation-failed");
      const errPhase = structuredError?.phase || (installing ? "post-verify" : "install");
      reject(makeError(structuredError?.message || errCode, errCode, errPhase, code, signal));
    });
  });
}
module.exports = { downloadPackage, startInstaller, clearCachedPackage, verifyInstalledIdentity, mergeUpdateState, pruneUpdateLogs, MAX_BYTES };
