// Saldos, balancete mensal e indicadores.
import { CAT, categoryName, sortUnits, unitLabel } from './model.js';
export { CAT };
import { addMonths } from './util.js';

function inScope(db, tx) {
  return tx.date >= db.settings.openingDate;
}

/** Saldos antes da data `beforeDate` (exclusiva). Sem data = saldo atual (tudo). */
export function balances(db, beforeDate = '9999-12-31') {
  let corrente = db.settings.openingBalance || 0;
  const inv = Object.fromEntries(db.investments.map((i) => [i.id, i.openingBalance || 0]));
  for (const tx of db.transactions) {
    if (!inScope(db, tx) || tx.date >= beforeDate) continue;
    switch (tx.kind) {
      case 'receita': corrente += tx.amount; break;
      case 'despesa': corrente -= tx.amount; break;
      case 'aplicacao': corrente -= tx.amount; if (tx.investmentId in inv) inv[tx.investmentId] += tx.amount; break;
      case 'resgate': corrente += tx.amount; if (tx.investmentId in inv) inv[tx.investmentId] -= tx.amount; break;
      case 'rendimento': if (tx.investmentId in inv) inv[tx.investmentId] += tx.amount; break;
    }
  }
  const investimentos = db.investments.map((i) => ({ id: i.id, name: i.name, amount: inv[i.id] }));
  const totalInv = investimentos.reduce((a, b) => a + b.amount, 0);
  return { corrente, investimentos, totalInvestimentos: totalInv, total: corrente + totalInv };
}

export function monthTx(db, ym) {
  return db.transactions.filter((t) => t.date.startsWith(ym) && inScope(db, t)).sort((a, b) => a.date.localeCompare(b.date));
}

function splitsOf(tx) {
  return tx.splits?.length ? tx.splits : [{ categoryId: tx.kind === 'receita' ? 'rec_outras' : 'des_outras', amount: tx.amount }];
}

export function monthTotals(db, ym) {
  let receitas = 0;
  let despesas = 0;
  for (const t of monthTx(db, ym)) {
    if (t.kind === 'receita' || t.kind === 'rendimento') receitas += t.amount;
    if (t.kind === 'despesa') despesas += t.amount;
  }
  return { receitas, despesas, resultado: receitas - despesas };
}

/** Apartamentos que não têm taxa de condomínio lançada para a competência `ym`.
 *  Apartamento com taxa R$ 0,00 é isento e nunca aparece como inadimplente. */
export function inadimplentes(db, ym) {
  const paid = new Set();
  for (const t of db.transactions) {
    if (t.kind !== 'receita' || !t.unitId) continue;
    if ((t.competencia || t.date.slice(0, 7)) !== ym) continue;
    if (splitsOf(t).some((s) => s.categoryId === CAT.TAXA)) paid.add(t.unitId);
  }
  return sortUnits(db.units.filter((u) => u.active !== false && u.feeTaxa !== 0 && !paid.has(u.id)));
}

export function buildBalancete(db, ym) {
  const start = `${ym}-01`;
  const next = `${addMonths(ym, 1)}-01`;
  const anterior = balances(db, start);
  const final = balances(db, next);
  const txs = monthTx(db, ym);

  const rec = new Map();
  const des = new Map();
  const porUnidade = new Map();
  const invMov = new Map(db.investments.map((i) => [i.id, { aplicacoes: 0, resgates: 0, rendimentos: 0 }]));
  let totalRendimentos = 0;

  for (const t of txs) {
    if (t.kind === 'receita') {
      for (const s of splitsOf(t)) {
        rec.set(s.categoryId, (rec.get(s.categoryId) || 0) + s.amount);
        if (t.unitId) {
          const row = porUnidade.get(t.unitId) || { taxa: 0, extra: 0, fundo: 0, outros: 0, total: 0, competencias: new Set() };
          const key = s.categoryId === CAT.TAXA ? 'taxa' : s.categoryId === CAT.EXTRA ? 'extra' : s.categoryId === CAT.FUNDO ? 'fundo' : 'outros';
          row[key] += s.amount;
          row.total += s.amount;
          row.competencias.add(t.competencia || t.date.slice(0, 7));
          porUnidade.set(t.unitId, row);
        }
      }
    } else if (t.kind === 'despesa') {
      for (const s of splitsOf(t)) {
        const g = des.get(s.categoryId) || { total: 0, itens: [] };
        g.total += s.amount;
        g.itens.push({ date: t.date, description: t.description, amount: s.amount });
        des.set(s.categoryId, g);
      }
    } else if (invMov.has(t.investmentId)) {
      const m = invMov.get(t.investmentId);
      if (t.kind === 'aplicacao') m.aplicacoes += t.amount;
      if (t.kind === 'resgate') m.resgates += t.amount;
      if (t.kind === 'rendimento') { m.rendimentos += t.amount; totalRendimentos += t.amount; }
    } else if (t.kind === 'rendimento') {
      totalRendimentos += t.amount;
    }
  }

  const order = (kind) => db.categories.filter((c) => c.kind === kind).map((c) => c.id);
  const receitas = [...rec.entries()]
    .map(([id, total]) => ({ categoryId: id, name: categoryName(db, id), total }))
    .sort((a, b) => order('receita').indexOf(a.categoryId) - order('receita').indexOf(b.categoryId));
  if (totalRendimentos) receitas.push({ categoryId: '_rendimentos', name: 'Rendimentos de aplicações', total: totalRendimentos });
  const despesas = [...des.entries()]
    .map(([id, g]) => ({ categoryId: id, name: categoryName(db, id), total: g.total, itens: g.itens }))
    .sort((a, b) => b.total - a.total);

  const totalReceitas = receitas.reduce((a, r) => a + r.total, 0);
  const totalDespesas = despesas.reduce((a, r) => a + r.total, 0);

  const unidades = sortUnits(db.units)
    .filter((u) => porUnidade.has(u.id) || u.active !== false)
    .map((u) => {
      const r = porUnidade.get(u.id) || { taxa: 0, extra: 0, fundo: 0, outros: 0, total: 0, competencias: new Set() };
      return { unitId: u.id, label: unitLabel(u), owner: u.owner || '', ...r, competencias: [...r.competencias].sort() };
    });

  const investimentos = db.investments.map((i) => {
    const m = invMov.get(i.id);
    return {
      id: i.id,
      name: i.name,
      anterior: anterior.investimentos.find((x) => x.id === i.id)?.amount || 0,
      ...m,
      final: final.investimentos.find((x) => x.id === i.id)?.amount || 0,
    };
  });

  return {
    ym,
    condo: { name: db.settings.condoName, cnpj: db.settings.cnpj, sindico: db.settings.sindico },
    beforeOpening: next <= db.settings.openingDate,
    anterior,
    final,
    receitas,
    despesas,
    totalReceitas,
    totalDespesas,
    resultado: totalReceitas - totalDespesas,
    unidades,
    investimentos,
    inadimplentes: inadimplentes(db, ym).map((u) => ({ label: unitLabel(u), owner: u.owner || '' })),
    lancamentos: txs,
    // Prova: saldo anterior + receitas - despesas = saldo final
    conferido: anterior.total + totalReceitas - totalDespesas === final.total,
  };
}

/**
 * Balancete no formato da planilha do condomínio: uma coluna por mês e linhas
 * Receita (por tipo e por apartamento) → Despesas → Aplicação financeira → Resumo.
 * Cada linha traz os valores (centavos) e, quando é calculada, a fórmula (`calc`)
 * para a exportação em Excel continuar viva:
 *   {sum:[keys]} | {expr:[[sinal,key],...]} | {prev:key} (valor do mês anterior; 1º mês = valor fixo)
 */
export function balanceteGrid(db, months) {
  const bs = months.map((ym) => buildBalancete(db, ym));
  const units = sortUnits(db.units);
  const rows = [];
  const add = (r) => { rows.push(r); return r; };
  const vals = (fn) => bs.map(fn);
  const unitVal = (b, unitId, field) => b.unidades.find((u) => u.unitId === unitId)?.[field] || 0;
  const recCat = (b, id) => b.receitas.find((r) => r.categoryId === id)?.total || 0;
  const desCat = (b, id) => b.despesas.find((d) => d.categoryId === id)?.total || 0;
  const nonzero = (arr) => arr.some((v) => v !== 0);

  add({ key: 's_rec', label: 'Receita', kind: 'section' });
  const groups = [];
  for (const [catId, field] of [[CAT.TAXA, 'taxa'], [CAT.FUNDO, 'fundo'], [CAT.EXTRA, 'extra']]) {
    const children = units
      .filter((u) => u.active !== false || bs.some((b) => unitVal(b, u.id, field)))
      .map((u) => ({ key: `u_${field}_${u.id}`, label: unitLabel(u), kind: 'item', indent: 1, values: vals((b) => unitVal(b, u.id, field)) }));
    // Valor desta categoria lançado sem apartamento
    const semApto = vals((b) => recCat(b, catId) - b.unidades.reduce((a, u) => a + u[field], 0));
    if (nonzero(semApto)) children.push({ key: `u_${field}_none`, label: 'Sem apartamento', kind: 'item', indent: 1, values: semApto });
    const g = add({ key: `g_${catId}`, label: categoryName(db, catId), kind: 'group', values: vals((b) => recCat(b, catId)), calc: { sum: children.map((c) => c.key) } });
    children.forEach(add);
    groups.push(g.key);
  }
  for (const c of db.categories.filter((c) => c.kind === 'receita' && ![CAT.TAXA, CAT.FUNDO, CAT.EXTRA].includes(c.id))) {
    const v = vals((b) => recCat(b, c.id));
    if (nonzero(v)) groups.push(add({ key: `g_${c.id}`, label: c.name, kind: 'group', values: v }).key);
  }
  groups.push(add({ key: 'g_rend', label: 'Rendimentos de aplicação', kind: 'group', values: vals((b) => recCat(b, '_rendimentos')) }).key);
  add({ key: 't_rec', label: 'Total Receitas', kind: 'total', values: vals((b) => b.totalReceitas), calc: { sum: groups } });

  add({ kind: 'spacer' });
  add({ key: 's_des', label: 'Despesas', kind: 'section' });
  const desKeys = [];
  for (const c of db.categories.filter((c) => c.kind === 'despesa')) {
    const v = vals((b) => desCat(b, c.id));
    if (c.id === 'des_outras' && !nonzero(v)) continue;
    desKeys.push(add({ key: `d_${c.id}`, label: c.name, kind: 'item', values: v }).key);
  }
  add({ key: 't_des', label: 'Total Despesas', kind: 'total', values: vals((b) => b.totalDespesas), calc: { sum: desKeys } });

  add({ kind: 'spacer' });
  add({ key: 's_apl', label: 'Aplicação financeira', kind: 'section' });
  const sumInv = (b, f) => b.investimentos.reduce((a, i) => a + i[f], 0);
  add({ key: 'a_ant', label: 'Saldo anterior', kind: 'item', values: vals((b) => b.anterior.totalInvestimentos), calc: { prev: 'a_sal' } });
  add({ key: 'a_apl', label: '(+) Aplicações', kind: 'item', values: vals((b) => sumInv(b, 'aplicacoes')) });
  add({ key: 'a_res', label: '(-) Resgates', kind: 'item', values: vals((b) => sumInv(b, 'resgates')) });
  add({ key: 'a_ren', label: '(+) Rendimentos', kind: 'item', values: vals((b) => sumInv(b, 'rendimentos')), calc: { expr: [['+', 'g_rend']] } });
  add({ key: 'a_sal', label: '(=) Saldo aplicação', kind: 'total', values: vals((b) => b.final.totalInvestimentos), calc: { expr: [['+', 'a_ant'], ['+', 'a_apl'], ['-', 'a_res'], ['+', 'a_ren']] } });

  add({ kind: 'spacer' });
  add({ key: 's_res', label: 'Resumo', kind: 'section' });
  add({ key: 'r_ant', label: 'Saldo anterior', kind: 'item', values: vals((b) => b.anterior.total), calc: { prev: 'r_sal' } });
  add({ key: 'r_rec', label: '(+) Total Receitas', kind: 'item', values: vals((b) => b.totalReceitas), calc: { expr: [['+', 't_rec']] } });
  add({ key: 'r_des', label: '(-) Total Despesas', kind: 'item', values: vals((b) => b.totalDespesas), calc: { expr: [['+', 't_des']] } });
  add({ key: 'r_sal', label: '(=) Saldo', kind: 'total', values: vals((b) => b.final.total), calc: { expr: [['+', 'r_ant'], ['+', 'r_rec'], ['-', 'r_des']] } });
  add({ key: 'r_cc', label: 'Conta corrente', kind: 'item', values: vals((b) => b.final.corrente), calc: { expr: [['+', 'r_sal'], ['-', 'r_inv']] } });
  add({ key: 'r_inv', label: 'Investimento', kind: 'item', values: vals((b) => b.final.totalInvestimentos), calc: { expr: [['+', 'a_sal']] } });

  return { months, rows, balancetes: bs, condo: bs[0]?.condo };
}

/** Meses do ano civil, começando no mês de início do controle quando for o mesmo ano. */
export function yearMonths(db, year) {
  const start = db.settings.openingDate?.startsWith(String(year)) ? Number(db.settings.openingDate.slice(5, 7)) : 1;
  const out = [];
  for (let m = start; m <= 12; m++) out.push(`${year}-${String(m).padStart(2, '0')}`);
  return out;
}

export function lastMonths(db, endYm, n = 12) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const ym = addMonths(endYm, -i);
    out.push({ ym, ...monthTotals(db, ym) });
  }
  return out;
}

/**
 * Versão da grade para exportação: na Receita, omite as linhas por apartamento
 * (indentadas) e mantém só o subtotal de cada tipo, como valor fixo.
 */
export function summarizeGrid(grid) {
  const rows = [];
  let inRec = false;
  for (const r of grid.rows) {
    if (r.kind === 'section') inRec = r.key === 's_rec';
    if (inRec && r.indent) continue;
    if (inRec && r.kind === 'group' && r.calc?.sum) { const { calc, ...rest } = r; rows.push(rest); continue; }
    rows.push(r);
  }
  return { ...grid, rows };
}
