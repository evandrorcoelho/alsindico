// Modelo de dados do ALSindico.
//
// transaction = {
//   id, date: 'YYYY-MM-DD', kind: 'receita'|'despesa'|'aplicacao'|'resgate'|'rendimento',
//   description, amount (centavos, sempre positivo), splits: [{categoryId, amount}] (receita/despesa),
//   unitId (receitas de apartamento), competencia: 'YYYY-MM', investmentId (aplicacao/resgate/rendimento),
//   source: 'manual'|'extrato'|'conciliado', bankRef, bankDescription, notes, createdAt, updatedAt
// }

export const KINDS = {
  receita: { label: 'Receita', flow: 1 },
  despesa: { label: 'Despesa', flow: -1 },
  aplicacao: { label: 'Aplicação (investimento)', flow: -1 },
  resgate: { label: 'Resgate (investimento)', flow: 1 },
  rendimento: { label: 'Rendimento de aplicação', flow: 0 },
};

export const CAT = { TAXA: 'rec_taxa', EXTRA: 'rec_extra', FUNDO: 'rec_fundo' };

export const DEFAULT_CATEGORIES = [
  // Receitas na ordem do balancete: as três primeiras são detalhadas por apartamento.
  { id: CAT.TAXA, name: 'Taxas condominiais', kind: 'receita', fixed: true },
  { id: CAT.FUNDO, name: 'Fundo de Reserva', kind: 'receita', fixed: true },
  { id: CAT.EXTRA, name: 'Taxas extras', kind: 'receita', fixed: true },
  { id: 'rec_multa', name: 'Multas e juros', kind: 'receita' },
  { id: 'rec_outras', name: 'Outras receitas', kind: 'receita' },
  // Despesas na ordem do balancete
  { id: 'des_limpeza', name: 'Limpeza', kind: 'despesa' },
  { id: 'des_pessoal', name: 'Encargos (INSS/FGTS)', kind: 'despesa' },
  { id: 'des_tarifas', name: 'Despesas financeiras', kind: 'despesa' },
  { id: 'des_cartorio', name: 'Cartório', kind: 'despesa' },
  { id: 'des_contabilidade', name: 'Contabilidade', kind: 'despesa' },
  { id: 'des_grafica', name: 'Gráfica', kind: 'despesa' },
  { id: 'des_agua', name: 'Água (COPASA)', kind: 'despesa' },
  { id: 'des_energia', name: 'Energia (CEMIG)', kind: 'despesa' },
  { id: 'des_manutencao', name: 'Manutenções', kind: 'despesa' },
  { id: 'des_material', name: 'Material de limpeza', kind: 'despesa' },
  { id: 'des_seguro', name: 'Seguro', kind: 'despesa' },
  { id: 'des_outras', name: 'Outras despesas', kind: 'despesa', fixed: true },
];

export function emptyDb() {
  return {
    version: 1,
    settings: {
      condoName: 'Meu Condomínio',
      cnpj: '',
      sindico: '',
      openingDate: new Date().getFullYear() + '-01-01',
      openingBalance: 0,
      backup: { dir: null, intervalHours: 24, keep: 30, lastBackupAt: null },
    },
    units: [],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    investments: [],
    transactions: [],
    memory: {},
  };
}

/** Garante campos novos em bancos de dados antigos/restaurados. */
export function migrate(db) {
  const base = emptyDb();
  const out = { ...base, ...db };
  out.settings = { ...base.settings, ...(db.settings || {}) };
  out.settings.backup = { ...base.settings.backup, ...((db.settings || {}).backup || {}) };
  for (const c of base.categories) if (!out.categories.some((x) => x.id === c.id)) out.categories.push({ ...c });
  out.memory = out.memory || {};
  return out;
}

export function flowOf(tx) {
  return KINDS[tx.kind]?.flow ?? 0;
}

export function categoryName(db, id) {
  return db.categories.find((c) => c.id === id)?.name ?? '(sem categoria)';
}

export function unitLabel(u) {
  if (!u) return '';
  return (u.block ? `${u.block}-` : '') + u.number;
}

export function unitById(db, id) {
  return db.units.find((u) => u.id === id);
}

export function sortUnits(units) {
  return [...units].sort((a, b) => unitLabel(a).localeCompare(unitLabel(b), 'pt-BR', { numeric: true }));
}
