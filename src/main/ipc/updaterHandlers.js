/**
 * Auto-update IPC handlers. The updater is optional: without it the handlers
 * answer "nothing available" instead of failing.
 * @module main/ipc/updaterHandlers
 */

const unavailable = { success: false, error: 'Updater not available' };

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ updaterService: import('../services/autoUpdater') | null }} ctx
 */
function register(ipcMain, { updaterService }) {
  ipcMain.handle('updater:check', async () => (updaterService ? updaterService.checkForUpdates() : { available: false }));
  ipcMain.handle('updater:download', async () => (updaterService ? updaterService.downloadUpdate() : unavailable));
  ipcMain.handle('updater:install', () => (updaterService ? updaterService.quitAndInstall() : unavailable));
}

module.exports = { register };
