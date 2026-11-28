import { state, save } from '../state.js';
import { balances } from '../../shared/ledger.js';
import { KINDS } from '../../shared/model.js';
import { fmtMoney, fmtDate, esc, uid, parseMoney, todayISO } from '../../shared/util.js';
import { modal, toast, confirmDialog, moneyInputValue, moneyCell, $, $$ } from '../ui.js';
import { openTxForm } from '../txform.js';

export function render(el) {
  const db = state.db;
  const bal = balances(db);
  el.innerHTML = `
    <header class="page-head">
      <div><h1>Investimentos</h1><p class="muted">Caixa aplicado do condomínio · total ${fmtMoney(bal.totalInvestimentos)}</p></div>
      <div class="head-actions"><button class="btn primary" data-new>+ Investimento</button></div>
    </header>
    ${db.investments.length ? '' : '<div class="card"><p class="empty">Nenhum investimento cadastrado. Cadastre o CDB, poupança ou fundo onde o condomínio aplica o caixa.</p></div>'}
    <div class="inv-grid">${db.investments.map((inv) => card(inv, bal)).join('')}</div>`;
  $('[data-new]', el).onclick = () => editInv(null, () => render(el));
  $$('[data-inv]', el).forEach((c) => {
    const inv = db.investments.find((i) => i.id === c.dataset.inv);
    const rerender = () => render(el);
    $('[data-aplicar]', c).onclick = () => openTxForm({ tx: { kind: 'aplicacao', investmentId: inv.id, description: `Aplicação ${inv.name}` }, onSubmit: rerender });
    $('[data-resgatar]', c).onclick = () => openTxForm({ tx: { kind: 'resgate', investmentId: inv.id, description: `Resgate ${inv.name}` }, onSubmit: rerender });
    $('[data-rend]', c).onclick = () => openTxForm({ tx: { kind: 'rendimento', investmentId: inv.id, description: `Rendimento ${inv.name}` }, onSubmit: rerender });
    $('[data-saldo]', c).onclick = () => updateBalance(inv, rerender);
    $('[data-edit]', c).onclick = () => editInv(inv, rerender);
    $$('[data-tx]', c).forEach((r) => (r.onclick = () => openTxForm({ tx: db.transactions.find((t) => t.id === r.dataset.tx), onSubmit: rerender })));
  });
}

function card(inv, bal) {
  const db = state.db;
  const cur = bal.investimentos.find((i) => i.id === inv.id)?.amount || 0;
  const movs = db.transactions.filter((t) => t.investmentId === inv.id).sort((a, b) => b.date.localeCompare(a.date));
  const year = todayISO().slice(0, 4);
  const rendAno = movs.filter((t) => t.kind === 'rendimento' && t.date.startsWith(year)).reduce((a, t) => a + t.amount, 0);
  return `<div class="card inv" data-inv="${inv.id}">
    <div class="inv-head"><div><h3>${esc(inv.name)}</h3><span class="muted">${esc(inv.type || '')}</span></div>
      <button class="icon-btn" data-edit title="Editar">✎</button></div>
    <div class="inv-balance">${fmtMoney(cur)}</div>
    <div class="muted">Rendimentos em ${year}: <b class="${rendAno < 0 ? 'neg' : 'pos'}">${fmtMoney(rendAno)}</b> · saldo inicial ${fmtMoney(inv.openingBalance)}</div>
    <div class="inv-actions">
      <button class="btn small" data-aplicar>Aplicar</button>
      <button class="btn small" data-resgatar>Resgatar</button>
      <button class="btn small" data-rend>Lançar rendimento</button>
      <button class="btn small primary" data-saldo>Informar saldo atual…</button>
    </div>
    <table class="table compact">${movs.slice(0, 10).map((t) => `<tr data-tx="${t.id}" class="clickable"><td>${fmtDate(t.date)}</td><td>${KINDS[t.kind].label.split(' ')[0]}</td><td class="num">${moneyCell(t.kind === 'resgate' ? -t.amount : t.amount, { signed: true })}</td></tr>`).join('') || '<tr><td class="muted">Sem movimentações</td></tr>'}</table>
  </div>`;
}

function editInv(inv, done) {
  const isNew = !inv;
  const x = inv ? { ...inv } : { id: uid('inv'), name: '', type: 'CDB', openingBalance: 0 };
  modal({
    title: isNew ? 'Novo investimento' : x.name,
    body: (b, close) => {
      b.innerHTML = `<form class="form">
        <div class="grid g2">
          <label>Nome<input name="name" required value="${esc(x.name)}" placeholder="Ex.: CDB Inter Liquidez Diária"></label>
          <label>Tipo<input name="type" value="${esc(x.type || '')}" placeholder="CDB, poupança, fundo…"></label>
        </div>
        <label>Saldo em ${fmtDate(state.db.settings.openingDate)} (data de início do controle)<input name="openingBalance" inputmode="decimal" value="${moneyInputValue(x.openingBalance)}"></label>
        <div class="actions">${isNew ? '' : '<button type="button" class="btn danger left" data-del>Excluir</button>'}<button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Salvar</button></div></form>`;
      const f = $('form', b);
      $('[data-cancel]', b).onclick = close;
      $('[data-del]', b)?.addEventListener('click', async () => {
        if (state.db.transactions.some((t) => t.investmentId === x.id)) return toast('Este investimento tem movimentações e não pode ser excluído.', 'error');
        if (!(await confirmDialog({ message: `Excluir ${esc(x.name)}?`, ok: 'Excluir', danger: true }))) return;
        state.db.investments = state.db.investments.filter((i) => i.id !== x.id);
        await save();
        close();
        done();
      });
      f.onsubmit = async (e) => {
        e.preventDefault();
        x.name = f.name.value.trim();
        x.type = f.type.value.trim();
        x.openingBalance = parseMoney(f.openingBalance.value) || 0;
        state.db.investments = isNew ? [...state.db.investments, x] : state.db.investments.map((i) => (i.id === x.id ? x : i));
        await save();
        close();
        done();
      };
    },
  });
}

/** O usuário informa o saldo que o banco mostra; a diferença vira um lançamento de rendimento. */
function updateBalance(inv, done) {
  modal({
    title: `Atualizar saldo — ${inv.name}`,
    body: (b, close) => {
      b.innerHTML = `<form class="form">
        <p class="hint">Informe o saldo que aparece no Inter. O ALSindico lança a diferença como rendimento (ou perda/IR, se negativa).</p>
        <div class="grid g2">
          <label>Data do saldo<input type="date" name="date" required value="${todayISO()}"></label>
          <label>Saldo no banco<input name="value" inputmode="decimal" required placeholder="0,00"></label>
        </div>
        <p data-preview class="hint"></p>
        <div class="actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Lançar rendimento</button></div></form>`;
      const f = $('form', b);
      const calc = () => {
        const d = new Date(f.date.value + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + 1);
        const cur = balances(state.db, d.toISOString().slice(0, 10)).investimentos.find((i) => i.id === inv.id)?.amount || 0;
        const v = parseMoney(f.value.value);
        return { cur, v, diff: Number.isFinite(v) ? v - cur : NaN };
      };
      const preview = () => {
        const { cur, diff } = calc();
        $('[data-preview]', b).innerHTML = `Saldo no ALSindico em ${fmtDate(f.date.value)}: <b>${fmtMoney(cur)}</b>${Number.isFinite(diff) ? ` · rendimento a lançar: <b class="${diff < 0 ? 'neg' : 'pos'}">${fmtMoney(diff)}</b>` : ''}`;
      };
      f.oninput = preview;
      preview();
      $('[data-cancel]', b).onclick = close;
      f.onsubmit = async (e) => {
        e.preventDefault();
        const { diff } = calc();
        if (!Number.isFinite(diff)) return toast('Informe o saldo', 'error');
        if (diff === 0) { toast('Saldo já confere — nada a lançar'); close(); return; }
        const now = new Date().toISOString();
        state.db.transactions.push({ id: uid('tx'), kind: 'rendimento', date: f.date.value, description: `Rendimento ${inv.name}`, amount: diff, splits: [], investmentId: inv.id, unitId: null, competencia: null, notes: 'Calculado pela atualização de saldo', source: 'manual', createdAt: now, updatedAt: now });
        await save();
        toast(`Rendimento de ${fmtMoney(diff)} lançado`);
        close();
        done();
      };
    },
  });
}
