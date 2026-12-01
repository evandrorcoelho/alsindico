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

/** JSON com chaves ordenadas: o banco não preserva a ordem das chaves, então a comparação usa esta forma. */
export function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : stable(x))).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}

export const STALE_MSG = 'Os dados do condomínio foram alterados em outra aba, em outro aparelho ou pelo Claude. '
  + 'Para não apagar essas mudanças, esta tela parou de salvar. Recarregue os dados para continuar '
  + '(o que você alterou aqui depois disso não foi salvo).';

class StaleError extends Error {
  constructor() { super(STALE_MSG); this.code = 'stale'; }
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

  // `saved` guarda (em JSON estável) o que esta tela sabe que está no banco; `mine`, tudo o que esta tela
  // gravou ("id|json", ou "id|null" para exclusões), para reconhecer os próprios ecos que chegam atrasados.
  const saved = { config: null, tx: new Map() };
  const mine = new Set();
  const remember = (key) => { mine.add(key); if (mine.size > 2000) mine.delete(mine.values().next().value); };
  let chain = Promise.resolve();
  const listeners = [];
  const staleListeners = [];
  let stale = false;
  let unsubs = [];
  let timersStarted = false;
  let current = null; // último banco carregado/salvo (para os backups)

  function markStale() {
    if (stale) return;
    stale = true;
    staleListeners.forEach((cb) => cb(STALE_MSG));
  }

  /** Avisa quando outra aba/aparelho (ou o Claude) muda os dados que esta tela carregou. */
  function watch() {
    unsubs.forEach((u) => u());
    const onErr = (e) => console.warn('acompanhamento do banco:', e);
    unsubs = [
      db.doc(CONFIG).onSnapshot((snap) => {
        if (snap.metadata.fromCache) return;
        const j = snap.exists ? stable(snap.data()) : null;
        if (j !== saved.config && !mine.has(`${CONFIG}|${j}`)) markStale();
      }, onErr),
      db.collection(TX).onSnapshot((snap) => {
        if (snap.metadata.fromCache) return; // cópia antiga/parcial: espera a resposta definitiva
        const seen = new Set();
        for (const d of snap.docs) {
          seen.add(d.id);
          const j = stable(d.data());
          if (j !== saved.tx.get(d.id) && !mine.has(`${d.id}|${j}`)) markStale();
        }
        for (const id of saved.tx.keys()) if (!seen.has(id) && !mine.has(`${id}|null`)) markStale();
      }, onErr),
    ];
  }

  /** Antes de gravar, confere se o banco ainda está como esta tela o carregou. */
  async function assertFresh(txIdsToTouch) {
    if (stale) throw new StaleError();
    const cfg = await retry(() => db.doc(CONFIG).get());
    if ((cfg.exists ? stable(cfg.data()) : null) !== saved.config) { markStale(); throw new StaleError(); }
    const checks = txIdsToTouch.map((id) => async () => {
      const s = await retry(() => db.collection(TX).doc(id).get());
      if ((s.exists ? stable(s.data()) : undefined) !== saved.tx.get(id)) markStale();
    });
    await pool(checks);
    if (stale) throw new StaleError();
  }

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
    const cfgBody = JSON.parse(JSON.stringify(config));
    const cfgJson = stable(cfgBody);
    const writes = [];
    const ids = new Set();
    for (const t of transactions) {
      ids.add(t.id);
      const body = JSON.parse(JSON.stringify(t));
      const j = stable(body);
      if (saved.tx.get(t.id) === j) continue;
      writes.push({ id: t.id, body, j });
    }
    const deletes = [...saved.tx.keys()].filter((id) => !ids.has(id));
    if (!writes.length && !deletes.length && cfgJson === saved.config) return;

    // Lançamentos novos não precisam de conferência; os que já existiam, sim (edição/exclusão).
    await assertFresh([...writes.filter((w) => saved.tx.has(w.id)).map((w) => w.id), ...deletes]);

    const tasks = [];
    for (const w of writes) {
      tasks.push(async () => {
        remember(`${w.id}|${w.j}`);
        await retry(() => db.collection(TX).doc(w.id).set(w.body));
        saved.tx.set(w.id, w.j);
      });
    }
    for (const id of deletes) {
      tasks.push(async () => {
        remember(`${id}|null`);
        await retry(() => db.collection(TX).doc(id).delete());
        saved.tx.delete(id);
      });
    }
    await pool(tasks);
    if (cfgJson !== saved.config) {
      remember(`${CONFIG}|${cfgJson}`);
      await retry(() => db.doc(CONFIG).set(cfgBody));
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
      await chain;
      saved.config = null;
      saved.tx.clear();
      stale = false;
      current = null;
      const cfg = await retry(() => db.doc(CONFIG).get());
      if (cfg.exists) {
        const config = JSON.parse(JSON.stringify(cfg.data()));
        saved.config = stable(config);
        const transactions = await readAllTx();
        for (const t of transactions) saved.tx.set(t.id, stable(t));
        current = { ...config, transactions: transactions.map((t) => JSON.parse(JSON.stringify(t))) };
      }
      watch();
      if (!timersStarted) {
        timersStarted = true;
        setTimeout(backupIfDue, 4000)?.unref?.();
        setInterval(backupIfDue, CHECK_EVERY_MS)?.unref?.();
      }
      return current;
    },
    onStale: (cb) => staleListeners.push(cb),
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
