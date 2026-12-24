/**
 * Folder dialog IPC handlers.
 * @module main/ipc/dialogHandlers
 */

const { withDebugLog } = require('../utils/logger');
const { approveDirectory } = require('../utils/pathValidator');

/**
 * Register dialog IPC handlers.
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ mainWindow: import('electron').BrowserWindow | null, dialog: import('electron').Dialog }} ctx
 */
function register(ipcMain, ctx) {
  const { mainWindow, dialog, workspace } = ctx;
  const remember = (folder) => { if (workspace) workspace.addRecent(folder); };

  ipcMain.handle('workspace:migrate-legacy-session', withDebugLog('workspace:migrate-legacy-session', async (event, folderPaths) => {
    return { success: true, approved: workspace ? workspace.migrateLegacySession(folderPaths) : [] };
  }));

  ipcMain.handle('dialog:open-folder', withDebugLog('dialog:open-folder', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Open Folder (Sketchbook or Project)',
        properties: ['openDirectory']
      });
      if (result.canceled) return { success: false, canceled: true };
      const folderPath = result.filePaths?.[0] ?? null;
      // Approve the opened folder for subsequent file operations
      if (folderPath) {
        approveDirectory(folderPath);
        remember(folderPath);
      }
      return { success: true, folderPath };
    } catch (error) {
      return { success: false, error: error?.message ?? 'Dialog failed' };
    }
  }));
}

module.exports = { register };
