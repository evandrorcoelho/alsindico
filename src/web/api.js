// Implementação de window.api para o artefato do Claude: dados no banco `db` do artefato,
// backups automáticos guardados no próprio banco, e arquivos entregues pelo `downloads`.
import { lib } from '../renderer/fileio.js';
import { balancetePdf } from '../renderer/pdfdoc.js';
import { balanceteToXlsx } from '../shared/xlsx.js';

const CONFIG = 'condo/config';
const BACKUP_STATE = 'condo/backupstate';
const TX = 'tx';
const BACKUPS = 'backups';
const CHUNK = 90000; // caracteres por parte de backup (documentos têm limite de 256 KiB)
const CHECK_EVERY_MS = 10 * 60 * 1000;
const APP_VERSION = '1.1.0';

function errMsg(e) {
  if (!e) return 'Erro desconhecido';
  if (e.code === 'quota_exceeded') return 'O armazenamento do app está cheio. Apague backups antigos em Configurações.';
  if (e.code === 'invalid_argument') return 'Você não tem permissão para alterar estes dados (peça acesso de editor ao dono).';
  if (e.code === 'declined') return 'Download cancelado.';
  return e.message || String(e);
}

async function retry(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e?.code !== 'unavailable') throw e;
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
    return fn();
  }
}

/** Executa tarefas com no máximo `n` em paralelo (cada uma num documento diferente). */
async function pool(tasks, n = 4) {
  let i = 0;
  const run = async () => { while (i < tasks.length) { const t = tasks[i++]; await t(); } };
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, run));
}

export async function makeWebApi() {
  const db = await window.claude?.use?.('db');
  const downloads = await window.claude?.use?.('downloads');
  if (!db) return null;

  const saved = { config: null, tx: new Map() };
  let chain = Promise.resolve();
  const listeners = [];
  let current = null; // último banco carregado/salvo (para os backups)

  async function readAllTx() {
    const out = new Map();
    let from = null;
    for (;;) {
      let q = db.collection(TX).orderBy('date').limit(1000);
      if (from) q = q.where('date', '>=', from);
      const snap = await retry(() => q.get());
      let added = 0;
      for (const d of snap.docs) if (!out.has(d.id)) { out.set(d.id, d.data()); added++; }
      if (snap.size < 1000 || !added) break;
      from = snap.docs[snap.docs.length - 1].data().date;
    }
    return [...out.values()];
  }

  function splitConfig(data) {
    const { transactions, ...config } = data;
    return { config, transactions: transactions || [] };
  }

  async function writeAll(data) {
    const { config, transactions } = splitConfig(data);
    const cfgJson = JSON.stringify(config);
    const tasks = [];
    const ids = new Set();
    for (const t of transactions) {
      ids.add(t.id);
      const j = JSON.stringify(t);
      if (saved.tx.get(t.id) === j) continue;
      tasks.push(async () => { await retry(() => db.collection(TX).doc(t.id).set(JSON.parse(j))); saved.tx.set(t.id, j); });
    }
    for (const id of [...saved.tx.keys()]) {
      if (ids.has(id)) continue;
      tasks.push(async () => { await retry(() => db.collection(TX).doc(id).delete()); saved.tx.delete(id); });
    }
    await pool(tasks);
    if (cfgJson !== saved.config) {
      await retry(() => db.doc(CONFIG).set(JSON.parse(cfgJson)));
      saved.config = cfgJson;
    }
  }

  async function getBackupState() {
    const s = await retry(() => db.doc(BACKUP_STATE).get());
    return s.exists ? { ...s.data() } : {};
  }
  async function setBackupState(patch) {
    const cur = await getBackupState();
    await retry(() => db.doc(BACKUP_STATE).set({ ...cur, ...patch }));
  }

  async function listSnapshots() {
    const snap = await retry(() => db.collection(BACKUPS).orderBy('createdAt', 'desc').limit(200).get());
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  async function deleteSnapshot(id) {
    const meta = await retry(() => db.collection(BACKUPS).doc(id).get());
    const parts = meta.exists ? meta.data().parts || 0 : 0;
    for (let i = 0; i < parts; i++) await retry(() => db.doc(`${BACKUPS}/${id}/parts/p${i}`).delete());
    await retry(() => db.collection(BACKUPS).doc(id).delete());
  }

  async function makeSnapshot(reason) {
    if (!current) return null;
    const json = JSON.stringify(current);
    const id = 'b' + Date.now().toString(36);
    const parts = Math.ceil(json.length / CHUNK);
    for (let i = 0; i < parts; i++) {
      await retry(() => db.doc(`${BACKUPS}/${id}/parts/p${i}`).set({ i, chunk: json.slice(i * CHUNK, (i + 1) * CHUNK) }));
    }
    const createdAt = new Date().toISOString();
    await retry(() => db.collection(BACKUPS).doc(id).set({ createdAt, reason, parts, size: json.length, transactions: current.transactions.length, condoName: current.settings?.condoName || '' }));
    await setBackupState({ lastBackupAt: createdAt, lastError: null });
    const keep = Number(current.settings?.backup?.keep) || 30;
    const all = await listSnapshots();
    for (const old of all.slice(keep)) await deleteSnapshot(old.id);
    return { id, createdAt };
  }

  async function readSnapshot(id) {
    const meta = await retry(() => db.collection(BACKUPS).doc(id).get());
    if (!meta.exists) throw new Error('Backup não encontrado');
    const { parts } = meta.data();
    let json = '';
    for (let i = 0; i < parts; i++) {
      const p = await retry(() => db.doc(`${BACKUPS}/${id}/parts/p${i}`).get());
      if (!p.exists) throw new Error('Backup incompleto');
      json += p.data().chunk;
    }
    return JSON.parse(json);
  }

  async function backupIfDue() {
    if (!current || !current.transactions?.length) return;
    const hours = Number(current.settings?.backup?.intervalHours) || 24;
    const st = await getBackupState();
    if (st.lastBackupAt && Date.now() - Date.parse(st.lastBackupAt) < hours * 3600 * 1000) return;
    try {
      await makeSnapshot('automático');
      listeners.forEach((cb) => cb({ reason: 'automático' }));
    } catch (e) {
      await setBackupState({ lastError: `${new Date().toLocaleString('pt-BR')}: ${errMsg(e)}` }).catch(() => {});
      listeners.forEach((cb) => cb({ error: errMsg(e), reason: 'automático' }));
    }
  }

  async function save(filename, data) {
    if (!downloads) throw new Error('Este visualizador não permite baixar arquivos. Abra o artefato no claude.ai em um navegador.');
    try {
      await downloads.save({ filename, data });
      return filename;
    } catch (e) {
      if (e?.code === 'declined') return null;
      throw new Error(errMsg(e));
    }
  }

  function validateBackup(payload) {
    const data = payload?.app === 'ALSindico' ? payload.data : payload;
    if (!data || !Array.isArray(data.transactions) || !data.settings) throw new Error('Arquivo não é um backup válido do ALSindico.');
    return data;
  }

  async function replaceAll(data) {
    await makeSnapshot('antes de restaurar').catch(() => {});
    await writeAll(data);
    current = data;
  }

  const api = {
    platform: 'web',
    async loadDb() {
      const cfg = await retry(() => db.doc(CONFIG).get());
      if (!cfg.exists) return null;
      const config = cfg.data();
      saved.config = JSON.stringify(config);
      const transactions = await readAllTx();
      for (const t of transactions) saved.tx.set(t.id, JSON.stringify(t));
      current = { ...config, transactions };
      setTimeout(backupIfDue, 4000);
      setInterval(backupIfDue, CHECK_EVERY_MS);
      return current;
    },
    saveDb(data) {
      const snapshot = JSON.parse(JSON.stringify(data));
      chain = chain.then(() => writeAll(snapshot)).then(() => { current = snapshot; });
      const p = chain;
      chain = chain.catch(() => {});
      return p.catch((e) => { throw new Error(errMsg(e)); });
    },
    async listBackups() {
      const st = await getBackupState();
      const b = current?.settings?.backup || {};
      return {
        mode: 'web',
        intervalHours: Number(b.intervalHours) || 24,
        keep: Number(b.keep) || 30,
        dir: 'guardados neste app',
        state: st,
        snapshots: await listSnapshots(),
      };
    },
    async backupNow() {
      await chain;
      const r = await makeSnapshot('manual');
      return r ? `Backup de ${new Date(r.createdAt).toLocaleString('pt-BR')}` : null;
    },
    async downloadBackup() {
      await chain;
      const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', 'h');
      const body = JSON.stringify({ app: 'ALSindico', appVersion: APP_VERSION, reason: 'arquivo', createdAt: new Date().toISOString(), data: current }, null, 1);
      const r = await save(`ALSindico-backup-${stamp}.json`, body);
      if (r) await setBackupState({ lastFileAt: new Date().toISOString() });
      return r;
    },
    async readBackupFile(file) {
      const data = validateBackup(JSON.parse(await file.text()));
      return { data, createdAt: null, condoName: data.settings?.condoName, transactions: data.transactions.length, units: data.units?.length || 0 };
    },
    async readSnapshotMeta(id) {
      const data = await readSnapshot(id);
      return { data, condoName: data.settings?.condoName, transactions: data.transactions.length, units: data.units?.length || 0 };
    },
    async restoreData(data) {
      await chain;
      await replaceAll(validateBackup(data));
      return current;
    },
    deleteSnapshot,
    async exportPdf({ grid, labels, opts }, name) {
      await lib('jspdf');
      const buf = balancetePdf(window.jspdf.jsPDF, grid, labels, opts);
      return save(`${name}.pdf`, buf);
    },
    async exportXlsx(payload, name) {
      await lib('exceljs');
      const buf = await balanceteToXlsx(window.ExcelJS, payload);
      return save(`${name}.xlsx`, buf);
    },
    info: async () => ({ version: APP_VERSION, dataFile: 'banco de dados deste artefato (só o dono e editores acessam)' }),
    onBackupDone: (cb) => listeners.push(cb),
  };
  return api;
}
