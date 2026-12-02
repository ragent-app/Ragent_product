#!/usr/bin/env node
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const {
  createServiceManager,
  parseScQuery,
  extractExecutableFromScQc,
  isValidWindowsServiceHostPath,
  parseSystemctlShow,
} = require('../desktop/service-manager.cjs');

// ── Parser unit tests ────────────────────────────────────────────────────────
{
  const parsed = parseScQuery([
    'SERVICE_NAME: Ragent-ControlPlane',
    '        STATE              : 1  STOPPED',
    '        WIN32_EXIT_CODE    : 1  (0x1)',
    '        SERVICE_EXIT_CODE  : 0  (0x0)',
  ].join('\r\n'));
  assert.deepEqual(parsed, {
    stateCode: 1,
    stateName: 'STOPPED',
    win32ExitCode: 1,
    serviceExitCode: 0,
  });

  assert.equal(
    extractExecutableFromScQc('        BINARY_PATH_NAME   : "C:\\Program Files\\Ragent\\Ragent.ServiceHost.exe" --role control'),
    'C:\\Program Files\\Ragent\\Ragent.ServiceHost.exe',
  );
  assert.equal(
    extractExecutableFromScQc('        BINARY_PATH_NAME   : C:\\Ragent\\Ragent.ServiceHost.exe --role control'),
    'C:\\Ragent\\Ragent.ServiceHost.exe',
  );
  assert.equal(isValidWindowsServiceHostPath('C:\\Program Files\\Ragent\\Ragent.ServiceHost.exe'), true);
  assert.equal(isValidWindowsServiceHostPath('C:\\Program Files\\Ragent\\cmd.exe'), false);
  assert.equal(isValidWindowsServiceHostPath('relative\\Ragent.ServiceHost.exe'), false);

  assert.deepEqual(
    { ...parseSystemctlShow('LoadState=loaded\nActiveState=failed\nExecMainStatus=1\n') },
    {
      LoadState: 'loaded',
      ActiveState: 'failed',
      ExecMainStatus: '1',
    },
  );
}

// ── Windows service-manager tests ────────────────────────────────────────────
{
  const calls = [];
  const execMock = (file, args, _opts, cb) => {
    calls.push({ file, args });
    const joined = args.join(' ');
    if (file.endsWith('sc.exe') && args[0] === 'queryex') {
      cb(null, 'STATE : 1  STOPPED\r\nWIN32_EXIT_CODE : 1 (0x1)\r\nSERVICE_EXIT_CODE : 0 (0x0)\r\n', '');
      return;
    }
    if (file.endsWith('sc.exe') && args[0] === 'qc') {
      cb(null, 'BINARY_PATH_NAME : "C:\\Program Files\\Ragent\\Ragent.ServiceHost.exe" --role control\r\n', '');
      return;
    }
    if (file.endsWith('Ragent.ServiceHost.exe') && joined === '--start-services --check') {
      cb(null, '{"ok":true,"supported":true}\n', '');
      return;
    }
    if (file.endsWith('powershell.exe')) {
      assert.match(joined, /--start-services/);
      assert.match(joined, /-Verb RunAs/);
      cb(null, '', '');
      return;
    }
    cb(new Error(`Unexpected exec: ${file} ${joined}`), '', '');
  };
  const win = createServiceManager({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' },
    execFileImpl: execMock,
    existsSyncImpl: (p) => p === 'C:\\Program Files\\Ragent\\Ragent.ServiceHost.exe',
  });

  const status = await win.getServiceStatus();
  assert.equal(status.state, 'failed');
  assert.equal(status.canStart, true);

  const nonInteractive = await win.ensureServiceStarted({ interactive: false });
  assert.equal(nonInteractive.state, 'failed');
  assert.equal(calls.some((c) => c.file.endsWith('powershell.exe')), false);

  const started = await win.ensureServiceStarted({ interactive: true });
  assert.equal(started.state, 'starting');
  assert.equal(calls.some((c) => c.file.endsWith('powershell.exe')), true);
}

{
  // Windows UAC cancelled (1223) + not-installed (1060)
  const winCancelled = createServiceManager({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' },
    existsSyncImpl: () => false,
    execFileImpl: (file, args, _opts, cb) => {
      if (file.endsWith('sc.exe') && args[0] === 'queryex') {
        cb(null, 'STATE : 1  STOPPED\r\nWIN32_EXIT_CODE : 0 (0x0)\r\nSERVICE_EXIT_CODE : 0 (0x0)\r\n', '');
        return;
      }
      if (file.endsWith('sc.exe') && args[0] === 'qc') {
        cb(Object.assign(new Error('missing'), { code: 1 }), '', '');
        return;
      }
      if (file.endsWith('powershell.exe')) {
        assert.match(args.join(' '), /Start-Service -Name 'Ragent-RunnerSupervisor'/);
        cb(Object.assign(new Error('cancelled'), { code: 1223 }), '', '');
        return;
      }
      cb(new Error('unexpected'), '', '');
    },
  });
  assert.equal((await winCancelled.getServiceStatus()).state, 'stopped');
  const cancelledResult = await winCancelled.ensureServiceStarted({ interactive: true });
  assert.equal(cancelledResult.state, 'permission-required');

  const winMissing = createServiceManager({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    execFileImpl: (_file, _args, _opts, cb) => cb(Object.assign(new Error('missing'), { code: 1060 }), '', '[SC] OpenService FAILED 1060:\nThe specified service does not exist as an installed service.'),
  });
  assert.equal((await winMissing.getServiceStatus()).state, 'not-installed');
}

// ── macOS service-manager tests ──────────────────────────────────────────────
{
  const expectedScript = '/Applications/Ragent.app/Contents/Resources/ragent-ensure-service';
  const calls = [];
  const mac = createServiceManager({
    platform: 'darwin',
    appPath: '/Applications/Ragent.app/Contents/Resources/Ragent.app/Contents/Resources/app',
    port: 7690,
    existsSyncImpl: (p) => p === expectedScript,
    execFileImpl: (file, args, _opts, cb) => {
      calls.push({ file, args });
      if (args.includes('--status-only')) {
        cb(Object.assign(new Error('stopped'), { code: 3 }), '{"state":"stopped","canStart":true,"message":"stopped"}\n', '');
        return;
      }
      if (args.includes('--restart-if-mismatch')) {
        cb(null, '{"state":"ready","canStart":false,"message":"started"}\n', '');
        return;
      }
      cb(new Error('unexpected mac args'), '', '');
    },
  });

  assert.equal((await mac.getServiceStatus()).state, 'stopped');
  assert.equal((await mac.ensureServiceStarted({ interactive: true })).state, 'ready');
  assert.equal(calls[0].file, expectedScript);
  assert.deepEqual(calls[0].args, ['--json', '--status-only']);
  assert.deepEqual(calls[1].args, ['--json', '--restart-if-mismatch']);
}

// ── Linux service-manager tests ──────────────────────────────────────────────
{
  const calls = [];
  const linux = createServiceManager({
    platform: 'linux',
    getuid: () => 1000,
    existsSyncImpl: (p) => p === '/usr/lib/ragent/start-service',
    execFileImpl: (file, args, _opts, cb) => {
      calls.push({ file, args });
      if (file === 'systemctl' && args[0] === 'show') {
        cb(null, 'LoadState=loaded\nActiveState=inactive\nSubState=dead\nResult=success\nExecMainStatus=0\n', '');
        return;
      }
      if (file === 'pkexec') {
        cb(Object.assign(new Error('dismissed'), { code: 126 }), '', '');
        return;
      }
      cb(new Error('unexpected linux call'), '', '');
    },
  });

  assert.equal((await linux.getServiceStatus()).state, 'stopped');
  const dismissed = await linux.ensureServiceStarted({ interactive: true });
  assert.equal(dismissed.state, 'permission-required');
  assert.deepEqual(calls.at(-1), { file: 'pkexec', args: ['/usr/lib/ragent/start-service'] });

  const linuxRoot = createServiceManager({
    platform: 'linux',
    getuid: () => 0,
    existsSyncImpl: (p) => p === '/usr/lib/ragent/start-service',
    execFileImpl: (file, _args, _opts, cb) => {
      if (file === 'systemctl') {
        cb(null, 'LoadState=loaded\nActiveState=failed\nSubState=failed\nResult=exit-code\nExecMainStatus=1\n', '');
        return;
      }
      if (file === '/usr/lib/ragent/start-service') {
        cb(null, '', '');
        return;
      }
      cb(new Error('unexpected root call'), '', '');
    },
  });
  assert.equal((await linuxRoot.getServiceStatus()).state, 'failed');
  assert.equal((await linuxRoot.ensureServiceStarted({ interactive: true })).state, 'starting');
}

// ── Electron main.cjs auto-start + tray + single-attempt guard ───────────────
{
  const mainSource = await readFile(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  const app = new EventEmitter();
  app.requestSingleInstanceLock = () => true;
  app.whenReady = () => ({ then(fn) { fn(); } });
  app.setAppUserModelId = () => {};
  app.getAppPath = () => '/app';
  app.quit = () => {};

  let mainWin;
  let tray;
  let httpReady = false;
  let startCalls = 0;
  let startOutcome = { state: 'permission-required', canStart: true, message: 'cancelled' };
  const ipcHandlers = new Map();
  const ipcListeners = new Map();

  class Window extends EventEmitter {
    constructor() {
      super();
      mainWin = this;
      this.sent = [];
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = (channel, payload) => { this.sent.push({ channel, payload }); };
    }
    isDestroyed() { return false; }
    isMinimized() { return false; }
    show() { this.shown = true; }
    focus() {}
    hide() {}
    loadFile() { return Promise.resolve(); }
    loadURL(url) { this.loadedUrl = url; return Promise.resolve(); }
  }
  class FakeTray extends EventEmitter {
    constructor() { super(); tray = this; }
    setToolTip(v) { this.tooltip = v; }
    setContextMenu(v) { this.menu = v; }
    destroy() {}
  }

  const electron = {
    app,
    BrowserWindow: Window,
    Tray: FakeTray,
    Menu: { buildFromTemplate: (x) => x },
    nativeImage: { createFromPath: () => ({ isEmpty: () => false, setTemplateImage() {}, resize() { return this; } }) },
    ipcMain: {
      handle: (channel, fn) => ipcHandlers.set(channel, fn),
      on: (channel, fn) => ipcListeners.set(channel, fn),
    },
    shell: {},
  };

  const modules = {
    electron,
    'node:path': path,
    'node:http': {
      get(_url, _opts, cb) {
        const req = new EventEmitter();
        req.destroy = () => {};
        queueMicrotask(() => {
          if (httpReady) cb({ statusCode: 200, headers: {}, resume() {} });
          else req.emit('error', new Error('ECONNREFUSED'));
        });
        return req;
      },
    },
    'node:fs/promises': { readFile: async () => { throw new Error('no metadata'); } },
    './update-check.cjs': {},
    './auto-update.cjs': {},
    './service-manager.cjs': {
      createServiceManager: () => ({
        async getServiceStatus() {
          return { state: 'stopped', canStart: true, message: 'stopped' };
        },
        async ensureServiceStarted({ interactive }) {
          assert.equal(interactive, true);
          startCalls += 1;
          return startOutcome;
        },
      }),
    },
  };

  const sandbox = {
    require: (name) => modules[name],
    process: { platform: 'win32', argv: [], env: {} },
    URL,
    Buffer,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    console: { error() {} },
  };
  runInNewContext(mainSource, sandbox);

  // Let initial checkService + auto-start resolve.
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(startCalls, 1, 'initial launch must auto-attempt start once');
  assert.equal(tray.menu[1].label, '打开 Ragent');
  assert.equal(tray.menu[2].label, '启动 Ragent 服务');

  // Calling desktop:retry when disconnected triggers user-requested start.
  startOutcome = { state: 'starting', canStart: false, message: 'starting' };
  httpReady = true;
  await ipcHandlers.get('desktop:service-start')({ sender: mainWin.webContents });
  assert.equal(startCalls, 2);
  await new Promise((r) => setTimeout(r, 360));
  assert.equal(mainWin.loadedUrl, 'http://127.0.0.1:7690/?desktop=manager');
  assert.equal(tray.menu.length, 2, 'ready tray menu omits Start Service item');
  mainWin.emit('closed');
}

// ── Packaging manifest sync assertions ───────────────────────────────────────
{
  const manifest = JSON.parse(await readFile(new URL('../packaging/runtime-payload.json', import.meta.url), 'utf8'));
  assert.ok(manifest.profiles.desktop.files.includes('desktop/service-manager.cjs'));
  const stager = await readFile(new URL('../scripts/stage-runtime-payload.mjs', import.meta.url), 'utf8');
  assert.match(stager, /service-manager\.cjs/);
  const winStage = await readFile(new URL('../desktop/stage-windows.mjs', import.meta.url), 'utf8');
  assert.match(winStage, /service-manager\.cjs/);
  const dmgBuild = await readFile(new URL('../scripts/build-dmg.sh', import.meta.url), 'utf8');
  assert.match(dmgBuild, /service-manager\.cjs/);
  assert.match(dmgBuild, /ragent-ensure-service/);
  const linuxStage = await readFile(new URL('../packaging/linux/stage-payload.sh', import.meta.url), 'utf8');
  assert.match(linuxStage, /service-manager\.cjs/);
  assert.match(linuxStage, /packaging\/deb\/start-service/);
  assert.match(linuxStage, /com\.agentoncloud\.ragent\.policy/);
  const rpmSpec = await readFile(new URL('../packaging/rpm/ragent.spec', import.meta.url), 'utf8');
  assert.match(rpmSpec, /com\.agentoncloud\.ragent\.policy/);
}

console.log('desktop service manager cross-platform and packaging tests passed');
