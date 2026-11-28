import { state } from '../state.js';
import { balances, monthTotals, inadimplentes, lastMonths } from '../../shared/ledger.js';
import { scanDuplicates } from '../../shared/dedupe.js';
import { fmtMoney, fmtMonth, shortMonth, fmtDate, esc } from '../../shared/util.js';
import { unitLabel, KINDS } from '../../shared/model.js';
import { moneyCell, toast } from '../ui.js';
import { txSummary, openTxForm } from '../txform.js';
import { go } from '../app.js';
import { openDuplicateScan } from './config.js';

export async function render(el) {
  const db = state.db;
  const ym = state.month;
  const bal = balances(db);
  const tot = monthTotals(db, ym);
  const inad = inadimplentes(db, ym);
  const series = lastMonths(db, ym, 12);
  const dups = scanDuplicates(db.transactions).filter((p) => !(db.dupIgnore || []).includes([p.a.id, p.b.id].sort().join('|')));
  const recent = [...db.transactions].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 8);
  const bk = await window.api.listBackups();
  const lastBk = bk.state?.lastBackupAt ? new Date(bk.state.lastBackupAt) : null;

  const setup = [];
  if (!db.units.length) setup.push(['apartamentos', 'Cadastre os apartamentos e os valores de taxa / fundo de reserva']);
  if (!db.settings.openingBalance && !db.transactions.length) setup.push(['config', 'Informe o saldo inicial da conta corrente e a data de início']);
  if (!db.transactions.length) setup.push(['importar', 'Importe o primeiro extrato do Banco Inter (ou faça lançamentos manuais)']);

  el.innerHTML = `
    <header class="page-head">
      <div><h1>${esc(db.settings.condoName)}</h1><p class="muted">Visão geral · ${fmtMonth(ym)}</p></div>
      <div class="head-actions">
        <button class="btn" data-go="importar">Importar extrato</button>
        <button class="btn primary" data-new>+ Lançamento</button>
      </div>
    </header>

    ${setup.length ? `<section class="card setup"><h3>Primeiros passos</h3><ol>${setup.map(([v, t]) => `<li><a href="#" data-go="${v}">${t}</a></li>`).join('')}</ol></section>` : ''}
    ${dups.length ? `<div class="alert warn"><b>${dups.length} possível(is) lançamento(s) duplicado(s).</b> <a href="#" data-dups>Revisar e mesclar</a></div>` : ''}

    <section class="kpis">
      <div class="kpi hero"><span>Saldo total</span><strong>${fmtMoney(bal.total)}</strong><small>conta corrente + investimentos</small></div>
      <div class="kpi"><span>Conta corrente</span><strong>${fmtMoney(bal.corrente)}</strong></div>
      <div class="kpi"><span>Investimentos</span><strong>${fmtMoney(bal.totalInvestimentos)}</strong><small>${bal.investimentos.length ? bal.investimentos.map((i) => `${esc(i.name)}: ${fmtMoney(i.amount)}`).join(' · ') : '<a href="#" data-go="investimentos">cadastrar</a>'}</small></div>
    </section>

    <section class="kpis">
      <div class="kpi"><span>Receitas em ${fmtMonth(ym)}</span><strong class="pos">${fmtMoney(tot.receitas)}</strong></div>
      <div class="kpi"><span>Despesas em ${fmtMonth(ym)}</span><strong class="neg">${fmtMoney(tot.despesas)}</strong></div>
      <div class="kpi"><span>Resultado do mês</span><strong class="${tot.resultado < 0 ? 'neg' : 'pos'}">${fmtMoney(tot.resultado)}</strong></div>
      <div class="kpi"><span>Sem pagamento da taxa</span><strong>${inad.length} <small>de ${db.units.filter((u) => u.active !== false).length}</small></strong>
        <small>${inad.slice(0, 12).map((u) => esc(unitLabel(u))).join(', ')}${inad.length > 12 ? '…' : ''}</small></div>
    </section>

    <section class="two-col">
      <div class="card"><h3>Receitas × despesas — 12 meses</h3>${chart(series)}</div>
      <div class="card">
        <h3>Últimos lançamentos <a href="#" class="link-right" data-go="lancamentos">ver todos</a></h3>
        ${recent.length ? `<table class="table compact"><tbody>${recent.map((t) => `<tr data-edit="${t.id}" class="clickable">
          <td>${fmtDate(t.date)}</td><td>${esc(t.description)}<div class="sub">${esc(txSummary(t))}</div></td>
          <td class="num">${moneyCell(KINDS[t.kind].flow < 0 ? -t.amount : t.amount, { signed: true })}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum lançamento ainda.</p>'}
      </div>
    </section>

    <p class="muted backup-line">${lastBk ? `Último backup: ${lastBk.toLocaleString('pt-BR')}` : 'Nenhum backup feito ainda'} · automático a cada ${bk.intervalHours}h, <a href="#" data-go="config">${esc(bk.dir)}</a>
      ${bk.state?.lastError ? `<br><span class="neg">Erro no último backup: ${esc(bk.state.lastError)}</span>` : ''}</p>`;

  // No artefato, lembra de baixar uma cópia para fora do Claude a cada 7 dias.
  if (bk.mode === 'web' && db.transactions.length) {
    const lastFile = bk.state?.lastFileAt ? Date.parse(bk.state.lastFileAt) : 0;
    if (Date.now() - lastFile > 7 * 86400000) {
      const div = document.createElement('div');
      div.className = 'alert info';
      div.innerHTML = `<span>${lastFile ? `Seu último arquivo de backup foi baixado em ${new Date(lastFile).toLocaleDateString('pt-BR')}.` : 'Você ainda não baixou um arquivo de backup.'} Guarde uma cópia no OneDrive ou iCloud.</span> <button class="btn small primary" data-dl>Baixar backup</button>`;
      el.querySelector('.kpis').before(div);
      div.querySelector('[data-dl]').onclick = async (e) => {
        e.currentTarget.disabled = true;
        try { if (await window.api.downloadBackup()) { toast('Arquivo de backup salvo'); div.remove(); } } catch (err) { toast(err.message, 'error'); }
        e.currentTarget.disabled = false;
      };
    }
  }

  el.querySelectorAll('[data-go]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); go(a.dataset.go); }));
  el.querySelector('[data-new]').onclick = () => openTxForm({ onSubmit: () => go('inicio') });
  el.querySelector('[data-dups]')?.addEventListener('click', (e) => { e.preventDefault(); openDuplicateScan(() => go('inicio')); });
  el.querySelectorAll('[data-edit]').forEach((r) => (r.onclick = () => openTxForm({ tx: db.transactions.find((t) => t.id === r.dataset.edit), onSubmit: () => go('inicio') })));
}

function chart(series) {
  const W = 560, H = 220, P = 28, B = 22;
  const max = Math.max(1, ...series.flatMap((s) => [s.receitas, s.despesas]));
  const bw = (W - P) / series.length;
  const y = (v) => H - B - (Math.max(0, v) / max) * (H - B - 10);
  const bars = series.map((s, i) => {
    const x = P + i * bw + bw * 0.15;
    const w = bw * 0.33;
    return `<g><title>${fmtMonth(s.ym)}\nReceitas: ${fmtMoney(s.receitas)}\nDespesas: ${fmtMoney(s.despesas)}\nResultado: ${fmtMoney(s.resultado)}</title>
      <rect x="${x}" y="${y(s.receitas)}" width="${w}" height="${H - B - y(s.receitas)}" rx="2" class="bar-in"/>
      <rect x="${x + w + 2}" y="${y(s.despesas)}" width="${w}" height="${H - B - y(s.despesas)}" rx="2" class="bar-out"/>
      <text x="${P + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle" class="axis">${shortMonth(s.ym)}</text></g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Receitas e despesas por mês">
    <line x1="${P}" x2="${W}" y1="${H - B}" y2="${H - B}" class="grid-line"/>${bars}</svg>
    <div class="legend"><span><i class="bar-in"></i>Receitas</span><span><i class="bar-out"></i>Despesas</span></div>`;
}
