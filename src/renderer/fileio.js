// Seleção e leitura de arquivos no navegador (vale para o artefato e para o app de Mac).
import { extractPdfLines } from '../shared/pdftext.js';

/** Abre o seletor de arquivos. Resolve o File escolhido, ou null se cancelar. */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.hidden = true;
    document.body.appendChild(input);
    const done = (f) => { input.remove(); resolve(f); };
    input.addEventListener('change', () => done(input.files?.[0] || null));
    input.addEventListener('cancel', () => done(null));
    input.click();
  });
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Não foi possível carregar ${src.split('/').pop()}. Verifique a conexão.`));
    document.head.appendChild(s);
  });
}

const loaded = {};
/** Carrega uma biblioteca (uma vez) a partir das URLs em window.ALS_LIBS. */
export async function lib(name) {
  const urls = window.ALS_LIBS?.[name];
  if (!urls) throw new Error(`Biblioteca ${name} não configurada`);
  if (!loaded[name]) loaded[name] = (async () => { for (const u of urls) await loadScript(u); })();
  try {
    await loaded[name];
  } catch (e) {
    delete loaded[name];
    throw e;
  }
}

export async function decodeText(buf) {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  return utf8.includes('�') ? new TextDecoder('latin1').decode(buf) : utf8;
}

/** Lê um extrato: PDF vira lista de linhas; CSV/OFX vira texto. */
export async function readStatementFile(file) {
  const buf = await file.arrayBuffer();
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
    await lib('pdf');
    const lines = await extractPdfLines(window.pdfjsLib, new Uint8Array(buf));
    return { name: file.name, data: lines };
  }
  return { name: file.name, data: await decodeText(buf) };
}
