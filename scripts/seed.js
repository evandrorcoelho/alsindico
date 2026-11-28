// Gera dados de demonstração: node scripts/seed.js <pasta-de-dados> [arquivo-csv-de-extrato]
import fs from 'node:fs';
import path from 'node:path';
import { emptyDb } from '../src/shared/model.js';

const [dir, csvOut] = process.argv.slice(2);
if (!dir) throw new Error('uso: node scripts/seed.js <pasta> [extrato.csv]');

const db = emptyDb();
db.settings.condoName = 'Condomínio Residencial Demo';
db.settings.cnpj = '00.000.000/0001-00';
db.settings.sindico = 'Síndico Demo';
db.settings.openingDate = '2026-06-01';
db.settings.openingBalance = 1250000;
db.settings.backup.dir = path.join(dir, 'backups');

const names = ['Ana Lima', 'Bruno Costa', 'Carla Dias', 'Diego Melo', 'Elisa Rocha', 'Fábio Nunes', 'Gabi Torres', 'Hugo Alves'];
let n = 0;
for (const floor of [1, 2]) {
  for (const apt of [1, 2, 3, 4]) {
    db.units.push({ id: `u${floor}0${apt}`, number: `${floor}0${apt}`, block: '', owner: names[n++], contact: '', aliases: [], feeTaxa: 65000, feeFundo: 6500, feeExtra: 0, active: true });
  }
}
db.investments.push({ id: 'inv1', name: 'CDB Inter Liquidez Diária', type: 'CDB', openingBalance: 4800000 });

const tx = (o) => db.transactions.push({ splits: [], unitId: null, competencia: null, investmentId: null, notes: '', source: 'manual', createdAt: '2026-06-01T00:00:00Z', updatedAt: '2026-06-01T00:00:00Z', ...o });
let id = 1;
for (const ym of ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10']) {
  db.units.forEach((u, i) => {
    if (ym === '2026-10' && i % 3 === 0) return; // alguns não pagaram ainda
    tx({ id: `t${id++}`, kind: 'receita', date: `${ym}-${String(5 + (i % 5)).padStart(2, '0')}`, description: `Condomínio apto ${u.number}`, amount: 71500, unitId: u.id, competencia: ym, splits: [{ categoryId: 'rec_taxa', amount: 65000 }, { categoryId: 'rec_fundo', amount: 6500 }] });
  });
  tx({ id: `t${id++}`, kind: 'despesa', date: `${ym}-10`, description: 'Sabesp', amount: 82000 + id * 100, splits: [{ categoryId: 'des_agua', amount: 82000 + id * 100 }] });
  tx({ id: `t${id++}`, kind: 'despesa', date: `${ym}-12`, description: 'Enel', amount: 41000, splits: [{ categoryId: 'des_energia', amount: 41000 }] });
  tx({ id: `t${id++}`, kind: 'despesa', date: `${ym}-15`, description: 'Limpeza — Prestadora', amount: 180000, splits: [{ categoryId: 'des_limpeza', amount: 180000 }] });
  tx({ id: `t${id++}`, kind: 'rendimento', date: `${ym}-28`, description: 'Rendimento CDB', amount: 42000, investmentId: 'inv1' });
}
tx({ id: `t${id++}`, kind: 'despesa', date: '2026-11-03', description: 'Conserto do portão', amount: 35000, splits: [{ categoryId: 'des_manutencao', amount: 35000 }] });

fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'dados.json'), JSON.stringify(db));

if (csvOut) {
  fs.writeFileSync(csvOut, `Extrato Conta Corrente
Conta ;12345678
Período ;01/11/2026 a 10/11/2026

Data Lançamento;Histórico;Descrição;Valor;Saldo
03/11/2026;Pix enviado;"Cp :0000-JOSE SERRALHERIA";-350,00;10.000,00
04/11/2026;Pix recebido;"Cp :0000-ANA LIMA";715,00;10.715,00
05/11/2026;Pix recebido;"Cp :0000-BRUNO COSTA";715,00;11.430,00
05/11/2026;Pix recebido;"Cp :0000-CARLA DIAS";730,00;12.160,00
06/11/2026;Pagamento efetuado;"SABESP";-845,00;11.315,00
07/11/2026;Aplicacao;"CDB Inter";-5.000,00;6.315,00
08/11/2026;Tarifa;"Pacote de servicos";-39,90;6.275,10
`);
}
console.log('ok', dir);
