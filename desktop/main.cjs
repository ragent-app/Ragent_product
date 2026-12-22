"use strict";

const { app, BrowserWindow, ipcMain, nativeImage, shell, Tray, Menu } = require("electron");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs/promises");
const updateCheck = require("./update-check.cjs");
const autoUpdate = require("./auto-update.cjs");
const serviceManagerModule = require("./service-manager.cjs");

const portArg = process.platform === "darwin" ? process.argv.find((value) => value.startsWith("--ragent-service-port=")) : "";
const configuredPort = portArg ? portArg.slice("--ragent-service-port=".length) : process.env.RAGENT_DESKTOP_PORT || "7690";
if (!/^[0-9]{1,5}$/.test(configuredPort) || Number(configuredPort) < 1 || Number(configuredPort) > 65535) {
  throw new Error("Invalid desktop service port");
}
const SERVICE_ORIGIN = `http://127.0.0.1:${Number(configuredPort)}`;
const MANAGER_URL = `${SERVICE_ORIGIN}/?desktop=manager`;
const RETRY_INTERVAL_MS = 1800;
const STEADY_POLL_INTERVAL_MS = 10_000;
const MAX_CONSECUTIVE_FAILURES = 3;
const AUTH_HOSTS = new Set([
  "accounts.google.com",
  "auth.openai.com",
  "ragent.agentoncloud.com",
  "ragent.andyscodexagent.cyou",
]);
const MANUAL_DOWNLOAD_URL = "https://www.agentoncloud.com/downloads";

let mainWindow = null;
let pollTimer = null;
let pollInProgress = false;
let managerLoaded = false;
let consecutiveFailures = 0;
let updateState = { status: "checking" };
let updatePending = null;
let updateTimer = null;
let installationPending = null;
let tray = null;
let quitting = false;
let trayServiceReady = false;
let serviceState = { state: "starting" };
let autoStartAttempted = false;
let serviceStartPromise = null;
let serviceManager = null;

function getServiceManager() {
  if (serviceManager) return serviceManager;
  if (!serviceManagerModule || typeof serviceManagerModule.createServiceManager !== "function") return null;
  const appPath = typeof app.getAppPath === "function" ? app.getAppPath() : "";
  serviceManager = serviceManagerModule.createServiceManager({
    appPath,
    port: Number(configuredPort),
  });
  return serviceManager;
}

function publishServiceState(next) {
  if (!next || typeof next !== "object") return;
  serviceState = { ...next };
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && typeof mainWindow.webContents.send === "function") {
    mainWindow.webContents.send("desktop:service-state", serviceState);
  }
}

async function triggerServiceStart({ interactive = true } = {}) {
  const manager = getServiceManager();
  if (!manager) return serviceState;
  if (serviceStartPromise) return serviceStartPromise;
  serviceStartPromise = (async () => {
    publishServiceState({
      state: "starting",
      canStart: false,
      message: "正在启动本地 Ragent 服务，请稍候…",
    });
    const outcome = await manager.ensureServiceStarted({ interactive });
    publishServiceState(outcome);
    return outcome;
  })().finally(() => {
    serviceStartPromise = null;
    if (serviceState && serviceState.state === "starting") {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      pollTimer = setTimeout(() => void checkService(), 300);
    }
  });
  return serviceStartPromise;
}

function updateTrayMenu() {
  if (!tray) return;
  tray.setToolTip(trayServiceReady ? "Ragent · 服务运行中" : "Ragent · 服务未连接");
  const items = [
    { label: trayServiceReady ? "服务运行中" : "服务未连接", enabled: false },
    { label: "打开 Ragent", click: showMainWindow },
  ];
  if (!trayServiceReady && getServiceManager()) {
    items.push({
      label: "启动 Ragent 服务",
      click: () => {
        showMainWindow();
        void triggerServiceStart({ interactive: true });
      },
    });
  }
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  try {
    const isMac = process.platform === "darwin";
    const icon = nativeImage.createFromPath(path.join(app.getAppPath(), "assets", isMac ? "ragent-trayTemplate.png" : "ragent-icon.png"));
    if (icon.isEmpty()) throw new Error("Ragent tray icon is missing");
    if (isMac) icon.setTemplateImage(true);
    tray = new Tray(isMac ? icon : icon.resize({ width: 32, height: 32 }));
    updateTrayMenu();
    tray.on("click", showMainWindow);
  } catch (error) {
    if (tray) tray.destroy();
    tray = null;
    console.error("Ragent tray unavailable:", error.message);
  }
}

function resolveMetadataDir() {
  return path.resolve(app.getAppPath(), process.platform === "linux" ? "../../../app" : process.platform === "darwin" ? "../../../../app" : process.platform === "win32" ? "../.." : "../../..");
}

async function readInstalledIdentity() {
  const metadataDir = resolveMetadataDir();
  let currentVersion = (await fs.readFile(path.join(metadataDir, ".ragent-package-version"), "utf8")).trim();
  if (process.platform !== "win32") currentVersion = currentVersion.split("+")[0];
  const currentCommit = (await fs.readFile(path.join(metadataDir, ".ragent-source-commit"), "utf8").catch(() => "")).trim();
  const currentBuild = (await fs.readFile(path.join(metadataDir, ".ragent-package-build"), "utf8").catch(() => "")).trim();
  return { metadataDir, currentVersion, currentCommit, currentBuild };
}

async function queryUpdate() {
  const { currentVersion, currentCommit, currentBuild } = await readInstalledIdentity();
  return updateCheck.check(currentVersion, undefined, { currentCommit, currentBuild });
}

function publishUpdate(state) {
  updateState = autoUpdate.mergeUpdateState(updateState, state);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("desktop:update-state", updateState);
}

async function refreshUpdate() {
  if (installationPending) return updateState;
  if (updatePending) return updatePending;
  updatePending = (async () => {
    try {
      const next = { status: "ready", ...(await queryUpdate()) };
      updateState = autoUpdate.mergeUpdateState(updateState, next);
    } catch {
      if (updateState.status !== "installError") updateState = { status: "error" };
    }
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("desktop:update-state", updateState);
    return updateState;
  })().finally(() => { updatePending = null; });
  return updatePending;
}

function openManualDownload() {
  const downloadDestination = updateState && updateCheck.releaseAssetUrl(updateState.downloadUrl)
    ? updateState.downloadUrl
    : MANUAL_DOWNLOAD_URL;
  return shell.openExternal(downloadDestination).then(() => true).catch(() => {
    reportExternalOpenFailure("manual-download");
    return false;
  });
}

function formatUpdateStamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
}

function publishResultError(result) {
  publishUpdate({
    status: "installError",
    errorPhase: result.phase || result.errorPhase || "install",
    errorCode: result.errorCode || "installation-failed",
    errorMessage: result.errorMessage || "",
    ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}),
    logPath: result.logPath || "",
    installerLogPath: result.installerLogPath || "",
  });
}

async function readUpdateResult(attempt = 0) {
  if (typeof app.getPath !== "function") return;
  const userData = app.getPath("userData");
  const resultFile = path.join(userData, "ragent-update-result.json");
  try {
    const result = JSON.parse(await fs.readFile(resultFile, "utf8"));
    if (result.status === "pending" && attempt < 120) {
      setTimeout(() => void readUpdateResult(attempt + 1), 2000);
      return;
    }
    if (result.status === "installed") {
      const actual = await readInstalledIdentity().catch(() => ({ currentVersion: "", currentBuild: "", currentCommit: "" }));
      const verification = autoUpdate.verifyInstalledIdentity({
        actualVersion: actual.currentVersion,
        actualBuild: actual.currentBuild,
        actualCommit: actual.currentCommit,
        targetVersion: result.targetVersion || "",
        targetBuild: result.targetBuild || "",
        targetCommit: result.targetCommit || "",
      });
      if (!verification.ok) {
        const mismatchRecord = {
          ...result,
          status: "failed",
          phase: "post-verify",
          errorCode: "post-verify-mismatch",
          errorMessage: verification.reason,
          installedVersion: actual.currentVersion,
          installedBuild: actual.currentBuild,
          installedCommit: actual.currentCommit,
          timestamp: new Date().toISOString(),
        };
        await fs.writeFile(resultFile, JSON.stringify(mismatchRecord), { mode: 0o600 }).catch(() => {});
        publishResultError(mismatchRecord);
        return;
      }
      const digest = /^[a-f0-9]{64}$/.test(result.digest || "") ? result.digest : (/^[a-f0-9]{64}$/.test(result.targetDigest || "") ? result.targetDigest : "");
      if (digest) {
        try { await autoUpdate.clearCachedPackage(path.join(userData, "ragent-update-cache"), digest); }
        catch { if (attempt < 120) setTimeout(() => void readUpdateResult(attempt + 1), 2000); return; }
      }
      const historyFile = path.join(userData, "last-update-result.json");
      await fs.writeFile(historyFile, JSON.stringify({ ...result, status: "installed", verifiedAt: new Date().toISOString() }), { mode: 0o600 }).catch(() => {});
      await fs.unlink(resultFile).catch(() => {});
      publishUpdate({ status: "installed", clearError: true });
      return;
    }
    if (result.status === "failed") {
      publishResultError(result);
    }
  } catch { /* No previous update result. */ }
}

async function installUpdate() {
  if (installationPending) return false;
  if (!updateState.updateAvailable || !updateCheck.releaseAssetUrl(updateState.downloadUrl)) return false;
  installationPending = (async () => {
    let resultFile = "";
    let logFile = "";
    let installerLogFile = "";
    let targetVersion = "";
    let targetBuild = "";
    let targetCommit = "";
    let targetDigest = "";
    try {
      publishUpdate({ status: "checking", clearError: true });
      const latest = await queryUpdate();
      if (!latest.updateAvailable) { publishUpdate({ ...latest, status: "ready", clearError: true }); return; }
      publishUpdate({ ...latest, clearError: true });
      if (latest.manualUpdateRequired) {
        publishUpdate({ ...latest, status: "ready", clearError: true });
        await openManualDownload();
        return;
      }
      const userData = app.getPath("userData");
      const logsDir = path.join(userData, "logs");
      await fs.mkdir(logsDir, { recursive: true, mode: 0o700 });
      await autoUpdate.pruneUpdateLogs(logsDir, 10);
      const stamp = `${formatUpdateStamp()}-${Math.random().toString(16).slice(2, 8)}`;
      logFile = path.join(logsDir, `auto-update-${stamp}.log`);
      installerLogFile = process.platform === "win32" ? path.join(logsDir, `ragent-setup-${stamp}.log`) : "";
      targetVersion = String(updateState.latestVersion || "").replace(/^v/i, "");
      targetBuild = String(updateState.targetBuild || "");
      targetCommit = String(updateState.targetCommit || "");
      targetDigest = String(updateState.packageSha256 || "");
      resultFile = path.join(userData, "ragent-update-result.json");
      const pendingBase = {
        schemaVersion: 1,
        platform: process.platform,
        targetVersion,
        targetBuild,
        targetCommit,
        digest: targetDigest,
        logPath: logFile,
        installerLogPath: installerLogFile,
      };
      await fs.writeFile(resultFile, JSON.stringify({ ...pendingBase, status: "pending", phase: "downloading", timestamp: new Date().toISOString() }), { mode: 0o600 });
      publishUpdate({ status: "downloading", progress: 0 });
      const downloaded = await autoUpdate.downloadPackage(updateState, { cacheRoot: path.join(userData, "ragent-update-cache"), onProgress: (bytes, total) => publishUpdate({ status: "downloading", progress: total ? Math.floor(bytes * 100 / total) : null }) });
      publishUpdate({ status: "waiting" });
      const metadataDir = resolveMetadataDir();
      const appRoot = process.platform === "darwin" ? path.resolve(metadataDir, "../../..") : metadataDir;
      await fs.writeFile(resultFile, JSON.stringify({ ...pendingBase, status: "pending", phase: "handoff", timestamp: new Date().toISOString() }), { mode: 0o600 });
      const result = await autoUpdate.startInstaller({
        ...downloaded,
        appRoot,
        executable: process.execPath,
        resultFile,
        packageSha256: targetDigest,
        servicePort: Number(configuredPort),
        targetVersion,
        targetBuild,
        targetCommit,
        logFile,
        installerLogFile,
        onStatus: status => publishUpdate({ status }),
        onReadyToQuit: () => app.quit(),
      });
      if (result.installed) {
        await fs.writeFile(resultFile, JSON.stringify({ ...pendingBase, status: "installed", phase: "installed", verifiedInfo: result.verifiedInfo || null, timestamp: new Date().toISOString() }), { mode: 0o600 });
        publishUpdate({ status: "installed", clearError: true });
        if (process.platform === "linux") {
          const relaunchArgs = [...process.argv.slice(1).filter((arg) => arg !== "--ragent-post-update-relaunch"), "--ragent-post-update-relaunch"];
          if (typeof app.releaseSingleInstanceLock === "function") app.releaseSingleInstanceLock();
          app.relaunch({ args: relaunchArgs });
        } else {
          app.relaunch();
        }
        app.quit();
      }
    } catch (error) {
      console.error("Ragent update failed:", error.message);
      const failureRecord = {
        schemaVersion: 1,
        platform: process.platform,
        status: "failed",
        phase: error.phase || "install",
        errorCode: error.code || error.message || "installation-failed",
        errorMessage: error.message || "installation-failed",
        ...(error.exitCode !== undefined ? { exitCode: error.exitCode } : {}),
        logPath: error.logFile || logFile,
        installerLogPath: error.installerLogFile || installerLogFile,
        targetVersion,
        targetBuild,
        targetCommit,
        digest: targetDigest,
        timestamp: new Date().toISOString(),
      };
      if (resultFile) await fs.writeFile(resultFile, JSON.stringify(failureRecord), { mode: 0o600 }).catch(() => {});
      publishResultError(failureRecord);
    }
  })().finally(() => { installationPending = null; });
  return true;
}

function acquireSingleInstanceLock() {
  if (app.requestSingleInstanceLock()) return Promise.resolve(true);
  if (process.platform !== "linux" || !process.argv.includes("--ragent-post-update-relaunch")) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let attempts = 0;
    const tryLock = () => {
      attempts += 1;
      if (app.requestSingleInstanceLock()) return resolve(true);
      if (attempts >= 15) return resolve(false);
      setTimeout(tryLock, 200);
    };
    setTimeout(tryLock, 200);
  });
}

void acquireSingleInstanceLock().then((locked) => {
  if (!locked) {
    app.quit();
    return;
  }
  app.on("second-instance", () => {
    showMainWindow();
    if (!managerLoaded && !serviceStartPromise && getServiceManager()) {
      void (async () => {
        const ready = await serviceIsReady();
        if (ready) {
          void checkService();
          return;
        }
        const status = await getServiceManager().getServiceStatus();
        if (status && (status.state === "stopped" || status.state === "failed" || serviceState.state === "permission-required")) {
          await triggerServiceStart({ interactive: true });
        }
      })();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId("com.ragent.desktop-manager");
    createMainWindow();
    createTray();
    await readUpdateResult();
    void refreshUpdate();
    updateTimer = setInterval(() => void refreshUpdate(), 6 * 60 * 60 * 1000);
  });

  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => { quitting = true; });
});

function isLocalServiceUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === SERVICE_ORIGIN && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isApprovedExternalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && AUTH_HOSTS.has(url.hostname.toLowerCase())
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}

function openApprovedExternal(value, source) {
  if (isLocalServiceUrl(value)) {
    void shell.openExternal(value).catch(() => reportExternalOpenFailure(source));
    return true;
  }
  if (!isApprovedExternalUrl(value)) return false;
  void shell.openExternal(value).catch(() => reportExternalOpenFailure(source));
  return true;
}

function reportExternalOpenFailure(source) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:external-open-failed", { source });
  }
}

function guardWebContents(webContents, { isMain = false } = {}) {
  webContents.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 560,
          height: 420,
          show: false,
          autoHideMenuBar: true,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        },
      };
    }
    openApprovedExternal(url, "new-window");
    return { action: "deny" };
  });

  webContents.on("will-navigate", (event, targetUrl) => {
    if (isLocalServiceUrl(targetUrl) || targetUrl === "about:blank") return;
    event.preventDefault();
    if (openApprovedExternal(targetUrl, isMain ? "main-navigation" : "login-window")) {
      if (!isMain && !webContents.isDestroyed()) webContents.close();
    }
  });

  webContents.on("will-redirect", (event, targetUrl) => {
    if (isLocalServiceUrl(targetUrl) || targetUrl === "about:blank") return;
    event.preventDefault();
    if (openApprovedExternal(targetUrl, isMain ? "main-redirect" : "login-window")) {
      if (!isMain && !webContents.isDestroyed()) webContents.close();
    }
  });

  webContents.on("will-attach-webview", (event) => event.preventDefault());
}

function createMainWindow() {
  const appRoot = app.getAppPath();
  const icon = nativeImage.createFromPath(path.join(appRoot, "assets", "ragent-android-logo.png"));
  mainWindow = new BrowserWindow({
    title: "Ragent",
    width: 1180,
    height: 800,
    minWidth: 900,
    minHeight: 640,
    show: true,
    autoHideMenuBar: true,
    icon,
    backgroundColor: "#f4f6fa",
    webPreferences: {
      preload: path.join(appRoot, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });

  guardWebContents(mainWindow.webContents, { isMain: true });
  mainWindow.on("close", (event) => {
    if (!quitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.webContents.on("did-create-window", (childWindow) => {
    childWindow.setMenuBarVisibility(false);
    guardWebContents(childWindow.webContents);
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    clearTimeout(pollTimer);
    clearInterval(updateTimer);
    pollTimer = null;
  });

  ipcMain.handle("desktop:update-get", (event) => event.sender === mainWindow?.webContents ? updateState : { status: "error" });
  ipcMain.handle("desktop:update-check", (event) => event.sender === mainWindow?.webContents ? refreshUpdate() : { status: "error" });
  ipcMain.handle("desktop:update-open", async (event) => {
    if (event.sender !== mainWindow?.webContents || !updateState.updateAvailable || !updateCheck.releaseAssetUrl(updateState.downloadUrl)) return false;
    return installUpdate();
  });
  ipcMain.handle("desktop:update-open-download", async (event) => {
    if (event.sender !== mainWindow?.webContents) return false;
    return openManualDownload();
  });
  ipcMain.handle("desktop:update-dismiss-error", async (event) => {
    if (event.sender !== mainWindow?.webContents) return false;
    if (typeof app.getPath === "function") {
      await fs.unlink(path.join(app.getPath("userData"), "ragent-update-result.json")).catch(() => {});
    }
    publishUpdate({ status: "ready", clearError: true });
    await refreshUpdate();
    return true;
  });
  ipcMain.handle("desktop:write-text", async (event, value) => {
    if (event.sender !== mainWindow?.webContents || typeof value !== "string") return false;
    if (Buffer.byteLength(value, "utf8") > 4096) return false;
    const { clipboard } = require("electron");
    try { await clipboard.writeText(value); return true; } catch { return false; }
  });
  ipcMain.handle("desktop:service-get", (event) => (
    event.sender === mainWindow?.webContents ? serviceState : { state: "error" }
  ));
  ipcMain.handle("desktop:service-start", async (event) => {
    if (event.sender !== mainWindow?.webContents) return { state: "error" };
    return triggerServiceStart({ interactive: true });
  });
  ipcMain.on("desktop:retry", (event) => {
    if (event.sender !== mainWindow?.webContents) return;
    if (!managerLoaded && getServiceManager()) {
      void triggerServiceStart({ interactive: true });
    } else {
      void checkService();
    }
  });

  const waitPage = path.join(appRoot, "wait.html");
  void mainWindow.loadFile(waitPage);
  void checkService();
}

function scheduleNextPoll() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const delayMs = managerLoaded && consecutiveFailures === 0
    ? STEADY_POLL_INTERVAL_MS
    : RETRY_INTERVAL_MS;
  pollTimer = setTimeout(() => void checkService(), delayMs);
}

function serviceIsReady() {
  return new Promise((resolve) => {
    // /healthz also covers the independent Windows CLI/Owner activation
    // transport. It can report degraded while the local web UI is available
    // for management, so gate this window on its actual manager route.
    const request = http.get(MANAGER_URL, {
      // A probe has no cookie jar: an HTML navigation would issue an owner
      // session on every poll and eventually exhaust the session store.
      headers: { Accept: "*/*" },
      timeout: 1600,
    }, (response) => {
      response.resume();
      // An unauthenticated probe can legitimately be redirected to the local
      // login page. Do not follow it or treat arbitrary redirects as ready.
      resolve((response.statusCode >= 200 && response.statusCode < 300)
        || (response.statusCode === 302 && response.headers.location === '/login'));
    });
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
    request.on("error", () => resolve(false));
  });
}

async function checkService() {
  if (pollInProgress || !mainWindow || mainWindow.isDestroyed()) return;
  pollInProgress = true;
  try {
    const ready = await serviceIsReady();
    if (ready) {
      consecutiveFailures = 0;
    } else {
      consecutiveFailures += 1;
    }
    trayServiceReady = ready || (managerLoaded && consecutiveFailures < MAX_CONSECUTIVE_FAILURES);
    updateTrayMenu();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (ready && !managerLoaded) {
      autoStartAttempted = true;
      managerLoaded = true;
      publishServiceState({ state: "ready" });
      await mainWindow.loadURL(MANAGER_URL);
      return;
    }
    if (ready) {
      autoStartAttempted = true;
      publishServiceState({ state: "ready" });
      return;
    }
    if (!ready && !managerLoaded && !serviceStartPromise) {
      const manager = getServiceManager();
      if (manager) {
        const status = await manager.getServiceStatus();
        if (!autoStartAttempted && (status.state === "stopped" || status.state === "failed")) {
          autoStartAttempted = true;
          await triggerServiceStart({ interactive: true });
          return;
        }
        autoStartAttempted = true;
        if (serviceState.state !== "permission-required" || status.state === "starting") {
          publishServiceState(status);
        }
      }
    }
    if (!ready && managerLoaded && consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      managerLoaded = false;
      const manager = getServiceManager();
      if (manager) {
        publishServiceState(await manager.getServiceStatus());
      } else {
        publishServiceState({ state: "stopped" });
      }
      await mainWindow.loadFile(path.join(app.getAppPath(), "wait.html"));
    }
  } catch {
    consecutiveFailures += 1;
    if (mainWindow && !mainWindow.isDestroyed() && managerLoaded && consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      managerLoaded = false;
      await mainWindow.loadFile(path.join(app.getAppPath(), "wait.html"));
    }
  } finally {
    pollInProgress = false;
    scheduleNextPoll();
  }
}
