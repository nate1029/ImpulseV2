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
