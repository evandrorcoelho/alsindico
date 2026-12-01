import { state, save } from '../state.js';
import { unitLabel, sortUnits, CAT } from '../../shared/model.js';
import { fmtMoney, esc, uid, parseMoney, addMonths, shortMonth, fmtMonth } from '../../shared/util.js';
import { modal, toast, confirmDialog, moneyInputValue, $, $$ } from '../ui.js';
import { go } from '../app.js';
import { setFilter } from './lancamentos.js';

let tab = 'cadastro';

export function render(el) {
  const db = state.db;
  el.innerHTML = `
    <header class="page-head">
      <div><h1>Apartamentos</h1><p class="muted">${db.units.length} unidade(s) cadastrada(s)</p></div>
      <div class="head-actions">
        <button class="btn" data-bulk>Gerar vários…</button>
        <button class="btn" data-fees>Definir valores para todos…</button>
        <button class="btn primary" data-new>+ Apartamento</button>
      </div>
    </header>
    <div class="tabs"><button data-tab="cadastro" class="${tab === 'cadastro' ? 'on' : ''}">Cadastro</button><button data-tab="pagamentos" class="${tab === 'pagamentos' ? 'on' : ''}">Pagamentos (12 meses)</button></div>
    <div class="card table-card" data-body></div>`;
  $$('[data-tab]', el).forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(el); }));
  $('[data-new]', el).onclick = () => editUnit(null, () => render(el));
  $('[data-bulk]', el).onclick = () => bulk(() => render(el));
  $('[data-fees]', el).onclick = () => feesForAll(() => render(el));
  const body = $('[data-body]', el);
  if (tab === 'cadastro') drawList(body, el);
  else drawGrid(body);
}

function drawList(body, el) {
  const units = sortUnits(state.db.units);
  if (!units.length) {
    body.innerHTML = '<p class="empty">Nenhum apartamento cadastrado. Use <b>Gerar vários…</b> para criar todos de uma vez (ex.: 101-104, 201-204).</p>';
    return;
  }
  body.innerHTML = `<table class="table">
    <thead><tr><th>Apto</th><th>Condômino</th><th>Nomes no PIX/extrato</th><th class="num">Taxa condomínio</th><th class="num">Fundo reserva</th><th class="num">Taxa extra</th><th class="num">Total mensal</th><th></th></tr></thead>
    <tbody>${units.map((u) => `<tr data-id="${u.id}" class="${u.active === false ? 'excluded' : ''}">
      <td><b>${esc(unitLabel(u))}</b>${u.active === false ? ' <span class="chip muted">inativo</span>' : ''}</td>
      <td>${esc(u.owner || '')}${u.contact ? `<div class="sub">${esc(u.contact)}</div>` : ''}</td>
      <td class="sub">${esc((u.aliases || []).join(', '))}</td>
      <td class="num">${fmtMoney(u.feeTaxa)}</td><td class="num">${fmtMoney(u.feeFundo)}</td><td class="num">${fmtMoney(u.feeExtra)}</td>
      <td class="num"><b>${fmtMoney((u.feeTaxa || 0) + (u.feeFundo || 0) + (u.feeExtra || 0))}</b></td>
      <td class="row-actions"><button class="icon-btn" data-hist title="Ver lançamentos">☰</button><button class="icon-btn" data-edit title="Editar">✎</button><button class="icon-btn" data-del title="Excluir">🗑</button></td>
    </tr>`).join('')}</tbody></table>`;
  $$('tr[data-id]', body).forEach((tr) => {
    const u = state.db.units.find((x) => x.id === tr.dataset.id);
    $('[data-edit]', tr).onclick = () => editUnit(u, () => render(el));
    tr.ondblclick = () => editUnit(u, () => render(el));
    $('[data-hist]', tr).onclick = () => { setFilter({ unit: u.id, month: '' }); go('lancamentos'); };
    $('[data-del]', tr).onclick = async () => {
      const used = state.db.transactions.filter((t) => t.unitId === u.id).length;
      if (used) return toast(`O apto ${unitLabel(u)} tem ${used} lançamento(s). Marque como inativo em vez de excluir.`, 'error');
      if (!(await confirmDialog({ title: 'Excluir apartamento', message: `Excluir o apto <b>${esc(unitLabel(u))}</b>?`, ok: 'Excluir', danger: true }))) return;
      state.db.units = state.db.units.filter((x) => x.id !== u.id);
      await save();
      render(el);
    };
  });
}

function drawGrid(body) {
  const db = state.db;
  const months = Array.from({ length: 12 }, (_, i) => addMonths(state.month, i - 11));
  const paid = new Map(); // unitId|ym -> total taxa
  for (const t of db.transactions) {
    if (t.kind !== 'receita' || !t.unitId) continue;
    const ym = t.competencia || t.date.slice(0, 7);
    const v = (t.splits || []).filter((s) => s.categoryId === CAT.TAXA).reduce((a, s) => a + s.amount, 0);
    if (v) paid.set(`${t.unitId}|${ym}`, (paid.get(`${t.unitId}|${ym}`) || 0) + v);
  }
  const units = sortUnits(db.units).filter((u) => u.active !== false);
  if (!units.length) { body.innerHTML = '<p class="empty">Cadastre os apartamentos primeiro.</p>'; return; }
  body.innerHTML = `<p class="muted pad">Taxa de condomínio por mês de competência. ✓ = pago · vazio = não lançado · — = isento.</p>
    <table class="table grid-pay"><thead><tr><th>Apto</th>${months.map((m) => `<th title="${fmtMonth(m)}">${shortMonth(m)}</th>`).join('')}</tr></thead>
    <tbody>${units.map((u) => `<tr><td><b>${esc(unitLabel(u))}</b><div class="sub">${esc(u.owner || '')}</div></td>${months.map((m) => {
      const v = paid.get(`${u.id}|${m}`);
      if (!v && u.feeTaxa === 0) return '<td class="exempt" title="isento">—</td>';
      const partial = v && u.feeTaxa && v < u.feeTaxa;
      return `<td class="${v ? (partial ? 'partial' : 'paid') : 'unpaid'}" title="${v ? fmtMoney(v) : 'sem pagamento'}">${v ? (partial ? '½' : '✓') : ''}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table>`;
}

function editUnit(u, done) {
  const isNew = !u;
  const x = u ? { ...u } : { id: uid('un'), number: '', block: '', owner: '', contact: '', aliases: [], feeTaxa: 0, feeFundo: 0, feeExtra: 0, active: true };
  modal({
    title: isNew ? 'Novo apartamento' : `Apto ${unitLabel(u)}`,
    body: (b, close) => {
      b.innerHTML = `<form class="form">
        <div class="grid g4">
          <label>Bloco/torre<input name="block" value="${esc(x.block)}" placeholder="opcional"></label>
          <label>Número<input name="number" required value="${esc(x.number)}"></label>
          <label class="span2">Condômino / responsável<input name="owner" value="${esc(x.owner)}"></label>
        </div>
        <label>Contato<input name="contact" value="${esc(x.contact || '')}" placeholder="telefone, e-mail"></label>
        <label>Outros nomes que aparecem no extrato (um por linha)
          <textarea name="aliases" rows="3" placeholder="Ex.: nome do cônjuge, do inquilino ou da empresa que paga">${esc((x.aliases || []).join('\n'))}</textarea></label>
        <p class="hint">Quando o nome do condômino ou um desses nomes aparecer num PIX recebido, o pagamento é associado a este apartamento automaticamente.</p>
        <div class="grid g3">
          <label>Taxa de condomínio<input name="feeTaxa" inputmode="decimal" value="${moneyInputValue(x.feeTaxa)}"></label>
          <label>Fundo de reserva<input name="feeFundo" inputmode="decimal" value="${moneyInputValue(x.feeFundo)}"></label>
          <label>Taxa extra<input name="feeExtra" inputmode="decimal" value="${moneyInputValue(x.feeExtra)}"></label>
        </div>
        <label class="check"><input type="checkbox" name="active" ${x.active !== false ? 'checked' : ''}> Ativo (entra no controle de pagamentos)</label>
        <div class="actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Salvar</button></div>
      </form>`;
      const f = $('form', b);
      $('[data-cancel]', b).onclick = close;
      f.onsubmit = async (e) => {
        e.preventDefault();
        Object.assign(x, {
          block: f.block.value.trim(),
          number: f.number.value.trim(),
          owner: f.owner.value.trim(),
          contact: f.contact.value.trim(),
          aliases: f.aliases.value.split('\n').map((s) => s.trim()).filter(Boolean),
          feeTaxa: parseMoney(f.feeTaxa.value) || 0,
          feeFundo: parseMoney(f.feeFundo.value) || 0,
          feeExtra: parseMoney(f.feeExtra.value) || 0,
          active: f.active.checked,
        });
        if (state.db.units.some((o) => o.id !== x.id && unitLabel(o) === unitLabel(x))) return toast('Já existe um apartamento com esse número', 'error');
        state.db.units = isNew ? [...state.db.units, x] : state.db.units.map((o) => (o.id === x.id ? x : o));
        await save();
        close();
        done();
      };
    },
  });
}

function expandList(text) {
  const out = [];
  for (const part of text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const [a, z] = [Number(m[1]), Number(m[2])];
      if (z - a > 500) continue;
      for (let i = a; i <= z; i++) out.push(String(i));
    } else out.push(part);
  }
  return out;
}

function bulk(done) {
  modal({
    title: 'Gerar vários apartamentos',
    body: (b, close) => {
      b.innerHTML = `<form class="form">
        <label>Números<input name="list" required placeholder="101-104, 201-204, 301-304"></label>
        <p class="hint">Use intervalos (101-104) e vírgulas. Números que já existem são ignorados.</p>
        <div class="grid g4">
          <label>Bloco (opcional)<input name="block"></label>
          <label>Taxa condomínio<input name="feeTaxa" inputmode="decimal"></label>
          <label>Fundo reserva<input name="feeFundo" inputmode="decimal"></label>
          <label>Taxa extra<input name="feeExtra" inputmode="decimal"></label>
        </div>
        <div class="actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Gerar</button></div></form>`;
      const f = $('form', b);
      $('[data-cancel]', b).onclick = close;
      f.onsubmit = async (e) => {
        e.preventDefault();
        const block = f.block.value.trim();
        const existing = new Set(state.db.units.map(unitLabel));
        const nums = expandList(f.list.value).filter((n) => !existing.has(unitLabel({ number: n, block })));
        for (const n of nums) {
          state.db.units.push({ id: uid('un'), number: n, block, owner: '', contact: '', aliases: [], feeTaxa: parseMoney(f.feeTaxa.value) || 0, feeFundo: parseMoney(f.feeFundo.value) || 0, feeExtra: parseMoney(f.feeExtra.value) || 0, active: true });
        }
        await save();
        toast(`${nums.length} apartamento(s) criado(s)`);
        close();
        done();
      };
    },
  });
}

function feesForAll(done) {
  modal({
    title: 'Definir valores para todos os apartamentos',
    body: (b, close) => {
      b.innerHTML = `<form class="form">
        <p class="hint">Deixe em branco o que não quiser alterar. Vale para os próximos lançamentos; os já feitos não mudam.</p>
        <div class="grid g3">
          <label>Taxa condomínio<input name="feeTaxa" inputmode="decimal"></label>
          <label>Fundo reserva<input name="feeFundo" inputmode="decimal"></label>
          <label>Taxa extra<input name="feeExtra" inputmode="decimal"></label>
        </div>
        <div class="actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Aplicar a todos</button></div></form>`;
      const f = $('form', b);
      $('[data-cancel]', b).onclick = close;
      f.onsubmit = async (e) => {
        e.preventDefault();
        for (const k of ['feeTaxa', 'feeFundo', 'feeExtra']) {
          if (f[k].value.trim() === '') continue;
          const v = parseMoney(f[k].value);
          if (!Number.isFinite(v)) return toast('Valor inválido', 'error');
          state.db.units.forEach((u) => (u[k] = v));
        }
        await save();
        close();
        done();
      };
    },
  });
}
