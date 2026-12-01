import { state } from '../state.js';
import { balanceteGrid, summarizeGrid, yearMonths } from '../../shared/ledger.js';
import { KINDS, unitLabel } from '../../shared/model.js';
import { fmtMonth, addMonths, esc, fmtMoney } from '../../shared/util.js';
import { toast, $, $$ } from '../ui.js';
import { balanceteHtml, gridTableHtml } from '../report.js';

let mode = 'mes';

export function labels() {
  const db = state.db;
  return {
    kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.label.split(' (')[0]])),
    categories: Object.fromEntries(db.categories.map((c) => [c.id, c.name])),
    units: Object.fromEntries(db.units.map((u) => [u.id, unitLabel(u)])),
    investments: Object.fromEntries(db.investments.map((i) => [i.id, i.name])),
  };
}

function grids({ resumo = false } = {}) {
  const ym = state.month;
  const year = ym.slice(0, 4);
  const months = yearMonths(state.db, year).filter((m) => m <= ym);
  const make = (ms) => (resumo ? summarizeGrid(balanceteGrid(state.db, ms)) : balanceteGrid(state.db, ms));
  return {
    monthGrid: make([ym]),
    yearGrid: make(months.length ? months : [ym]),
  };
}

export function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div><h1>Balancete</h1><p class="muted">Prestação de contas no formato da planilha do condomínio</p></div>
      <div class="head-actions">
        <div class="seg" role="tablist">
          <button data-mode="mes" class="${mode === 'mes' ? 'on' : ''}">Mês</button>
          <button data-mode="ano" class="${mode === 'ano' ? 'on' : ''}">Ano até o mês</button>
        </div>
        <button class="btn" data-prev title="Mês anterior" aria-label="Mês anterior">‹</button>
        <input type="month" id="bal-month" data-month value="${state.month}">
        <button class="btn" data-next title="Próximo mês" aria-label="Próximo mês">›</button>
      </div>
    </header>
    <div class="export-bar">
      <span class="muted" data-check></span>
      <span class="grow"></span>
      <button class="btn" data-xlsx>Exportar Excel</button>
      <button class="btn primary" data-pdf>Exportar PDF</button>
    </div>
    <div class="card report" data-report></div>`;

  const draw = () => {
    const { monthGrid, yearGrid } = grids();
    const g = mode === 'mes' ? monthGrid : yearGrid;
    const b = monthGrid.balancetes[0];
    $('[data-report]', el).innerHTML = `
      <div class="report-head">
        <div><b>${esc(state.db.settings.condoName)}</b>${state.db.settings.cnpj ? `<div class="sub">CNPJ ${esc(state.db.settings.cnpj)}</div>` : ''}</div>
        <div class="right"><b>${mode === 'mes' ? fmtMonth(state.month) : `${fmtMonth(g.months[0])} a ${fmtMonth(g.months[g.months.length - 1])}`}</b><div class="sub">Regime de caixa</div></div>
      </div>
      <div class="table-scroll">${gridTableHtml(g)}</div>
      ${mode === 'mes' ? `<p class="sub pad-top">${b.inadimplentes.length ? `Sem taxa condominial lançada para ${fmtMonth(b.ym)}: <b>${b.inadimplentes.map((u) => esc(u.label)).join(', ')}</b>` : 'Todos os apartamentos com taxa condominial lançada para o mês.'}</p>` : ''}`;
    const ok = g.balancetes.every((x) => x.conferido);
    $('[data-check]', el).innerHTML = ok
      ? `✓ Confere: saldo anterior + receitas − despesas = saldo final (${fmtMoney(g.balancetes[g.balancetes.length - 1].final.total)})`
      : '<span class="neg">Não fecha: há movimentação de investimento sem investimento associado.</span>';
  };
  const setMonth = (ym) => {
    if (!ym) return;
    state.month = ym;
    $('[data-month]', el).value = ym;
    draw();
  };
  $$('[data-mode]', el).forEach((b) => (b.onclick = () => { mode = b.dataset.mode; $$('[data-mode]', el).forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  $('[data-month]', el).onchange = (e) => setMonth(e.target.value);
  $('[data-prev]', el).onclick = () => setMonth(addMonths(state.month, -1));
  $('[data-next]', el).onclick = () => setMonth(addMonths(state.month, 1));

  const fileName = () => {
    const what = mode === 'mes' ? fmtMonth(state.month).replace('/', ' ') : `${state.month.slice(0, 4)} até ${fmtMonth(state.month).replace('/', ' ')}`;
    return `Balancete ${what} - ${state.db.settings.condoName}`.replace(/[\\/:*?"<>|]/g, '-');
  };
  const busy = async (btn, fn) => {
    btn.disabled = true;
    const t = btn.textContent;
    btn.textContent = 'Gerando…';
    try { await fn(); } catch (e) { toast(e.message || String(e), 'error'); } finally { btn.disabled = false; btn.textContent = t; }
  };
  $('[data-pdf]', el).onclick = (e) => busy(e.currentTarget, async () => {
    const { monthGrid, yearGrid } = grids({ resumo: true });
    const g = mode === 'mes' ? monthGrid : yearGrid;
    const opts = { year: mode === 'ano' };
    const r = await window.api.exportPdf({ html: balanceteHtml(g, labels(), opts), grid: g, labels: labels(), opts }, fileName());
    if (r) toast('PDF salvo');
  });
  $('[data-xlsx]', el).onclick = (e) => busy(e.currentTarget, async () => {
    const { monthGrid, yearGrid } = grids({ resumo: true });
    const payload = JSON.parse(JSON.stringify({ monthGrid: { ...monthGrid, balancetes: [] }, yearGrid: { ...yearGrid, balancetes: [] }, lancamentos: monthGrid.balancetes[0].lancamentos, labels: labels() }));
    const r = await window.api.exportXlsx(payload, fileName());
    if (r) toast('Planilha salva');
  });
  draw();
}
