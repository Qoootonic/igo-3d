// Windows版（Electron）のメインプロセス。
// Web版と同じ dist/ を読み込む（ネット接続なしで動作）。
// 起動時に GitHub Releases の新しい版を確認し、あれば裏でダウンロードして更新する（自動アップデート）。
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 480,
    backgroundColor: '#0e0c0a',
    title: 'igo-3d',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // 外部リンクは既定のブラウザで開く
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  // F11 で全画面、F12 で開発者ツール
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') win.setFullScreen(!win.isFullScreen());
    if (input.key === 'F12') win.webContents.toggleDevTools();
  });
}

// 棋譜ファイル（SGF）の書き出し
ipcMain.handle('igo:save-file', async (_e, { name, text }) => {
  const r = await dialog.showSaveDialog(win, {
    title: '棋譜ファイルに書き出す',
    defaultPath: path.join(app.getPath('documents'), name),
    filters: [{ name: '棋譜ファイル (SGF)', extensions: ['sgf'] }],
  });
  if (r.canceled || !r.filePath) return false;
  await fs.writeFile(r.filePath, text, 'utf8');
  return true;
});

// 棋譜ファイルの読み込み
ipcMain.handle('igo:open-file', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '棋譜ファイルを読み込む',
    defaultPath: app.getPath('documents'),
    properties: ['openFile'],
    filters: [
      { name: '棋譜ファイル (SGF)', extensions: ['sgf'] },
      { name: 'すべてのファイル', extensions: ['*'] },
    ],
  });
  if (r.canceled || !r.filePaths.length) return null;
  return fs.readFile(r.filePaths[0], 'utf8');
});

ipcMain.on('igo:quit', () => app.quit());

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
// ---------------- 自動アップデート ----------------
// インストールした版だけで動かす。ネットにつながっていないときは何もしない（そのまま遊べる）
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  autoUpdater.autoDownload = true; // 新しい版があれば裏でダウンロード
  autoUpdater.autoInstallOnAppQuit = true; // 「あとで」を選んでも、終了時に入れ替える
  autoUpdater.on('error', () => {}); // オフラインなどの失敗は気にしない
  autoUpdater.on('update-downloaded', async (info) => {
    if (!win) return;
    const r = await dialog.showMessageBox(win, {
      type: 'info',
      title: 'アップデート',
      message: `新しい版（v${info.version}）の準備ができました。`,
      detail: '今すぐ再起動して更新しますか？\n「あとで」を選ぶと、アプリを終了したときに更新されます。\n対局中の内容は自動保存されています。',
      buttons: ['今すぐ再起動', 'あとで'],
      defaultId: 0,
      cancelId: 1,
    });
    if (r.response === 0) {
      // 自動保存を確実に書き出してから入れ替える
      try {
        await win.webContents.executeJavaScript('window.__igoFlushSave && window.__igoFlushSave()');
      } catch {}
      autoUpdater.quitAndInstall(true, true);
    }
  });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 5000); // 起動直後の表示を邪魔しないよう少し待つ
  setInterval(check, 6 * 60 * 60 * 1000); // つけっぱなしでも6時間ごとに確認
}

app.whenReady().then(() => {
  createWindow();
  setupAutoUpdate();
});
app.on('window-all-closed', () => app.quit());
