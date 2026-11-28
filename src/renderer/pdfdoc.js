// PDF do balancete gerado no navegador com jsPDF + autoTable (versão artefato).
import { fmtMoney, fmtMonth, shortMonth, fmtDate } from '../shared/util.js';
import { KINDS } from '../shared/model.js';

const GREEN = [31, 111, 92];
const INK = [29, 36, 51];
const MUTED = [90, 99, 114];

export function balancetePdf(jsPDF, grid, labels, { year = false } = {}) {
  const many = grid.months.length > 1;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: many && grid.months.length > 4 ? 'landscape' : 'portrait' });
  const W = doc.internal.pageSize.getWidth();
  const M = 36;
  const b = grid.balancetes[grid.balancetes.length - 1];
  const period = year ? `${fmtMonth(grid.months[0])} a ${fmtMonth(grid.months[grid.months.length - 1])}` : fmtMonth(grid.months[0]);

  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...INK).text(b.condo.name || 'Condomínio', M, 46);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...MUTED);
  if (b.condo.cnpj) doc.text(`CNPJ ${b.condo.cnpj}`, M, 60);
  doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(...INK).text(`Balancete — ${period}`, W - M, 46, { align: 'right' });
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...MUTED).text('Regime de caixa', W - M, 60, { align: 'right' });
  doc.setDrawColor(...GREEN).setLineWidth(2).line(M, 70, W - M, 70);

  const head = [['', ...grid.months.map((m) => (many ? shortMonth(m) : fmtMonth(m)))]];
  const body = [];
  const styles = [];
  for (const r of grid.rows) {
    if (r.kind === 'spacer') { body.push([{ content: '', colSpan: grid.months.length + 1, styles: { minCellHeight: 6, cellPadding: 0 } }]); continue; }
    if (r.kind === 'section') { body.push([{ content: r.label, colSpan: grid.months.length + 1 }]); styles.push([body.length - 1, 'section']); continue; }
    body.push([(r.indent ? '    ' : '') + r.label, ...r.values.map((v) => (v ? fmtMoney(v) : '—'))]);
    styles.push([body.length - 1, r.kind, r.indent]);
  }
  const kindOf = new Map(styles.map(([i, k, ind]) => [i, { k, ind }]));
  doc.autoTable({
    startY: 82,
    head,
    body,
    theme: 'plain',
    margin: { left: M, right: M },
    styles: { fontSize: many ? 7.5 : 9, cellPadding: { top: 2.5, bottom: 2.5, left: 5, right: 5 }, textColor: INK, lineColor: [236, 238, 241], lineWidth: { bottom: 0.5 } },
    headStyles: { fontStyle: 'bold', textColor: MUTED, lineWidth: { bottom: 1 }, lineColor: INK, halign: 'right' },
    columnStyles: Object.fromEntries(grid.months.map((_, i) => [i + 1, { halign: 'right' }])),
    didParseCell: (d) => {
      if (d.section === 'head' && d.column.index === 0) d.cell.styles.halign = 'left';
      if (d.section !== 'body') return;
      const s = kindOf.get(d.row.index);
      if (!s) return;
      if (s.k === 'section') { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fontSize = (many ? 8.5 : 10); d.cell.styles.lineColor = INK; d.cell.styles.lineWidth = { bottom: 1 }; }
      if (s.k === 'group') { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [246, 248, 247]; }
      if (s.k === 'total') { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [238, 245, 242]; d.cell.styles.lineColor = INK; d.cell.styles.lineWidth = { top: 1, bottom: 0.5 }; }
      if (s.ind && d.column.index === 0) d.cell.styles.textColor = MUTED;
      if (typeof d.cell.raw === 'string' && d.cell.raw.startsWith('-R$')) d.cell.styles.textColor = [180, 35, 24];
    },
  });

  let y = doc.lastAutoTable.finalY + 14;
  if (!year) {
    doc.setFontSize(9).setTextColor(...INK);
    const txt = b.inadimplentes.length
      ? `Sem taxa condominial lançada para ${fmtMonth(b.ym)}: ${b.inadimplentes.map((u) => u.label).join(', ')}`
      : 'Todos os apartamentos com taxa condominial lançada para o mês.';
    doc.text(doc.splitTextToSize(txt, W - 2 * M), M, y);

    if (b.lancamentos.length) {
      doc.addPage();
      doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(...INK).text('Lançamentos do mês', M, 46);
      doc.autoTable({
        startY: 56,
        head: [['Data', 'Descrição', 'Classificação', 'Valor']],
        body: b.lancamentos.map((t) => {
          const sign = KINDS[t.kind].flow < 0 ? -1 : 1;
          const cat = t.splits?.length ? t.splits.map((s) => labels.categories[s.categoryId] || '').join(' + ') : labels.investments[t.investmentId] || '';
          const apto = t.unitId && labels.units[t.unitId] ? ` · apto ${labels.units[t.unitId]}` : '';
          return [fmtDate(t.date), t.description, `${labels.kinds[t.kind]} · ${cat}${apto}`, fmtMoney(sign * t.amount)];
        }),
        theme: 'plain',
        margin: { left: M, right: M },
        styles: { fontSize: 8, cellPadding: 3, textColor: INK, lineColor: [236, 238, 241], lineWidth: { bottom: 0.5 } },
        headStyles: { fontStyle: 'bold', textColor: MUTED, lineWidth: { bottom: 1 }, lineColor: INK },
        columnStyles: { 0: { cellWidth: 58 }, 3: { halign: 'right', cellWidth: 74 } },
      });
      y = doc.lastAutoTable.finalY + 14;
    }
  }

  // Assinaturas
  const H = doc.internal.pageSize.getHeight();
  if (y > H - 90) { doc.addPage(); y = 60; }
  const sy = Math.max(y + 50, H - 80);
  const half = (W - 2 * M - 60) / 2;
  doc.setDrawColor(...INK).setLineWidth(0.6);
  doc.line(M, sy, M + half, sy);
  doc.line(W - M - half, sy, W - M, sy);
  doc.setFontSize(9).setTextColor(...MUTED);
  doc.text(b.condo.sindico ? `${b.condo.sindico} — Síndico(a)` : 'Síndico(a)', M + half / 2, sy + 12, { align: 'center' });
  doc.text('Conselho fiscal', W - M - half / 2, sy + 12, { align: 'center' });
  doc.setFontSize(7).setTextColor(154, 161, 173).text(`Gerado pelo ALSindico em ${new Date().toLocaleString('pt-BR')}`, W / 2, H - 20, { align: 'center' });
  return doc.output('arraybuffer');
}
