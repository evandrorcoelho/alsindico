// Formulário de lançamento (manual ou edição) + verificação de duplicados.
import { state, save } from './state.js';
import { modal, options, moneyInputValue, toast, $, $$ } from './ui.js';
import { KINDS, CAT, unitLabel, sortUnits, unitById } from '../shared/model.js';
import { parseMoney, fmtMoney, fmtDate, esc, uid, todayISO } from '../shared/util.js';
import { findDuplicates, mergeTransactions } from '../shared/dedupe.js';
import { suggestSplits, memoryKey } from '../shared/statement.js';

const SOURCE_LABEL = { manual: 'Manual', extrato: 'Extrato', conciliado: 'Extrato + manual' };
export const sourceLabel = (s) => SOURCE_LABEL[s] || s;

export function catOptions(kind, selected) {
  return options(state.db.categories.filter((c) => c.kind === kind).map((c) => [c.id, c.name]), selected);
}
export function unitOptions(selected, empty = '— nenhum —') {
  return options(sortUnits(state.db.units).map((u) => [u.id, unitLabel(u) + (u.owner ? ` · ${u.owner}` : '')]), selected, { empty });
}
export function invOptions(selected) {
  return options(state.db.investments.map((i) => [i.id, i.name]), selected, { empty: '— selecione —' });
}

export function txSummary(tx) {
  const db = state.db;
  if (['aplicacao', 'resgate', 'rendimento'].includes(tx.kind)) return db.investments.find((i) => i.id === tx.investmentId)?.name || '(investimento?)';
  const splits = tx.splits || [];
  if (!splits.length) return '(sem categoria)';
  if (splits.length === 1) return db.categories.find((c) => c.id === splits[0].categoryId)?.name || '?';
  return splits.map((s) => `${db.categories.find((c) => c.id === s.categoryId)?.name || '?'} ${fmtMoney(s.amount)}`).join(' + ');
}

/**
 * Abre o formulário.
 *  - tx: lançamento existente (edição) ou parcial (novo)
 *  - draft: true => não grava; chama onSubmit(tx) (usado na importação)
 */
export function openTxForm({ tx = {}, draft = false, onSubmit, title } = {}) {
  const db = state.db;
  const isNew = !tx.id || !db.transactions.some((t) => t.id === tx.id);
  const t = {
    kind: 'receita',
    date: todayISO(),
    description: '',
    amount: 0,
    splits: [],
    unitId: null,
    competencia: null,
    investmentId: null,
    notes: '',
    source: 'manual',
    ...structuredClone(tx),
  };
  if (!t.splits?.length && ['receita', 'despesa'].includes(t.kind)) {
    t.splits = [{ categoryId: t.kind === 'receita' ? CAT.TAXA : 'des_outras', amount: t.amount || 0 }];
  }

  modal({
    title: title || (isNew ? 'Novo lançamento' : 'Editar lançamento'),
    wide: true,
    body: (b, close) => {
      b.innerHTML = `
      <form class="form txform" autocomplete="off">
        <div class="grid g4">
          <label>Tipo<select name="kind">${options(Object.entries(KINDS).map(([k, v]) => [k, v.label]), t.kind)}</select></label>
          <label>Data<input type="date" name="date" required value="${esc(t.date)}"></label>
          <label class="span2">Descrição<input name="description" required value="${esc(t.description)}" placeholder="Ex.: Taxa de condomínio apto 101"></label>
        </div>
        ${t.bankDescription ? `<p class="hint">No extrato: <b>${esc(t.bankDescription)}</b></p>` : ''}
        <div data-sec="receita" class="grid g4">
          <label class="span2">Apartamento<select name="unitId">${unitOptions(t.unitId)}</select></label>
          <label>Competência (mês de referência)<input type="month" name="competencia" value="${esc(t.competencia || t.date.slice(0, 7))}"></label>
          <div class="label-like"><span>&nbsp;</span><button type="button" class="btn small" data-fill>Preencher valores do apto</button></div>
        </div>
        <div data-sec="split">
          <div class="split-head"><b>Composição do valor</b><button type="button" class="btn small" data-add-split>+ categoria</button></div>
          <div class="splits"></div>
        </div>
        <div data-sec="inv" class="grid g4">
          <label class="span2">Investimento<select name="investmentId">${invOptions(t.investmentId)}</select></label>
          <label>Valor<input name="invAmount" inputmode="decimal" value="${moneyInputValue(t.amount)}" placeholder="0,00"></label>
          <p class="hint span1" data-inv-hint></p>
        </div>
        <label>Observações<textarea name="notes" rows="2">${esc(t.notes || '')}</textarea></label>
        <div class="actions">
          <span class="total">Total: <b data-total></b></span>
          <button type="button" class="btn" data-cancel>Cancelar</button>
          <button class="btn primary">${draft ? 'Aplicar' : 'Salvar'}</button>
        </div>
      </form>`;
      const form = $('form', b);
      const splitsEl = $('.splits', b);

      const renderSplits = () => {
        const kind = form.kind.value;
        splitsEl.innerHTML = t.splits.map((s, i) => `
          <div class="split-row" data-i="${i}">
            <select data-cat>${catOptions(kind, s.categoryId)}</select>
            <input data-amt inputmode="decimal" value="${moneyInputValue(s.amount)}" placeholder="0,00">
            <button type="button" class="icon-btn" data-del title="Remover" ${t.splits.length === 1 ? 'disabled' : ''}>✕</button>
          </div>`).join('');
        updateTotal();
      };
      const readSplits = () => {
        t.splits = $$('.split-row', splitsEl).map((r) => ({ categoryId: $('[data-cat]', r).value, amount: parseMoney($('[data-amt]', r).value) || 0 }));
      };
      const updateTotal = () => {
        const kind = form.kind.value;
        let total;
        if (['receita', 'despesa'].includes(kind)) total = $$('[data-amt]', splitsEl).reduce((a, i) => a + (parseMoney(i.value) || 0), 0);
        else total = parseMoney(form.invAmount.value) || 0;
        $('[data-total]', b).textContent = fmtMoney(total);
      };
      const sync = () => {
        const kind = form.kind.value;
        $('[data-sec=receita]', b).hidden = kind !== 'receita';
        $('[data-sec=split]', b).hidden = !['receita', 'despesa'].includes(kind);
        $('[data-sec=inv]', b).hidden = !['aplicacao', 'resgate', 'rendimento'].includes(kind);
        $('[data-inv-hint]', b).textContent = kind === 'rendimento' ? 'Use valor negativo para IR/IOF ou perda.' : kind === 'aplicacao' ? 'Sai da conta corrente e entra no investimento.' : kind === 'resgate' ? 'Sai do investimento e volta à conta corrente.' : '';
        updateTotal();
      };

      form.kind.onchange = () => {
        const kind = form.kind.value;
        if (['receita', 'despesa'].includes(kind)) {
          readSplits();
          const valid = new Set(state.db.categories.filter((c) => c.kind === kind).map((c) => c.id));
          t.splits = t.splits.map((s) => (valid.has(s.categoryId) ? s : { ...s, categoryId: kind === 'receita' ? CAT.TAXA : 'des_outras' }));
          renderSplits();
        }
        sync();
      };
      splitsEl.addEventListener('input', updateTotal);
      splitsEl.addEventListener('click', (e) => {
        if (e.target.closest('[data-del]')) {
          readSplits();
          t.splits.splice(Number(e.target.closest('.split-row').dataset.i), 1);
          renderSplits();
        }
      });
      form.invAmount.oninput = updateTotal;
      $('[data-add-split]', b).onclick = () => {
        readSplits();
        t.splits.push({ categoryId: form.kind.value === 'receita' ? CAT.FUNDO : 'des_outras', amount: 0 });
        renderSplits();
      };
      const fill = () => {
        const u = unitById(state.db, form.unitId.value);
        if (!u) return toast('Selecione um apartamento', 'error');
        readSplits();
        const total = t.splits.reduce((a, s) => a + s.amount, 0);
        const def = [[CAT.TAXA, u.feeTaxa], [CAT.FUNDO, u.feeFundo], [CAT.EXTRA, u.feeExtra]].filter(([, v]) => v > 0).map(([c, v]) => ({ categoryId: c, amount: v }));
        t.splits = total > 0 ? suggestSplits(total, u) : def.length ? def : t.splits;
        if (!form.description.value.trim()) form.description.value = `Condomínio apto ${unitLabel(u)}`;
        renderSplits();
      };
      $('[data-fill]', b).onclick = fill;
      form.unitId.onchange = () => { if (form.unitId.value) fill(); };
      $('[data-cancel]', b).onclick = close;

      form.onsubmit = async (e) => {
        e.preventDefault();
        const kind = form.kind.value;
        const out = {
          ...t,
          id: t.id || uid('tx'),
          kind,
          date: form.date.value,
          description: form.description.value.trim(),
          notes: form.notes.value.trim(),
          unitId: kind === 'receita' ? form.unitId.value || null : null,
          competencia: kind === 'receita' ? form.competencia.value || form.date.value.slice(0, 7) : null,
          investmentId: ['aplicacao', 'resgate', 'rendimento'].includes(kind) ? form.investmentId.value || null : null,
          updatedAt: new Date().toISOString(),
        };
        if (['receita', 'despesa'].includes(kind)) {
          readSplits();
          out.splits = t.splits.filter((s) => s.amount !== 0);
          if (out.splits.some((s) => s.amount < 0 || !Number.isFinite(s.amount))) return toast('Valores inválidos na composição', 'error');
          out.amount = out.splits.reduce((a, s) => a + s.amount, 0);
        } else {
          out.splits = [];
          out.amount = parseMoney(form.invAmount.value);
          if (!out.investmentId) return toast('Selecione o investimento', 'error');
          if (kind !== 'rendimento' && out.amount < 0) return toast('Valor deve ser positivo', 'error');
        }
        if (!out.amount || !Number.isFinite(out.amount)) return toast('Informe o valor', 'error');
        if (!out.createdAt) out.createdAt = out.updatedAt;

        if (draft) { onSubmit?.(out); close(); return; }
        const others = state.db.transactions.filter((x) => x.id !== out.id);
        const dups = findDuplicates(out, others);
        if (dups.length) {
          const choice = await askDuplicate(out, dups);
          if (choice === 'back') return;
          if (choice !== 'new') {
            const target = choice;
            const merged = mergeTransactions(out, target);
            merged.id = target.id;
            merged.createdAt = target.createdAt;
            state.db.transactions = state.db.transactions.filter((x) => x.id !== out.id && x.id !== target.id);
            state.db.transactions.push(merged);
            await persist(merged);
            toast('Lançamentos mesclados');
            close();
            onSubmit?.(merged);
            return;
          }
        }
        state.db.transactions = others;
        state.db.transactions.push(out);
        await persist(out);
        toast(isNew ? 'Lançamento salvo' : 'Lançamento atualizado');
        close();
        onSubmit?.(out);
      };
      renderSplits();
      sync();
    },
  });
}

async function persist(tx) {
  if (tx.bankDescription) rememberClassification(tx);
  await save();
}

export function rememberClassification(tx) {
  const key = memoryKey(tx.bankDescription || tx.description);
  if (!key) return;
  state.db.memory[key] = { kind: tx.kind, categoryId: tx.splits?.[0]?.categoryId ?? null, unitId: tx.unitId ?? null, investmentId: tx.investmentId ?? null };
}

/** Pergunta o que fazer com possível duplicado. Retorna 'new' | 'back' | tx existente para mesclar. */
export function askDuplicate(tx, dups) {
  return new Promise((resolve) => {
    let answered = false;
    const done = (v, close) => { answered = true; resolve(v); close(); };
    modal({
      title: 'Possível lançamento duplicado',
      wide: true,
      onClose: () => { if (!answered) resolve('back'); },
      body: (b, close) => {
        b.innerHTML = `
          <p>Já existe ${dups.length > 1 ? 'lançamentos parecidos' : 'um lançamento parecido'} com <b>${esc(tx.description)}</b> (${fmtDate(tx.date)}, ${fmtMoney(tx.amount)}).
          Mesclar junta os dois em um único registro, mantendo sua classificação e os dados do extrato.</p>
          <table class="table">
            <thead><tr><th>Data</th><th>Descrição</th><th>Classificação</th><th>Origem</th><th class="num">Valor</th><th></th></tr></thead>
            <tbody>${dups.map((d, i) => `<tr>
              <td>${fmtDate(d.tx.date)}</td>
              <td>${esc(d.tx.description)}<div class="sub">${esc(d.reason)}</div></td>
              <td>${esc(txSummary(d.tx))}${d.tx.unitId ? ` · apto ${esc(unitLabel(unitById(state.db, d.tx.unitId)))}` : ''}</td>
              <td>${sourceLabel(d.tx.source)}</td>
              <td class="num">${fmtMoney(d.tx.amount)}</td>
              <td><button class="btn small primary" data-merge="${i}">Mesclar</button></td></tr>`).join('')}
            </tbody>
          </table>
          <div class="actions"><button class="btn" data-back>Voltar e editar</button><button class="btn" data-new>Não é duplicado — salvar como novo</button></div>`;
        $$('[data-merge]', b).forEach((btn) => (btn.onclick = () => done(dups[Number(btn.dataset.merge)].tx, close)));
        $('[data-back]', b).onclick = () => done('back', close);
        $('[data-new]', b).onclick = () => done('new', close);
      },
    });
  });
}
