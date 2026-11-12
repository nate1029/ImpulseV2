# Phase 3: the agent works on the whole sketch folder, and never writes the wrong file

This is an implementation plan written to be executed start to finish by one
engineer (or model) without further context. Do the tasks in order. Each task
is committed on its own.

## Why

The main process keeps a copy of the editor's text (`uiState.editorCode`) but
not which file that text belongs to. It only knows the last `.ino` that was
opened (`uiState.currentSketchPath`). Three consequences:

1. **Data loss (reproduced in the real app).** Open a sketch with two tabs,
   bring `helper.h` to the front, and let the agent save or compile: the
   header's text is written over `tabs.ino`. `save_sketch`, `compile_sketch`
   and `upload_sketch` all do it.
2. **The agent is blind outside one tab.** Every code tool reads and writes
   "the editor". It cannot read `sensors.h`, cannot create a file, cannot fix
   an error the compiler reports in another file.
3. **Undo is one file deep.** "Revert" after an agent message restores one
   file from the window's local storage, filed under the wrong path when a
   header tab is in front.
4. **A second data loss, in the window itself (also reproduced).** With two
   tabs open, opening the one that is not in front again (a click on it in
   the file tree does this) loads the front tab's text into it. The next save
   writes that text to its file.

## Goal

- The window tells the main process which file the editor shows. Saving the
  editor always writes that file.
- The agent's existing code tools take an optional `file` (a path inside the
  sketch folder) and one new tool lists the folder. With `file` omitted every
  tool behaves exactly as today.
- The pin check, the hardware linter and the automatic fixes act on the
  sketch, not on whichever tab is in front.
- The window shows files the agent changed, and Revert puts back every file
  the agent wrote after that message.

## What already exists (do not rewrite)

Two new files are in the working tree, uncommitted, written and tested:

- `src/main/services/projectFiles.js`: class `ProjectFiles`. Read it first.
  - `root()`: the sketch folder (or the PlatformIO project), `null` with nothing open.
  - `list()`: `[{ file, bytes, open }]`, sketch first, no build output, no hidden folders.
  - `read(file)`: `{ file, path, code, active, rev }`. No `file` means the file
    open in the editor. The open file is read from the editor, others from disk.
  - `write(file, code, { expectedRev })`: `{ file, path, active, created }`.
    The open file goes through the editor (`ui:set-editor-code`, now with the
    path as a second argument); another file goes to disk and the window is
    sent `project:file-changed` with `{ path, content, created }`.
  - `saveActive()`: saves the editor to the file it shows.
  - `beginCheckpoint(id)` and `revert(id)`: every write after `beginCheckpoint`
    is remembered; `revert` restores those files, removes the ones the agent
    created (sending `project:file-changed` with `{ path, removed: true }`),
    and resolves `{ success, files }` or `{ success: false, code: 'UNKNOWN', files: [] }`.
  - Refusals are `Error`s with a `code`: `NO_FILE_OPEN`, `OUTSIDE`, `BAD_PATH`,
    `BAD_TYPE`, `DENIED`, `NOT_FOUND`, `TOO_LARGE`, `STALE_EDITOR`.
- `src/main/services/__tests__/projectFiles.test.js`: 22 tests on a real temp folder.

Note the name: `workspace` in `main.js` is something else (the remembered
folders, `WorkspaceStore`). This plan uses `projectFiles` and the IPC prefix
`project:` everywhere. Do not rename either.

## Rules for whoever executes this

1. Only touch the files each task names. Do not refactor, rename or reformat
   anything else. `src/renderer/renderer.js` is 5,700 lines: make the listed
   edits and nothing more.
2. Line numbers are approximate. Find code by the function name or the quoted line.
3. After each task run:
   ```bash
   npx jest src/main/services/ai/__tests__ src/main/services/__tests__/projectFiles src/main/ipc
   ```
   Baseline before any change: 5 suites, 83 tests pass. That must still hold,
   plus the tests you add. Existing tests may be changed only where a task says so.
4. After the last task run `npm run lint`, the full `npm test`, and the
   end-to-end check in Task 5.
5. Commit after each task with the message given. Do not push. Do not stage
   `.impeccable/hook.cache.json`.
6. If a task cannot be made to pass, revert that task only, say why in the
   final report, and continue. Task 0 is required by all later tasks.
7. Never upload to a real board. Never call a real AI model in a test.
8. Tool results are read by a language model: error messages must say what to
   do next, in a plain sentence.

---

## Task 0: the editor's file travels with its text

This task alone fixes the data loss.

### 0a. `src/main/preload.js`

- `updateEditorCode: (code) => ipcRenderer.send('ui:update-editor-code', code),` becomes
  ```js
  updateEditorCode: (code, filePath) => ipcRenderer.send('ui:update-editor-code', code, filePath ?? null),
  ```
- In `onSetEditorCode`, the handler becomes
  ```js
  const handler = (event, code, filePath) => callback(code, filePath);
  ```

### 0b. `src/main/ipc/uiHandlers.js`

Replace the `ui:update-editor-code` handler with:

```js
  ipcMain.on('ui:update-editor-code', (event, code, filePath) => {
    // The window's editor changed: unless the agent just wrote it, that is the user's edit.
    const next = typeof code === 'string' ? code : String(code ?? '');
    // Which file the editor shows. Saving and the agent's tools go by this, never by "the sketch".
    const nextPath = typeof filePath === 'string' && filePath ? filePath : null;
    const changed = uiState.editorCode !== next || uiState.editorPath !== nextPath;
    if (changed && uiState.lastEditBy !== 'agent-pending') uiState.lastEditBy = 'user';
    if (uiState.lastEditBy === 'agent-pending') uiState.lastEditBy = 'agent';
    uiState.editorCode = next;
    uiState.editorPath = nextPath;
    // Rev is the lost-update guard: tools that read before writing capture
    // this rev and pass it as expectedRev; the write is rejected if a user
    // edit (or a change of tab) landed in between.
    if (changed) uiState.editorRev = (uiState.editorRev || 0) + 1;
  });
```

### 0c. `src/main/main.js`

- Add `editorPath: null,` to the `uiState` object, after `editorCode: '',`,
  with the comment `// The file the editor shows (the window sends it with the text).`
- Require, next to the other service requires:
  ```js
  const { ProjectFiles } = require('./services/projectFiles');
  const { projectRoot } = require('./services/platformio');
  ```
- Declare `let projectFiles;` next to `let arduinoService;`.
- Create it right before the `if (aiAgent.toolExecutor) {` block that calls
  `aiAgent.toolExecutor.setUICallbacks({` (outside the `if`, so it always exists):
  ```js
  projectFiles = new ProjectFiles({
    uiState,
    validatePath,
    projectRoot,
    send: (channel, ...args) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args); },
    // A file the agent created goes to the Trash on revert: it can always be put back.
    trash: (p) => shell.trashItem(p),
  });
  ```
  `validatePath` and `shell` are already in scope in that file; check and
  import from `./utils/pathValidator` / `electron` only if they are not.
- In the callbacks object replace the whole `setEditorCode` callback and the
  whole `saveSketch` callback with:
  ```js
      // Through the project's files: the write is filed under the open file,
      // remembered for Revert, and refused when the user typed since the read.
      setEditorCode: async (code, { expectedRev } = {}) => {
        await projectFiles.write(undefined, code, { expectedRev });
      },
      // Saves the editor to the file it shows. It used to write the editor's
      // text to the sketch path, which put a header over the .ino when the
      // header's tab was in front.
      saveSketch: async () => projectFiles.saveActive(),
  ```
  Leave `getEditorCode`, `getEditorRev` and `getCurrentSketchPath` as they are.
- Add `projectFiles,` to the `ctx` object passed to the IPC handlers (the one
  that already lists `workspace,`).

### 0d. `src/main/services/ai/tools/toolExecutor.js`

- In `executeCompile` and `executeUpload`: `await this.uiCallbacks.saveSketch(sketchPath);`
  becomes `await this.uiCallbacks.saveSketch();`
- Replace `executeSaveSketch` with:
  ```js
  async executeSaveSketch() {
    if (this.uiCallbacks && this.uiCallbacks.saveSketch) {
      const saved = await this.uiCallbacks.saveSketch();
      return { success: true, path: saved };
    }

    return { success: false, error: 'Unable to save sketch - UI callback not available' };
  }
  ```
- In `src/main/services/ai/tools/toolSchema.js`, `SAVE_SKETCH`: description
  becomes `'Save the file open in the editor to disk.'` and its `properties`
  becomes `{}` (remove `path`).

### 0e. `src/renderer/renderer.js`

- Add one helper near the top-level helpers (next to `debounce`):
  ```js
  /** Whether two paths name the same file (Windows paths differ in case and slashes). */
  function samePath(a, b) {
      const norm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
      return !!a && !!b && norm(a) === norm(b);
  }
  ```
- Every call `window.electronAPI.ui.updateEditorCode(X)` gets the open file as
  a second argument: `window.electronAPI.ui.updateEditorCode(X, state.currentFile)`.
  There are five: in `scheduleEditorSync`, `switchToTab`, `closeTab`,
  `revertToSnapshot` and `applyAnswerCode`. Search for `updateEditorCode(` and
  confirm none is left with one argument.
- In `showWelcomeState()`, right after `state.currentSketch = null;` add:
  ```js
      // Nothing is open: the main process must not keep the last file's text.
      window.electronAPI.ui.updateEditorCode('', null);
  ```
- In `setupUIStateSync()` replace the `onSetEditorCode` handler with:
  ```js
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
  ```
- **Reopening an open tab (the second data loss).** In `addOrFocusFile`, the
  branch for a file that is already open sets `state.activeTabIndex` without
  loading that tab, and every caller then calls `switchToTab`, which stores
  the editor's text (still the other file's) as this tab's content. Replace

  ```js
        state.activeTabIndex = existing;
        renderFileTabs();
        return;
  ```
  with
  ```js
        // switchToTab loads this tab's own content into the editor. Setting the
        // index alone left the other file's text in the editor, and the caller's
        // switchToTab then stored that text as this tab's content.
        switchToTab(existing);
        return;
  ```
  Keep the comment that is already there about unsaved edits.

### Tests

`src/main/services/ai/__tests__/toolExecutor.test.js` (changing existing
assertions that expect `saveSketch` to be called with a path is allowed):

1. `compile_sketch` and `upload_sketch` call `saveSketch` with no arguments.
2. `save_sketch` returns `{ success: true, path: '/projects/blink/blink.ino' }`
   (what the stub resolves) and ignores a `path` argument.

New file `src/main/ipc/__tests__/uiHandlers.test.js`: register the handlers on
a fake `ipcMain` (`{ on: (name, fn) => handlers[name] = fn }`) with a plain
`uiState` object, then:

3. `ui:update-editor-code` with `('a', '/x/a.ino')` sets `editorCode`,
   `editorPath` and bumps `editorRev`.
4. The same text with a different path bumps `editorRev` again and updates `editorPath`.
5. The same text and path again does not bump `editorRev`.
6. A missing path sets `editorPath` to `null`.
7. With `lastEditBy: 'agent-pending'`, the echo sets it to `'agent'` and does not mark it `'user'`.

Commit (include `projectFiles.js`, its test, and this plan file):
`Fix: the agent's save writes the open file, never a header over the sketch`

---

## Task 1: the agent's tools reach every file of the sketch

### 1a. `src/main/main.js`, three more callbacks in the same object

```js
      // The sketch's other files (see services/projectFiles.js).
      readFile: async (file) => projectFiles.read(file),
      writeFile: async (file, code, opts) => projectFiles.write(file, code, opts),
      listFiles: async () => ({ folder: projectFiles.root(), files: await projectFiles.list() }),
```

### 1b. `src/main/services/ai/tools/toolSchema.js`

Add this property to the `properties` of `GET_EDITOR_CODE`, `SET_EDITOR_CODE`,
`EDIT_CODE` and `REPLACE_IN_CODE` (never to `required`):

```js
        file: {
          type: 'string',
          description: 'A file of this sketch, relative to its folder (e.g. "sensors.h" or "src/driver.cpp"). Omit for the file open in the editor.'
        },
```

For `SEARCH_CODE` the same property with this description:
`'A file of this sketch, relative to its folder, or "*" to search every file. Omit for the file open in the editor.'`

Update the descriptions:

- `get_editor_code`: `'Read code. Without file: the file open in the editor. With file: any file of the sketch folder (list_files shows them). If the result is empty or whitespace-only, the user has no code yet—use set_editor_code to write code when they ask for it.'`
- `set_editor_code`: `'Replace a whole file. Without file: the file open in the editor. With file: that file of the sketch folder, created when it does not exist (this is how a new .h or .cpp is made).'`

Add a new tool after `REPLACE_IN_CODE`:

```js
  LIST_FILES: {
    name: 'list_files',
    description: 'List the source files of the open sketch folder (.ino, .h, .cpp…), with which one is open in the editor. Use it before reading or changing a file other than the open one.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
```

Add `'list_files'` to `CORE_TOOL_NAMES` (after `'search_code'`) and to
`PLAN_TOOL_NAMES` (after `'search_code'`). `DEBUG_TOOL_NAMES` follows `CORE_TOOL_NAMES`.

### 1c. `src/main/services/ai/tools/toolExecutor.js`

Add `case 'list_files': result = await this.executeListFiles(); break;` to the
switch, and pass arguments to the read: `case 'get_editor_code': result = await this.executeGetEditorCode(toolCall.arguments || {});`

Add these helpers before `executeGetEditorCode`:

```js
  /**
   * The code a tool works on: `file` of the sketch folder, or the file open in
   * the editor when there is none. `rev` is the editor's revision when the
   * code came from the editor (the lost-update guard), else null.
   */
  async _readCode(file) {
    if (file) {
      // A named file is never answered with the editor's text.
      if (!this.uiCallbacks?.readFile) throw Object.assign(new Error('Other files of the sketch cannot be read right now; work on the file open in the editor.'), { code: 'UNAVAILABLE' });
      const read = await this.uiCallbacks.readFile(file);
      return { code: read.code, rev: read.rev, file: read.file };
    }
    const rev = this.uiCallbacks.getEditorRev ? await this.uiCallbacks.getEditorRev() : null;
    return { code: await this.uiCallbacks.getEditorCode(), rev, file: null };
  }

  /** Write what _readCode read. Throws STALE_EDITOR when the user typed in between. */
  async _writeCode(file, code, rev) {
    const opts = rev != null ? { expectedRev: rev } : undefined;
    if (file) {
      if (!this.uiCallbacks?.writeFile) throw Object.assign(new Error('Other files of the sketch cannot be written right now; work on the file open in the editor.'), { code: 'UNAVAILABLE' });
      return this.uiCallbacks.writeFile(file, code, opts);
    }
    await this.uiCallbacks.setEditorCode(code, opts);
    return null;
  }

  /** A refused file (outside the folder, wrong type, missing) as a tool result the model can act on. */
  _fileFailure(err) {
    if (err?.code === 'STALE_EDITOR') {
      return { success: false, code: 'STALE_EDITOR', error: 'The user edited the file while this tool was running. Read the editor again and re-apply.' };
    }
    if (err?.code) return { success: false, code: err.code, error: err.message };
    throw err;
  }

  async executeListFiles() {
    if (!this.uiCallbacks?.listFiles) return { success: false, error: 'Unable to list files - UI callback not available' };
    const { folder, files } = await this.uiCallbacks.listFiles();
    if (!folder) return { success: false, code: 'NO_FILE_OPEN', error: 'No sketch is open, so there is no folder to list. Ask the user to open or create a sketch.' };
    return { success: true, folder, files };
  }
```

Then change the five code tools. Behaviour with `file` omitted must stay
byte-for-byte what it is now (existing tests cover it).

- `executeGetEditorCode(args = {})`:
  ```js
    if (args.file) {
      try {
        const read = await this._readCode(args.file);
        return { code: read.code, file: read.file };
      } catch (err) {
        return this._fileFailure(err);
      }
    }
  ```
  at the top, then the existing body unchanged.
- `executeSetEditorCode(args)`: at the top,
  ```js
    if (args.file) {
      try {
        const written = await this._writeCode(args.file, args.code, null);
        return { success: true, file: written?.file ?? args.file, created: !!written?.created };
      } catch (err) {
        return this._fileFailure(err);
      }
    }
  ```
  then the existing body unchanged.
- `executeEditCode(args)`: destructure `file` too. Replace the two lines that
  read `expectedRev` and `currentCode` with
  ```js
    let read;
    try {
      read = await this._readCode(file);
    } catch (err) {
      return this._fileFailure(err);
    }
    const currentCode = read.code;
  ```
  and replace the `try { await this.uiCallbacks.setEditorCode(...) } catch (err) { ... }`
  block with
  ```js
    try {
      await this._writeCode(file, newCodeStr, read.rev);
    } catch (err) {
      return this._fileFailure(err);
    }
  ```
  Add `...(read.file ? { file: read.file } : {})` to the returned object.
- `executeReplaceInCode(args)`: the same three changes (`file` destructured,
  `_readCode`, `_writeCode` with `read.rev`, `file` in the result). Also: when
  `count` is `0`, return
  `{ success: false, code: 'NOT_FOUND', error: 'searchText was not found, so nothing was replaced. Read the file again and copy the text exactly.' }`
  **before** writing. Today it reports success with `replacementCount: 0`.
  If an existing test asserts that old result, update it.
- `executeSearchCode(args)`: destructure `file`. Keep the current body for the
  no-`file` case. With `file`:
  - `file === '*'`: `const { files } = await this.uiCallbacks.listFiles()`,
    read each with `_readCode(f.file)` (skip the ones that throw), run the same
    line matching, and push `{ file, lineNumber, content }`. Stop at 50 matches.
  - any other `file`: `_readCode(file)` inside `try/catch` returning
    `_fileFailure(err)`, then the same matching with `file` on each match.
  Extract the per-line matching into a small local function so it is written once.

### 1d. The model is told the files exist

`src/main/ipc/aiHandlers.js`: destructure `projectFiles` from `ctx` and, inside
the `ai:process-query` handler before `enrichedContext` is built:

```js
      // The sketch's other files, so the model knows they exist without asking.
      const projectList = projectFiles ? await projectFiles.list().catch(() => []) : [];
```

and add to `enrichedContext`:

```js
        projectFiles: projectList.slice(0, 40).map((f) => f.file),
        openFile: projectList.find((f) => f.open)?.file || null,
```

`src/main/services/ai/agent.js`, where `ctx.push(\`sketch=...\`)` is, add after
the `port=` line:

```js
    // Only for a sketch of several files: a one-file sketch reads as before.
    if (Array.isArray(context.projectFiles) && context.projectFiles.length > 1) {
      ctx.push(`files=${context.projectFiles.join(',')}`);
      if (context.openFile) ctx.push(`open=${context.openFile}`);
    }
```

`src/main/services/ai/prompts/systemPrompt.js`, in the "Code Editor Operations"
list of the main prompt, add one line after the `set_editor_code` line:

```
- **list_files**: List the sketch folder's files. Every code tool takes an optional `file` (e.g. "sensors.h"): omit it for the file open in the editor, pass it to read, change or create another file of the sketch. When a compile error names another file, fix it there.
```

### Tests (`toolExecutor.test.js`)

Extend `makeExecutor` (or add a second factory) with an in-memory project:
`files = { 'tabs.ino': '...', 'helper.h': 'int helper();\n' }`, the editor
showing `helper.h`, and callbacks:

```js
    getEditorCode: async () => files['helper.h'],
    getEditorRev: async () => 1,
    setEditorCode: jest.fn(async (code) => { files['helper.h'] = code; }),
    readFile: jest.fn(async (file) => {
      if (!(file in files)) throw Object.assign(new Error(`${file} does not exist in the sketch folder. list_files shows what does.`), { code: 'NOT_FOUND' });
      return { file, code: files[file], rev: file === 'helper.h' ? 1 : null, active: file === 'helper.h' };
    }),
    writeFile: jest.fn(async (file, code) => { const created = !(file in files); files[file] = code; return { file, created, active: false }; }),
    listFiles: jest.fn(async () => ({ folder: '/projects/tabs', files: Object.keys(files).map((file) => ({ file, bytes: files[file].length, open: file === 'helper.h' })) })),
```

1. `list_files` returns the folder and both files, `helper.h` marked open.
2. `get_editor_code` with `{ file: 'tabs.ino' }` returns that file's code; without `file` returns the header.
3. `get_editor_code` with `{ file: 'nope.h' }` fails with `code: 'NOT_FOUND'` and the message.
4. `set_editor_code` with `{ file: 'sensors.h', code }` calls `writeFile`, reports `created: true`, and does not call `setEditorCode`.
5. `replace_in_code` with `{ file: 'tabs.ino', searchText, replaceText }` changes `files['tabs.ino']` only.
6. `replace_in_code` whose `searchText` is absent fails with `code: 'NOT_FOUND'` and writes nothing.
7. `edit_code` with `{ file: 'tabs.ino', operation: 'insert', startLine: 1, newCode: '// top' }` inserts into that file.
8. `search_code` with `{ file: '*', searchText: 'helper' }` returns matches from both files, each with `file`.
9. `writeFile` rejecting with `{ code: 'STALE_EDITOR' }` makes `replace_in_code` return `code: 'STALE_EDITOR'`.
10. `validateToolCall({ name: 'set_editor_code', arguments: { code: 'x', file: 5 } })` is invalid.

Add to `src/main/services/ai/__tests__/agent.test.js` (follow how that file
fakes the provider and reads the first user message):

11. A context with `projectFiles: ['a.ino', 'b.h']` and `openFile: 'b.h'` puts
    `files=a.ino,b.h` and `open=b.h` in the user content; with one file neither appears.

Commit: `Agent: code tools take a file of the sketch folder, and list_files shows them`

---

## Task 2: checks and automatic fixes act on the sketch, not the tab in front

Today the pin check, the linter and the two automatic fixes read "the editor".
With a header in front they check the header.

### 2a. `src/main/main.js`, two more callbacks

```js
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
```

### 2b. `src/main/services/ai/tools/toolExecutor.js`

Add two small private methods and use them; the fallbacks keep every existing
test (whose stubs only have `getEditorCode` / `setEditorCode`) passing:

```js
  /** The sketch's own code (its .ino), whichever tab is in front. */
  async _sketchCode() {
    const read = this.uiCallbacks?.getSketchCode || this.uiCallbacks?.getEditorCode;
    return read ? read() : '';
  }

  async _setSketchCode(code) {
    const write = this.uiCallbacks?.setSketchCode || this.uiCallbacks?.setEditorCode;
    return write(code);
  }
```

- `checkPins`: `const sketch = code ?? await this._sketchCode();`
- `lintSketch`: the same.
- `applyLintFixes` and `applyKnownRewrite`: the guard becomes
  `if (!this.uiCallbacks?.getEditorCode && !this.uiCallbacks?.getSketchCode) return null;`
  (keep the `check` conditions of `applyKnownRewrite`), `const code = await this._sketchCode();`
  and `await this._setSketchCode(fixed.code);`.
- `executeLibraries`, the line `const code = args.code || (...)`: use `await this._sketchCode()`
  in place of the `getEditorCode` call.

### Tests (`toolExecutor.test.js`)

1. With `getSketchCode` returning `'void setup(){pinMode(99,OUTPUT);}'` and
   `getEditorCode` returning a header, `lintSketch()`/`checkPins()` receive the
   sketch (assert through a spy: `getSketchCode` called, `getEditorCode` not).
2. Without `getSketchCode` they fall back to `getEditorCode`.

Commit: `Agent: the pin check, the linter and automatic fixes read the sketch, not the tab in front`

---

## Task 3: the window follows the agent's files, and Revert covers all of them

### 3a. New `src/main/ipc/projectHandlers.js`

```js
/**
 * The agent's project files: a checkpoint per user message, and putting back
 * what the agent wrote after it.
 * @module main/ipc/projectHandlers
 */
const { withDebugLog } = require('../utils/logger');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ projectFiles: import('../services/projectFiles').ProjectFiles }} ctx
 */
function register(ipcMain, ctx) {
  const { projectFiles } = ctx;

  ipcMain.on('project:checkpoint', (event, id) => {
    if (typeof id === 'string' && /^[\w-]{1,80}$/.test(id)) projectFiles?.beginCheckpoint(id);
  });

  ipcMain.handle('project:revert', withDebugLog('project:revert', async (event, id) => {
    if (typeof id !== 'string' || !projectFiles) return { success: false, code: 'UNKNOWN', files: [] };
    try {
      return await projectFiles.revert(id);
    } catch (error) {
      return { success: false, error: error?.message ?? 'Could not put the files back', files: [] };
    }
  }));
}

module.exports = { register };
```

Register it in `src/main/ipc/index.js` exactly like the other handlers
(`require` at the top, `projectHandlers.register(ipcMain, ctx);` in the list).

### 3b. `src/main/preload.js`

Add next to the `workspace:` block:

```js
  // The agent's files: a checkpoint per message, and what it changed outside the open tab.
  project: {
    checkpoint: (id) => ipcRenderer.send('project:checkpoint', id),
    revert: (id) => ipcRenderer.invoke('project:revert', id),
    onFileChanged: (callback) => {
      const handler = (event, change) => callback(change);
      ipcRenderer.on('project:file-changed', handler);
      return () => ipcRenderer.removeListener('project:file-changed', handler);
    }
  },
```

### 3c. `src/renderer/renderer.js`

**Tabs the user is not looking at are saved.** In `switchToTab`, the block that
keeps the current tab's content becomes:

```js
    // Save current tab content to state
    if (state.editor && state.activeTabIndex >= 0 && state.openFiles[state.activeTabIndex]) {
        const leaving = state.openFiles[state.activeTabIndex];
        leaving.content = state.editor.getValue();
        // A tab that is not in front is always on disk: that is where the agent
        // and the compiler read it from.
        if (leaving.dirty && state.activeTabIndex !== index) {
            window.electronAPI.file.save(leaving.path, leaving.content)
                .then((res) => { if (res?.success) leaving.dirty = false; })
                .catch(() => {});
        }
    }
```

**The agent changed a file that is not in front.** In `setupUIStateSync()` add:

```js
    window.electronAPI.project.onFileChanged(({ path: filePath, content, created, removed }) => {
        const index = state.openFiles.findIndex(f => samePath(f.path, filePath));
        if (removed) {
            if (index >= 0) closeTab(index);
        } else if (index >= 0) {
            state.openFiles[index].content = content;
            state.openFiles[index].dirty = false;
            // It is the tab in front after all (the user switched to it meanwhile).
            if (index === state.activeTabIndex && state.editor) state.editor.setValue(content);
        }
        if ((created || removed) && state.folderRoot) renderFileTree(state.folderRoot);
    });
```

**Checkpoints.** In `takeCodeSnapshot`:

- `const filePath = state.currentSketch || state.currentFile || null;` becomes
  `const filePath = state.currentFile || state.currentSketch || null;`
  (the code kept is the editor's, so it must be filed under the editor's file).
- Right before `return snapshot.id;` add
  `window.electronAPI.project?.checkpoint(snapshot.id);`

**Revert.** Rename the existing `revertToSnapshot` to `revertLocalSnapshot`
(body unchanged) and add above it:

```js
/**
 * Put the code back as it was before a message. The main process kept every
 * file the agent wrote after it; a message from before the app was restarted
 * falls back to the one file kept in this window.
 */
function revertToSnapshot(id) {
    if (!id || !state.editor) return false;
    window.electronAPI.project.revert(id)
        .then((res) => {
            if (!res?.success) { revertLocalSnapshot(id); return; }
            const names = res.files.length ? res.files.join(', ') : 'nothing the agent changed';
            logToConsole(`✓ Put back: ${names}`, 'info');
            addAIMessage('system', res.files.length ? `Code put back as it was before that message (${names}).` : 'The agent changed no files after that message.');
            if (state.activePanel === 'scm') sourceControl?.refresh();
        })
        .catch(() => revertLocalSnapshot(id));
    return true;
}
```

Every existing caller keeps calling `revertToSnapshot`.

### Tests

New `src/main/ipc/__tests__/projectHandlers.test.js` with a fake `ipcMain`
(`on` and `handle` storing handlers) and a fake `projectFiles`:

1. `project:checkpoint` with `'snap-123'` calls `beginCheckpoint('snap-123')`;
   with `'../x'`, `42` or an 81-character string it does not.
2. `project:revert` returns what `revert` resolves.
3. `project:revert` with a non-string id returns `{ success: false, code: 'UNKNOWN', files: [] }` without calling `revert`.
4. `revert` rejecting returns `{ success: false, error, files: [] }`.

The renderer changes are verified in Task 4 (there is no unit harness for `renderer.js`).

Commit: `Window follows files the agent changes; Revert puts back every file it wrote`

---

## Task 4: end-to-end check in the real app

`scripts/e2e.mjs` drives the built app with a throwaway profile. It already
has a step `'saving a multi-file sketch writes each tab to its own file'` that
creates `tabs/tabs.ino` and `tabs/helper.h`. Add a new step directly after it.
Tools are called without a model through
`window.electronAPI.ai.executeTool(name, args)`, which resolves
`{ success, data }` where `data` is the tool result.

```js
  await step('the agent reads, writes and reverts the files of a sketch, each in its own file', async () => {
    const dir = path.join(sketchbook, 'agentfiles');
    fs.mkdirSync(dir, { recursive: true });
    const INO = '#include "helper.h"\nvoid setup() {}\nvoid loop() {}\n';
    const HEADER = 'int helper();\n';
    fs.writeFileSync(path.join(dir, 'agentfiles.ino'), INO);
    fs.writeFileSync(path.join(dir, 'helper.h'), HEADER);
    await approve(dir);
    const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
    const tool = async (name, args = {}) => {
      const res = await evaluate(`window.electronAPI.ai.executeTool(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
      if (!res?.success) throw new Error(`${name} did not run: ${res?.error}`);
      return res.data;
    };
    await evaluate(`(async () => { await window.impulse.openSketch(${JSON.stringify(dir)}, ${JSON.stringify(path.join(dir, 'agentfiles.ino'))}); await window.impulse.openSketch(null, ${JSON.stringify(path.join(dir, 'helper.h'))}); })()`);
    await sleep(400);

    // Opening a tab that is already open shows its own code, not the front tab's.
    await evaluate(`window.impulse.openSketch(null, ${JSON.stringify(path.join(dir, 'agentfiles.ino'))})`);
    if (await evaluate(`window.state.editor.getValue()`) !== INO) throw new Error('reopening the sketch tab showed another file\'s code');
    await evaluate(`window.impulse.openSketch(null, ${JSON.stringify(path.join(dir, 'helper.h'))})`);
    if (await evaluate(`window.state.editor.getValue()`) !== HEADER) throw new Error('reopening the header tab showed another file\'s code');
    await sleep(400);

    // The header's tab is in front: saving must not touch the sketch.
    await tool('save_sketch');
    if (read('agentfiles.ino') !== INO) throw new Error(`the sketch was overwritten: ${JSON.stringify(read('agentfiles.ino'))}`);

    const listed = await tool('list_files');
    if (listed.files?.map(f => f.file).join() !== 'agentfiles.ino,helper.h') throw new Error(`list_files: ${JSON.stringify(listed)}`);
    if (!listed.files.find(f => f.file === 'helper.h')?.open) throw new Error('helper.h is not marked open');

    const snap = await evaluate(`window.impulse.ai.snapshot('e2e message')`);
    // Another file, on disk and in its tab.
    const replaced = await tool('replace_in_code', { file: 'agentfiles.ino', searchText: 'void loop() {}', replaceText: 'void loop() { helper(); }' });
    if (!replaced.success) throw new Error(`replace_in_code: ${JSON.stringify(replaced)}`);
    if (!read('agentfiles.ino').includes('helper();')) throw new Error('the sketch on disk was not changed');
    await waitFor(`window.state.openFiles.find(f => /agentfiles\\.ino$/.test(f.path))?.content.includes('helper();')`, 5000, 'the sketch tab to show the change');
    // A new file.
    const made = await tool('set_editor_code', { file: 'extra.h', code: '#pragma once\n' });
    if (!made.success || !made.created || read('extra.h') !== '#pragma once\n') throw new Error(`creating extra.h: ${JSON.stringify(made)}`);
    await waitFor(`[...document.querySelectorAll('#fileTree *')].some(e => e.textContent.trim() === 'extra.h')`, 5000, 'extra.h in the file tree');
    // The open file, through the editor.
    await tool('set_editor_code', { code: 'int helper() { return 1; }\n' });
    await waitFor(`window.state.editor.getValue() === 'int helper() { return 1; }\\n'`, 5000, 'the editor to show the new header');
    // Nothing outside the folder.
    const outside = await tool('get_editor_code', { file: '../tabs/tabs.ino' });
    if (outside.success !== false || outside.code !== 'OUTSIDE') throw new Error(`reading outside the folder: ${JSON.stringify(outside)}`);

    // Revert puts all three back.
    await evaluate(`window.impulse.ai.revert(${JSON.stringify(snap)})`);
    await waitFor(`window.state.editor.getValue() === ${JSON.stringify(HEADER)}`, 5000, 'the header to come back in the editor');
    const end = Date.now() + 5000;
    while (Date.now() < end && (read('agentfiles.ino') !== INO || fs.existsSync(path.join(dir, 'extra.h')))) await sleep(200);
    if (read('agentfiles.ino') !== INO) throw new Error('the sketch was not put back');
    if (read('helper.h') !== HEADER) throw new Error('the header was not put back');
    if (fs.existsSync(path.join(dir, 'extra.h'))) throw new Error('the file the agent created was not removed');
  });
```

Adjust selectors only if they do not match the app (for example the file
tree's container id); do not weaken an assertion to make it pass. If an
assertion fails, the app is wrong: fix the code from Tasks 0 to 3.

Run it:

```bash
npm run build:renderer
```
```bash
npm run test:e2e
```

Both ports the script uses must be free (close any running Impulse first).
The new step and the existing `'saving a multi-file sketch…'` step must pass.
Other steps that already failed before your change (check with `git stash`
if unsure) are not yours to fix; list them in the report.

Commit: `e2e: the agent's file tools and Revert on a two-file sketch`

---

## Final verification

1. `npm run lint` and `npm test`: all green.
2. `npm run test:e2e` as above.
3. `CHANGELOG.md`, under `Unreleased`: the fix (agent save could overwrite the
   sketch with another tab's text), the agent now reads, edits and creates
   any file of the sketch folder, Revert covers every file it wrote.
4. Final report: commits, test counts, the e2e result line for the new step,
   anything reverted or not verified, stated plainly.

## Not in this plan

- Showing the agent's change as a diff before it is applied, or opening a tab
  for a file the agent created (the tree shows it; the user opens it).
- Compiling the unsaved editor through the daemon (`source_override`).
- Deleting or renaming files by the agent.
- Streaming the answer, one agent per chat, keeping tool calls in the
  conversation history: the next phase.
- Checkpoints that survive an app restart for more than the one file the
  window already keeps.
