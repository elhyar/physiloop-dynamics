const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// Enforce unique isolated app identity & userData directory so previous installations are never overwritten
app.setName('PhysiLoop Dynamics 2026');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.physiloop.dynamics2026');
}
const isolatedUserData = path.join(app.getPath('appData'), 'physiloop-dynamics-2026');
app.setPath('userData', isolatedUserData);

function getLocalProjectFolder() {
  const docsDir = app.getPath('documents');
  const folder = path.join(docsDir, 'PhysiLoop Dynamics 2026', 'Projects');
  if (!fs.existsSync(folder)) {
    fs.mkdirSync(folder, { recursive: true });
  }
  return folder;
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1024,
    minHeight: 720,
    title: 'PhysiLoop Dynamics 2026',
    icon: path.join(__dirname, '..', 'dist', 'icon.ico'),
    backgroundColor: '#14161A',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // Keep offline deterministic MP4 encoding running at full speed
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  const devServerUrl = !app.isPackaged && process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    win.loadURL(devServerUrl);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

ipcMain.handle('physiloop:get-project-folder', async () => {
  return getLocalProjectFolder();
});

ipcMain.handle('physiloop:open-project-folder', async () => {
  const folder = getLocalProjectFolder();
  const err = await shell.openPath(folder);
  return { ok: !err, path: folder, error: err || undefined };
});

ipcMain.handle('physiloop:save-exported-artifacts', async (_event, payload) => {
  try {
    const folder = getLocalProjectFolder();
    const safeVideoName = path.basename(payload.mp4Filename);
    const safeRecordName = path.basename(payload.recordFilename);

    const videoPath = path.join(folder, safeVideoName);
    const recordPath = path.join(folder, safeRecordName);

    fs.writeFileSync(videoPath, Buffer.from(payload.mp4Bytes));
    fs.writeFileSync(recordPath, payload.recordJson, 'utf8');

    return {
      ok: true,
      savedVideoPath: videoPath,
      savedRecordPath: recordPath,
      folderPath: folder,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
});

app.whenReady().then(() => {
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
