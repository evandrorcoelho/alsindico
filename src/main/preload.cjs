const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: 'desktop',
  loadDb: () => ipcRenderer.invoke('db:load'),
  saveDb: (db) => ipcRenderer.invoke('db:save', db),
  openStatement: () => ipcRenderer.invoke('statement:open'),
  backupNow: () => ipcRenderer.invoke('backup:now'),
  listBackups: () => ipcRenderer.invoke('backup:list'),
  chooseBackupDir: () => ipcRenderer.invoke('backup:chooseDir'),
  pickBackupFile: () => ipcRenderer.invoke('backup:pickFile'),
  readBackup: (file) => ipcRenderer.invoke('backup:read', file),
  restoreBackup: (file) => ipcRenderer.invoke('backup:restore', file),
  exportPdf: (doc, name) => ipcRenderer.invoke('export:pdf', doc.html, name),
  exportXlsx: (payload, name) => ipcRenderer.invoke('export:xlsx', payload, name),
  showInFolder: (p) => ipcRenderer.invoke('shell:show', p),
  info: () => ipcRenderer.invoke('app:info'),
  onBackupDone: (cb) => ipcRenderer.on('backup:done', (_e, info) => cb(info)),
});
