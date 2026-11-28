// HTML do balancete no formato da planilha do condomínio (pré-visualização e PDF do app de Mac).
import { fmtMoney, fmtMonth, shortMonth, fmtDate, esc } from '../shared/util.js';
import { KINDS } from '../shared/model.js';

const cell = (v) => (v ? fmtMoney(v) : '—');

export function gridTableHtml(grid) {
  const many = grid.months.length > 1;
  const head = `<tr><th></th>${grid.months.map((m) => `<th class="n">${many ? shortMonth(m) : fmtMonth(m)}</th>`).join('')}</tr>`;
  const body = grid.rows
    .map((r) => {
      if (r.kind === 'spacer') return `<tr class="spacer"><td colspan="${grid.months.length + 1}"></td></tr>`;
      if (r.kind === 'section') return `<tr class="section"><td colspan="${grid.months.length + 1}">${esc(r.label)}</td></tr>`;
      return `<tr class="${r.kind}${r.indent ? ' indent' : ''}"><td>${esc(r.label)}</td>${r.values.map((v) => `<td class="n${v < 0 ? ' neg' : ''}">${cell(v)}</td>`).join('')}</tr>`;
    })
    .join('');
  return `<table class="bal">${head}${body}</table>`;
}

export const REPORT_CSS = `
  * { box-sizing: border-box; }
  body { font: 11px/1.45 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #1d2433; margin: 0; padding: 24px 28px; background: #fff; }
  h1 { font-size: 17px; margin: 0; }
  h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #4b5565; margin: 20px 0 6px; }
  .top { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #1f6f5c; padding-bottom: 10px; margin-bottom: 14px; }
  .top .meta { text-align: right; color: #4b5565; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 3px 8px; border-bottom: 1px solid #eceef1; vertical-align: top; }
  th { text-align: left; font-weight: 600; color: #4b5565; border-bottom: 1.5px solid #1d2433; }
  .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .neg { color: #b42318; }
  table.bal tr.section td { font-weight: 700; font-size: 12px; padding-top: 10px; border-bottom: 1.5px solid #1d2433; }
  table.bal tr.group td { font-weight: 600; background: #f6f8f7; }
  table.bal tr.indent td:first-child { padding-left: 22px; color: #4b5565; }
  table.bal tr.indent td { border-bottom-color: #f3f4f6; }
  table.bal tr.total td { font-weight: 700; border-top: 1.5px solid #1d2433; background: #eef5f2; }
  table.bal tr.spacer td { border: 0; height: 6px; }
  .warn { background: #fff7e6; border: 1px solid #f5c26b; padding: 6px 10px; border-radius: 6px; margin-bottom: 10px; }
  .sign { margin-top: 48px; display: grid; grid-template-columns: 1fr 1fr; gap: 60px; text-align: center; color: #4b5565; }
  .sign div { border-top: 1px solid #1d2433; padding-top: 4px; }
  .foot { margin-top: 18px; color: #9aa1ad; font-size: 9px; text-align: center; }
  @media print { .page-break { page-break-before: always; } }
`;

export function balanceteHtml(grid, labels, { year = false } = {}) {
  const b = grid.balancetes[grid.balancetes.length - 1];
  const period = year ? `${fmtMonth(grid.months[0])} a ${fmtMonth(grid.months[grid.months.length - 1])}` : fmtMonth(grid.months[0]);
  const lanc = year ? [] : b.lancamentos;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Balancete ${esc(period)}</title><style>${REPORT_CSS}</style></head><body>
  <div class="top">
    <div><h1>${esc(b.condo.name)}</h1>${b.condo.cnpj ? `<div>CNPJ ${esc(b.condo.cnpj)}</div>` : ''}</div>
    <div class="meta"><b style="font-size:14px;color:#1d2433">Balancete — ${esc(period)}</b><br>Regime de caixa</div>
  </div>
  ${grid.balancetes.some((x) => !x.conferido) ? '<div class="warn">Atenção: o saldo final não fecha com saldo anterior + receitas − despesas. Verifique movimentações de investimento sem investimento associado.</div>' : ''}
  ${gridTableHtml(grid)}
  ${!year ? (b.inadimplentes.length ? `<p><b>Sem taxa condominial lançada para ${fmtMonth(b.ym)}:</b> ${b.inadimplentes.map((u) => esc(u.label)).join(', ')}</p>` : '<p>Todos os apartamentos com taxa condominial lançada para o mês.</p>') : ''}
  ${lanc.length ? `<h2 class="page-break">Lançamentos do mês</h2>
  <table>
    <tr><th>Data</th><th>Descrição</th><th>Classificação</th><th class="n">Valor</th></tr>
    ${lanc.map((t) => {
      const sign = KINDS[t.kind].flow < 0 ? -1 : 1;
      const cat = t.splits?.length ? t.splits.map((s) => labels.categories[s.categoryId] || '').join(' + ') : labels.investments[t.investmentId] || '';
      const apto = t.unitId && labels.units[t.unitId] ? ` · apto ${labels.units[t.unitId]}` : '';
      return `<tr><td>${fmtDate(t.date)}</td><td>${esc(t.description)}</td><td>${esc(labels.kinds[t.kind])} · ${esc(cat)}${esc(apto)}</td><td class="n ${sign < 0 ? 'neg' : ''}">${fmtMoney(sign * t.amount)}</td></tr>`;
    }).join('')}
  </table>` : ''}
  <div class="sign"><div>${esc(b.condo.sindico || 'Síndico(a)')}<br>Síndico(a)</div><div>Conselho fiscal</div></div>
  <div class="foot">Gerado pelo ALSindico em ${new Date().toLocaleString('pt-BR')}</div>
</body></html>`;
}
