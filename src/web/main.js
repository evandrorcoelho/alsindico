// Ponto de entrada do ALSindico como artefato do Claude.
import { makeWebApi } from './api.js';
import { start, go } from '../renderer/app.js';
import { loadStatement } from '../renderer/views/importar.js';
import { readStatementFile } from '../renderer/fileio.js';

// Ganchos só para o teste local (simulação do Claude); não existem no artefato publicado.
if (window.__ALS_TEST__) window.__als = { loadStatement, readStatementFile, go };

const CDN = 'https://cdnjs.cloudflare.com/ajax/libs';
window.ALS_LIBS = {
  pdf: [`${CDN}/pdf.js/3.11.174/pdf.min.js`, `${CDN}/pdf.js/3.11.174/pdf.worker.min.js`],
  jspdf: [`${CDN}/jspdf/2.5.1/jspdf.umd.min.js`, `${CDN}/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js`],
  exceljs: [`${CDN}/exceljs/4.4.0/exceljs.min.js`],
};

// Quando instalado como app pelo Claude, usa o ícone do ALSindico no Dock em vez do ícone genérico.
async function setAppIcon() {
  try {
    const desktop = await window.claude?.use?.('desktop');
    if (desktop?.app?.dock) await desktop.app.dock.setIcon(__ALS_ICON__);
  } catch (e) {
    console.warn('ícone do app:', e);
  }
}

async function boot() {
  setAppIcon();
  document.body.classList.add('web');
  const app = document.getElementById('app');
  app.innerHTML = '<div class="boot"><span class="logo">AL</span><p>Carregando os dados do condomínio…</p></div>';
  const slow = setTimeout(() => {
    const p = app.querySelector('.boot p');
    if (p) p.textContent = 'O banco de dados está demorando para responder. Aguarde mais um pouco…';
  }, 10000);
  let api = null;
  try {
    api = await makeWebApi();
  } catch (e) {
    console.error(e);
  }
  clearTimeout(slow);
  if (!api) {
    app.innerHTML = `<div class="boot"><span class="logo">AL</span><h2>Entre no claude.ai para usar o ALSindico</h2>
      <p>Os dados do condomínio ficam guardados neste artefato e só aparecem para quem está conectado e tem acesso.</p></div>`;
    return;
  }
  window.api = api;
  try {
    await start();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="boot"><span class="logo">AL</span><h2>Não foi possível abrir os dados</h2><p></p></div>`;
    app.querySelector('.boot p').textContent = e.message || String(e);
  }
}

boot();
