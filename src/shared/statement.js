// Leitura de extratos do Banco Inter (CSV exportado pelo app/internet banking, ou OFX).
import { parseMoney, parseDate, hash, normalize } from './util.js';

/** Retorna { format, rows: [{date, description, amount (centavos com sinal), balance, bankRef}], finalBalance } */
export function parseStatement(text, filename = '') {
  if (Array.isArray(text)) return parseInterPdf(text);
  const t = String(text).replace(/^﻿/, '');
  if (/<OFX>|OFXHEADER/i.test(t) || /\.ofx$/i.test(filename)) return parseOFX(t);
  return parseCSV(t);
}

export function parseOFX(text) {
  const rows = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const tag = (b, name) => {
    const m = b.match(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i'));
    return m ? m[1].trim() : '';
  };
  for (const raw of blocks) {
    const b = raw.split(/<\/STMTTRN>/i)[0];
    const date = parseDate(tag(b, 'DTPOSTED'));
    const amount = parseMoney(tag(b, 'TRNAMT').replace(',', '.'));
    if (!date || !Number.isFinite(amount)) continue;
    const memo = tag(b, 'MEMO');
    const name = tag(b, 'NAME');
    const description = [name, memo].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' - ');
    const fitid = tag(b, 'FITID');
    rows.push({ date, description: decodeEntities(description), amount, balance: null, bankRef: fitid ? `ofx:${fitid}` : null });
  }
  const bal = text.match(/<LEDGERBAL>[\s\S]*?<BALAMT>([^<\r\n]+)[\s\S]*?<DTASOF>([^<\r\n]+)/i);
  fillRefs(rows);
  return {
    format: 'OFX',
    rows,
    finalBalance: bal ? { amount: parseMoney(bal[1].trim().replace(',', '.')), date: parseDate(bal[2].trim()) } : null,
  };
}

function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function splitCSVLine(line, sep) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function parseCSV(text) {
  const lines = text.split(/\r?\n/);
  let headerIdx = -1;
  let sep = ';';
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const n = normalize(lines[i]);
    if (n.includes('data') && n.includes('valor')) {
      headerIdx = i;
      sep = (lines[i].match(/;/g) || []).length >= (lines[i].match(/,/g) || []).length ? ';' : ',';
      break;
    }
  }
  if (headerIdx < 0) throw new Error('Não encontrei o cabeçalho do extrato (colunas "Data" e "Valor"). Exporte o extrato do Inter em CSV ou OFX.');

  const header = splitCSVLine(lines[headerIdx], sep).map(normalize);
  const find = (...names) => header.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const iDate = find('data lancamento', 'data');
  const iHist = find('historico');
  const iDesc = find('descricao');
  const iValor = find('valor');
  const iSaldo = find('saldo');

  const rows = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const c = splitCSVLine(lines[i], sep);
    const date = parseDate(c[iDate]);
    const amount = parseMoney(c[iValor]);
    if (!date || !Number.isFinite(amount) || amount === 0) continue;
    const description = [iHist >= 0 ? c[iHist] : '', iDesc >= 0 ? c[iDesc] : ''].filter(Boolean).join(' - ');
    const balance = iSaldo >= 0 ? parseMoney(c[iSaldo]) : null;
    rows.push({ date, description, amount, balance: Number.isFinite(balance) ? balance : null, bankRef: null });
  }
  // O Inter lista do mais recente para o mais antigo em algumas versões; o saldo final é o da data mais recente.
  let finalBalance = null;
  const withBal = rows.filter((r) => r.balance !== null);
  if (withBal.length) {
    const first = withBal[0];
    const last = withBal[withBal.length - 1];
    const newest = first.date > last.date ? first : last;
    finalBalance = { amount: newest.balance, date: newest.date };
  }
  fillRefs(rows);
  return { format: 'CSV', rows, finalBalance };
}

/**
 * Linhas sem ID do banco (CSV e PDF) recebem uma referência estável: data|valor|n-ésima ocorrência.
 * Não usa a descrição, que muda de formato entre o CSV e o PDF do Inter; assim o mesmo período
 * importado em formatos diferentes é reconhecido como já importado.
 */
function fillRefs(rows) {
  const seen = {};
  for (const r of rows) {
    if (r.bankRef) continue;
    const key = `${r.date}|${r.amount}`;
    seen[key] = (seen[key] || 0) + 1;
    r.bankRef = `bank:${hash(key + '|' + seen[key])}`;
  }
}

const MESES_PT = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const AMOUNT = String.raw`(-?\s?R\$\s?-?[\d.]+,\d{2})`;

/** Extrato em PDF do Inter, já convertido em linhas de texto (ver pdftext.js). */
export function parseInterPdf(lines) {
  const rows = [];
  let date = null;
  let pending = '';
  const daily = [];
  const txRe = new RegExp(`^(.*?)\\s*${AMOUNT}\\s+${AMOUNT}\\s*$`);
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const d = normalize(line).match(/^(\d{1,2}) de ([a-z]+) de (\d{4})/);
    if (d && MESES_PT[d[2]]) {
      date = `${d[3]}-${String(MESES_PT[d[2]]).padStart(2, '0')}-${d[1].padStart(2, '0')}`;
      const sd = line.match(new RegExp(`Saldo do dia:\\s*${AMOUNT}`, 'i'));
      if (sd) daily.push({ date, amount: parseMoney(sd[1]) });
      pending = '';
      continue;
    }
    if (!date) continue;
    if (/^fale com a gente|^sac:|ouvidoria|^valor saldo por transa/i.test(normalize(line))) { pending = ''; continue; }
    const m = line.match(txRe);
    if (m) {
      const description = cleanPdfDescription([pending, m[1]].filter(Boolean).join(' '));
      const amount = parseMoney(m[2]);
      const balance = parseMoney(m[3]);
      if (description && Number.isFinite(amount) && amount !== 0) rows.push({ date, description, amount, balance: Number.isFinite(balance) ? balance : null, bankRef: null });
      pending = '';
    } else {
      pending = pending ? `${pending} ${line}` : line;
    }
  }
  if (!rows.length) throw new Error('Não encontrei movimentações neste PDF. Ele precisa ser o extrato do Banco Inter (com "Saldo do dia" e "Saldo por transação").');
  daily.sort((a, b) => a.date.localeCompare(b.date));
  fillRefs(rows);
  return { format: 'PDF', rows, finalBalance: daily.length ? daily[daily.length - 1] : null };
}

function cleanPdfDescription(s) {
  return s.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
}

/** Nome de quem pagou/recebeu, a partir da descrição do Inter ("Pix recebido: Cp :90400888-NATALIA G..."). */
export function payerName(description) {
  let s = String(description || '').replace(/["“”]/g, '');
  s = s.replace(/^.*?(pix (recebido|enviado)|ted (recebida|enviada)|transfer[eê]ncia (recebida|enviada))\s*[:\-]?\s*/i, '');
  s = s.replace(/^cp\s*:\s*/i, '').replace(/^[\d\s.\-/]+/, '').replace(/^-/, '').trim();
  return s.length >= 4 ? s : '';
}

/** Sugere tipo, categoria e apartamento para uma linha do extrato. */
export function classifyRow(row, db) {
  const desc = normalize(row.description);
  const credit = row.amount > 0;
  const amount = Math.abs(row.amount);
  const s = { kind: credit ? 'receita' : 'despesa', categoryId: credit ? 'rec_outras' : 'des_outras', unitId: null, investmentId: null, splits: null, ownTransfer: false };

  // Dinheiro vindo de outra conta do próprio condomínio não é receita (ex.: saldo trazido do banco antigo).
  const condo = normalize(db.settings?.condoName);
  if (credit && condo.length >= 6 && desc.includes(condo)) s.ownTransfer = true;

  // Movimentações de investimento do Inter (CDB, aplicação, resgate, poupança etc.)
  if (/\b(aplicacao|aplic|investimento|cdb|lci|lca|poupanca|tesouro|porquinho|meu porquinho)\b/.test(desc) || /\bresgate\b/.test(desc)) {
    s.kind = credit ? 'resgate' : 'aplicacao';
    s.categoryId = null;
    s.investmentId = db.investments[0]?.id ?? null;
    return s;
  }

  // Memória de classificações anteriores (mesma descrição sem números)
  const memKey = memoryKey(row.description);
  const mem = db.memory?.[memKey];
  if (mem && (mem.kind === 'receita') === credit) {
    Object.assign(s, { kind: mem.kind, categoryId: mem.categoryId ?? s.categoryId, unitId: mem.unitId ?? null, investmentId: mem.investmentId ?? null });
  }

  if (credit) {
    // Identifica o apartamento pelo nome do pagador (apelidos cadastrados)
    const unit = matchUnit(desc, db.units);
    if (unit) {
      s.unitId = unit.id;
      s.categoryId = 'rec_taxa';
    }
    if (s.unitId) s.splits = suggestSplits(amount, db.units.find((u) => u.id === s.unitId));
    // Pagador ainda desconhecido, mas o valor é exatamente uma taxa de condomínio: sugere a categoria.
    else if (!s.ownTransfer && db.units.some((u) => u.feeTaxa === amount || (u.feeTaxa || 0) + (u.feeFundo || 0) + (u.feeExtra || 0) === amount)) s.categoryId = 'rec_taxa';
  } else if (!mem) {
    if (/\btarifa|\bpacote de servicos|\bmanutencao de conta|\bcesta\b/.test(desc)) s.categoryId = 'des_tarifas';
    else if (/sabesp|copasa|cedae|sanepar|embasa|compesa|caesb|corsan|casan|agua/.test(desc)) s.categoryId = 'des_agua';
    else if (/enel|cemig|light|copel|celesc|cpfl|energisa|coelba|neoenergia|equatorial|eletropaulo|energia/.test(desc)) s.categoryId = 'des_energia';
    else if (/\bdarf\b|\bgps\b|\binss\b|\bfgts\b|esocial|receita federal/.test(desc)) s.categoryId = 'des_pessoal';
    else if (/cartorio|tabelionato|registro de imoveis/.test(desc)) s.categoryId = 'des_cartorio';
    else if (/contabil|contador/.test(desc)) s.categoryId = 'des_contabilidade';
    else if (/grafica|copiadora|xerox/.test(desc)) s.categoryId = 'des_grafica';
    else if (/seguro|seguradora/.test(desc)) s.categoryId = 'des_seguro';
  }
  return s;
}

export function memoryKey(description) {
  return normalize(description).replace(/\d+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function matchUnit(normDesc, units) {
  let best = null;
  let bestLen = 0;
  for (const u of units) {
    for (const alias of [u.owner, ...(u.aliases || [])]) {
      const a = normalize(alias);
      if (a.length >= 4 && normDesc.includes(a) && a.length > bestLen) { best = u; bestLen = a.length; }
    }
  }
  return best;
}

/** Divide um pagamento entre taxa / fundo de reserva / extra conforme os valores padrão do apartamento. */
export function suggestSplits(amount, unit) {
  if (!unit) return [{ categoryId: 'rec_taxa', amount }];
  const taxa = unit.feeTaxa || 0;
  const fundo = unit.feeFundo || 0;
  const extra = unit.feeExtra || 0;
  const combos = [
    [[taxa, 'rec_taxa'], [fundo, 'rec_fundo'], [extra, 'rec_extra']],
    [[taxa, 'rec_taxa'], [fundo, 'rec_fundo']],
    [[taxa, 'rec_taxa'], [extra, 'rec_extra']],
    [[taxa, 'rec_taxa']],
    [[extra, 'rec_extra']],
    [[fundo, 'rec_fundo']],
  ];
  for (const combo of combos) {
    const parts = combo.filter(([v]) => v > 0);
    if (parts.length && parts.reduce((a, [v]) => a + v, 0) === amount) return parts.map(([v, c]) => ({ categoryId: c, amount: v }));
  }
  // Pagou a mais (multa/juros) com taxa+fundo: diferença vai para multas e juros
  const base = taxa + fundo;
  if (taxa > 0 && amount > base && amount - base < base * 0.25) {
    return [
      { categoryId: 'rec_taxa', amount: taxa },
      ...(fundo ? [{ categoryId: 'rec_fundo', amount: fundo }] : []),
      { categoryId: 'rec_multa', amount: amount - base },
    ];
  }
  return [{ categoryId: 'rec_taxa', amount }];
}
