// The engine behind the chat window: the open project and its editor document,
// the board and port, builds, the serial port, the plotter and the simulator.
// The window (vibe/) uses it through window.impulse, at the end of this file.

import { getCodeMirror } from './codemirror-ref.js';
import { SimulationManager } from './simulation/index.js';
import { askDialog, confirmDialog, preferencesDialog, reportProblemDialog, boardOptionsDialog, aboutDialog } from './dialog.js';
import { baseFqbn, composeFqbn, effectiveChoices, suggestedChoices, loadChoices, saveChoices, describePort, sortPorts } from './board-options.js';
import { ensureToolchain } from './setup.js';
import { runSimulatorCheck, isSimulatableBoard, simulationContext } from './verify.js';
import { boardForFqbn } from './simulation/boards.js';
import { boardFqbnNamed, boardInText, partsInText } from './simulation/prompt-parts.js';
import { attachBreakpoints } from './breakpoints.js';
import { EXAMPLES } from './simulation/examples.js';
import { sketchBlockFrom } from './answer-code.js';
import { runnerFamily } from './simulation/runners.js';
import { pickDetectedBoard } from './board-detect.js';
import { renderMarkdown } from './markdown.js';

// On window: the simulator reads the open sketch and the board from it.
const state = window.state = {
    boards: [],
    ports: [],
    selectedBoard: null,
    selectedPort: null,
    baudRate: 115200,
    serialConnected: false,
    // The open project: its folder, its sketch, and its open files [{ path, content, name, dirty }].
    folderRoot: null,
    currentSketch: null,
    currentFile: null,
    openFiles: [],
    activeTabIndex: -1,
    editor: null,
    // PlatformIO project the open file belongs to: { root, envs, env, cli, error } (see main/services/platformio.js)
    pio: null,
    aiProviderConfigured: false,
    aiDemo: false,
    aiMode: 'build',
    aiTokensUsed: 0,       // input tokens since the conversation was last summarised
    aiCompacting: false,
    plotter: {
        data: [],          // Array of { timestamp, values: number[] }
        maxPoints: 500,
        paused: false,
        animFrameId: null,
        channelCount: 0,
        running: false
    },
};

// ============================================
// Initialization
// ============================================
document.addEventListener('DOMContentLoaded', async () => {
    // main.js shows what is wrong when the window cannot start.
    if (typeof window.electronAPI === 'undefined') return;
    setupSerialPlotter();
    setupBoardPicker();
    initializeCodeMirror();
    restoreEditorPrefs();
    window.impulse.breakpoints = attachBreakpoints(state.editor, {
        getFile: () => state.currentFile,
        announce: announceStatus,
        onChange: () => window.simManager?.onBreakpointsChanged?.()
    });
    restoreAIPreferences();
    window.electronAPI.cloud.onStatus(followAccount);

    // Listen first, load second: the menu, the serial port and the agent's
    // edits work while the boards are still loading.
    setupNativeMenuListener();
    setupSerialListeners();
    setupUIStateSync();
    setupAutoSave();
    setupUpdater();
    // After the chat window is up, which has the first paint.
    setTimeout(setupSimulation, 0);

    try {
        // Not waited for: a slow connection must not hold up the boards.
        readyAIModel();
        // First run (or a missing core): install the Arduino tools.
        window.addEventListener('impulse:cores-changed', () => loadBoards());
        await ensureToolchain();
        await Promise.all([loadBoards(), loadPorts()]);
        await restoreSession();
        startPortAutoRefresh();
    } catch (err) {
        console.error('Impulse could not load the boards:', err);
        window.notifications?.error?.(`The boards could not be loaded: ${err?.message || err}`);
    }
});

// ============================================
// Native application menu (File, Edit, Sketch, Tools, Help)
// ============================================
function setupNativeMenuListener() {
    if (window.electronAPI?.menu?.onAction) {
        window.electronAPI.menu.onAction((action, payload) => {
            handleMenuAction(action, payload);
        });
    }
    // Something crashed last session: offer to report it.
    window.electronAPI?.problem?.pendingCrash?.().then((crash) => {
        if (!crash) return;
        window.notifications?.show({
            id: `crash-${crash.id}`,
            type: 'warning',
            title: 'Impulse hit a problem last time',
            message: crash.kind === 'renderer' ? 'The window stopped working.' : 'An unexpected error occurred.',
            persistent: true,
            actions: [
                { id: 'report', label: 'Report…', callback: () => reportProblem(crash) },
                { id: 'dismiss', label: 'Dismiss', callback: () => window.electronAPI.problem.dismissCrash(crash.id) }
            ]
        });
    }).catch(() => { /* reporting is best effort */ });
}

/** Help › Report a Problem: review the details, then open a GitHub issue. */
async function reportProblem(crash = null) {
    const res = await window.electronAPI?.problem?.details?.(crash?.id || null).catch(() => null);
    const answer = await reportProblemDialog({ details: res?.details || '', crash });
    if (!answer) return;
    const sent = await window.electronAPI.problem.report({ ...answer, crashId: crash?.id || null }).catch(e => ({ success: false, error: e.message }));
    if (sent?.success) window.notifications?.success('Your report is open in the browser. Submit it there to send it.');
    else window.notifications?.error(`Could not open the report: ${sent?.error || 'unknown error'}`);
}

// The focused plain text field, or null if focus is elsewhere (e.g. CodeMirror).
function focusedTextField() {
    const el = document.activeElement;
    if (!el) return null;
    const tag = el.tagName;
    if ((tag === 'INPUT' || tag === 'TEXTAREA') && !el.closest('.CodeMirror')) return el;
    return null;
}

// Cut/copy/paste that works in every text field, not just the code editor.
// Needed because the Edit-menu accelerators swallow Cmd+X/C/V before the DOM
// sees them, and execCommand('paste') is a no-op in Electron renderers.
async function editClipboardAction(kind) {
    const field = focusedTextField();

    if (kind === 'paste') {
        const text = await window.electronAPI.clipboard.readText();
        if (!text) return;
        if (field) {
            const start = field.selectionStart ?? field.value.length;
            const end = field.selectionEnd ?? field.value.length;
            field.setRangeText(text, start, end, 'end');
            field.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (activeEditor()) {
            activeEditor().replaceSelection(text);
            activeEditor().focus();
        }
        return;
    }

    // cut / copy
    let selected = '';
    // Text selected on the page (a chat answer, the console) when no field or
    // the code editor has the focus.
    const pageSelection = window.getSelection();
    const pageText = pageSelection && !pageSelection.isCollapsed ? pageSelection.toString() : '';
    const editorFocused = !!document.activeElement?.closest?.('.CodeMirror');
    if (field) {
        selected = field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
        if (kind === 'cut' && selected) {
            field.setRangeText('', field.selectionStart, field.selectionEnd, 'start');
            field.dispatchEvent(new Event('input', { bubbles: true }));
        }
    } else if (pageText && !editorFocused) {
        selected = pageText;
    } else if (activeEditor()) {
        const ed = activeEditor();
        selected = ed.getSelection();
        if (kind === 'cut' && selected) ed.replaceSelection('');
    }
    if (selected) await window.electronAPI.clipboard.writeText(selected);
}

/** Menu actions the chat window answers itself. Returns true when it was handled. */
function shellMenuAction(action, payload) {
    const shell = window.impulse.shell;
    if (!shell) return false;
    switch (action) {
        case 'file-new':
            shell.newChat();
            return true;
        case 'file-open-folder':
            shell.openFolder();
            return true;
        case 'file-open-recent':
            if (typeof payload === 'string') shell.openFolder(payload);
            return true;
        case 'file-close':
            shell.closeBench();
            return true;
        case 'file-examples':
            shell.openExamples();
            return true;
        case 'view-ai':
            shell.focusComposer();
            return true;
        case 'view-code':
            shell.openBench('code');
            return true;
        case 'view-files':
            shell.openBench('files');
            return true;
        case 'tools-manage-libs':
            shell.openLibraries();
            return true;
        case 'view-simulator':
            shell.toggleBench('sim');
            return true;
        case 'tools-serial-monitor':
            shell.openBench('serial');
            return true;
        case 'tools-serial-plotter':
            shell.openPlot();
            return true;
        case 'sketch-verify':
            shell.boardAction('verify');
            return true;
        case 'sketch-upload':
            shell.boardAction('upload');
            return true;
        case 'tools-board':
        case 'tools-port':
            openBoardPortModal();
            return true;
        default:
            return false;
    }
}

/** Menu actions: the chat window's own first, then the editor's and the simulator's. */
async function handleMenuAction(action, payload) {
    if (shellMenuAction(action, payload)) return;
    const sim = window.simManager;
    const editor = activeEditor();
    switch (action) {
        case 'file-save':
            saveFile();
            break;
        case 'file-preferences':
            showPreferences();
            break;
        case 'file-quit':
            window.electronAPI.app.quit();
            break;
        case 'edit-undo':
            if (sim?.handleEditAction('undo')) break;
            if (focusedTextField()) document.execCommand('undo');
            else editor?.undo();
            break;
        case 'edit-redo':
            if (sim?.handleEditAction('redo')) break;
            if (focusedTextField()) document.execCommand('redo');
            else editor?.redo();
            break;
        case 'edit-cut':
        case 'edit-copy':
        case 'edit-paste': {
            const kind = action.slice('edit-'.length);
            if (!sim?.handleEditAction(kind)) editClipboardAction(kind);
            break;
        }
        case 'edit-select-all': {
            if (sim?.handleEditAction('select-all')) break;
            const field = focusedTextField();
            if (field) field.select();
            else if (editor) editor.execCommand('selectAll');
            else document.execCommand('selectAll');
            break;
        }
        case 'edit-goto-line':
            editorCommand('jumpToLine');
            break;
        case 'edit-comment':
            toggleComment();
            break;
        case 'edit-increase-indent':
            editor?.indentSelection('add');
            break;
        case 'edit-decrease-indent':
            editor?.indentSelection('subtract');
            break;
        case 'edit-format':
        case 'tools-format':
            autoFormat();
            break;
        case 'edit-find':
            editorCommand('find');
            break;
        case 'edit-find-next':
            editorCommand('findNext');
            break;
        case 'edit-find-prev':
            editorCommand('findPrev');
            break;
        case 'edit-replace':
            editorCommand('replace');
            break;
        case 'edit-font-increase':
            setEditorFontSize(editorFontSize + 1);
            break;
        case 'edit-font-decrease':
            setEditorFontSize(editorFontSize - 1);
            break;
        case 'view-toggle-theme':
            toggleTheme();
            break;
        case 'sketch-show-folder':
            showSketchFolder();
            break;
        case 'tools-reload-boards':
            loadBoards();
            loadPorts();
            break;
        case 'tools-board-options':
            openBoardOptions();
            break;
        case 'tools-setup':
            if (await ensureToolchain({ force: true })) await Promise.all([loadBoards(), loadPorts()]);
            break;
        case 'help-getting-started':
            openHelpUrl('https://docs.arduino.cc/learn/getting-started');
            break;
        case 'help-environment':
            openHelpUrl('https://docs.arduino.cc/learn/development/welcome-to-arduino');
            break;
        case 'help-troubleshooting':
            openHelpUrl('https://support.arduino.cc/hc/en-us');
            break;
        case 'help-reference':
            openHelpUrl('https://www.arduino.cc/reference/en/');
            break;
        case 'help-find-reference':
            openFindInReference();
            break;
        case 'help-faq':
            openHelpUrl('https://support.arduino.cc/hc/en-us/categories/360000522940-FAQ');
            break;
        case 'help-visit-arduino':
            openHelpUrl('https://www.arduino.cc');
            break;
        case 'help-about':
            showAbout();
            break;
        case 'help-report-problem':
            reportProblem();
            break;
        default:
            break;
    }
}

function editorCommand(name) {
    const ed = activeEditor();
    if (!ed) return;
    ed.focus();
    ed.execCommand(name);
}

// Auto-save current file every 30 seconds
function setupAutoSave() {
    setInterval(() => {
        if (!state.currentFile || !state.editor) return;
        const file = state.activeTabIndex >= 0 && state.openFiles[state.activeTabIndex] ? state.openFiles[state.activeTabIndex] : null;
        if (!file) return;
        // Only autosave tabs the user actually edited — never write a freshly
        // loaded/blank editor over the file on disk.
        if (!file.dirty) return;
        const code = state.editor.getValue();
        if (file.content === code) { file.dirty = false; return; }
        saveFile();
    }, 30000);
}

/** Save the open file. `quiet`: the caller tells the user itself. */
async function saveFile({ quiet = false } = {}) {
    // The editor holds the active tab, so it is saved to the active tab's file
    // (never to the sketch's .ino while a .h or .cpp tab is open).
    const target = state.currentFile;
    if (!state.editor || !target) return false;
    const code = state.editor.getValue();
    const result = await window.electronAPI.file.save(target, code).catch((e) => ({ success: false, error: e.message }));
    if (!result?.success) {
        logLine(`Save failed: ${result?.error || 'unknown error'}`);
        if (!quiet) window.notifications?.error?.(`Could not save ${baseName(target)}: ${result?.error || 'unknown error'}`);
        return false;
    }
    const file = state.openFiles[state.activeTabIndex];
    if (file) {
        file.content = code;
        file.dirty = false;
    }
    return true;
}

async function showPreferences() {
    const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    const result = await preferencesDialog({
        theme: current,
        fontSize: editorFontSize,
        tabSize: state.editor?.getOption('indentUnit') || 2
    });
    if (!result) return;
    if (result.theme !== current) toggleTheme();
    setEditorFontSize(result.fontSize);
    setTabSize(result.tabSize);
    try { localStorage.setItem('impulse-editor-prefs', JSON.stringify({ fontSize: result.fontSize, tabSize: result.tabSize })); } catch { /* storage unavailable */ }
}

function setTabSize(size) {
    for (const ed of [state.editor, linkedEditor]) {
        ed?.setOption('indentUnit', size);
        ed?.setOption('tabSize', size);
    }
}

function toggleComment() {
    const ed = activeEditor();
    if (!ed) return;
    const range = { from: ed.getCursor('from'), to: ed.getCursor('to') };
    const lineFrom = range.from.line;
    const lineTo = range.to.line;
    const lineText = ed.getLine(lineFrom);
    const isComment = /^\s*\/\//.test(lineText);
    ed.operation(() => {
        for (let i = lineFrom; i <= lineTo; i++) {
            const text = ed.getLine(i);
            if (isComment) {
                const newText = text.replace(/^\s*\/\/\s?/, '');
                ed.replaceRange(newText, { line: i, ch: 0 }, { line: i, ch: text.length });
            } else {
                ed.replaceRange('// ' + text, { line: i, ch: 0 }, { line: i, ch: 0 });
            }
        }
    });
}

// Re-indent every line from the C/C++ mode's own rules (CodeMirror 5 has no
// full formatter). Idempotent: pressing it twice changes nothing.
function autoFormat() {
    const ed = activeEditor();
    if (!ed) return;
    const cursor = ed.getCursor();
    ed.operation(() => {
        for (let i = 0; i < ed.lineCount(); i++) ed.indentLine(i, 'smart');
    });
    ed.setCursor(cursor);
}

let editorFontSize = 13;
function setEditorFontSize(px) {
    editorFontSize = Math.max(10, Math.min(24, Math.round(px) || 13));
    for (const ed of [state.editor, linkedEditor]) {
        ed?.getWrapperElement().style.setProperty('font-size', `${editorFontSize}px`);
        ed?.refresh();
    }
    try {
        const prefs = JSON.parse(localStorage.getItem('impulse-editor-prefs') || '{}');
        localStorage.setItem('impulse-editor-prefs', JSON.stringify({ ...prefs, fontSize: editorFontSize }));
    } catch { /* storage unavailable */ }
}

function restoreEditorPrefs() {
    try {
        const prefs = JSON.parse(localStorage.getItem('impulse-editor-prefs') || '{}');
        if (prefs.fontSize) setEditorFontSize(prefs.fontSize);
        if (prefs.tabSize) setTabSize(prefs.tabSize);
    } catch { /* storage unavailable */ }
}

/** Save every edited tab (the active one from the editor): builds and the simulator compile from disk. */
async function saveAllFiles() {
    if (state.editor && state.currentFile && !await saveFile({ quiet: true })) return false;
    for (const [i, file] of state.openFiles.entries()) {
        if (i === state.activeTabIndex || !file.dirty) continue;
        const result = await window.electronAPI.file.save(file.path, file.content).catch(e => ({ success: false, error: e.message }));
        if (!result?.success) {
            logLine(`Save failed for ${file.name || file.path}: ${result?.error || 'unknown error'}`);
            return false;
        }
        file.dirty = false;
    }
    return true;
}

window.saveActiveFile = () => saveAllFiles();

function showSketchFolder() {
    const target = state.currentSketch || state.folderRoot;
    if (target) window.electronAPI.shell.showItemInFolder(target).catch((e) => logLine(`Could not show the folder: ${e.message}`));
    else window.notifications?.info?.('Open a project first, then its folder can be shown.');
}

/** The saved theme is applied by shell-boot.js before the first paint. */
function toggleTheme() {
    const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('arduino-ide-theme', theme);
}

async function showAbout() {
    const version = await window.electronAPI.app?.getVersion?.().catch(() => null);
    await aboutDialog({ version, readDoc: (name) => window.electronAPI.app.readDoc(name) });
}

function openHelpUrl(url) {
    window.electronAPI.openExternal(url).catch((e) => logLine(`Could not open ${url}: ${e.message}`));
}

function openFindInReference() {
    let term = '';
    if (state.editor) {
        const sel = state.editor.getSelection();
        if (sel && sel.length) term = sel;
        else {
            const cursor = state.editor.getCursor();
            const token = state.editor.getTokenAt ? state.editor.getTokenAt(cursor) : null;
            if (token && token.string) term = token.string;
        }
    }
    const base = 'https://www.arduino.cc/reference/en/';
    const url = term ? `${base}?q=${encodeURIComponent(term)}` : base;
    openHelpUrl(url);
}

/** The chat window shows the update notice. */
function setupUpdater() {
    window.electronAPI?.updater?.onStatus((status, data) => {
        window.dispatchEvent(new CustomEvent('impulse:update-status', { detail: { status, data: data || null } }));
    });
}

/** The board the sketch is compiled for. */
function setBoard(fqbn) {
    state.selectedBoard = fqbn;
    window.electronAPI.ui.updateBoard(fqbn);
    announceBoard();
    showBoardAndPort();
    saveSession();
}

function setPort(port) {
    state.selectedPort = port;
    window.electronAPI.ui.updatePort(port);
    syncBoardFqbn();
    showBoardAndPort();
    saveSession();
}

// ============================================
// Editor
// ============================================
const EDITOR_OPTIONS = {
    mode: 'text/x-arduino',
    lineNumbers: true,
    indentUnit: 2,
    tabSize: 2,
    indentWithTabs: false,
    autoCloseBrackets: true,
    matchBrackets: true,
    lineWrapping: true,
    styleActiveLine: true,
    extraKeys: { 'Ctrl-Space': 'autocomplete' },
    // The search and go-to-line bars' words, in the app's voice.
    phrases: {
        'Jump to line:': 'Go to line',
        '(Use line:column or scroll% syntax)': 'A line, or line:column',
        'Search:': 'Find',
        '(Use /re/ syntax for regexp search)': 'Text, or /pattern/ for a regular expression',
        'Replace:': 'Replace',
        'Replace all:': 'Replace all',
        'With:': 'With',
        'Replace?': 'Replace this one?',
    },
};

let arduinoHintRegistered = false;

function registerArduinoHint(CodeMirror) {
    if (arduinoHintRegistered) return;
    arduinoHintRegistered = true;
    CodeMirror.registerHelper("hint", "arduino", function (editor, options) {
        const keywords = [
            "setup", "loop", "if", "else", "while", "for", "switch", "case", "break", "continue", "return",
            "pinMode", "digitalWrite", "digitalRead", "analogRead", "analogWrite",
            "Serial", "begin", "println", "print", "available", "read", "write", "flush",
            "delay", "millis", "micros", "delayMicroseconds",
            "HIGH", "LOW", "INPUT", "OUTPUT", "INPUT_PULLUP",
            "int", "float", "char", "bool", "void", "String", "const", "static", "unsigned", "long", "byte",
            "true", "false", "null", "include", "define"
        ];

        const cur = editor.getCursor();
        const token = editor.getTokenAt(cur);
        const start = token.start;
        const end = cur.ch;
        const word = token.string.slice(0, end - start);

        if (!word.match(/^[a-zA-Z0-9_]+$/)) return { list: [], from: CodeMirror.Pos(cur.line, start), to: CodeMirror.Pos(cur.line, end) };

        const list = keywords.filter(k => k.toLowerCase().startsWith(word.toLowerCase()));

        const anyword = CodeMirror.hint.anyword(editor, options);
        if (anyword && anyword.list) {
            anyword.list.forEach(w => {
                if (!list.includes(w)) list.push(w);
            });
        }

        return {
            list: list,
            from: CodeMirror.Pos(cur.line, start),
            to: CodeMirror.Pos(cur.line, end)
        };
    });
}

// Generic trailing-edge debounce.
function debounce(fn, ms) {
    let timer = null;
    return (...args) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { timer = null; fn(...args); }, ms);
    };
}

/** Whether two paths name the same file (Windows paths differ in case and slashes). */
function samePath(a, b) {
    const norm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
    return !!a && !!b && norm(a) === norm(b);
}

// Debounced editor->main sync. Editor 'change' fires on every keystroke; pushing
// IPC each time caused typing lag, so coalesce them.
// Main treats uiState.editorCode as the source of truth for tool reads, so the
// debounce window is the staleness floor the agent can ever see.
const scheduleEditorSync = debounce(() => {
    if (!state.editor) return;
    window.electronAPI.ui.updateEditorCode(state.editor.getValue(), state.currentFile);
}, 100);

// Mark the active tab dirty on a real user edit. Programmatic setValue (tab
// switch, AI edits, session restore) uses origin 'setValue' and must NOT mark
// dirty — otherwise a freshly-loaded/blank editor could be autosaved over the
// real file on disk (the "open file wiped clean" bug).
function markActiveTabDirty() {
    if (state.activeTabIndex >= 0 && state.openFiles[state.activeTabIndex]) {
        state.openFiles[state.activeTabIndex].dirty = true;
    }
}

function initializeCodeMirror() {
    const CodeMirror = getCodeMirror();
    registerArduinoHint(CodeMirror);

    // The document of the open file. It has no place on the page: the code
    // panel shows it through an editor linked to it (impulse.editor.createLinked).
    state.editor = CodeMirror(document.createElement('div'), { ...EDITOR_OPTIONS, hintOptions: { hint: CodeMirror.hint.arduino } });
    state.editor.on('change', (cm, change) => {
        // Only user edits (not programmatic setValue) mark the tab dirty.
        if (change?.origin && change.origin !== 'setValue') markActiveTabDirty();
        scheduleEditorSync();
    });
}

/** Nothing is open. */
function closeAllFiles() {
    state.openFiles = [];
    state.activeTabIndex = -1;
    state.currentFile = null;
    state.currentSketch = null;
    // The main process must not keep the last file's text.
    window.electronAPI.ui.updateEditorCode('', null);
    announceSketch();
}

// ============================================
// Serial port
// ============================================

/** Lines from the board or about its port: to the serial pane, and the numbers to the plotter. */
function publishSerialLines(lines) {
    if (!lines?.length) return;
    for (const line of lines) if ((line.kind || 'rx') === 'rx') feedPlotterData(line.text);
    window.dispatchEvent(new CustomEvent('impulse:serial-lines', { detail: lines }));
}

function appendSerialLine(text, kind) {
    publishSerialLines([{ at: new Date().toISOString(), text: String(text), kind }]);
}

function setSerialConnected(connected) {
    state.serialConnected = connected;
    window.dispatchEvent(new CustomEvent('impulse:serial-state'));
    appendSerialLine(connected ? 'Connected to the serial port' : 'Disconnected from the serial port', 'info');
}

function setupSerialListeners() {
    const { serial } = window.electronAPI;
    // Whole lines, batched by the main process.
    serial.onLines(publishSerialLines);
    serial.onCleared(() => window.dispatchEvent(new CustomEvent('impulse:serial-cleared')));
    serial.onError((error) => appendSerialLine(`Error: ${error}`, 'error'));
    serial.onConnected(() => setSerialConnected(true));
    serial.onDisconnected(() => setSerialConnected(false));
}

/** Files and settings the agent changed (main process) reach the editor and the serial pane. */
function setupUIStateSync() {
    window.electronAPI.ui.onSetEditorCode((code, filePath) => {
        if (!state.editor) return;
        // The agent wrote the file the editor showed at that moment.
        if (!filePath || !state.currentFile || samePath(filePath, state.currentFile)) {
            state.editor.setValue(code);
            return;
        }
        // The user changed tabs since: the code belongs to the other file, not this tab.
        const tab = state.openFiles.find(f => samePath(f.path, filePath));
        if (tab) { tab.content = code; tab.dirty = false; }
        window.electronAPI.file.save(filePath, code);
    });

    window.electronAPI.project?.onFileChanged(({ path: filePath, content, removed }) => {
        const index = state.openFiles.findIndex(f => samePath(f.path, filePath));
        if (index < 0) return;
        if (removed) {
            closeTab(index);
            return;
        }
        state.openFiles[index].content = content;
        state.openFiles[index].dirty = false;
        // It is the tab in front after all (the user switched to it meanwhile).
        if (index === state.activeTabIndex && state.editor) state.editor.setValue(content);
    });

    window.electronAPI.ui.onSetBaudRate((baud) => {
        state.baudRate = Number(baud) || state.baudRate;
        window.dispatchEvent(new CustomEvent('impulse:serial-state'));
    });
}

async function loadBoards() {
    const result = await window.electronAPI.arduino.listBoards().catch((e) => ({ success: false, error: e.message }));
    if (!result?.success || !result.data) {
        logLine(`Could not load the boards: ${result?.error || 'unknown error'}`);
        return;
    }
    state.boards = result.data;
    showBoardAndPort();
}

async function loadPorts() {
    const result = await window.electronAPI.arduino.listPorts().catch((e) => ({ success: false, error: e.message }));
    if (!result?.success || !result.data) {
        logLine(`Could not load the ports: ${result?.error || 'unknown error'}`);
        return;
    }
    state.ports = result.data;
    showBoardAndPort();
}

// Live port detection: poll for plugged/unplugged devices so a USB cable
// inserted after launch is picked up without restarting the IDE.
let _lastPortsSignature = null;

async function refreshPortsQuiet() {
    // Don't disrupt an active serial session.
    if (state.serialConnected) return;
    const result = await window.electronAPI.arduino.listPorts().catch(() => null);
    if (!result?.success || !Array.isArray(result.data)) return;

    const ports = result.data;
    const sig = ports.map(p => p.port).sort().join('|');
    if (sig === _lastPortsSignature) return; // no change
    // The first successful poll is the baseline: sync the list without
    // announcing ports that were already plugged in at launch.
    const isBaseline = _lastPortsSignature === null;
    const added = isBaseline ? [] : ports.filter(p => !state.ports.some(o => o.port === p.port));
    _lastPortsSignature = sig;
    state.ports = ports;
    // The selected port was unplugged.
    if (state.selectedPort && !ports.some(p => p.port === state.selectedPort)) state.selectedPort = null;
    showBoardAndPort();

    const pick = pickDetectedBoard({
        ports, added, isBaseline,
        selectedBoard: state.selectedBoard, selectedPort: state.selectedPort,
        installed: (fqbn) => state.boards.some(b => b.fqbn === fqbn),
    });
    if (pick) applyDetectedBoard(pick);
}

/** Select a connected board (and its port) as if it had been picked from the menus. */
function applyDetectedBoard(pick) {
    if (pick.fqbn && !pick.keepBoard) setBoard(pick.fqbn);
    setPort(pick.port);
    if (!pick.fqbn) {
        window.notifications?.info?.(`Board connected on ${pick.port}. Choose which board it is in the board menu.`);
        return;
    }
    const sim = boardForFqbn(pick.fqbn) ? ' The simulator follows it.' : '';
    window.notifications?.info?.(pick.keepBoard
        ? `${pick.name} found on ${pick.port}: port selected.`
        : `${pick.name} ${pick.reason === 'plugged-in' ? 'plugged in' : 'connected'} on ${pick.port}: selected for upload.${sim}`);
}

function startPortAutoRefresh() {
    setInterval(refreshPortsQuiet, 3000);
}

function escapeHtml(s) {
    if (s == null) return '';
    const div = document.createElement('div');
    div.textContent = s;
    return div.innerHTML;
}

const CHIP_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg>';

/** Make a folder the open project. False when it cannot be read. */
async function loadFolder(folderPath) {
    const res = await window.electronAPI.folder.list(folderPath);
    if (!res?.success) {
        logLine(res?.error || `Could not open ${folderPath}`);
        return false;
    }
    state.folderRoot = folderPath;
    saveSession();
    return true;
}

/** Show the open file at `index`: its text goes into the editor. */
function showTab(index) {
    const file = state.openFiles[index];
    state.activeTabIndex = index;
    state.currentFile = file.path;
    const sketchOpen = state.currentSketch && state.openFiles.some(f => f.path === state.currentSketch);
    if (isSketchSource(file.path)) state.currentSketch = file.path;
    else if (!sketchOpen) state.currentSketch = state.openFiles.find(f => isSketchSource(f.path))?.path || null;
    if (/\.ino$/i.test(file.path)) window.electronAPI.ui.updateSketchPath(file.path);
    announceSketch();
    syncPlatformio(file.path);
    state.editor.setValue(file.content);
    window.electronAPI.ui.updateEditorCode(file.content, file.path);
    saveSession();
}

/** Open a file, or bring its tab forward (its unsaved edits win over `content`). */
function addOrFocusFile(filePath, content) {
    let index = state.openFiles.findIndex(f => f.path === filePath);
    if (index < 0) index = state.openFiles.push({ path: filePath, content, name: baseName(filePath) }) - 1;
    switchToTab(index);
}

function switchToTab(index) {
    if (index < 0 || index >= state.openFiles.length) return;
    const leaving = state.openFiles[state.activeTabIndex];
    if (leaving) {
        leaving.content = state.editor.getValue();
        // A tab that is not in front is always on disk: that is where the agent
        // and the compiler read it from.
        if (leaving.dirty && state.activeTabIndex !== index) {
            window.electronAPI.file.save(leaving.path, leaving.content)
                .then((res) => { if (res?.success) leaving.dirty = false; })
                .catch(() => {});
        }
    }
    showTab(index);
}

function closeTab(index) {
    if (index < 0 || index >= state.openFiles.length) return;
    const active = state.openFiles[state.activeTabIndex];
    if (active) active.content = state.editor.getValue();
    state.openFiles.splice(index, 1);
    if (!state.openFiles.length) {
        closeAllFiles();
        saveSession();
        return;
    }
    const next = state.activeTabIndex > index ? state.activeTabIndex - 1 : Math.min(state.activeTabIndex, state.openFiles.length - 1);
    showTab(next);
}

async function openProjectFile(filePath) {
    if (!CODE_FILE.test(filePath) && !/\.(txt|json)$/i.test(filePath)) return;
    const res = await window.electronAPI.file.read(filePath).catch((e) => ({ success: false, error: e.message }));
    if (!res?.success) {
        logLine(`Could not open ${filePath}: ${res?.error || 'unknown error'}`);
        return;
    }
    addOrFocusFile(filePath, res.content);
}

/** Verify or upload the open sketch. The chat window shows how it goes and the result. */
async function buildSketch(kind) {
    if (!state.currentSketch) return { ok: false, error: 'Open a sketch first.' };
    const pio = inPioProject(state.currentSketch);
    if (!state.selectedBoard && !pio) return { ok: false, error: 'Choose a board first.', needsBoard: true };
    const upload = kind === 'upload';
    const port = upload ? state.selectedPort : null;
    if (upload && !port) return { ok: false, error: 'Plug in the board and choose its port first.', needsBoard: true };
    if (!await saveAllFiles()) return { ok: false, error: `The sketch could not be saved, so the ${upload ? 'upload' : 'build'} would use old code.` };

    try {
        const fqbn = pio ? PIO_FQBN : await fqbnFor(state.selectedBoard);
        // For an upload the main process closes the port and reopens it afterwards
        // (serialMonitor.holdForUpload / resumeAfterUpload), like Arduino IDE.
        const result = upload
            ? await window.electronAPI.arduino.upload(state.currentSketch, fqbn, port)
            : await window.electronAPI.arduino.compile(state.currentSketch, fqbn);
        // Another build is running: its result arrives on its own.
        if (result.code === 'BUSY') return { ok: false, busy: true, code: 'BUSY', error: result.error, port };
        // Share the build with the agent (main process) so it can refer to it.
        if (!upload) {
            window.electronAPI.ui.updateCompileResult(result.success
                ? { success: true, message: result.data?.message || 'Compilation successful', output: result.data?.output || '' }
                : { success: false, message: result.error, errors: result.errors || (result.error ? [result.error] : []), output: result.output || result.error || '' });
        }
        if (result.success) {
            return { ok: true, port, size: result.data?.programSize ?? null, percent: result.data?.usagePercent ?? null, summary: result.data?.summary || [] };
        }
        const error = (!upload && result.output) || result.error || (upload ? 'Upload failed' : 'Compilation failed');
        return { ok: false, error, port, code: result.code || null, title: result.title || null, hint: result.hint || '' };
    } catch (error) {
        return { ok: false, error: error.message, port };
    }
}

async function connectSerial() {
    const port = state.selectedPort;
    if (!port) {
        appendSerialLine('Choose a port first, in the board menu.', 'info');
        return;
    }
    appendSerialLine(`Connecting to ${port} @ ${state.baudRate}…`, 'info');
    const result = await window.electronAPI.serial.connect(port, state.baudRate).catch((e) => ({ success: false, error: e.message }));
    if (!result?.success) appendSerialLine(`Could not connect: ${result?.error || 'unknown error'}`, 'error');
}

async function disconnectSerial() {
    await window.electronAPI.serial.disconnect().catch((e) => logLine(`Disconnect error: ${e.message}`));
}

async function setBaudRate(baud) {
    state.baudRate = baud;
    window.electronAPI.ui.updateBaudRate(baud);
    if (!state.serialConnected || !state.selectedPort) return;
    await window.electronAPI.serial.disconnect();
    // The port needs a moment before it can be opened again.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await window.electronAPI.serial.connect(state.selectedPort, baud);
}

// ============================================
// Serial Plotter Engine
// ============================================
const PLOTTER_COLORS = [
    '#00D4AA', // Teal (primary accent)
    '#FF5252', // Red
    '#FFB300', // Amber
    '#00B8D4', // Cyan
    '#B388FF', // Purple
    '#00E676', // Green
    '#FF6E40', // Deep Orange
    '#40C4FF'  // Light Blue
];

function feedPlotterData(rawData) {
    if (state.plotter.paused) return;

    // Parse numeric values from the serial line
    // Supports: single number, comma-separated, tab-separated, space-separated
    const line = String(rawData).trim();
    if (!line) return;

    // Split by common delimiters
    const parts = line.split(/[,\t ]+/);
    const values = [];

    for (const part of parts) {
        const num = parseFloat(part);
        if (!isNaN(num) && isFinite(num)) {
            values.push(num);
        }
    }

    if (values.length === 0) return;

    // Update channel count
    state.plotter.channelCount = Math.max(state.plotter.channelCount, values.length);

    // Add data point
    state.plotter.data.push({
        timestamp: Date.now(),
        values: values
    });

    // Trim old data
    while (state.plotter.data.length > state.plotter.maxPoints) {
        state.plotter.data.shift();
    }

    // Update UI counters
    const channelEl = document.getElementById('plotterChannelCount');
    const pointEl = document.getElementById('plotterPointCount');
    if (channelEl) channelEl.textContent = state.plotter.channelCount;
    if (pointEl) pointEl.textContent = state.plotter.data.length;
}

function setupSerialPlotter() {
    const pauseBtn = document.getElementById('plotterPauseBtn');
    const clearBtn = document.getElementById('plotterClearBtn');

    if (pauseBtn) {
        pauseBtn.addEventListener('click', () => {
            state.plotter.paused = !state.plotter.paused;
            pauseBtn.classList.toggle('active', state.plotter.paused);
            pauseBtn.innerHTML = state.plotter.paused ? PLOTTER_ICON.play : PLOTTER_ICON.pause;
            pauseBtn.title = state.plotter.paused ? 'Resume' : 'Pause';
            pauseBtn.setAttribute('aria-label', pauseBtn.title);
        });
    }

    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            state.plotter.data = [];
            state.plotter.channelCount = 0;
            const channelEl = document.getElementById('plotterChannelCount');
            const pointEl = document.getElementById('plotterPointCount');
            if (channelEl) channelEl.textContent = '0';
            if (pointEl) pointEl.textContent = '0';
        });
    }
}

function startPlotterRendering() {
    if (state.plotter.running) return;
    state.plotter.running = true;
    renderPlotterFrame();
}

function stopPlotterRendering() {
    state.plotter.running = false;
    if (state.plotter.animFrameId) {
        cancelAnimationFrame(state.plotter.animFrameId);
        state.plotter.animFrameId = null;
    }
}

/** The plotter's icons (the pause button swaps between them). */
const PLOTTER_ICON = {
    pause: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
};

/** The plotter's colours and fonts, read from the design tokens (so both themes match the app). */
let plotterThemeCache = null;
function plotterTheme() {
    const key = document.documentElement.getAttribute('data-theme') || 'dark';
    if (plotterThemeCache?.key === key) return plotterThemeCache;
    const probe = document.createElement('span');
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const resolve = (token) => { probe.style.color = `var(${token})`; return getComputedStyle(probe).color; };
    const css = getComputedStyle(document.documentElement);
    plotterThemeCache = {
        key,
        canvas: resolve('--ds-canvas'),
        grid: resolve('--ds-line'),
        muted: resolve('--ds-text-4'),
        text: resolve('--ds-text-2'),
        mono: css.getPropertyValue('--font-mono').trim() || 'monospace',
        ui: css.getPropertyValue('--font-ui').trim() || 'system-ui, sans-serif',
    };
    probe.remove();
    return plotterThemeCache;
}

function renderPlotterFrame() {
    if (!state.plotter.running) return;

    const canvas = document.getElementById('plotterCanvas');
    if (!canvas) {
        state.plotter.running = false;
        return;
    }

    const ctx = canvas.getContext('2d');
    const rect = canvas.parentElement.getBoundingClientRect();

    // Scale canvas to actual pixel size (HiDPI support)
    const dpr = window.devicePixelRatio || 1;
    const w = rect.width;
    const h = rect.height - 28; // subtract toolbar height

    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        ctx.scale(dpr, dpr);
    }

    const theme = plotterTheme();

    // Clear canvas
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = theme.canvas;
    ctx.fillRect(0, 0, w, h);

    const data = state.plotter.data;
    const channels = state.plotter.channelCount;
    const empty = data.length < 2 || channels === 0;
    const emptyEl = document.getElementById('plotterEmpty');
    if (emptyEl) emptyEl.hidden = !empty;

    if (empty) {
        state.plotter.animFrameId = requestAnimationFrame(renderPlotterFrame);
        return;
    }

    // Calculate Y range
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const point of data) {
        for (const v of point.values) {
            if (v < yMin) yMin = v;
            if (v > yMax) yMax = v;
        }
    }

    // Add padding to Y range
    const yRange = yMax - yMin || 1;
    yMin -= yRange * 0.1;
    yMax += yRange * 0.1;

    // Layout
    const pad = { left: 50, right: 16, top: 10, bottom: 20 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    // Grid lines
    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = 1;

    const ySteps = 5;
    for (let i = 0; i <= ySteps; i++) {
        const y = pad.top + (plotH * i) / ySteps;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(w - pad.right, y);
        ctx.stroke();

        // Y axis labels
        const val = yMax - ((yMax - yMin) * i) / ySteps;
        ctx.fillStyle = theme.muted;
        ctx.font = `10px ${theme.mono}`;
        ctx.textAlign = 'right';
        ctx.fillText(val.toFixed(val >= 100 || val <= -100 ? 0 : 1), pad.left - 6, y + 3);
    }

    // X axis labels (timestamps)
    const xSteps = Math.min(5, data.length - 1);
    for (let i = 0; i <= xSteps; i++) {
        const x = pad.left + (plotW * i) / xSteps;
        ctx.beginPath();
        ctx.moveTo(x, pad.top);
        ctx.lineTo(x, h - pad.bottom);
        ctx.stroke();
    }

    // Draw data lines for each channel
    for (let ch = 0; ch < channels; ch++) {
        ctx.strokeStyle = PLOTTER_COLORS[ch % PLOTTER_COLORS.length];
        ctx.lineWidth = 1.5;
        ctx.beginPath();

        let firstPoint = true;
        for (let i = 0; i < data.length; i++) {
            const val = data[i].values[ch];
            if (val === undefined) continue;

            const x = pad.left + (plotW * i) / (data.length - 1);
            const y = pad.top + plotH - ((val - yMin) / (yMax - yMin)) * plotH;

            if (firstPoint) {
                ctx.moveTo(x, y);
                firstPoint = false;
            } else {
                ctx.lineTo(x, y);
            }
        }
        ctx.stroke();
    }

    // Draw channel legend
    if (channels > 0) {
        const legendX = pad.left + 8;
        let legendY = pad.top + 14;
        ctx.font = `11px ${theme.ui}`;
        for (let ch = 0; ch < channels; ch++) {
            const color = PLOTTER_COLORS[ch % PLOTTER_COLORS.length];
            ctx.fillStyle = color;
            ctx.fillRect(legendX, legendY - 8, 10, 10);
            ctx.fillStyle = theme.text;
            const lastVal = data[data.length - 1]?.values[ch];
            const label = `Ch${ch + 1}: ${lastVal !== undefined ? lastVal.toFixed(2) : '--'}`;
            ctx.textAlign = 'left';
            ctx.fillText(label, legendX + 14, legendY);
            legendY += 14;
        }
    }

    state.plotter.animFrameId = requestAnimationFrame(renderPlotterFrame);
}

const AI_PREFS_KEY = 'arduino-ide-ai-prefs';
const SESSION_KEY = 'arduino-ide-session';

function saveSession() {
    try {
        localStorage.setItem(SESSION_KEY, JSON.stringify({ folderPath: state.folderRoot, boardFQBN: state.selectedBoard, port: state.selectedPort }));
    } catch (e) {
        console.warn('Could not save session', e);
    }
}

async function restoreSession() {
    try {
        const session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
        if (!session) return;
        if (state.boards.some(b => b.fqbn === session.boardFQBN)) setBoard(session.boardFQBN);
        if (state.ports.some(p => p.port === session.port)) setPort(session.port);

        // Sessions saved before folder approvals were persisted need a one-time
        // approval (no-op on every later launch).
        const legacyFolders = [
            session.folderPath,
            ...(Array.isArray(session.openFiles) ? session.openFiles.map(f => f?.path?.replace(/[/\\][^/\\]*$/, '')) : [])
        ].filter(p => typeof p === 'string' && p);
        if (legacyFolders.length) await window.electronAPI.workspace?.migrateLegacySession(legacyFolders);

        // The window opens on a new chat, so no folder or file is reopened:
        // the next build gets its own project instead of writing into the last one.
    } catch (e) {
        console.warn('Could not restore session', e);
    }
}

function saveAIPreferences() {
    try {
        localStorage.setItem(AI_PREFS_KEY, JSON.stringify({ mode: state.aiMode }));
    } catch (e) {
        console.warn('Could not save AI preferences', e);
    }
}

function restoreAIPreferences() {
    try {
        const raw = localStorage.getItem(AI_PREFS_KEY);
        state.aiMode = raw && JSON.parse(raw).mode === 'learn' ? 'learn' : 'build';
    } catch (e) {
        console.warn('Could not restore AI preferences', e);
    }
}

/**
 * Before sending: make sure Impulse AI can answer. There is one AI to the
 * person; the server picks the model behind it for each turn, so here only
 * the account matters.
 * @returns {Promise<{ ok: boolean, provider?: string, needsSignIn?: boolean, error?: string }>}
 */
async function readyAIModel() {
    const res = await window.electronAPI.ai.ready().catch((e) => ({ success: false, error: e?.message }));
    state.aiDemo = !!(res?.success && res.demo);
    state.aiProviderConfigured = !!res?.success;
    if (res?.success) return { ok: true, provider: res.demo ? 'openai' : 'impulse' };
    const status = await window.electronAPI.cloud.status().catch(() => null);
    // No cloud: the sign-in dialog offers your own API key instead.
    if (!status?.configured || !status.signedIn || res?.needsSignIn) return { ok: false, needsSignIn: true };
    return { ok: false, error: res?.error || 'Impulse AI isn\'t available right now.' };
}

/** Signing in makes Impulse AI ready; signing out takes it away. */
function followAccount(status) {
    if (state.aiDemo) return;
    if (status?.signedIn) readyAIModel();
    else state.aiProviderConfigured = false;
}

// ============================================
// Code Snapshot & Revert System
// ============================================
const SNAPSHOTS_KEY = 'impulse-code-snapshots';
const MAX_SNAPSHOTS = 50;

function takeCodeSnapshot(prompt) {
    if (!state.editor) return null;
    const code = state.editor.getValue();
    const filePath = state.currentFile || state.currentSketch || null;

    const snapshot = {
        id: 'snap-' + Date.now(),
        timestamp: new Date().toISOString(),
        prompt,
        code,
        filePath
    };

    try {
        const existing = JSON.parse(localStorage.getItem(SNAPSHOTS_KEY) || '[]');
        existing.unshift(snapshot); // newest first
        if (existing.length > MAX_SNAPSHOTS) existing.splice(MAX_SNAPSHOTS);
        localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(existing));
    } catch (e) {
        console.warn('[Snapshots] Save failed:', e);
    }

    window.electronAPI.project?.checkpoint(snapshot.id);
    return snapshot.id;
}

/**
 * Put the code back as it was before a message. The main process kept every
 * file the agent wrote after it; a message from before the app was restarted
 * falls back to the one file kept in this window.
 */
function revertToSnapshot(id) {
    if (!id || !state.editor) return false;
    window.electronAPI.project.revert(id)
        .then((res) => {
            if (res?.success) logLine(`Put back: ${res.files.join(', ') || 'nothing the agent changed'}`);
            else revertLocalSnapshot(id);
        })
        .catch(() => revertLocalSnapshot(id));
    return true;
}

function revertLocalSnapshot(id) {
    try {
        const snap = JSON.parse(localStorage.getItem(SNAPSHOTS_KEY) || '[]').find(s => s.id === id);
        if (!snap) {
            window.notifications?.warning?.('That earlier version is no longer kept.');
            return;
        }
        // The code goes back into the file it came from: show that file first
        // (never write it into whichever tab happens to be open).
        const index = snap.filePath ? state.openFiles.findIndex(f => f.path === snap.filePath) : state.activeTabIndex;
        if (index >= 0) {
            if (index !== state.activeTabIndex) switchToTab(index);
            state.editor.setValue(snap.code);
            window.electronAPI.ui.updateEditorCode(snap.code, state.currentFile);
        }
        if (!snap.filePath) return;
        window.electronAPI.file.save(snap.filePath, snap.code)
            .then((res) => {
                const file = state.openFiles.find(f => f.path === snap.filePath);
                if (res?.success && file) { file.content = snap.code; file.dirty = false; }
            })
            .catch(e => console.warn('[Revert] File save failed:', e));
    } catch (e) {
        console.warn('[Revert] Failed:', e);
        window.notifications?.error?.('The earlier version could not be put back.');
    }
}

// Token threshold: trigger compaction at 70k input tokens (safely below most
// model context limits). Can be tweaked without touching other logic.
const AI_COMPACT_THRESHOLD = 70000;

const CODE_EDIT_TOOLS = new Set(['set_editor_code', 'edit_code', 'replace_in_code', 'use_finished_project']);
const COPIED_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

/** Put text on the clipboard; the button shows a tick for a moment. */
async function copyText(text, button) {
    await window.electronAPI.clipboard.writeText(text);
    if (!button) return;
    const before = button.innerHTML;
    button.innerHTML = button.classList.contains('code-copy-btn') ? 'Copied' : COPIED_ICON;
    button.classList.add('copied');
    window.setTimeout(() => {
        button.innerHTML = before;
        button.classList.remove('copied');
    }, 1400);
}

/** What the agent is told about the editor, the sketch, the board and the port. */
function buildAIContext() {
    const hasFileOpen = !!(state.currentFile || state.currentSketch);
    return {
        code: hasFileOpen && state.editor ? state.editor.getValue() : '',
        sketchPath: state.currentSketch || null,
        board: state.selectedBoard || '',
        port: state.selectedPort || '',
        hasFileOpen
    };
}

/** A line for the log (DevTools). What the user must know goes to a notification or the chat. */
function logLine(message) {
    console.info(`[impulse] ${message}`);
}

/** The board picker: boards on the left, ports on the right. */
function setupBoardPicker() {
    const modal = document.getElementById('boardPortModal');
    const ok = document.getElementById('boardPortModalOk');
    document.getElementById('boardPortModalClose').addEventListener('click', closeBoardPortModal);
    document.getElementById('boardPortModalCancel').addEventListener('click', closeBoardPortModal);
    document.getElementById('boardSearchInput').addEventListener('input', (e) => filterBoardList(e.target.value));
    document.getElementById('showAllPorts').addEventListener('change', (e) => renderPortList(e.target.checked));

    ok.addEventListener('click', async () => {
        const board = modal.querySelector('.board-port-list-item.selected[data-board]');
        const port = modal.querySelector('.board-port-list-item.selected[data-port]');
        if (board) {
            const fqbn = board.dataset.board;
            // A popular board whose core is missing: one download first, then it is an ordinary board.
            if (board.dataset.coreKey && !installedPlatforms().has(fqbn.split(':').slice(0, 2).join(':'))) {
                ok.disabled = true;
                const ready = await ensureCoreInstalled(board.dataset.coreKey, board.dataset.name, (text) => { ok.textContent = text; })
                    .finally(() => { ok.disabled = false; ok.textContent = 'OK'; });
                if (!ready) return;
                await loadBoards();
            }
            // Catalog boards that need an option (an STM32 variant, the Nano's bootloader) remember it.
            if (board.dataset.options) {
                try { saveChoices(baseFqbn(fqbn), JSON.parse(board.dataset.options)); } catch { /* no options */ }
            }
            setBoard(fqbn);
        }
        if (port) setPort(port.dataset.port);
        closeBoardPortModal();
    });
}

/** Count what an answer used; a long conversation is summarised so the next question stays quick. */
async function recordAIUsage(data) {
    const u = data?.usage;
    if (!u) return;
    state.aiTokensUsed += u.inputTokens ?? u.prompt_tokens ?? u.promptTokens ?? 0;
    if (state.aiTokensUsed < AI_COMPACT_THRESHOLD || state.aiCompacting) return;
    state.aiCompacting = true;
    try {
        const result = await window.electronAPI.ai.summarizeHistory();
        if (result?.success) state.aiTokensUsed = 0;
        else logLine(`Could not summarise the conversation: ${result?.error}`);
    } catch (e) {
        logLine(`Could not summarise the conversation: ${e.message}`);
    } finally {
        state.aiCompacting = false;
    }
}

/** AI answers are Markdown: headings, lists, tables, code blocks (markdown.js). */
function formatAIContent(content) {
    return renderMarkdown(content);
}

/**
 * A whole sketch in an answer goes into the open sketch, saved, so the user
 * never has to click Insert. Returns what was written, or null when the
 * answer has no single sketch-shaped block, nothing is open, or the sketch
 * already holds that code.
 */
async function applyAnswerCode(text) {
    const block = sketchBlockFrom(text);
    if (!block || !state.editor || !state.currentSketch) return null;
    // The code belongs in the sketch file, not whichever tab is in front.
    if (state.currentFile && state.currentFile !== state.currentSketch) {
        const i = state.openFiles.findIndex(f => f.path === state.currentSketch);
        if (i < 0) return null;
        if (i !== state.activeTabIndex) switchToTab(i);
    }
    if (state.editor.getValue().trim() === block.code.trim()) return null;
    state.editor.setValue(block.code);
    window.electronAPI.ui.updateEditorCode(block.code, state.currentFile);
    if (state.currentFile) await saveFile({ quiet: true });
    return { code: block.code, file: (state.currentFile || state.currentSketch).split(/[\\/]/).pop() };
}

/** Code blocks that were written into the sketch lose their Insert button. */
function markAppliedCodeBlocks(root, code) {
    if (!root || !code) return;
    const want = String(code).trim();
    for (const wrapper of root.querySelectorAll('.code-block-wrapper')) {
        if (wrapper.querySelector('code')?.textContent.trim() !== want) continue;
        const btn = wrapper.querySelector('.code-insert-btn');
        if (!btn) continue;
        const mark = document.createElement('span');
        mark.className = 'code-applied';
        mark.textContent = 'In the sketch';
        btn.replaceWith(mark);
    }
}

async function openBoardPortModal() {
    const modal = document.getElementById('boardPortModal');
    if (!modal) return;
    modal.classList.add('open');
    renderBoardList();
    renderPortList(false);
    if (!state.boardCatalog && !state.boardCatalogLoading) {
        state.boardCatalogLoading = true;
        try {
            const res = await window.electronAPI.arduino.boardCatalog?.();
            if (res?.success) state.boardCatalog = res.data;
        } catch (e) {
            console.warn('[boards] catalog unavailable:', e);
        } finally {
            state.boardCatalogLoading = false;
        }
        if (modal.classList.contains('open')) renderBoardList();
    }
}

/** The platforms (vendor:arch) whose cores arduino-cli lists as installed. */
function installedPlatforms() {
    return new Set((state.boards || []).map(b => String(b.fqbn || '').split(':').slice(0, 2).join(':')));
}

/** Install a board family's core when it is missing. `progress` gets the text to show meanwhile. */
async function ensureCoreInstalled(key, boardName, progress) {
    const info = await window.electronAPI.toolchain?.extraCore?.(key).catch(() => null);
    if (!info?.success) {
        window.notifications?.error?.(`${boardName} could not be set up: ${info?.error || 'the Arduino tools are not ready yet'}`);
        return false;
    }
    if (info.data.installed) return true;
    const { label, size } = info.data;
    // ESP32 boards are part of Impulse's own setup: no question.
    const ok = key === 'esp32' || await confirmDialog(`Install ${label}?`,
        `${boardName} needs ${label}: a one-time download of ${size}. Impulse installs it with arduino-cli, as Arduino IDE's Boards Manager does.`,
        { confirmLabel: 'Install' });
    if (!ok) return false;
    progress('Installing…');
    const stop = window.electronAPI.toolchain.onProgress((p) => progress(p.percent === null ? 'Installing…' : `Installing ${p.percent}%`));
    const res = await window.electronAPI.toolchain.installCore(key).catch(e => ({ success: false, error: e.message }));
    stop?.();
    if (!res?.success) window.notifications?.error?.(`Could not install ${label}: ${res?.error || 'unknown error'}`);
    return !!res?.success;
}

function closeBoardPortModal() {
    document.getElementById('boardPortModal').classList.remove('open');
    document.getElementById('boardSearchInput').value = '';
    filterBoardList('');
}

/** The board or port changed: the chat window redraws them. */
function showBoardAndPort() {
    window.dispatchEvent(new CustomEvent('impulse:board-display'));
    window.dispatchEvent(new CustomEvent('impulse:serial-state'));
}

function renderBoardList() {
    const boardList = document.getElementById('boardList');
    if (!boardList) return;
    boardList.innerHTML = '';
    const installed = installedPlatforms();
    const installedFqbns = new Set((state.boards || []).map(b => b.fqbn));
    const item = ({ fqbn, name, hint = '', badge = '', extra = {} }) => {
        const el = document.createElement('div');
        el.className = 'board-port-list-item';
        el.dataset.board = fqbn;
        el.dataset.name = name;
        for (const [k, v] of Object.entries(extra)) if (v) el.dataset[k] = v;
        if (state.selectedBoard === fqbn || baseFqbn(state.selectedBoard) === fqbn) el.classList.add('selected');
        el.innerHTML = `<span class="board-port-list-item-icon">${CHIP_ICON}</span><span>${escapeHtml(name)}${hint ? ` <span class="board-port-list-item-hint">${escapeHtml(hint)}</span>` : ''}</span>${badge ? `<span class="board-port-badge">${escapeHtml(badge)}</span>` : ''}`;
        el.addEventListener('click', () => {
            boardList.querySelectorAll('.board-port-list-item').forEach(i => i.classList.remove('selected'));
            el.classList.add('selected');
        });
        return el;
    };
    const header = (text) => {
        const el = document.createElement('div');
        el.className = 'board-port-group';
        el.textContent = text;
        return el;
    };

    // Popular boards: the catalog, grouped by family, best-known first.
    const catalog = state.boardCatalog || [];
    if (catalog.length) {
        const groups = new Map();
        for (const b of catalog) {
            if (!groups.has(b.familyTitle)) groups.set(b.familyTitle, []);
            groups.get(b.familyTitle).push(b);
        }
        const popular = document.createElement('div');
        popular.className = 'board-port-section';
        popular.dataset.section = 'popular';
        popular.appendChild(header('Popular boards'));
        for (const [title, boards] of groups) {
            const group = document.createElement('div');
            group.className = 'board-port-family';
            group.appendChild(header(title));
            for (const b of boards) {
                const have = installed.has(b.platform);
                group.appendChild(item({
                    fqbn: b.fqbn, name: b.name,
                    badge: have ? (b.sim ? 'simulates' : '') : 'core download',
                    extra: { coreKey: have ? '' : b.coreKey || '', options: Object.keys(b.options || {}).length ? JSON.stringify(b.options) : '', catalogId: b.id },
                }));
            }
            popular.appendChild(group);
        }
        boardList.appendChild(popular);
    } else if (state.boardCatalogLoading) {
        boardList.appendChild(header('Loading popular boards…'));
    }

    // Every board of the installed cores, behind a toggle.
    const all = document.createElement('div');
    all.className = 'board-port-section';
    all.dataset.section = 'all';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'board-port-toggle';
    toggle.setAttribute('aria-expanded', state.boardListShowAll ? 'true' : 'false');
    toggle.textContent = `${state.boardListShowAll ? 'Hide' : 'Show'} all installed boards (${(state.boards || []).length})`;
    toggle.addEventListener('click', () => { state.boardListShowAll = !state.boardListShowAll; renderBoardList(); });
    all.appendChild(toggle);
    if (state.boardListShowAll || !catalog.length) {
        for (const board of state.boards || []) all.appendChild(item({ fqbn: board.fqbn, name: board.name, extra: { installedFqbn: installedFqbns.has(board.fqbn) ? '1' : '' } }));
    }
    boardList.appendChild(all);
    const search = document.getElementById('boardSearchInput');
    if (search?.value) filterBoardList(search.value);
}

function filterBoardList(searchTerm) {
    const term = searchTerm.toLowerCase().trim();
    const list = document.getElementById('boardList');
    if (!list) return;
    // Searching looks through every installed board too, not only the popular ones.
    if (term && !state.boardListShowAll && !list.querySelector('.board-port-section[data-section="all"] .board-port-list-item')) {
        state.boardListShowAll = true;
        renderBoardList();
        return;
    }
    list.querySelectorAll('.board-port-list-item').forEach(el => {
        const text = `${el.dataset.name || ''} ${el.dataset.board || ''} ${el.textContent}`.toLowerCase();
        el.style.display = !term || text.includes(term) ? 'flex' : 'none';
    });
    list.querySelectorAll('.board-port-family').forEach(group => {
        const visible = [...group.querySelectorAll('.board-port-list-item')].some(el => el.style.display !== 'none');
        group.style.display = visible ? '' : 'none';
    });
    list.querySelectorAll('.board-port-section').forEach(section => {
        const visible = [...section.querySelectorAll('.board-port-list-item')].some(el => el.style.display !== 'none');
        section.querySelectorAll(':scope > .board-port-group').forEach(h => { h.style.display = visible ? '' : 'none'; });
    });
}

function renderPortList(showAll) {
    const portList = document.getElementById('portList');
    if (!portList) return;

    portList.innerHTML = '';

    // USB ports by default; Bluetooth and system ports only with "Show all".
    const usb = state.ports.filter(p => p.vid);
    const portsToShow = sortPorts(showAll || !usb.length ? state.ports : usb);

    if (portsToShow.length === 0) {
        portList.innerHTML = '<div style="padding: 16px; color: var(--muted-foreground); text-align: center;">No ports available</div>';
        return;
    }

    portsToShow.forEach(port => {
        const item = document.createElement('div');
        item.className = 'board-port-list-item';
        item.dataset.port = port.port;
        if (state.selectedPort === port.port) {
            item.classList.add('selected');
        }

        item.innerHTML = `
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" class="board-port-list-item-icon">
                <path d="M21 16V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2h14a2 2 0 002-2zM7 10h10M7 14h10"/>
            </svg>
            <span>${escapeHtml(port.port)} <span class="board-port-list-item-hint">${escapeHtml(describePort(port))}</span></span>
        `;

        item.addEventListener('click', () => {
            // Toggle selection
            portList.querySelectorAll('.board-port-list-item').forEach(i => i.classList.remove('selected'));
            item.classList.add('selected');
        });

        portList.appendChild(item);
    });
}

// The simulator keeps each sketch's circuit in diagram.json next to it, so it
// needs to know when the open sketch or the upload board changes.
let announcedSketch;

// ============================================
// PlatformIO projects
// ============================================
/** Stands in for a board FQBN in a PlatformIO project: platformio.ini names the board. */
const PIO_FQBN = 'platformio:project';
const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** Whether a file is inside the open PlatformIO project. */
function inPioProject(filePath) {
    if (!state.pio || !filePath) return false;
    const root = normPath(state.pio.root);
    const p = normPath(filePath);
    return p === root || p.startsWith(`${root}/`);
}

/** A file that is "the sketch": an .ino, or a C/C++ source of a PlatformIO project. */
function isSketchSource(filePath) {
    const ext = (String(filePath).split('.').pop() || '').toLowerCase();
    return ext === 'ino' || (inPioProject(filePath) && ['c', 'cc', 'cpp', 'cxx'].includes(ext));
}

/** Look up the PlatformIO project of a file (when it changes) and refresh what depends on it. */
async function syncPlatformio(filePath) {
    if (!filePath || !window.electronAPI?.platformio || inPioProject(filePath)) return;
    const info = await window.electronAPI.platformio.project(filePath).catch(() => null);
    const changed = (info?.root || null) !== (state.pio?.root || null);
    state.pio = info;
    if (!changed) return;
    const active = state.openFiles[state.activeTabIndex];
    if (active && isSketchSource(active.path)) state.currentSketch = active.path;
    else if (state.currentSketch && !isSketchSource(state.currentSketch)) state.currentSketch = null;
    announceSketch();
}

/** Read a short message to screen readers. */
function announceStatus(text) {
    let el = document.getElementById('srStatus');
    if (!el) {
        el = document.createElement('div');
        el.id = 'srStatus';
        el.className = 'sr-only';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        document.body.appendChild(el);
    }
    el.textContent = text;
}

function announceSketch() {
    if (announcedSketch === state.currentSketch) return;
    announcedSketch = state.currentSketch;
    window.dispatchEvent(new CustomEvent('impulse:sketch-changed', { detail: { sketch: state.currentSketch } }));
}

function announceBoard() {
    window.dispatchEvent(new CustomEvent('impulse:board-changed', { detail: { fqbn: state.selectedBoard } }));
    syncBoardFqbn();
}

// ============================================
// Board options (Tools › Board Options)
// ============================================
const boardOptionCache = new Map();

async function getBoardOptions(base) {
    if (!base) return [];
    if (!boardOptionCache.has(base)) {
        const res = await window.electronAPI.arduino.boardOptions?.(base).catch(() => null);
        if (!res?.success) return [];
        boardOptionCache.set(base, res.data || []);
    }
    return boardOptionCache.get(base);
}

function selectedPortInfo() {
    return state.ports.find(p => p.port === state.selectedPort) || null;
}

const announcedSuggestions = new Set();

/** The FQBN compile and upload use: the board plus its chosen options. */
async function fqbnFor(board) {
    const base = baseFqbn(board);
    const options = await getBoardOptions(base);
    const port = selectedPortInfo();
    const suggested = suggestedChoices(options, port);
    const own = loadChoices()[base] || {};
    if (suggested.CDCOnBoot && !own.CDCOnBoot && !announcedSuggestions.has(base)) {
        announcedSuggestions.add(base);
        appendSerialLine('This ESP32 is on its built-in USB port, so "USB CDC On Boot" is on: what it prints appears here. Change it in Tools › Board Options.', 'info');
    }
    return composeFqbn(base, options, effectiveChoices(base, options, port));
}

/** Tell the main process (AI tools) the full FQBN, options included. */
async function syncBoardFqbn() {
    if (!state.selectedBoard) return;
    const fqbn = await fqbnFor(state.selectedBoard).catch(() => state.selectedBoard);
    window.electronAPI.ui.updateBoard(fqbn);
}

async function openBoardOptions() {
    const base = baseFqbn(state.selectedBoard || '');
    if (!base) {
        window.notifications?.warning?.('Choose a board first, then open its options.');
        openBoardPortModal();
        return;
    }
    const options = await getBoardOptions(base);
    const boardName = state.boards.find(b => b.fqbn === base)?.name || base;
    if (!options.length) {
        await askDialog({ title: `${boardName} options`, message: 'This board has no options to choose.', confirmLabel: 'Done', cancelLabel: 'Close' });
        return;
    }
    const port = selectedPortInfo();
    const choices = await boardOptionsDialog({ boardName, options, choices: effectiveChoices(base, options, port), suggested: suggestedChoices(options, port) });
    if (!choices) return;
    saveChoices(base, choices);
    syncBoardFqbn();
}

// ============================================
// Simulation Panel
// ============================================

let simManager = null;

/** The simulator, once it is up (it starts a moment after the window). */
const simReady = () => new Promise((resolve) => {
    const look = () => (simManager ? resolve(simManager) : setTimeout(look, 50));
    look();
});

function setupSimulation() {
    simManager = new SimulationManager();
    window.simManager = simManager;
    // The agent reads the circuit from the main process: publish it on every change.
    let circuitTimer = null;
    const publishCircuit = () => {
        clearTimeout(circuitTimer);
        circuitTimer = setTimeout(() => {
            try { window.electronAPI.ui.updateCircuit?.(simManager.circuitFacts()); } catch (e) { console.warn('[circuit] could not publish:', e); }
        }, 250);
    };
    window.addEventListener('impulse:circuit-changed', publishCircuit);
    publishCircuit();
    // The serial plotter also graphs what the simulated board prints.
    window.addEventListener('impulse:sim-serial-line', (e) => {
        if (state.plotter.running) feedPlotterData(e.detail);
    });
}

// What the simulator uses.
window.impulse = {
    async openSketch(folderPath, filePath) {
        if (folderPath) await loadFolder(folderPath);
        const res = await window.electronAPI.file.read(filePath);
        if (!res?.success) {
            logLine(res?.error || `Could not open ${filePath}`);
            return false;
        }
        addOrFocusFile(filePath, res.content);
        return true;
    },
    /** Open a file (if it isn't already) and scroll to a line. */
    async revealLine(filePath, line) {
        const same = (a, b) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
        let index = state.openFiles.findIndex(f => same(f.path, filePath));
        if (index < 0) {
            const res = await window.electronAPI.file.read(filePath);
            if (!res?.success) return false;
            addOrFocusFile(filePath, res.content);
            index = state.openFiles.findIndex(f => same(f.path, filePath));
        }
        if (index !== state.activeTabIndex) switchToTab(index);
        if (state.editor && line) state.editor.scrollIntoView({ line: line - 1, ch: 0 }, 80);
        return true;
    },
    showSimulator() {
        window.impulse.shell?.openBench('sim');
    }
};

// ============================================
// Chat mode bridge (window.impulse)
// ============================================
// The window (src/renderer/vibe) drives the editor, board, serial port,
// simulator and agent in this file through these calls.

/** The code panel: a second editor on this file's editor document. */
let linkedEditor = null;

/** The editor an edit goes to: the focused one, else the code panel's while it shows. */
function activeEditor() {
    const focused = document.activeElement?.closest?.('.CodeMirror')?.CodeMirror;
    if (focused) return focused;
    return linkedEditor && linkedEditor.getWrapperElement().offsetParent !== null ? linkedEditor : null;
}

const baseName = (p) => String(p || '').split(/[/\\]/).pop();
const parentDir = (p) => String(p || '').replace(/[/\\][^/\\]*$/, '');
const CODE_FILE = /\.(ino|h|hpp|hh|c|cc|cpp|cxx|s)$/i;

function currentBoard() {
    const { selectedBoard: fqbn, selectedPort: port } = state;
    return {
        fqbn: fqbn || null,
        name: state.boards.find(b => b.fqbn === fqbn)?.name || (fqbn ? fqbn.split(':').pop() : null),
        port: port || null,
        portPresent: !!port && state.ports.some(p => p.port === port),
    };
}

/** Select a board by FQBN (options ignored) when its core is installed; false when it is not. */
function chooseBoard(fqbn) {
    const base = baseFqbn(fqbn || '');
    if (!base || !state.boards.some(b => b.fqbn === base)) return false;
    if (state.selectedBoard !== base) setBoard(base);
    return true;
}

/** Use a plugged-in board's port, and the board arduino-cli recognises on it. */
function chooseBoardPort(port) {
    const p = state.ports.find(x => x.port === port);
    if (!p) return { ok: false };
    const candidates = (p.boards || []).filter(b => b.fqbn && state.boards.some(x => x.fqbn === b.fqbn));
    const keep = candidates.find(b => b.fqbn === baseFqbn(state.selectedBoard || ''));
    const pick = keep || (candidates.length === 1 ? candidates[0] : null);
    if (pick && !keep) setBoard(pick.fqbn);
    setPort(port);
    return { ok: true, board: pick?.name || null, needsBoard: !pick && !state.selectedBoard };
}

function currentProject() {
    const file = state.currentSketch;
    if (!file) return null;
    const folder = parentDir(file);
    return { name: baseName(folder), folder, file };
}

/** The sketch in a folder: <folder>/<folder>.ino, else its first .ino. */
async function sketchIn(folder) {
    const res = await window.electronAPI.folder.list(folder).catch(() => null);
    const inos = (res?.entries || []).filter(e => !e.isDirectory && /\.ino$/i.test(e.name));
    return (inos.find(e => e.name.toLowerCase() === `${baseName(folder).toLowerCase()}.ino`) || inos[0])?.path || null;
}

async function openProjectFolder(folder) {
    const file = await sketchIn(folder);
    if (file) {
        if (!await window.impulse.openSketch(folder, file)) return null;
    } else if (!await loadFolder(folder)) {
        return null;
    }
    return { name: baseName(folder), folder, file };
}

/** Save everything and close the open sketch: the next chat starts clean. */
async function closeProject() {
    await saveAllFiles().catch(() => false);
    state.folderRoot = null;
    closeAllFiles();
    state.editor?.setValue('');
    window.electronAPI.ui.updateSketchPath(null);
    saveSession();
}

function serialState() {
    return { connected: !!state.serialConnected, port: state.selectedPort || null, baud: state.baudRate };
}

/** Run the sketch in the simulator after the AI changed it (null: nothing to check). */
async function verifyInSimulator() {
    if (state.currentFile && !await saveFile({ quiet: true })) return null;
    if (!state.currentSketch || !isSimulatableBoard(state.selectedBoard) || !state.editor) return null;
    try {
        // Without the emulator nothing was checked, which is not the sketch's fault.
        if (runnerFamily(simManager.board.id) === 'esp32' && !await simManager._ensureEmulator(simManager.board)) return null;
        return await runSimulatorCheck({ sketchPath: state.currentSketch, code: state.editor.getValue(), context: simulationContext(state.selectedBoard) });
    } catch (err) {
        logLine(`Simulator check failed to run: ${err.message}`);
        return null;
    }
}

Object.assign(window.impulse, {
    ai: {
        info: () => ({
            mode: state.aiMode,
            ready: state.aiProviderConfigured,
        }),
        ensureModel: readyAIModel,
        setMode(mode) {
            state.aiMode = mode === 'learn' ? 'learn' : 'build';
            saveAIPreferences();
        },
        context: buildAIContext,
        snapshot: takeCodeSnapshot,
        revert: revertToSnapshot,
        editedCode: (data) => (data?.toolResults || []).some(t => t && t.success && CODE_EDIT_TOOLS.has(t.tool)),
        verify: verifyInSimulator,
        recordUsage: recordAIUsage,
        format: formatAIContent,
        copy: copyText,
        applyAnswerCode,
        markApplied: markAppliedCodeBlocks,
    },
    board: {
        current: currentBoard,
        /** A board's menu name from its FQBN (options stripped), or null. */
        nameOf: (fqbn) => (fqbn ? (state.boards || []).find(b => b.fqbn === baseFqbn(fqbn))?.name || null : null),
        ports: () => sortPorts((state.ports || []).filter(p => p.vid)).map(p => ({
            port: p.port,
            label: describePort(p),
            boardName: p.boards?.length === 1 ? p.boards[0].name : null,
        })),
        choosePort: chooseBoardPort,
        choose: chooseBoard,
        openPicker: openBoardPortModal,
        openOptions: openBoardOptions,
        verify: () => buildSketch('verify'),
        upload: () => buildSketch('upload'),
    },
    project: {
        current: currentProject,
        async create(name) {
            const res = await window.electronAPI.sketch.createProject({ name }).catch((e) => ({ success: false, error: e?.message }));
            if (!res?.success) {
                logLine(res?.error || 'Could not create the project');
                return null;
            }
            if (!await window.impulse.openSketch(res.folderPath, res.filePath)) return null;
            return { name: res.name, folder: res.folderPath, file: res.filePath };
        },
        async pick() {
            const res = await window.electronAPI.dialog.openFolder().catch(() => null);
            if (!res?.success || !res.folderPath) return null;
            return openProjectFolder(res.folderPath);
        },
        openFolder: openProjectFolder,
        async open(project) {
            if (!project?.folder) return false;
            if (project.file && state.currentSketch === project.file) return true;
            return project.file ? window.impulse.openSketch(project.folder, project.file) : loadFolder(project.folder);
        },
        async files(folder) {
            const res = await window.electronAPI.folder.list(folder).catch(() => null);
            const files = (res?.entries || []).filter(e => !e.isDirectory && CODE_FILE.test(e.name));
            return files
                .sort((a, b) => (b.name.endsWith('.ino') - a.name.endsWith('.ino')) || a.name.localeCompare(b.name))
                .map(e => ({ name: e.name, path: e.path }));
        },
        openFile: openProjectFile,
        close: closeProject,
    },
    editor: {
        currentFile: () => state.currentFile,
        /** What the editor holds right now (chat mode reads it for library checks). */
        value: () => (state.editor ? state.editor.getValue() : ''),
        /** A second editor on the same document (edits and undo show in both). */
        createLinked(host) {
            const CodeMirror = getCodeMirror();
            if (!CodeMirror || !state.editor) return null;
            linkedEditor = CodeMirror(host, {
                ...EDITOR_OPTIONS,
                value: state.editor.getDoc().linkedDoc({ sharedHist: true }),
                indentUnit: state.editor.getOption('indentUnit'),
                tabSize: state.editor.getOption('tabSize'),
                hintOptions: { hint: CodeMirror.hint.arduino },
            });
            linkedEditor.getInputField().setAttribute('aria-label', 'Code editor');
            linkedEditor.getWrapperElement().style.fontSize = `${editorFontSize}px`;
            return linkedEditor;
        },
    },
    serial: {
        state: serialState,
        async connect() {
            await connectSerial();
            return serialState();
        },
        disconnect: disconnectSerial,
        async send(text) {
            if (!state.serialConnected || !text) return false;
            try {
                await window.electronAPI.serial.send(`${text}\n`);
                appendSerialLine(`> ${text}`, 'tx');
                return true;
            } catch (error) {
                appendSerialLine(`Could not send: ${error.message}`, 'error');
                return false;
            }
        },
        setBaud: setBaudRate,
        /** Batches of lines from the board, and single lines from the simulator. */
        onLines(fn) {
            const port = (e) => fn(e.detail);
            const sim = (e) => fn([{ text: String(e.detail), kind: 'rx', source: 'SIM', at: new Date().toISOString() }]);
            window.addEventListener('impulse:serial-lines', port);
            window.addEventListener('impulse:sim-serial-line', sim);
            return () => {
                window.removeEventListener('impulse:serial-lines', port);
                window.removeEventListener('impulse:sim-serial-line', sim);
            };
        },
        onCleared(fn) {
            window.addEventListener('impulse:serial-cleared', fn);
            return () => window.removeEventListener('impulse:serial-cleared', fn);
        },
        /** What the board printed before this pane existed. */
        async history(lines = 500) {
            const res = await window.electronAPI.serial.history(lines).catch(() => null);
            return res?.success ? res.data : [];
        },
        clear: () => window.electronAPI.serial.clear().catch(() => {}),
        /** Draw the numbers that arrive inside `host`; null stops drawing. */
        plotInto(host) {
            const plot = document.getElementById('plotterOutput');
            if (!plot) return;
            plot.classList.toggle('active', !!host);
            if (host) {
                if (plot.parentElement !== host) host.append(plot);
                startPlotterRendering();
            } else {
                stopPlotterRendering();
            }
        },
        onState(fn) {
            const handler = () => fn(serialState());
            window.addEventListener('impulse:serial-state', handler);
            return () => window.removeEventListener('impulse:serial-state', handler);
        },
    },
    sim: {
        /** Show the simulator inside the side panel. */
        mountInto(host) {
            const panel = document.getElementById('simPanel');
            if (!panel || !host) return;
            if (panel.parentElement !== host) {
                host.append(panel);
                requestAnimationFrame(() => simManager?.fit());
            }
            simManager?.onShow?.();
        },
        /** The side panel closed: keep the simulator out of sight. */
        restore() {
            const panel = document.getElementById('simPanel');
            const view = document.getElementById('simView');
            if (!panel || !view || panel.parentElement === view) return;
            view.append(panel);
        },
        fit: () => simManager?.fit(),
        /** A build starts: the selected board and the parts the message names, before the agent has answered. */
        async preview(text) {
            const manager = await simReady();
            const chosen = boardForFqbn(state.selectedBoard)?.id;
            const named = boardInText(text);
            return manager.showParts({ board: chosen || named || null, parts: partsInText(text), guess: true });
        },
        /** The agent named the board and the parts it will use. Resolves with what is on the canvas and what is not simulated. */
        async showParts({ board = null, parts = [], rewire = false } = {}) {
            const manager = await simReady();
            const target = board ? boardForFqbn(board) || boardForFqbn(boardFqbnNamed(board)) : null;
            const selected = boardForFqbn(state.selectedBoard);
            // The board the agent names becomes the one the sketch is compiled for,
            // unless the selected one is the same board under another name.
            const same = !board || (target && selected?.id === target.id);
            const boardReady = same ? !!state.selectedBoard : chooseBoard(board) || chooseBoard(target?.fqbn);
            const shown = await manager.showParts({ board: target?.id || selected?.id || null, parts, rewire });
            return { ...shown, selectedBoard: state.selectedBoard || null, boardReady };
        },
        /** The code is written: wire the parts it uses. False when there is nothing to wire. */
        async wire() {
            return (await simReady()).wireFromCode();
        },
        /** What is wired on the canvas (the same facts the agent is given). */
        facts: () => simManager?.circuitFacts?.() || null,
        /** The gallery of ready-made sketches with their circuits. */
        examples: () => simManager?.gallery?.open?.(),
        /** The examples, for a menu or a test: id, title, board, category. */
        listExamples: () => EXAMPLES.map((e) => ({ id: e.id, title: e.title, board: e.board, category: e.category, libraries: e.libraries || [] })),
        /** Open one example (its sketch and circuit) by id. */
        async openExample(id) {
            const example = EXAMPLES.find((e) => e.id === id);
            if (!example || !simManager) return false;
            await simManager.openExample(example);
            return true;
        },
        /** Start the simulation (compiles first); no-op while it runs. */
        run() {
            if (simManager && !simManager.running) simManager.run();
        },
        stop() {
            simManager?.stop?.();
        },
        get running() { return !!simManager?.running; },
        /** 'idle' | 'compiling' | 'running' | … as the simulator's toolbar shows it. */
        get state() { return simManager?.state || (simManager?.running ? 'running' : 'idle'); },
    },
    tools: {
        open(name) {
            if (name === 'preferences') showPreferences();
            else if (name === 'report') reportProblem();
        },
    },
    theme: {
        toggle: toggleTheme,
    },
});
