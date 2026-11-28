// Detecção de lançamentos duplicados e mesclagem.
import { daysBetween, normalize } from './util.js';
import { flowOf } from './model.js';

export const DUP_WINDOW_DAYS = 4;

/** 'ofx' para referências do OFX; 'bank' para CSV/PDF (e as antigas 'csv'). */
export function refKind(ref) {
  const k = String(ref || '').split(':')[0];
  return k === 'csv' ? 'bank' : k;
}

/**
 * Procura lançamentos existentes que provavelmente representam o mesmo movimento que `tx`.
 * Retorna [{ tx, score, reason }] ordenado do mais provável para o menos provável.
 */
export function findDuplicates(tx, transactions, { days = DUP_WINDOW_DAYS } = {}) {
  const out = [];
  const flow = flowOf(tx);
  for (const e of transactions) {
    if (e.id === tx.id) continue;
    if (e.amount !== tx.amount) continue;
    if (flow !== 0 && flowOf(e) !== flow) continue;
    if (flow === 0 && e.kind !== tx.kind) continue;
    const d = daysBetween(e.date, tx.date);
    if (d > days) continue;
    // Duas linhas diferentes do mesmo tipo de extrato nunca são duplicadas entre si
    // (mas OFX × CSV/PDF do mesmo período podem ser).
    if (e.bankRef && tx.bankRef && e.bankRef !== tx.bankRef && refKind(e.bankRef) === refKind(tx.bankRef)) continue;
    // Apartamentos diferentes = pagamentos diferentes.
    if (e.unitId && tx.unitId && e.unitId !== tx.unitId) continue;
    if (e.investmentId && tx.investmentId && e.investmentId !== tx.investmentId) continue;

    let score = 50 - d * 5;
    const reasons = [`mesmo valor`, d === 0 ? 'mesma data' : `${d} dia(s) de diferença`];
    if (e.bankRef && e.bankRef === tx.bankRef) { score = 100; reasons.unshift('mesma linha do extrato'); }
    if (e.unitId && e.unitId === tx.unitId) { score += 30; reasons.push('mesmo apartamento'); }
    if (normalize(e.description) === normalize(tx.description)) { score += 20; reasons.push('mesma descrição'); }
    const oneManualOneBank = Boolean(e.bankRef) !== Boolean(tx.bankRef);
    if (oneManualOneBank) score += 15;
    // Dois lançamentos manuais sem nenhuma outra semelhança: muito fraco para alertar
    // (ex.: vários apartamentos pagando o mesmo valor no mesmo dia).
    if (!e.bankRef && !tx.bankRef && !(e.unitId && e.unitId === tx.unitId) && normalize(e.description) !== normalize(tx.description)) continue;
    out.push({ tx: e, score, reason: reasons.join(', ') });
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * Mescla dois registros do mesmo movimento. A classificação manual (apartamento, categorias, observações)
 * é preservada; a data e a referência do extrato vêm do lado bancário.
 */
export function mergeTransactions(a, b) {
  const bank = a.bankRef ? a : b.bankRef ? b : null;
  const manual = bank === a ? b : a;
  const keep = manual; // mantém o id do lançamento que o usuário já classificou
  const merged = {
    ...keep,
    date: bank ? bank.date : keep.date,
    description: manual.description || bank?.description,
    bankRef: bank?.bankRef ?? keep.bankRef ?? null,
    bankDescription: bank?.bankDescription || bank?.description || keep.bankDescription || null,
    unitId: manual.unitId ?? bank?.unitId ?? null,
    investmentId: manual.investmentId ?? bank?.investmentId ?? null,
    splits: manual.splits?.length ? manual.splits : bank?.splits ?? [],
    competencia: manual.competencia || bank?.competencia,
    notes: [manual.notes, bank?.notes].filter(Boolean).join(' | ') || '',
    source: bank ? 'conciliado' : keep.source,
    updatedAt: new Date().toISOString(),
  };
  return merged;
}

/** Varre todos os lançamentos e lista pares suspeitos (para a ferramenta "Verificar duplicados"). */
export function scanDuplicates(transactions) {
  const pairs = [];
  const seen = new Set();
  const sorted = [...transactions].sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 0; i < sorted.length; i++) {
    const cands = findDuplicates(sorted[i], sorted.slice(i + 1));
    for (const c of cands) {
      const key = [sorted[i].id, c.tx.id].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ a: sorted[i], b: c.tx, score: c.score, reason: c.reason });
    }
  }
  return pairs;
}
