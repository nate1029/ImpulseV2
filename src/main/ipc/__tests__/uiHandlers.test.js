/**
 * ui:update-editor-code now carries the file path alongside the text.
 */
const { register } = require('../uiHandlers');

function makeCtx() {
  const handlers = {};
  const ipcMain = { on: (name, fn) => { handlers[name] = fn; }, handle: () => {} };
  const uiState = { editorCode: '', editorPath: null, editorRev: 0, lastEditBy: null };
  register(ipcMain, { uiState });
  return { handlers, uiState };
}

describe('ui:update-editor-code with filePath', () => {
  it('sets editorCode, editorPath and bumps editorRev', () => {
    const { handlers, uiState } = makeCtx();
    handlers['ui:update-editor-code']({}, 'a', '/x/a.ino');
    expect(uiState.editorCode).toBe('a');
    expect(uiState.editorPath).toBe('/x/a.ino');
    expect(uiState.editorRev).toBe(1);
  });

  it('same text with a different path bumps editorRev and updates editorPath', () => {
    const { handlers, uiState } = makeCtx();
    handlers['ui:update-editor-code']({}, 'a', '/x/a.ino');
    const rev = uiState.editorRev;
    handlers['ui:update-editor-code']({}, 'a', '/x/b.h');
    expect(uiState.editorPath).toBe('/x/b.h');
    expect(uiState.editorRev).toBe(rev + 1);
  });

  it('same text and path again does not bump editorRev', () => {
    const { handlers, uiState } = makeCtx();
    handlers['ui:update-editor-code']({}, 'a', '/x/a.ino');
    const rev = uiState.editorRev;
    handlers['ui:update-editor-code']({}, 'a', '/x/a.ino');
    expect(uiState.editorRev).toBe(rev);
  });

  it('a missing path sets editorPath to null', () => {
    const { handlers, uiState } = makeCtx();
    handlers['ui:update-editor-code']({}, 'a', undefined);
    expect(uiState.editorPath).toBeNull();
    expect(uiState.editorCode).toBe('a');
  });

  it('with lastEditBy agent-pending, the echo sets it to agent and not user', () => {
    const { handlers, uiState } = makeCtx();
    uiState.lastEditBy = 'agent-pending';
    handlers['ui:update-editor-code']({}, 'new', '/x/a.ino');
    expect(uiState.lastEditBy).toBe('agent');
  });
});
