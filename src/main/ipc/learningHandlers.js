/**
 * Learning from fixes, as the window sees it: whether fixes are shared with
 * Impulse Cloud (an account-menu switch), what is kept on this computer, and
 * how the simulator's check of the agent's sketch ended.
 * @module main/ipc/learningHandlers
 */
const { withDebugLog } = require('../utils/logger');
const { schemas, parseOrDefault } = require('./schemas');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ learning: { status: () => object, setShare: (on: boolean) => Promise<object> } | null }} ctx
 */
function register(ipcMain, ctx) {
  ipcMain.handle('learning:status', withDebugLog('learning:status', async () => {
    if (!ctx.learning) return { success: false, error: 'Learning is not set up.' };
    return { success: true, data: ctx.learning.status() };
  }));
  ipcMain.handle('learning:set-share', withDebugLog('learning:set-share', async (event, share) => {
    if (!ctx.learning) return { success: false, error: 'Learning is not set up.' };
    return { success: true, data: await ctx.learning.setShare(share === true) };
  }));
  ipcMain.handle('learning:set-share-projects', withDebugLog('learning:set-share-projects', async (event, share) => {
    if (!ctx.learning) return { success: false, error: 'Learning is not set up.' };
    return { success: true, data: ctx.learning.setShareProjects(share === true) };
  }));
  ipcMain.handle('learning:checked', withDebugLog('learning:checked', async (event, check) => {
    const parsed = parseOrDefault(schemas.learningChecked, check ?? {}, { success: false, error: 'Invalid check.' });
    if (!parsed.ok) return parsed.defaultResult;
    if (!ctx.learning) return { success: false, error: 'Learning is not set up.' };
    ctx.learning.checked(parsed.data);
    return { success: true };
  }));
}

module.exports = { register };
