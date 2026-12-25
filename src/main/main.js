/**
 * Impulse IDE - Electron main process.
 * Creates window, initializes services, and registers IPC handlers.
 */

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs').promises;

// Data lives in "Impulse IDE". Development builds before 2.0 ran as
// "arduino-ide-cursor": while only that folder holds app data, keep using it
// so settings, sessions and approved folders survive. (Electron creates the
// new folder before this runs, so look for real data, not the folder.)
// Runs before any service module asks for the userData path.
const legacyUserData = path.join(app.getPath('appData'), 'arduino-ide-cursor');
const hasAppData = (dir) => fs.existsSync(path.join(dir, 'Local Storage'));
const explicitProfile = app.commandLine.hasSwitch('user-data-dir');
if (!explicitProfile && !hasAppData(app.getPath('userData')) && hasAppData(legacyUserData)) app.setPath('userData', legacyUserData);

// One Impulse per profile: two would write over each other's chats and fight
// for the serial port. Starting it again brings the open window forward.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

const ArduinoService = require('./services/arduinoService');
const { ArduinoDaemon } = require('./services/arduinoDaemon');
const SerialMonitor = require('./services/serialMonitor');
const ErrorMemory = require('./services/errorMemory');
const AIAgent = require('./services/ai/agent');
const { FixCapture } = require('./services/ai/learning/fixCapture');
const { createLearning } = require('./services/ai/learning/learning');
const { FinishedProjects, isBlankSketch } = require('./services/ai/learning/projects');
const { CloudAccount } = require('./services/cloud/account');
const { cloudURL } = require('./services/cloud/config');
const ChatStore = require('./services/chatStore');
const { registerAllIpc } = require('./ipc');

const { OwnKey } = require('./services/ai/ownKey');
const { debug } = require('./utils/logger');
const notifications = require('./utils/notifications');
const WorkspaceStore = require('./services/workspaceStore');
const { Toolchain } = require('./services/toolchain');
const { Esp32Simulator, bundledQemuDir, packedQemuDir } = require('./services/esp32sim');
const { validatePath } = require('./utils/pathValidator');
const { ProjectFiles } = require('./services/projectFiles');
const { projectRoot } = require('./services/platformio');

const logger = require('./utils/logger');
const { ProblemReporter } = require('./services/problemReporter');

// Where problem reports go: the GitHub repository in package.json.
const pkg = require('../../package.json');
const reportRepo = /github\.com\/([^/]+\/[^/#]+)/.exec(pkg.bugs?.url || '')?.[1]?.replace(/\/issues$/, '') || 'nate1029/ImpulseV2';
const problemReporter = new ProblemReporter({
  userDataDir: app.getPath('userData'),
  logFile: path.join(app.getPath('logs'), 'impulse.log'),
  version: app.getVersion(),
  repo: reportRepo
});

process.on('uncaughtException', (err) => {
  logger.error('uncaughtException', { error: err?.message, stack: err?.stack });
  problemReporter.recordCrash('main', err);
});
process.on('unhandledRejection', (reason) => logger.error('unhandledRejection', { error: reason?.message ?? String(reason) }));
app.on('render-process-gone', (event, webContents, details) => {
  if (details.reason === 'clean-exit') return;
  logger.error('render-process-gone', details);
  problemReporter.recordCrash('renderer', { message: `The window's renderer stopped (${details.reason}, exit code ${details.exitCode}).` });
});

let mainWindow;
let arduinoService;
let serialMonitor;
let errorMemory;
let aiAgent;
let cloudAccount;
let chatStore;
let learning = null;
let workspace;
let esp32sim;
let projectFiles;
let ownKey;

const uiState = {
  currentBaudRate: 115200,
  currentSketchPath: null,
  selectedBoard: null,
  selectedPort: null,
  editorCode: '',
  // The file the editor shows (the window sends it with the text).
  editorPath: null,
  // Monotonic rev that bumps on every real editor change (user keystroke or
  // agent write). Tools that read-then-write capture this and pass it as
  // expectedRev to setEditorCode; the write is rejected if the rev advanced,
  // so a user edit mid-tool is not clobbered.
  editorRev: 0
};

/**
 * Create the main application window and menu.
 */
function createWindow() {
  const iconPath = path.join(__dirname, '../../assets/icon.png');
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    // Below this the chat, its sidebar and a side panel no longer fit side by side.
    minWidth: 960,
    minHeight: 600,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true, // Enhances isolation by running renderer in OS sandbox
      disableBlinkFeatures: 'Auxclick', // Prevent middle-click vulnerabilities
      preload: path.join(__dirname, 'preload.js')
    },
    icon: iconPath
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  // A crashed renderer leaves a blank window: offer to reload it.
  mainWindow.webContents.on('render-process-gone', async (event, details) => {
    if (details.reason === 'clean-exit' || !mainWindow || mainWindow.isDestroyed()) return;
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'error',
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 1,
      title: 'Impulse stopped responding',
      message: 'The Impulse window stopped working.',
      detail: 'Reload to continue where you left off. Your files are saved on disk; after reloading you can report what happened.'
    });
    if (response === 0 && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
    else app.quit();
  });

  // Electron shows no menu on right-click: offer the text edits where they
  // apply (fields, the editor, selected text such as a chat answer). Parts of
  // the UI with their own menus (the simulator canvas) cancel the event first.
  mainWindow.webContents.on('context-menu', (event, params) => {
    const flags = params.editFlags || {};
    const hasSelection = !!params.selectionText?.trim();
    let template;
    if (params.isEditable) {
      template = [
        { role: 'undo', enabled: flags.canUndo },
        { role: 'redo', enabled: flags.canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: flags.canCut },
        { role: 'copy', enabled: flags.canCopy },
        { role: 'paste', enabled: flags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: flags.canSelectAll },
      ];
    } else if (hasSelection) {
      template = [{ role: 'copy' }, { type: 'separator' }, { role: 'selectAll' }];
    } else {
      return;
    }
    Menu.buildFromTemplate(template).popup({ window: mainWindow });
  });

  // SECURITY: Prevent navigation to external websites within the app
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    const parsedUrl = new URL(navigationUrl);
    // Only allow local file loads or the Vite Dev server
    if (parsedUrl.protocol !== 'file:' && !navigationUrl.startsWith('http://localhost:5173')) {
      event.preventDefault();
      console.warn(`[Security] Blocked navigation attempt to: ${navigationUrl}`);
    }
  });

  // SECURITY: Intercept all new window requests (e.g., target="_blank" links)
  // and securely route them to the user's default OS browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
      shell.openExternal(url);
    } else {
      console.warn(`[Security] Blocked unsafe link open attempt to: ${url}`);
    }
    return { action: 'deny' }; // Never open a new Electron BrowserWindow
  });

  const isDev = process.argv.includes('--dev');
  // Only open DevTools when explicitly requested (IMPULSE_IDE_DEVTOOLS=1),
  // not on every dev launch. Users can always toggle with F12 / Ctrl+Shift+I.
  if (isDev && process.env.IMPULSE_IDE_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools();
  }

  // Preserve a manual DevTools toggle (the custom app menu replaces Electron's
  // default View menu, which normally provides this).
  // Dev builds only, and not on Ctrl+Shift+I (that's Manage Libraries).
  if (isDev || process.env.IMPULSE_IDE_DEVTOOLS === '1') {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const isF12 = input.key === 'F12';
      const isAltModI = input.alt && (input.meta || input.control) && input.key.toLowerCase() === 'i';
      if (isF12 || isAltModI) mainWindow.webContents.toggleDevTools();
    });
  }

  // Load the renderer:
  // - Dev mode (--dev): connect to Vite dev server for HMR
  // - Production / start: load from Vite-built output (dist-renderer/)
  const distRenderer = path.join(__dirname, '../../dist-renderer/index.html');

  if (isDev) {
    // In dev mode, Vite dev server must be running (npm run dev:renderer)
    const VITE_DEV_URL = process.env.VITE_DEV_URL || 'http://localhost:5173';
    mainWindow.loadURL(VITE_DEV_URL).catch(() => {
      // Fallback: if Vite dev server isn't running, load the built version
      if (fs.existsSync(distRenderer)) {
        mainWindow.loadFile(distRenderer);
      } else {
        // Last resort: show an error instead of a white screen
        mainWindow.loadURL(`data:text/html,<h2 style="font-family:sans-serif;padding:40px">Renderer not built.</h2><p style="font-family:sans-serif;padding:0 40px">Run <code>npm run build:renderer</code> first, or start the Vite dev server with <code>npm run dev:renderer</code>.</p>`);
      }
    });
  } else if (fs.existsSync(distRenderer)) {
    mainWindow.loadFile(distRenderer);
  } else {
    // Production but dist missing -- show actionable error
    mainWindow.loadURL(`data:text/html,<h2 style="font-family:sans-serif;padding:40px">Renderer not built.</h2><p style="font-family:sans-serif;padding:0 40px">Run <code>npm run build:renderer</code> to build the UI.</p>`);
  }

  // --- Content Security Policy ---
  // Block eval, inline scripts, and restrict origins to what the app actually needs.
  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          [
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            "font-src 'self' data:",
            isDev ? "connect-src 'self' ws://localhost:5173 http://localhost:5173" : "connect-src 'self'",
            "img-src 'self' data:",
            "object-src 'none'",
            "base-uri 'self'"
          ].join('; ')
        ]
      }
    });
  });

  buildMenu();

}

function sendMenuAction(action, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu:action', action, payload);
  }
}

/**
 * Application menu. It is the single source of keyboard shortcuts: the
 * renderer must not also bind these keys, or they fire twice.
 */
/** Questions put to the window that it has not answered yet: request id → resolve. */
const asked = new Map();
const onReply = (_event, id, value) => asked.get(id)?.(value);
ipcMain.on('ui:confirm-upload-reply', onReply);
ipcMain.on('ui:show-parts-reply', onReply);

/** Ask the window something and wait for its answer; null when it gives none in time. */
function askWindow(channel, request, timeoutMs) {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = (value) => {
      clearTimeout(timer);
      asked.delete(request.id);
      resolve(value);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    asked.set(request.id, done);
    mainWindow.webContents.send(channel, request);
  });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const recent = workspace ? workspace.getRecent() : [];
  const recentItems = recent.length
    ? [
      ...recent.map(folder => ({
        label: folder.replace(require('os').homedir(), '~'),
        click: () => sendMenuAction('file-open-recent', folder)
      })),
      { type: 'separator' },
      { label: 'Clear Recent', click: () => workspace && workspace.clearRecent() }
    ]
    : [{ label: 'No recent folders', enabled: false }];

  const template = [
    ...(isMac ? [{
      label: 'Impulse',
      submenu: [
        { label: 'About Impulse', click: () => sendMenuAction('help-about') },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: () => sendMenuAction('file-preferences') },
        { type: 'separator' },
        { role: 'hide', label: 'Hide Impulse' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit Impulse' }
      ]
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Chat', accelerator: 'CmdOrCtrl+N', click: () => sendMenuAction('file-new') },
        { label: 'Open Folder…', accelerator: 'CmdOrCtrl+Shift+O', click: () => sendMenuAction('file-open-folder') },
        { label: 'Open Recent', submenu: recentItems },
        { label: 'Examples', click: () => sendMenuAction('file-examples') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => sendMenuAction('file-save') },
        { type: 'separator' },
        ...(isMac ? [] : [
          { label: 'Preferences…', accelerator: 'Ctrl+,', click: () => sendMenuAction('file-preferences') },
          { type: 'separator' }
        ]),
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => sendMenuAction('file-close') },
        ...(isMac ? [] : [{ label: 'Quit', accelerator: 'Ctrl+Q', click: () => sendMenuAction('file-quit') }])
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => sendMenuAction('edit-undo') },
        { label: 'Redo', accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y', click: () => sendMenuAction('edit-redo') },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', click: () => sendMenuAction('edit-cut') },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', click: () => sendMenuAction('edit-copy') },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: () => sendMenuAction('edit-paste') },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: () => sendMenuAction('edit-select-all') },
        { type: 'separator' },
        { label: 'Go to Line…', accelerator: 'CmdOrCtrl+L', click: () => sendMenuAction('edit-goto-line') },
        { label: 'Comment/Uncomment', accelerator: 'CmdOrCtrl+/', click: () => sendMenuAction('edit-comment') },
        { label: 'Increase Indent', accelerator: 'CmdOrCtrl+]', click: () => sendMenuAction('edit-increase-indent') },
        { label: 'Decrease Indent', accelerator: 'CmdOrCtrl+[', click: () => sendMenuAction('edit-decrease-indent') },
        { label: 'Auto Format', accelerator: 'CmdOrCtrl+T', click: () => sendMenuAction('edit-format') },
        { type: 'separator' },
        { label: 'Find', accelerator: 'CmdOrCtrl+F', click: () => sendMenuAction('edit-find') },
        { label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: () => sendMenuAction('edit-find-next') },
        { label: 'Find Previous', accelerator: 'CmdOrCtrl+Shift+G', click: () => sendMenuAction('edit-find-prev') },
        { label: 'Replace', accelerator: isMac ? 'Cmd+Alt+F' : 'Ctrl+H', click: () => sendMenuAction('edit-replace') },
        { type: 'separator' },
        { label: 'Increase Font Size', accelerator: 'CmdOrCtrl+=', click: () => sendMenuAction('edit-font-increase') },
        { label: 'Decrease Font Size', accelerator: 'CmdOrCtrl+-', click: () => sendMenuAction('edit-font-decrease') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Code', accelerator: 'CmdOrCtrl+E', click: () => sendMenuAction('view-code') },
        { label: 'Files', accelerator: 'CmdOrCtrl+Shift+E', click: () => sendMenuAction('view-files') },
        { label: 'Libraries', accelerator: 'CmdOrCtrl+Shift+I', click: () => sendMenuAction('tools-manage-libs') },
        { label: 'Simulator', accelerator: 'CmdOrCtrl+Shift+D', click: () => sendMenuAction('view-simulator') },
        { label: 'Go to the Message Box', accelerator: 'CmdOrCtrl+Shift+A', click: () => sendMenuAction('view-ai') },
        { type: 'separator' },
        { label: 'Toggle Light/Dark', click: () => sendMenuAction('view-toggle-theme') }
      ]
    },
    {
      label: 'Sketch',
      submenu: [
        { label: 'Verify/Compile', accelerator: 'CmdOrCtrl+R', click: () => sendMenuAction('sketch-verify') },
        { label: 'Upload', accelerator: 'CmdOrCtrl+U', click: () => sendMenuAction('sketch-upload') },
        { type: 'separator' },
        { label: 'Show Sketch Folder', accelerator: 'CmdOrCtrl+Alt+K', click: () => sendMenuAction('sketch-show-folder') }
      ]
    },
    {
      label: 'Tools',
      submenu: [
        { label: 'Auto Format', click: () => sendMenuAction('tools-format') },
        { type: 'separator' },
        { label: 'Serial Monitor', accelerator: 'CmdOrCtrl+Shift+M', click: () => sendMenuAction('tools-serial-monitor') },
        { label: 'Serial Plotter', accelerator: 'CmdOrCtrl+Shift+L', click: () => sendMenuAction('tools-serial-plotter') },
        { type: 'separator' },
        { label: 'Board…', click: () => sendMenuAction('tools-board') },
        { label: 'Port…', click: () => sendMenuAction('tools-port') },
        { label: 'Board Options…', click: () => sendMenuAction('tools-board-options') },
        { label: 'Reload Board Data', click: () => sendMenuAction('tools-reload-boards') },
        { label: 'Set Up Arduino Tools…', click: () => sendMenuAction('tools-setup') },
      ]
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Getting Started', click: () => sendMenuAction('help-getting-started') },
        { label: 'Environment', click: () => sendMenuAction('help-environment') },
        { label: 'Troubleshooting', click: () => sendMenuAction('help-troubleshooting') },
        { label: 'Reference', click: () => sendMenuAction('help-reference') },
        { label: 'Find in Reference', accelerator: 'CmdOrCtrl+Shift+F', click: () => sendMenuAction('help-find-reference') },
        { type: 'separator' },
        { label: 'Frequently Asked Questions', click: () => sendMenuAction('help-faq') },
        { label: 'Visit Arduino.cc', click: () => sendMenuAction('help-visit-arduino') },
        { type: 'separator' },
        { label: 'Report a Problem…', click: () => sendMenuAction('help-report-problem') },
        ...(isMac ? [] : [
          { type: 'separator' },
          { label: 'About Impulse', click: () => sendMenuAction('help-about') }
        ])
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  debug('app.whenReady', {});
  // Test and automation copies (smoke, e2e, live checks) stay out of the macOS
  // Dock, so the installed Impulse is the only one people see there.
  if (process.platform === 'darwin' && process.env.IMPULSE_HIDE_DOCK === '1') app.dock?.hide();
  workspace = new WorkspaceStore();
  workspace.restore();
  workspace.on('recent-changed', () => buildMenu());
  // Chromium stops drawing and slows timers in a window that is covered or
  // minimised. A build would stand still until the person came back to it.
  ipcMain.on('ui:working', (event, working) => {
    if (!event.sender.isDestroyed()) event.sender.setBackgroundThrottling(!working);
  });
  // IMPULSE_TOOLCHAIN_ISOLATED=1 ignores system installs (testing first-run setup).
  const toolchain = new Toolchain({
    managedDir: path.join(app.getPath('userData'), 'toolchain'),
    bundledDir: app.isPackaged ? path.join(process.resourcesPath, 'arduino-cli') : null,
    ignoreSystem: process.env.IMPULSE_TOOLCHAIN_ISOLATED === '1'
  });
  const cliPath = toolchain.findCli()?.path || null;
  arduinoService = new ArduinoService({ cliPath, cacheDir: app.getPath('userData'), daemon: new ArduinoDaemon({ cliPath: cliPath || 'arduino-cli' }) });
  arduinoService.daemon.warm();
  arduinoService.installEsp32 = async () => {
    await toolchain.installExtraCore('esp32');
    arduinoService.toolchainChanged();
  };
  // Builds and uploads stream to the window as they run (the IDE console, chat mode's build card).
  arduinoService.jobs.on('event', (ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('build:event', ev);
  });
  esp32sim = new Esp32Simulator({
    runCli: (args, opts) => arduinoService.runCommand(args, opts),
    dataDir: path.join(app.getPath('userData'), 'emulators'),
    bundledDir: app.isPackaged ? bundledQemuDir() : packedQemuDir(),
  });
  arduinoService.esp32sim = esp32sim;
  serialMonitor = new SerialMonitor();
  errorMemory = new ErrorMemory();
  cloudAccount = new CloudAccount({
    baseURL: cloudURL(),
    file: path.join(app.getPath('userData'), 'impulse-account.json'),
    safeStorage,
    openExternal: (url) => shell.openExternal(url),
    version: app.getVersion(),
  });
  chatStore = new ChatStore(path.join(app.getPath('userData'), 'chats'));
  learning = setupLearning();
  // A build with a cloud address is credits-only: no models on this computer.
  aiAgent = new AIAgent(arduinoService, serialMonitor, errorMemory);
  aiAgent.initializeProviders();
  // The board makers' own pages, cached on disk (knowledge/docs.js).
  if (aiAgent.toolExecutor) {
    const { DocsService } = require('./services/ai/knowledge/docs');
    aiAgent.toolExecutor.docs = new DocsService({ cacheDir: path.join(app.getPath('userData'), 'docs-cache') });
    // Every compile, from anywhere, reports pins the board does not have.
    arduinoService.pinInspector = () => aiAgent.toolExecutor.checkPins();
    arduinoService.sketchLinter = () => aiAgent.toolExecutor.lintSketch(null, { built: true }); // runs after a build that worked
  }
  // Gateway requests say which app version sent them.
  aiAgent.providerOptions = { impulse: { version: app.getVersion() }, 'impulse-openai': { version: app.getVersion() } };
  // One Impulse AI: the server picks the model per turn; the lane takes the account's session.
  aiAgent.router = ({ kind, escalate }) => cloudAccount.route(kind, escalate);
  aiAgent.credential = () => cloudAccount.sessionToken();
  // Your own OpenAI/Anthropic key (env, .env.local, or saved in the app) skips Impulse sign-in.
  ownKey = new OwnKey({
    file: path.join(app.getPath('userData'), 'own-key.json'),
    safeStorage,
    envFile: app.isPackaged ? null : path.join(__dirname, '../../.env.local'),
  });
  try {
    const found = ownKey.load();
    if (found && ownKey.apply(aiAgent, found.key)) console.log(`[own-key] Using your ${aiAgent.ownKey} key. Sign-in is skipped.`);
  } catch (error) {
    console.warn('[own-key] Saved key not usable:', error.message);
  }

  projectFiles = new ProjectFiles({
    uiState,
    validatePath,
    projectRoot,
    send: (channel, ...args) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args); },
    // A file the agent created goes to the Trash on revert: it can always be put back.
    trash: (p) => shell.trashItem(p),
  });

  if (aiAgent.toolExecutor) {
    aiAgent.toolExecutor.setUICallbacks({
      getBaudRate: async () => uiState.currentBaudRate,
      setBaudRate: async (baudRate) => {
        uiState.currentBaudRate = baudRate;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ui:set-baud-rate', baudRate);
        }
      },
      // Main is authoritative: the renderer pushes editor contents on every
      // change (ui:update-editor-code, debounced to 100 ms), so uiState.editorCode
      // is at most one debounce window stale. The old pseudo-RPC
      // (ui:get-editor-code / ui:editor-code-response with a 1 s timeout
      // fallback) could silently feed the agent the same cached value on a slow
      // renderer; reading the buffer is the fallback.
      getEditorCode: async () => uiState.editorCode || '',
      // Snapshot of the editor rev at read time. Tools pair this with
      // setEditorCode({ expectedRev }) to guard against lost updates when a
      // user edit lands between the agent's read and write.
      getEditorRev: async () => uiState.editorRev || 0,
      // Through the project's files: the write is filed under the open file,
      // remembered for Revert, and refused when the user typed since the read.
      setEditorCode: async (code, { expectedRev } = {}) => {
        await projectFiles.write(undefined, code, { expectedRev });
      },
      // Saves the editor to the file it shows. It used to write the editor's
      // text to the sketch path, which put a header over the .ino when the
      // header's tab was in front.
      saveSketch: async () => projectFiles.saveActive(),
      getCurrentSketchPath: async () => uiState.currentSketchPath,
      // The sketch itself (its .ino), whichever tab is in front.
      getSketchCode: async () => {
        if (!uiState.currentSketchPath) return uiState.editorCode || '';
        try {
          return (await projectFiles.read(uiState.currentSketchPath)).code;
        } catch {
          return uiState.editorCode || '';
        }
      },
      setSketchCode: async (code) => {
        await projectFiles.write(uiState.currentSketchPath || undefined, code);
      },
      // The sketch's other files (see services/projectFiles.js).
      readFile: async (file) => projectFiles.read(file),
      writeFile: async (file, code, opts) => projectFiles.write(file, code, opts),
      listFiles: async () => ({ folder: projectFiles.root(), files: await projectFiles.list() }),
      confirmUpload: async ({ sketchPath, boardFQBN, port }) => {
        if (!mainWindow || mainWindow.isDestroyed()) return false;
        const id = `u_${Date.now().toString(36)}`;
        // No answer in two minutes (the window was reloaded): do not upload.
        return askWindow('ui:confirm-upload', { id, sketchPath, boardFQBN, port, name: path.basename(sketchPath) }, 120000).then((allowed) => allowed === true);
      },
      // The board and parts the agent will use, on the simulator canvas at once.
      showParts: async (wanted) => askWindow('ui:show-parts', { id: `p_${Date.now().toString(36)}`, ...wanted }, 8000),
      getSelectedBoard: async () => uiState.selectedBoard,
      getSelectedPort: async () => uiState.selectedPort,
      getLastCompileResult: async () => uiState.lastCompileResult ?? null,
      getCircuit: async () => uiState.circuit ?? null,
      // Fixes that resolved the same error before: this computer's, then other people's.
      knownFixes: async (failure) => learning?.known(failure) ?? null,
      // Asked for something Impulse knows nothing about: that is where to add knowledge.
      knowledgeGap: (what, name) => { learning?.capture.gap(what, name); },
    });
  }

  arduinoService.serialMonitor = serialMonitor;
  // Lines are assembled in the main process and pushed in batches.
  const toWindow = (channel, ...args) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args); };
  for (const name of ['lines', 'cleared', 'connected', 'disconnected']) {
    serialMonitor.on(name, (...args) => toWindow(`serial:${name}`, ...args));
  }
  serialMonitor.on('error', (error) => toWindow('serial:error', error?.message ?? ''));

  createWindow();

  // Set up notification manager
  notifications.setMainWindow(mainWindow);

  // Auto-updater (check for updates 5s after launch, then every 4 hours).
  let updaterService = null;
  try {
    const AutoUpdaterService = require('./services/autoUpdater');
    updaterService = new AutoUpdaterService(mainWindow);
    setTimeout(() => updaterService.checkForUpdates(), 5000);
    setInterval(() => updaterService.checkForUpdates(), 4 * 60 * 60 * 1000);
  } catch (err) {
    console.warn('Auto-updater not available:', err.message);
    updaterService = null;
  }

  const ctx = {
    mainWindow,
    learning,
    arduinoService,
    serialMonitor,
    errorMemory,
    aiAgent,
    cloudAccount,
    chatStore,
    uiState,
    fsp,
    path,
    dialog,
    shell,
    app,
    workspace,
    problemReporter,
    toolchain,
    esp32sim,
    projectFiles,
    ownKey,
    updaterService
  };
  registerAllIpc(ipcMain, ctx);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

/**
 * Learning from fixes: a failed build followed by a success is a fix when the
 * change explains the error, and what stays broken is an unsolved problem.
 * Kept on this computer; shared with Impulse Cloud when signed in and sharing
 * is on (PRIVACY.md). Known fixes join a failed build's tool result.
 */
function setupLearning() {
  const Store = require('electron-store');
  // Fixes carry a few changed lines; a finished project is the person's whole sketch, so that waits for their yes.
  const prefs = new Store({ name: 'learning', defaults: { share: true, shareProjects: false } });
  const capture = new FixCapture({ file: path.join(app.getPath('userData'), 'learning.json') });
  capture.on('error', (e) => console.warn('[learning] could not save:', e?.message || e));
  const shareOn = () => prefs.get('share') !== false;

  const learned = createLearning({ capture, cloud: cloudAccount, commonFile: path.join(app.getPath('userData'), 'common-fixes.json'), shareOn });
  cloudAccount?.on('change', (status) => { if (status.signedIn) learned.drain(); });
  // Failures nobody came back to become unsolved problems.
  setInterval(() => capture.sweep(), 10 * 60 * 1000).unref?.();
  capture.sweep();
  const projects = new FinishedProjects({ file: path.join(app.getPath('userData'), 'finished-projects.json'), cloud: cloudAccount, shareOn: () => prefs.get('shareProjects') === true });
  const status = () => ({ share: shareOn(), shareProjects: projects.shareOn(), ...capture.stats() });
  const coreVersionOf = (fqbn) => aiAgent?.toolExecutor?.boardKnowledge?.cache?.get(fqbn)?.coreVersion || '';

  // Every finished build or upload, with the sketch as it was at that moment.
  arduinoService.jobs.on('result', (ev) => {
    try {
      const fqbn = ev.fqbn || uiState.selectedBoard || null;
      capture.observeBuild({
        kind: ev.kind,
        ok: ev.ok,
        sketchPath: ev.sketchPath,
        fqbn,
        coreVersion: coreVersionOf(fqbn),
        output: ev.ok ? '' : (ev.error?.output || ev.error?.message || ''),
        failureCode: ev.ok ? '' : (ev.error?.code || ''),
        excerpt: ev.ok ? '' : (ev.error?.excerpt || ''),
        // The files that were built, whichever tab is in front.
        files: learned.sketchFiles(ev.sketchPath),
        code: uiState.editorCode || '',
        editedBy: uiState.lastEditBy === 'agent' || uiState.lastEditBy === 'agent-pending' ? 'agent' : uiState.lastEditBy === 'user' ? 'user' : null,
        model: aiAgent?.currentProvider?.model || null,
      });
    } catch (error) {
      console.warn('[learning] could not record the build:', error?.message || error);
    }
  });

  return {
    status,
    async setShare(on) {
      prefs.set('share', !!on);
      if (on) learned.drain();
      return status();
    },
    setShareProjects(on) {
      prefs.set('shareProjects', !!on);
      return status();
    },
    /** A request to the agent: noted, and answered with a finished project that already does it, if there is one. */
    async asked(text, { first }) {
      const fresh = first && isBlankSketch(Object.values(learned.sketchFiles(uiState.currentSketchPath || '')).join('\n'));
      // The simulator's own repair prompts say nothing about what was wanted.
      if (!text.startsWith('[SIMULATOR]')) projects.request(uiState.currentSketchPath, text, { first: fresh });
      const fqbn = uiState.selectedBoard || '';
      return fresh ? projects.like(text, { fqbn, coreVersion: coreVersionOf(fqbn) }) : null;
    },
    known: learned.known,
    agentStopped: (how) => capture.agentStopped(uiState.currentSketchPath, how),
    /** The simulator's verdict on the open sketch after the agent changed it. */
    checked({ ok, problems, checks }) {
      const fqbn = uiState.selectedBoard || null;
      const files = learned.sketchFiles(uiState.currentSketchPath || '');
      if (ok) projects.finished({ sketchPath: uiState.currentSketchPath, files, fqbn, coreVersion: coreVersionOf(fqbn), checks });
      capture.observeCheck({
        sketchPath: uiState.currentSketchPath, ok, problems, fqbn, coreVersion: coreVersionOf(fqbn),
        code: Object.values(files).join('\n'), model: aiAgent?.currentProvider?.model || null,
      });
    },
    capture,
  };
}

app.on('will-quit', () => {
  esp32sim?.shutdown();
  arduinoService?.daemon?.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

