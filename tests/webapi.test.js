// Proteção contra aba desatualizada no artefato: duas "abas" (duas instâncias da API) sobre o mesmo banco falso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb } from '../src/shared/model.js';

/** Banco em memória com a mesma forma do `db` do artefato (só o que a API usa). Ordem de chaves embaralhada de propósito. */
function fakeStore() {
  const docs = new Map(); // path -> body
  const subs = new Set();
  const shuffle = (o) => (o && typeof o === 'object' && !Array.isArray(o)
    ? Object.fromEntries(Object.keys(o).reverse().map((k) => [k, shuffle(o[k])]))
    : Array.isArray(o) ? o.map(shuffle) : o);
  const snapOf = (path) => ({ id: path.split('/').pop(), exists: docs.has(path), data: () => docs.get(path), metadata: { fromCache: false, hasPendingWrites: false } });
  const notify = () => queueMicrotask(() => subs.forEach((s) => s()));
  const inColl = (coll) => [...docs.keys()].filter((p) => p.startsWith(coll + '/') && p.split('/').length === coll.split('/').length + 1).sort();
  const docRef = (path) => ({
    id: path.split('/').pop(),
    get: async () => snapOf(path),
    set: async (body) => { docs.set(path, shuffle(JSON.parse(JSON.stringify(body)))); notify(); },
    delete: async () => { docs.delete(path); notify(); },
    onSnapshot(next) { const s = () => next(snapOf(path)); subs.add(s); s(); return () => subs.delete(s); },
  });
  const query = (coll, opts = {}) => ({
    orderBy: (f, dir) => query(coll, { ...opts, order: [f, dir] }),
    limit: (n) => query(coll, { ...opts, limit: n }),
    where: (f, op, v) => query(coll, { ...opts, where: [f, op, v] }),
    async get() {
      let list = inColl(coll).map(snapOf);
      if (opts.where) list = list.filter((d) => d.data()[opts.where[0]] >= opts.where[2]);
      if (opts.order) list.sort((a, b) => String(a.data()[opts.order[0]]).localeCompare(String(b.data()[opts.order[0]])) * (opts.order[1] === 'desc' ? -1 : 1));
      if (opts.limit) list = list.slice(0, opts.limit);
      return { docs: list, size: list.length, empty: !list.length };
    },
    onSnapshot(next) {
      const s = () => { const list = inColl(coll).map(snapOf); next({ docs: list, size: list.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [] }); };
      subs.add(s); s(); return () => subs.delete(s);
    },
    doc: (id) => docRef(`${coll}/${id}`),
  });
  return { docs, doc: docRef, collection: (c) => query(c) };
}

async function openTab(store) {
  globalThis.window = { claude: { use: async (n) => (n === 'db' ? store : null) } };
  const { makeWebApi } = await import('../src/web/api.js');
  const api = await makeWebApi();
  const stale = [];
  api.onStale((m) => stale.push(m));
  return { api, stale };
}

const tick = () => new Promise((r) => setTimeout(r, 5));
const tx = (id, amount) => ({ id, date: '2026-11-15', kind: 'despesa', description: 'X', amount, splits: [{ categoryId: 'des_outras', amount }] });

test('aba aberta antes de outra salvar não consegue sobrescrever a configuração', async () => {
  const store = fakeStore();
  const a = await openTab(store);
  const b = await openTab(store);
  const base = { ...emptyDb(), transactions: [tx('t1', 100)] };
  assert.equal(await a.api.loadDb(), null);
  assert.equal(await b.api.loadDb(), null, 'B abriu antes de A salvar');
  await a.api.saveDb(base);
  await tick();
  assert.equal(b.stale.length, 1, 'B percebe que A gravou');
  const vazio = emptyDb();
  vazio.settings.condoName = 'Editado na aba velha';
  await assert.rejects(b.api.saveDb({ ...vazio, transactions: [] }), /alterados em outra aba/);
  assert.equal(store.docs.get('condo/config').settings.condoName, 'Meu Condomínio');
  assert.ok(store.docs.has('tx/t1'));
  assert.equal(a.stale.length, 0, 'A não se acusa pelos próprios ecos');
});

test('mudança feita em outro lugar bloqueia a aba e recarregar libera', async () => {
  const store = fakeStore();
  const a = await openTab(store);
  await a.api.loadDb();
  const data = { ...emptyDb(), transactions: [tx('t1', 100), tx('t2', 200)] };
  await a.api.saveDb(data);
  const b = await openTab(store);
  const loaded = await b.api.loadDb();
  assert.equal(loaded.transactions.length, 2);

  // A edita t1 e salva várias vezes; B (que só olha) fica desatualizada, A não.
  data.transactions[0] = tx('t1', 150);
  await a.api.saveDb(data);
  data.settings.condoName = 'Novo nome';
  await a.api.saveDb(data);
  await tick();
  assert.equal(a.stale.length, 0);
  assert.equal(b.stale.length, 1);
  await assert.rejects(b.api.saveDb({ ...loaded, transactions: loaded.transactions.filter((t) => t.id !== 't2') }));
  assert.ok(store.docs.has('tx/t2'), 'exclusão vinda da aba velha não aconteceu');

  // Recarregar: B passa a salvar normalmente.
  const fresh = await b.api.loadDb();
  assert.equal(fresh.settings.condoName, 'Novo nome');
  fresh.transactions.push(tx('t3', 300));
  await b.api.saveDb(fresh);
  assert.ok(store.docs.has('tx/t3'));
});

test('alteração direta no banco (ex.: Claude) também é detectada antes de salvar', async () => {
  const store = fakeStore();
  const a = await openTab(store);
  await a.api.loadDb();
  const data = { ...emptyDb(), transactions: [tx('t1', 100)] };
  await a.api.saveDb(data);
  // Simula escrita externa sem passar pelo onSnapshot desta aba.
  store.docs.set('tx/t1', { ...tx('t1', 999) });
  data.transactions[0] = tx('t1', 120);
  await assert.rejects(a.api.saveDb(data), /alterados/);
  assert.equal(store.docs.get('tx/t1').amount, 999);
});
