// Extrai linhas de texto de um PDF com pdf.js (funciona no navegador e no Node).
// As linhas são montadas agrupando os trechos pela posição vertical e ordenando pela horizontal.

export async function extractPdfLines(pdfjsLib, data) {
  const doc = await pdfjsLib.getDocument({ data, isEvalSupported: false, disableFontFace: true }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const rows = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const x = it.transform[4];
      const y = it.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) <= 3);
      if (!row) rows.push((row = { y, items: [] }));
      row.items.push({ x, w: it.width || 0, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      let out = '';
      let end = null;
      for (const it of r.items) {
        if (end !== null) out += it.x - end > 8 ? '   ' : it.x - end > 0.5 ? ' ' : '';
        out += it.s;
        end = it.x + it.w;
      }
      lines.push(out.trim());
    }
  }
  await doc.destroy?.();
  return lines;
}
