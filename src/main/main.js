import { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, Menu } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store } from './store.js';
import { writeBackup, listBackups, readBackup, EXT } from './backup.js';
import ExcelJS from 'exceljs';
import { balanceteToXlsx } from '../shared/xlsx.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(__dirname, '..');

app.setName('ALSindico');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win;
let store;
let backupStateFile;
const CHECK_EVERY_MS = 10 * 60 * 1000;

function defaultBackupDir() {
  return path.join(os.homedir(), 'Documents', 'ALSindico Backups');
}

function backupConfig() {
  const b = store.load()?.settings?.backup || {};
  return { dir: b.dir || defaultBackupDir(), intervalHours: Number(b.intervalHours) || 24, keep: Number(b.keep) || 30 };
}

function backupState() {
  try { return JSON.parse(fs.readFileSync(backupStateFile, 'utf8')); } catch { return { lastBackupAt: null, lastFile: null, lastError: null }; }
}
function setBackupState(s) {
  fs.writeFileSync(backupStateFile, JSON.stringify({ ...backupState(), ...s }));
}

function doBackup(reason) {
  const data = store.load();
  if (!data) return null;
  const cfg = backupConfig();
  try {
    const file = writeBackup(cfg.dir, data, { keep: cfg.keep, reason, version: app.getVersion() });
    setBackupState({ lastBackupAt: new Date().toISOString(), lastFile: file, lastError: null });
    win?.webContents.send('backup:done', { file, reason });
    return file;
  } catch (e) {
    setBackupState({ lastError: `${new Date().toLocaleString('pt-BR')}: ${e.message}` });
    win?.webContents.send('backup:done', { error: e.message, reason });
    return null;
  }
}

function backupIfDue() {
  if (!store.load()) return;
  const { intervalHours } = backupConfig();
  const last = backupState().lastBackupAt;
  if (!last || Date.now() - Date.parse(last) >= intervalHours * 3600 * 1000) doBackup('automático');
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    title: 'ALSindico',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#f6f7f9',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.loadURL('app://local/renderer/index.html');
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function buildMenu() {
  const template = [
    { label: 'ALSindico', submenu: [{ role: 'about', label: 'Sobre o ALSindico' }, { type: 'separator' }, { role: 'hide', label: 'Ocultar' }, { role: 'hideOthers', label: 'Ocultar outros' }, { type: 'separator' }, { role: 'quit', label: 'Encerrar ALSindico' }] },
    { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, { type: 'separator' }, { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] },
    { label: 'Visualizar', submenu: [{ role: 'reload', label: 'Recarregar' }, { role: 'toggleDevTools', label: 'Ferramentas do desenvolvedor' }, { type: 'separator' }, { role: 'resetZoom', label: 'Tamanho real' }, { role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Tela cheia' }] },
    { label: 'Janela', submenu: [{ role: 'minimize', label: 'Minimizar' }, { role: 'zoom', label: 'Zoom' }, { role: 'close', label: 'Fechar' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function decode(buf) {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (!utf8.includes('�')) return utf8;
  return new TextDecoder('latin1').decode(buf);
}

function registerIpc() {
  ipcMain.handle('db:load', () => store.load());
  ipcMain.handle('db:save', (_e, data) => { store.save(data); return true; });

  ipcMain.handle('statement:open', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Selecione o extrato do Banco Inter',
      properties: ['openFile'],
      filters: [{ name: 'Extrato (CSV ou OFX)', extensions: ['csv', 'ofx', 'txt'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    return { name: path.basename(file), text: decode(fs.readFileSync(file)) };
  });

  ipcMain.handle('backup:now', () => {
    const file = doBackup('manual');
    if (!file) throw new Error(backupState().lastError || 'Falha ao gerar backup');
    return file;
  });
  ipcMain.handle('backup:list', () => {
    const cfg = backupConfig();
    return { ...cfg, defaultDir: defaultBackupDir(), state: backupState(), files: listBackups(cfg.dir) };
  });
  ipcMain.handle('backup:chooseDir', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Pasta para salvar os backups', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('backup:pickFile', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Escolha o arquivo de backup',
      defaultPath: backupConfig().dir,
      properties: ['openFile'],
      filters: [{ name: 'Backup ALSindico', extensions: [EXT.slice(1), 'json'] }],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('backup:read', (_e, file) => {
    const { data, createdAt } = readBackup(file);
    return { createdAt, condoName: data.settings?.condoName, transactions: data.transactions.length, units: data.units?.length || 0 };
  });
  ipcMain.handle('backup:restore', (_e, file) => {
    const { data } = readBackup(file);
    doBackup('antes de restaurar');
    store.save(data);
    return true;
  });

  ipcMain.handle('export:pdf', async (_e, html, name) => {
    const r = process.env.ALSINDICO_SMOKE
      ? { filePath: path.join(process.env.ALSINDICO_SMOKE, name + '.pdf') }
      : await dialog.showSaveDialog(win, { title: 'Salvar balancete em PDF', defaultPath: path.join(app.getPath('documents'), name + '.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return null;
    const tmp = path.join(app.getPath('temp'), `alsindico-${Date.now()}.html`);
    fs.writeFileSync(tmp, html);
    const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
    try {
      await pw.loadFile(tmp);
      const pdf = await pw.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 } });
      fs.writeFileSync(r.filePath, pdf);
    } finally {
      pw.destroy();
      fs.rmSync(tmp, { force: true });
    }
    if (!process.env.ALSINDICO_SMOKE) shell.openPath(r.filePath);
    return r.filePath;
  });

  ipcMain.handle('export:xlsx', async (_e, payload, name) => {
    const r = process.env.ALSINDICO_SMOKE
      ? { filePath: path.join(process.env.ALSINDICO_SMOKE, name + '.xlsx') }
      : await dialog.showSaveDialog(win, { title: 'Salvar balancete em Excel', defaultPath: path.join(app.getPath('documents'), name + '.xlsx'), filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
    if (r.canceled || !r.filePath) return null;
    const buf = await balanceteToXlsx(ExcelJS, payload);
    fs.writeFileSync(r.filePath, Buffer.from(buf));
    if (!process.env.ALSINDICO_SMOKE) shell.openPath(r.filePath);
    return r.filePath;
  });

  ipcMain.handle('shell:show', (_e, p) => { if (fs.existsSync(p)) shell.showItemInFolder(p); else shell.openPath(path.dirname(p)); });
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), dataFile: store.file }));
}

app.whenReady().then(() => {
  const userDir = process.env.ALSINDICO_DATA_DIR || app.getPath('userData');
  store = new Store(userDir);
  backupStateFile = path.join(userDir, 'estado-backup.json');

  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(SRC, decodeURIComponent(pathname)));
    if (!file.startsWith(SRC + path.sep)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  registerIpc();
  buildMenu();
  createWindow();
  if (process.env.ALSINDICO_SMOKE) runSmoke(process.env.ALSINDICO_SMOKE);

  setTimeout(backupIfDue, 5000);
  setInterval(backupIfDue, CHECK_EVERY_MS);

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

// Teste automatizado: percorre as telas e salva screenshots (ALSINDICO_SMOKE=<pasta>).
async function runSmoke(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const wc = win.webContents;
  wc.on('console-message', (e) => console.log(`[renderer:${e.level}] ${e.message}`));
  if (process.env.ALSINDICO_SMOKE_STATEMENT) {
    ipcMain.removeHandler('statement:open');
    ipcMain.handle('statement:open', () => {
      const f = process.env.ALSINDICO_SMOKE_STATEMENT;
      return { name: path.basename(f), text: decode(fs.readFileSync(f)) };
    });
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await new Promise((r) => wc.once('did-finish-load', r));
  await wait(1200);
  const steps = (process.env.ALSINDICO_SMOKE_STEPS || 'inicio,lancamentos,importar,apartamentos,investimentos,balancete,config').split(',');
  for (const step of steps) {
    const [view, action] = step.split(':');
    await wc.executeJavaScript(`document.querySelector('.nav a[data-view="${view}"]').click()`);
    await wait(700);
    if (action) await wc.executeJavaScript(action.replace(/~/g, ','));
    await wait(900);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(outDir, `${steps.indexOf(step)}-${view}.png`), img.toPNG());
    const err = await wc.executeJavaScript(`document.querySelector('.alert.error')?.textContent || ''`);
    if (err) console.log(`[smoke] ${view}: ${err}`);
  }
  console.log('[smoke] done');
  app.quit();
}

let quitting = false;
app.on('before-quit', () => {
  if (quitting || !store) return;
  quitting = true;
  const last = backupState().lastBackupAt;
  if (store.changedAt && (!last || store.changedAt > Date.parse(last))) doBackup('ao fechar');
});

app.on('window-all-closed', () => app.quit());
