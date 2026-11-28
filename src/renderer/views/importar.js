// Importação do extrato do Banco Inter (CSV ou OFX) com detecção de duplicados.
import { state, save } from '../state.js';
import { parseStatement, classifyRow, suggestSplits, payerName } from '../../shared/statement.js';
import { findDuplicates, mergeTransactions, refKind } from '../../shared/dedupe.js';
import { pickFile, readStatementFile } from '../fileio.js';
import { balances } from '../../shared/ledger.js';
import { KINDS, unitById, unitLabel } from '../../shared/model.js';
import { fmtDate, fmtMoney, esc, uid } from '../../shared/util.js';
import { options, toast, $, $$, moneyCell } from '../ui.js';
import { catOptions, unitOptions, invOptions, openTxForm, txSummary, rememberClassification, sourceLabel } from '../txform.js';
import { go } from '../app.js';

let session = null; // { fileName, statement, rows: [{ tx, include, status, dup, action }] }

function nextDay(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function buildSession(fileName, statement) {
  const db = state.db;
  const byRef = new Map(db.transactions.filter((t) => t.bankRef).map((t) => [t.bankRef, t]));
  const claimed = new Set();
  const rows = statement.rows.map((r) => {
    const s = classifyRow(r, db);
    const amount = Math.abs(r.amount);
    const tx = {
      id: uid('tx'),
      kind: s.kind,
      date: r.date,
      description: r.description,
      bankDescription: r.description,
      bankRef: r.bankRef,
      amount,
      splits: ['receita', 'despesa'].includes(s.kind) ? s.splits || [{ categoryId: s.categoryId, amount }] : [],
      unitId: s.unitId,
      competencia: s.kind === 'receita' ? r.date.slice(0, 7) : null,
      investmentId: s.investmentId,
      notes: '',
      source: 'extrato',
    };
    if (tx.unitId) tx.description = `Condomínio apto ${unitLabel(unitById(db, tx.unitId))}`;
    const row = { tx, sign: r.amount > 0 ? 1 : -1, include: true, status: 'novo', dup: null, action: 'import' };
    if (byRef.has(r.bankRef)) {
      row.status = 'importado';
      row.include = false;
      row.dup = byRef.get(r.bankRef);
      row.tx = { ...row.dup, bankDescription: r.description };
      row.action = 'skip';
      return row;
    }
    if (s.ownTransfer) {
      row.status = 'propria';
      row.include = false;
      row.action = 'skip';
      return row;
    }
    const cands = findDuplicates(tx, db.transactions).filter((c) => (!c.tx.bankRef || refKind(c.tx.bankRef) !== refKind(r.bankRef)) && !claimed.has(c.tx.id));
    if (cands.length) {
      row.status = 'duplicado';
      row.dup = cands[0].tx;
      row.reason = cands[0].reason;
      row.action = 'merge';
      claimed.add(cands[0].tx.id);
    }
    return row;
  });
  rows.sort((a, b) => a.tx.date.localeCompare(b.tx.date));
  return { fileName, statement, rows };
}

export function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div><h1>Importar extrato</h1><p class="muted">Banco Inter — PDF, OFX ou CSV</p></div>
      <div class="head-actions">${session ? '<button class="btn" data-cancel>Cancelar importação</button>' : ''}<button class="btn primary" data-pick>Selecionar arquivo…</button></div>
    </header>
    <div data-body></div>`;
  $('[data-pick]', el).onclick = pick(el);
  $('[data-cancel]', el)?.addEventListener('click', () => { session = null; render(el); });
  const body = $('[data-body]', el);
  if (!session) {
    body.innerHTML = `
      <div class="card help">
        <h3>Como exportar o extrato no Inter</h3>
        <ol>
          <li><b>App ou Internet Banking do Inter:</b> Extrato → escolha o período → exportar em <b>PDF</b> (o mesmo que você já baixa), <b>OFX</b> ou <b>CSV</b>.</li>
          <li>Clique em <b>Selecionar arquivo…</b> e escolha o arquivo baixado.</li>
        </ol>
        <p class="muted">Pode importar períodos que se sobrepõem sem medo: linhas já importadas são ignoradas, e lançamentos que você já
        tinha digitado à mão são apontados como <b>possível duplicado</b> para você mesclar.</p>
        <p class="muted">Pagamentos de condôminos são reconhecidos pelo nome do pagador (cadastre os nomes em <a href="#" data-go="apartamentos">Apartamentos</a>).
        Aplicações e resgates (CDB, poupança etc.) viram movimentações de investimento. As classificações que você corrigir são lembradas para os próximos extratos.</p>
      </div>`;
    $('[data-go]', body).onclick = (e) => { e.preventDefault(); go('apartamentos'); };
    return;
  }
  drawPreview(el, body);
}

export function loadStatement(el, name, data) {
  const st = parseStatement(data, name);
  if (!st.rows.length) throw new Error('Nenhuma movimentação encontrada no arquivo.');
  session = buildSession(name, st);
  render(el);
}

function pick(el) {
  return async (e) => {
    const btn = e?.currentTarget;
    try {
      const file = await pickFile('.pdf,.ofx,.csv,.txt,application/pdf,text/csv');
      if (!file) return;
      if (btn) { btn.disabled = true; btn.textContent = 'Lendo…'; }
      const f = await readStatementFile(file);
      loadStatement(el, f.name, f.data);
    } catch (err) {
      toast(err.message || String(err), 'error');
      if (btn) { btn.disabled = false; btn.textContent = 'Selecionar arquivo…'; }
    }
  };
}

function drawPreview(el, body) {
  const db = state.db;
  const { rows, statement, fileName } = session;
  const counts = { novo: 0, duplicado: 0, importado: 0, propria: 0 };
  rows.forEach((r) => counts[r.status]++);
  const dates = rows.map((r) => r.tx.date).sort();

  body.innerHTML = `
    <div class="card import-summary">
      <div><b>${esc(fileName)}</b> · ${statement.format} · ${fmtDate(dates[0])} a ${fmtDate(dates[dates.length - 1])}</div>
      <div class="chips">
        <span class="chip ok">${counts.novo} novo(s)</span>
        <span class="chip warn">${counts.duplicado} possível(is) duplicado(s)</span>
        <span class="chip muted">${counts.importado} já importado(s)</span>
        ${counts.propria ? `<span class="chip muted">${counts.propria} transferência(s) da própria conta</span>` : ''}
      </div>
    </div>
    ${!db.investments.length && rows.some((r) => ['aplicacao', 'resgate'].includes(r.tx.kind)) ? `<div class="alert warn">O extrato tem aplicações/resgates, mas nenhum investimento está cadastrado. <a href="#" data-go-inv>Cadastre o investimento</a> antes de importar.</div>` : ''}
    <div class="card table-card">
      <table class="table import">
        <thead><tr><th><input type="checkbox" data-all checked title="Marcar todos"></th><th>Data</th><th>Descrição no extrato</th><th class="num">Valor</th><th>Tipo</th><th>Classificação</th><th>Apto</th><th>Situação</th></tr></thead>
        <tbody>${rows.map((r, i) => rowHtml(r, i)).join('')}</tbody>
      </table>
    </div>
    <div class="import-footer card">
      <div data-recon></div>
      <button class="btn primary" data-go-import></button>
    </div>`;

  $('[data-go-inv]', body)?.addEventListener('click', (e) => { e.preventDefault(); go('investimentos'); });

  const refreshFooter = () => {
    const n = rows.filter((r) => r.include).length;
    const btn = $('[data-go-import]', body);
    btn.textContent = `Importar ${n} lançamento(s)`;
    btn.disabled = n === 0;
    const recon = $('[data-recon]', body);
    const fb = statement.finalBalance;
    if (fb) {
      // Saldo do app (conta corrente) no fim do dia do saldo do extrato, considerando o que será importado
      const pending = rows.filter((r) => r.include && r.action !== 'skip');
      const sim = { ...db, transactions: [...db.transactions.filter((t) => !pending.some((p) => p.action === 'merge' && p.dup?.id === t.id)), ...pending.map((p) => p.tx)] };
      const app = balances(sim, nextDay(fb.date)).corrente;
      const diff = app - fb.amount;
      recon.innerHTML = `Saldo no extrato em ${fmtDate(fb.date)}: <b>${fmtMoney(fb.amount)}</b> · No ALSindico após importar: <b>${fmtMoney(app)}</b>
        ${diff === 0 ? '<span class="chip ok">✓ confere</span>' : `<span class="chip warn">diferença ${fmtMoney(diff)}</span><div class="sub">Diferença costuma indicar saldo inicial errado, período anterior não importado ou lançamento manual sem correspondente no banco.</div>`}`;
    } else recon.innerHTML = '<span class="muted">O arquivo não informa saldo para conferência.</span>';
  };

  const tbody = $('tbody', body);
  const redrawRow = (i) => {
    const tr = $(`tr[data-i="${i}"]`, tbody);
    tr.outerHTML = rowHtml(rows[i], i);
    bindRow(i);
    refreshFooter();
  };
  const bindRow = (i) => {
    const tr = $(`tr[data-i="${i}"]`, tbody);
    const r = rows[i];
    const t = r.tx;
    $('[data-inc]', tr).onchange = (e) => { r.include = e.target.checked; refreshFooter(); };
    $('[data-kind]', tr).onchange = (e) => {
      t.kind = e.target.value;
      if (t.kind === 'receita' || t.kind === 'despesa') {
        t.splits = t.kind === 'receita' && t.unitId ? suggestSplits(t.amount, unitById(db, t.unitId)) : [{ categoryId: t.kind === 'receita' ? 'rec_outras' : 'des_outras', amount: t.amount }];
        t.investmentId = null;
        t.competencia = t.kind === 'receita' ? t.date.slice(0, 7) : null;
      } else {
        t.splits = [];
        t.unitId = null;
        t.investmentId = t.investmentId || db.investments[0]?.id || null;
      }
      redrawRow(i);
    };
    $('[data-cat]', tr)?.addEventListener('change', (e) => { t.splits = [{ categoryId: e.target.value, amount: t.amount }]; });
    $('[data-inv]', tr)?.addEventListener('change', (e) => { t.investmentId = e.target.value || null; });
    $('[data-unit]', tr)?.addEventListener('change', (e) => {
      t.unitId = e.target.value || null;
      const u = unitById(db, t.unitId);
      t.splits = u ? suggestSplits(t.amount, u) : [{ categoryId: 'rec_outras', amount: t.amount }];
      t.description = u ? `Condomínio apto ${unitLabel(u)}` : t.bankDescription;
      redrawRow(i);
    });
    $('[data-detail]', tr)?.addEventListener('click', () => openTxForm({ tx: t, draft: true, title: 'Detalhar lançamento importado', onSubmit: (out) => { r.tx = { ...out, source: 'extrato' }; redrawRow(i); } }));
    $('[data-action]', tr)?.addEventListener('change', (e) => {
      r.action = e.target.value;
      r.include = r.action !== 'skip';
      redrawRow(i);
    });
  };
  rows.forEach((_, i) => bindRow(i));
  $('[data-all]', body).onchange = (e) => {
    rows.forEach((r, i) => { if (r.status !== 'importado') { r.include = e.target.checked; $(`tr[data-i="${i}"] [data-inc]`, tbody).checked = r.include; } });
    refreshFooter();
  };
  $('[data-go-import]', body).onclick = () => doImport(el);
  refreshFooter();
}

function rowHtml(r, i) {
  const db = state.db;
  const t = r.tx;
  const signed = r.sign * t.amount;
  let cls = '';
  if (t.kind === 'receita') {
    cls = t.unitId
      ? `<span class="split-sum">${esc(txSummary(t))}</span>`
      : `<select data-cat>${catOptions('receita', t.splits[0]?.categoryId)}</select>`;
  } else if (t.kind === 'despesa') {
    cls = t.splits.length > 1 ? `<span class="split-sum">${esc(txSummary(t))}</span>` : `<select data-cat>${catOptions('despesa', t.splits[0]?.categoryId)}</select>`;
  } else {
    cls = `<select data-inv>${invOptions(t.investmentId)}</select>`;
  }
  let status = '<span class="chip ok">novo</span>';
  if (r.status === 'importado') status = `<span class="chip muted">já importado</span>`;
  if (r.status === 'duplicado') {
    status = `<div class="dup"><span class="chip warn">possível duplicado</span>
      <div class="sub">${fmtDate(r.dup.date)} · ${esc(r.dup.description)} · ${sourceLabel(r.dup.source)}</div>
      <select data-action>${options([['merge', 'Mesclar com o existente'], ['import', 'Importar como novo'], ['skip', 'Ignorar esta linha']], r.action)}</select></div>`;
  }
  if (r.status === 'propria') {
    status = `<div class="dup"><span class="chip muted">transferência da própria conta</span>
      <div class="sub">Não é receita: normalmente já está no saldo inicial.</div>
      <select data-action>${options([['skip', 'Não importar'], ['import', 'Importar como receita']], r.action)}</select></div>`;
  }
  const dis = r.status === 'importado' ? 'disabled' : '';
  return `<tr data-i="${i}" class="${r.include ? '' : 'excluded'} st-${r.status}">
    <td><input type="checkbox" data-inc ${r.include ? 'checked' : ''} ${dis}></td>
    <td class="nowrap">${fmtDate(t.date)}</td>
    <td>${esc(t.bankDescription)}</td>
    <td class="num">${moneyCell(signed, { signed: true })}</td>
    <td><select data-kind ${dis}>${options(Object.entries(KINDS).filter(([k]) => KINDS[k].flow === r.sign).map(([k, v]) => [k, v.label.split(' (')[0]]), t.kind)}</select></td>
    <td><div class="cls">${cls}<button class="icon-btn" data-detail title="Detalhar / dividir valor" ${dis}>✎</button></div></td>
    <td>${t.kind === 'receita' ? `<select data-unit ${dis}>${unitOptions(t.unitId, '—')}</select>` : ''}</td>
    <td>${status}</td>
  </tr>`;
}

async function doImport(el) {
  const db = state.db;
  let added = 0;
  let merged = 0;
  for (const r of session.rows) {
    if (!r.include || r.action === 'skip') continue;
    const t = { ...r.tx, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    if (['aplicacao', 'resgate'].includes(t.kind) && !t.investmentId) {
      toast(`Linha de ${fmtDate(t.date)} (${fmtMoney(t.amount)}) está sem investimento selecionado.`, 'error');
      return;
    }
    rememberClassification(t);
    learnPayer(db, t);
    if (r.action === 'merge' && r.dup) {
      const existing = db.transactions.find((x) => x.id === r.dup.id);
      if (existing) {
        const m = mergeTransactions(existing, t);
        db.transactions = db.transactions.map((x) => (x.id === existing.id ? m : x));
        merged++;
        continue;
      }
    }
    db.transactions.push(t);
    added++;
  }
  await save();
  session = null;
  toast(`Importação concluída: ${added} novo(s), ${merged} mesclado(s).`);
  go('lancamentos');
}

/** Ao associar um PIX a um apartamento, guarda o nome do pagador para reconhecer os próximos. */
function learnPayer(db, t) {
  if (t.kind !== 'receita' || !t.unitId) return;
  const name = payerName(t.bankDescription);
  const u = db.units.find((x) => x.id === t.unitId);
  if (!name || !u) return;
  const norm = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const known = [u.owner, ...(u.aliases || [])].filter(Boolean).map(norm);
  if (known.includes(norm(name))) return;
  u.aliases = [...(u.aliases || []), name];
  if (!u.owner) u.owner = name;
}
