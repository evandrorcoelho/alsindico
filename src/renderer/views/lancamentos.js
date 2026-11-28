import { state, save } from '../state.js';
import { KINDS, unitLabel, unitById } from '../../shared/model.js';
import { fmtDate, fmtMoney, esc, normalize, fmtMonth } from '../../shared/util.js';
import { options, moneyCell, confirmDialog, toast, $, $$ } from '../ui.js';
import { openTxForm, txSummary, sourceLabel, unitOptions } from '../txform.js';

const filters = { month: null, kind: '', category: '', unit: '', q: '' };

export function setFilter(f) {
  Object.assign(filters, f);
}

export function render(el) {
  if (filters.month === null) filters.month = state.month;
  const db = state.db;
  const months = [...new Set(db.transactions.map((t) => t.date.slice(0, 7)).concat(state.month))].sort().reverse();

  el.innerHTML = `
    <header class="page-head">
      <div><h1>Lançamentos</h1><p class="muted">Receitas, despesas e movimentações de investimento</p></div>
      <div class="head-actions"><button class="btn primary" data-new>+ Lançamento</button></div>
    </header>
    <div class="filters">
      <select data-f="month">${options([['', 'Todos os meses'], ...months.map((m) => [m, fmtMonth(m)])], filters.month)}</select>
      <select data-f="kind">${options(Object.entries(KINDS).map(([k, v]) => [k, v.label]), filters.kind, { empty: 'Todos os tipos' })}</select>
      <select data-f="category">${options(db.categories.map((c) => [c.id, (c.kind === 'receita' ? '↑ ' : '↓ ') + c.name]), filters.category, { empty: 'Todas as categorias' })}</select>
      <select data-f="unit">${unitOptions(filters.unit, 'Todos os aptos')}</select>
      <input data-f="q" type="search" placeholder="Buscar descrição…" value="${esc(filters.q)}">
    </div>
    <div class="card table-card"><div data-list></div></div>`;

  const list = $('[data-list]', el);
  const draw = () => {
    const q = normalize(filters.q);
    const rows = db.transactions
      .filter((t) => !filters.month || t.date.startsWith(filters.month))
      .filter((t) => !filters.kind || t.kind === filters.kind)
      .filter((t) => !filters.category || (t.splits || []).some((s) => s.categoryId === filters.category))
      .filter((t) => !filters.unit || t.unitId === filters.unit)
      .filter((t) => !q || normalize(`${t.description} ${t.bankDescription || ''} ${t.notes || ''}`).includes(q))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
    let inSum = 0;
    let outSum = 0;
    for (const t of rows) {
      if (t.kind === 'receita' || t.kind === 'rendimento') inSum += t.amount;
      else if (t.kind === 'despesa') outSum += t.amount;
    }
    list.innerHTML = rows.length
      ? `<table class="table">
        <thead><tr><th>Data</th><th>Tipo</th><th>Descrição</th><th>Categoria / investimento</th><th>Apto</th><th>Origem</th><th class="num">Valor</th><th></th></tr></thead>
        <tbody>${rows
          .map(
            (t) => `<tr data-id="${t.id}">
          <td class="nowrap">${fmtDate(t.date)}</td>
          <td><span class="badge k-${t.kind}">${KINDS[t.kind].label.split(' ')[0]}</span></td>
          <td>${esc(t.description)}${t.bankDescription && t.bankDescription !== t.description ? `<div class="sub">${esc(t.bankDescription)}</div>` : ''}${t.notes ? `<div class="sub">📝 ${esc(t.notes)}</div>` : ''}</td>
          <td>${esc(txSummary(t))}${t.kind === 'receita' && t.competencia && t.competencia !== t.date.slice(0, 7) ? `<div class="sub">ref. ${fmtMonth(t.competencia)}</div>` : ''}</td>
          <td>${t.unitId ? esc(unitLabel(unitById(db, t.unitId))) : ''}</td>
          <td><span class="src src-${t.source}">${sourceLabel(t.source)}</span></td>
          <td class="num">${moneyCell(KINDS[t.kind].flow < 0 ? -t.amount : t.amount, { signed: true })}</td>
          <td class="row-actions"><button class="icon-btn" data-edit title="Editar">✎</button><button class="icon-btn" data-del title="Excluir">🗑</button></td>
        </tr>`,
          )
          .join('')}</tbody>
        <tfoot><tr><td colspan="6">${rows.length} lançamento(s) · Receitas <b class="pos">${fmtMoney(inSum)}</b> · Despesas <b class="neg">${fmtMoney(outSum)}</b></td><td class="num"><b>${fmtMoney(inSum - outSum)}</b></td><td></td></tr></tfoot>
      </table>`
      : '<p class="empty">Nenhum lançamento encontrado com esses filtros.</p>';
    $$('tr[data-id]', list).forEach((tr) => {
      const tx = db.transactions.find((t) => t.id === tr.dataset.id);
      $('[data-edit]', tr).onclick = () => openTxForm({ tx, onSubmit: draw });
      tr.ondblclick = () => openTxForm({ tx, onSubmit: draw });
      $('[data-del]', tr).onclick = async () => {
        const ok = await confirmDialog({
          title: 'Excluir lançamento',
          message: `Excluir <b>${esc(tx.description)}</b> de ${fmtDate(tx.date)} (${fmtMoney(tx.amount)})?`,
          ok: 'Excluir',
          danger: true,
        });
        if (!ok) return;
        state.db.transactions = state.db.transactions.filter((t) => t.id !== tx.id);
        await save();
        toast('Lançamento excluído');
        draw();
      };
    });
  };

  $$('[data-f]', el).forEach((inp) => {
    const handler = () => {
      filters[inp.dataset.f] = inp.value;
      draw();
    };
    if (inp.type === 'search') inp.oninput = handler;
    else inp.onchange = handler;
  });
  $('[data-new]', el).onclick = () => openTxForm({ tx: filters.unit ? { unitId: filters.unit } : {}, onSubmit: draw });
  draw();
}
