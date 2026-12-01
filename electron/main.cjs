const { app, BrowserWindow, shell, safeStorage, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// Only one copy of the app at a time
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;

// Gemini key saved on this PC, encrypted with Windows DPAPI (Electron safeStorage)
function makeKeyStore() {
  const file = path.join(app.getPath('userData'), 'gemini-key.bin');
  return {
    load() {
      if (!fs.existsSync(file) || !safeStorage.isEncryptionAvailable()) return '';
      return safeStorage.decryptString(fs.readFileSync(file));
    },
    save(key) {
      if (!safeStorage.isEncryptionAvailable()) return;
      fs.writeFileSync(file, safeStorage.encryptString(key));
    },
    clear() {
      try { fs.unlinkSync(file); } catch {}
    },
  };
}

async function createWindow() {
  process.env.NODE_ENV = 'production';
  process.env.DENGBEJ_MANUAL_START = 'true';
  process.env.DENGBEJ_APP_ROOT = app.getAppPath();
  process.env.DENGBEJ_LOG_DIR = path.join(app.getPath('userData'), 'logs');
  globalThis.__dengbejKeyStore = makeKeyStore();

  const serverPath = path.join(app.getAppPath(), 'dist-server', 'server.cjs');
  const { startServer } = require(serverPath);
  const port = await startServer(0);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 960,
    minHeight: 680,
    backgroundColor: '#020617',
    autoHideMenuBar: true,
    title: 'Dengbêj · دەنگبێژ',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // Right-click menu with copy / paste / select all (useful for editing transcripts)
  mainWindow.webContents.on('context-menu', (_e, params) => {
    Menu.buildFromTemplate([
      { role: 'cut', enabled: params.editFlags.canCut },
      { role: 'copy', enabled: params.editFlags.canCopy },
      { role: 'paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll' },
    ]).popup();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  await mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(createWindow).catch((error) => {
  console.error(error);
  app.quit();
});

// Remove temporary audio/video copies when the app closes
app.on('will-quit', () => {
  try {
    fs.rmSync(path.join(os.tmpdir(), 'dengbej-media'), { recursive: true, force: true });
  } catch {}
});

app.on('window-all-closed', () => app.quit());
