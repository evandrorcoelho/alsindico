import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMoney, parseDate } from '../src/shared/util.js';
import { parseStatement, classifyRow, suggestSplits } from '../src/shared/statement.js';
import { findDuplicates, mergeTransactions, scanDuplicates } from '../src/shared/dedupe.js';
import { emptyDb } from '../src/shared/model.js';
import { buildBalancete, balances, inadimplentes } from '../src/shared/ledger.js';

test('parseMoney', () => {
  assert.equal(parseMoney('1.234,56'), 123456);
  assert.equal(parseMoney('-1.234,56'), -123456);
  assert.equal(parseMoney('R$ 10,00'), 1000);
  assert.equal(parseMoney('-123.45'), -12345);
  assert.equal(parseMoney('1.000'), 100000);
  assert.equal(parseDate('05/10/2024'), '2024-10-05');
  assert.equal(parseDate('20241005120000[-3:BRT]'), '2024-10-05');
});

const CSV = `Extrato Conta Corrente
Conta ;12345678
Período ;01/10/2026 a 31/10/2026
Saldo ;2.150,00

Data Lançamento;Histórico;Descrição;Valor;Saldo
05/10/2026;Pix recebido;"Cp :00000000-MARIA SOUZA";650,00;1.650,00
05/10/2026;Pix recebido;"Cp :00000000-JOAO SILVA";500,00;2.150,00
10/10/2026;Pagamento efetuado;"SABESP";-300,00;1.850,00
11/10/2026;Aplicacao;"CDB Inter";-1.000,00;850,00
`;

test('parse Inter CSV and classify', () => {
  const st = parseStatement(CSV, 'extrato.csv');
  assert.equal(st.rows.length, 4);
  assert.equal(st.rows[0].amount, 65000);
  assert.equal(st.rows[2].amount, -30000);
  assert.deepEqual(st.finalBalance, { amount: 85000, date: '2026-10-11' });
  const db = emptyDb();
  db.units.push({ id: 'u1', number: '101', owner: 'Maria Souza', aliases: [], feeTaxa: 50000, feeFundo: 5000, feeExtra: 10000 });
  db.investments.push({ id: 'i1', name: 'CDB', openingBalance: 0 });
  const c0 = classifyRow(st.rows[0], db);
  assert.equal(c0.unitId, 'u1');
  assert.deepEqual(c0.splits.map((s) => s.categoryId), ['rec_taxa', 'rec_fundo', 'rec_extra']);
  assert.equal(classifyRow(st.rows[2], db).categoryId, 'des_agua');
  const c3 = classifyRow(st.rows[3], db);
  assert.equal(c3.kind, 'aplicacao');
  assert.equal(c3.investmentId, 'i1');
});

test('parse OFX', () => {
  const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261005<TRNAMT>650.00<FITID>abc1<MEMO>PIX RECEBIDO MARIA SOUZA</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261010<TRNAMT>-300.00<FITID>abc2<MEMO>SABESP</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>350.00<DTASOF>20261031</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const st = parseStatement(ofx, 'x.ofx');
  assert.equal(st.rows.length, 2);
  assert.equal(st.rows[0].bankRef, 'ofx:abc1');
  assert.equal(st.rows[1].amount, -30000);
  assert.deepEqual(st.finalBalance, { amount: 35000, date: '2026-10-31' });
});

test('suggestSplits with late fee', () => {
  const u = { feeTaxa: 50000, feeFundo: 5000 };
  assert.deepEqual(suggestSplits(56000, u).map((s) => [s.categoryId, s.amount]), [['rec_taxa', 50000], ['rec_fundo', 5000], ['rec_multa', 1000]]);
});

test('duplicates: manual vs bank, and different bank lines', () => {
  const manual = { id: 'm', kind: 'receita', amount: 50000, date: '2026-10-04', unitId: 'u1', description: 'Taxa 101', splits: [{ categoryId: 'rec_taxa', amount: 50000 }] };
  const bank = { id: 'b', kind: 'receita', amount: 50000, date: '2026-10-05', unitId: null, description: 'PIX JOAO', bankRef: 'csv:1' };
  const bank2 = { ...bank, id: 'b2', bankRef: 'csv:2' };
  assert.equal(findDuplicates(bank, [manual]).length, 1);
  assert.equal(findDuplicates(bank2, [bank]).length, 0);
  const other = { ...manual, id: 'o', unitId: 'u2', description: 'Taxa 102' };
  assert.equal(findDuplicates(other, [manual]).length, 0);
  const m = mergeTransactions(manual, bank);
  assert.equal(m.id, 'm');
  assert.equal(m.date, '2026-10-05');
  assert.equal(m.bankRef, 'csv:1');
  assert.equal(m.unitId, 'u1');
  assert.equal(m.source, 'conciliado');
  assert.equal(scanDuplicates([manual, bank, bank2]).length, 2);
});

test('balancete closes', () => {
  const db = emptyDb();
  db.settings.openingDate = '2026-01-01';
  db.settings.openingBalance = 100000;
  db.units.push({ id: 'u1', number: '101' }, { id: 'u2', number: '102' });
  db.investments.push({ id: 'i1', name: 'CDB', openingBalance: 500000 });
  db.transactions.push(
    { id: '1', kind: 'receita', amount: 55000, date: '2026-10-05', unitId: 'u1', competencia: '2026-10', splits: [{ categoryId: 'rec_taxa', amount: 50000 }, { categoryId: 'rec_fundo', amount: 5000 }] },
    { id: '2', kind: 'despesa', amount: 30000, date: '2026-10-10', splits: [{ categoryId: 'des_agua', amount: 30000 }] },
    { id: '3', kind: 'aplicacao', amount: 20000, date: '2026-10-11', investmentId: 'i1' },
    { id: '4', kind: 'rendimento', amount: 4000, date: '2026-10-31', investmentId: 'i1' },
    { id: '5', kind: 'despesa', amount: 1000, date: '2026-09-10', splits: [{ categoryId: 'des_tarifas', amount: 1000 }] },
  );
  const b = buildBalancete(db, '2026-10');
  assert.equal(b.anterior.total, 599000);
  assert.equal(b.totalReceitas, 59000);
  assert.equal(b.totalDespesas, 30000);
  assert.equal(b.final.corrente, 99000 + 55000 - 30000 - 20000);
  assert.equal(b.final.totalInvestimentos, 524000);
  assert.ok(b.conferido);
  assert.equal(b.unidades.find((u) => u.unitId === 'u1').fundo, 5000);
  assert.deepEqual(inadimplentes(db, '2026-10').map((u) => u.id), ['u2']);
  assert.equal(balances(db).total, 628000);
});

import { parseInterPdf, payerName } from '../src/shared/statement.js';
import { balanceteGrid, summarizeGrid } from '../src/shared/ledger.js';

test('parse Inter PDF lines', () => {
  const lines = [
    'Solicitado em: 02/11/2026 - 16h49', 'Saldo total', 'R$ 14.791,79',
    'Valor   Saldo por transação',
    '21 de Outubro de 2026   Saldo do dia:   R$ 786,20',
    'Pix enviado: "00019 27999238 FULANO"   -R$ 9,00   -R$ 9,00',
    'Pix recebido: "Cp :90400888-PAGADORA UM"   R$ 467,84   R$ 458,84',
    'Pix recebido: "Cp :00000000-PAGADORA DOIS"',
    'R$ 467,84   R$ 926,68',
    '23 de Outubro de 2026   Saldo do dia:   R$ 803,86',
    'Pix enviado: "Cp :90400888-CEMIG DISTRIBUICAO SA"   -R$ 122,82   R$ 803,86',
    'Fale com a gente',
  ];
  const st = parseInterPdf(lines);
  assert.equal(st.rows.length, 4);
  assert.deepEqual(st.rows.map((r) => r.amount), [-900, 46784, 46784, -12282]);
  assert.equal(st.rows[2].description, 'Pix recebido: Cp :00000000-PAGADORA DOIS');
  assert.deepEqual(st.finalBalance, { date: '2026-10-23', amount: 80386 });
  assert.notEqual(st.rows[1].bankRef, st.rows[2].bankRef);
  assert.equal(payerName(st.rows[1].description), 'PAGADORA UM');
});

test('grid reproduces the spreadsheet (Oct/Nov 2026)', () => {
  const db = emptyDb();
  db.settings.openingDate = '2026-10-01';
  db.settings.openingBalance = 1350381;
  for (const n of ['1', '101', '102', '201', '202', '301', '302']) db.units.push({ id: 'u' + n, number: n, feeTaxa: 46784 });
  db.investments.push({ id: 'i1', name: 'Aplicação', openingBalance: 0 });
  let k = 0;
  const rec = (date, unit, cat, amount) => db.transactions.push({ id: 't' + k++, kind: 'receita', date, unitId: 'u' + unit, amount, splits: [{ categoryId: cat, amount }] });
  const des = (date, cat, amount) => db.transactions.push({ id: 't' + k++, kind: 'despesa', date, amount, splits: [{ categoryId: cat, amount }] });
  for (const u of ['1', '201', '202', '301']) rec('2026-10-21', u, 'rec_taxa', 46784);
  des('2026-10-21', 'des_limpeza', 19508); des('2026-10-22', 'des_tarifas', 11600); des('2026-10-21', 'des_cartorio', 14048);
  des('2026-10-21', 'des_grafica', 900); des('2026-10-23', 'des_energia', 12282);
  for (const u of ['1', '101', '201', '301', '302']) rec('2026-11-10', u, 'rec_taxa', 46784);
  rec('2026-11-10', '102', 'rec_taxa', 93568);
  rec('2026-11-11', '101', 'rec_fundo', 343924); rec('2026-11-11', '202', 'rec_fundo', 343924);
  for (const [c, v] of [['des_limpeza', 62000], ['des_cartorio', 14048], ['des_contabilidade', 200000], ['des_grafica', 900], ['des_agua', 104210], ['des_energia', 12113], ['des_manutencao', 563854], ['des_material', 36660]]) des('2026-11-15', c, v);
  db.transactions.push({ id: 'apl', kind: 'aplicacao', date: '2026-11-20', amount: 800000, investmentId: 'i1' });

  const g = balanceteGrid(db, ['2026-10', '2026-11']);
  const row = (key) => g.rows.find((r) => r.key === key).values;
  assert.deepEqual(row('g_rec_taxa'), [187136, 327488]);
  assert.deepEqual(row('u_taxa_u102'), [0, 93568]);
  assert.deepEqual(row('t_rec'), [187136, 1015336]);
  assert.deepEqual(row('t_des'), [58338, 993785]);
  assert.deepEqual(row('r_ant'), [1350381, 1479179]);
  assert.deepEqual(row('r_sal'), [1479179, 1500730]);
  assert.deepEqual(row('r_cc'), [1479179, 700730]);
  assert.deepEqual(row('a_sal'), [0, 800000]);

  // Exportação: sem linhas por apartamento na receita, subtotal mantido
  const s = summarizeGrid(g);
  assert.ok(!s.rows.some((r) => r.key?.startsWith('u_')));
  const sg = s.rows.find((r) => r.key === 'g_rec_taxa');
  assert.deepEqual(sg.values, [187136, 327488]);
  assert.equal(sg.calc, undefined);
  assert.deepEqual(s.rows.find((r) => r.key === 't_rec').values, [187136, 1015336]);
  assert.ok(s.rows.some((r) => r.key === 'd_des_limpeza'));
});

test('apartamento isento (taxa R$ 0,00) não aparece como inadimplente', () => {
  const db = emptyDb();
  db.units.push(
    { id: 'a', number: '101', feeTaxa: 46784, active: true },
    { id: 'b', number: '202', feeTaxa: 0, active: true },
  );
  assert.deepEqual(inadimplentes(db, '2026-12').map((u) => u.id), ['a']);
});
