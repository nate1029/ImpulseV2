const { register } = require('../projectHandlers');

function makeCtx() {
  const handlers = {};
  const ipcMain = { on: (name, fn) => { handlers[name] = fn; }, handle: (name, fn) => { handlers[name] = fn; } };
  const projectFiles = {
    beginCheckpoint: jest.fn(),
    revert: jest.fn().mockResolvedValue({ success: true, files: ['tabs.ino'] }),
  };
  register(ipcMain, { projectFiles });
  return { handlers, projectFiles };
}

describe('project:checkpoint', () => {
  it('calls beginCheckpoint for a valid id', () => {
    const { handlers, projectFiles } = makeCtx();
    handlers['project:checkpoint']({}, 'snap-123');
    expect(projectFiles.beginCheckpoint).toHaveBeenCalledWith('snap-123');
  });

  it('ignores path-traversal ids', () => {
    const { handlers, projectFiles } = makeCtx();
    handlers['project:checkpoint']({}, '../x');
    expect(projectFiles.beginCheckpoint).not.toHaveBeenCalled();
  });

  it('ignores numeric id', () => {
    const { handlers, projectFiles } = makeCtx();
    handlers['project:checkpoint']({}, 42);
    expect(projectFiles.beginCheckpoint).not.toHaveBeenCalled();
  });

  it('ignores 81-character id', () => {
    const { handlers, projectFiles } = makeCtx();
    handlers['project:checkpoint']({}, 'a'.repeat(81));
    expect(projectFiles.beginCheckpoint).not.toHaveBeenCalled();
  });
});

describe('project:revert', () => {
  it('returns what revert resolves', async () => {
    const { handlers } = makeCtx();
    const result = await handlers['project:revert']({}, 'snap-123');
    expect(result).toEqual({ success: true, files: ['tabs.ino'] });
  });

  it('non-string id returns UNKNOWN without calling revert', async () => {
    const { handlers, projectFiles } = makeCtx();
    const result = await handlers['project:revert']({}, 42);
    expect(result).toEqual({ success: false, code: 'UNKNOWN', files: [] });
    expect(projectFiles.revert).not.toHaveBeenCalled();
  });

  it('revert rejecting returns error result', async () => {
    const { handlers, projectFiles } = makeCtx();
    projectFiles.revert.mockRejectedValueOnce(new Error('disk full'));
    const result = await handlers['project:revert']({}, 'snap-123');
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/disk full/);
    expect(result.files).toEqual([]);
  });
});
