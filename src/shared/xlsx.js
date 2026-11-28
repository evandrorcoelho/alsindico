// Exportação do balancete para Excel no formato da planilha do condomínio (com fórmulas).
// Recebe a biblioteca ExcelJS (Node: import; navegador: global do CDN).

const MONEY = '"R$" #,##0.00;[Red]-"R$" #,##0.00';
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const monthName = (ym) => `${MESES[Number(ym.slice(5, 7)) - 1]}/${ym.slice(0, 4)}`;
const v = (c) => Math.round(c || 0) / 100;
const br = (iso) => iso.split('-').reverse().join('/');
const colName = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

/** Escreve a grade (balanceteGrid) numa planilha: coluna A = rótulos, uma coluna por mês. */
export function writeGridSheet(wb, name, grid) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
  ws.getColumn(1).width = 30;
  const header = ws.getRow(1);
  grid.months.forEach((m, i) => {
    const c = header.getCell(i + 2);
    c.value = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));
    c.numFmt = 'mmm/yy';
    c.font = { bold: true };
    c.alignment = { horizontal: 'right' };
    ws.getColumn(i + 2).width = 15;
  });
  const rowOf = {};
  let r = 2;
  for (const row of grid.rows) { if (row.key) rowOf[row.key] = r; r++; }
  r = 2;
  for (const row of grid.rows) {
    const x = ws.getRow(r);
    if (row.kind !== 'spacer') x.getCell(1).value = row.label;
    if (row.kind === 'section') x.font = { bold: true, size: 12 };
    if (row.kind === 'group' || row.kind === 'total') x.font = { bold: true };
    if (row.indent) x.getCell(1).alignment = { indent: 2 };
    if (row.values) {
      grid.months.forEach((_, i) => {
        const col = colName(i + 2);
        const c = x.getCell(i + 2);
        const result = v(row.values[i]);
        const f = formula(row.calc, col, i > 0 ? colName(i + 1) : null, rowOf);
        c.value = f ? { formula: f, result } : result;
        c.numFmt = MONEY;
      });
      if (row.kind === 'total') {
        for (let i = 1; i <= grid.months.length + 1; i++) x.getCell(i).border = { top: { style: 'thin' } };
      }
    }
    r++;
  }
  return ws;
}

function formula(calc, col, prevCol, rowOf) {
  if (!calc) return null;
  if (calc.sum) {
    const rows = calc.sum.map((k) => rowOf[k]).filter(Boolean);
    if (!rows.length) return null;
    const contiguous = rows.every((n, i) => i === 0 || n === rows[i - 1] + 1);
    return contiguous && rows.length > 1 ? `SUM(${col}${rows[0]}:${col}${rows[rows.length - 1]})` : rows.map((n) => `${col}${n}`).join('+');
  }
  if (calc.expr) {
    return calc.expr.map(([sign, k], i) => `${i === 0 && sign === '+' ? '' : sign}${col}${rowOf[k]}`).join('');
  }
  if (calc.prev) return prevCol ? `${prevCol}${rowOf[calc.prev]}` : null;
  return null;
}

export function writeLancamentosSheet(wb, lancamentos, labels) {
  const wl = wb.addWorksheet('Lançamentos');
  wl.columns = [
    { header: 'Data', width: 12 }, { header: 'Tipo', width: 14 }, { header: 'Descrição', width: 44 }, { header: 'Categoria', width: 28 },
    { header: 'Apto', width: 10 }, { header: 'Competência', width: 12 }, { header: 'Valor', width: 15 },
  ];
  wl.getRow(1).font = { bold: true };
  for (const t of lancamentos) {
    const sign = ['despesa', 'aplicacao'].includes(t.kind) ? -1 : 1;
    const splits = t.splits?.length ? t.splits : [{ categoryId: null, amount: t.amount }];
    for (const s of splits) {
      const row = wl.addRow([
        br(t.date), labels.kinds[t.kind], t.description,
        s.categoryId ? labels.categories[s.categoryId] || '' : labels.investments[t.investmentId] || '',
        labels.units[t.unitId] || '', t.competencia ? t.competencia.slice(5) + '/' + t.competencia.slice(0, 4) : '', v(s.amount) * sign,
      ]);
      row.getCell(7).numFmt = MONEY;
    }
  }
}

/** Planilha do mês: aba do mês, aba do ano até o mês, e os lançamentos do mês. */
export async function balanceteToXlsx(ExcelJS, { monthGrid, yearGrid, lancamentos, labels }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ALSindico';
  writeGridSheet(wb, monthName(monthGrid.months[0]).replace('/', ' '), monthGrid);
  if (yearGrid && yearGrid.months.length > 1) writeGridSheet(wb, `Balancete ${yearGrid.months[0].slice(0, 4)}`, yearGrid);
  if (lancamentos) writeLancamentosSheet(wb, lancamentos, labels);
  return wb.xlsx.writeBuffer();
}
