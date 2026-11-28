// Backup recorrente: grava arquivos .alsindico (JSON) numa pasta escolhida e mantém os N mais recentes.
import fs from 'node:fs';
import path from 'node:path';

export const EXT = '.alsindico';

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function writeBackup(dir, data, { keep = 30, reason = 'manual', version = '1' } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `ALSindico-backup-${stamp()}${EXT}`);
  const payload = { app: 'ALSindico', appVersion: version, reason, createdAt: new Date().toISOString(), data };
  fs.writeFileSync(file + '.tmp', JSON.stringify(payload, null, 1));
  fs.renameSync(file + '.tmp', file);
  prune(dir, keep);
  return file;
}

export function listBackups(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('ALSindico-backup-') && f.endsWith(EXT))
    .map((f) => {
      const full = path.join(dir, f);
      const st = fs.statSync(full);
      return { file: full, name: f, size: st.size, mtime: st.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

function prune(dir, keep) {
  if (!keep || keep < 1) return;
  for (const b of listBackups(dir).slice(keep)) {
    try { fs.unlinkSync(b.file); } catch { /* ignora */ }
  }
}

export function readBackup(file) {
  const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
  const data = payload?.app === 'ALSindico' ? payload.data : payload;
  if (!data || !Array.isArray(data.transactions) || !data.settings) throw new Error('Arquivo não é um backup válido do ALSindico.');
  return { data, createdAt: payload.createdAt || null };
}
