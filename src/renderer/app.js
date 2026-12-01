import { state, loadDb } from './state.js';
import { toast, $, $$ } from './ui.js';
import { esc } from '../shared/util.js';
import * as inicio from './views/inicio.js';
import * as lancamentos from './views/lancamentos.js';
import * as importar from './views/importar.js';
import * as apartamentos from './views/apartamentos.js';
import * as investimentos from './views/investimentos.js';
import * as balancete from './views/balancete.js';
import * as config from './views/config.js';

const VIEWS = {
  inicio: ['Início', '◉', inicio],
  lancamentos: ['Lançamentos', '≡', lancamentos],
  importar: ['Importar extrato', '⇪', importar],
  apartamentos: ['Apartamentos', '⌂', apartamentos],
  investimentos: ['Investimentos', '◔', investimentos],
  balancete: ['Balancete', '▤', balancete],
  config: ['Configurações', '⚙', config],
};

let current = 'inicio';

export async function go(view) {
  current = view;
  $$('.nav a').forEach((a) => a.classList.toggle('on', a.dataset.view === view));
  const main = $('#main');
  main.scrollTop = 0;
  try {
    await VIEWS[view][2].render(main);
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="alert error">Erro ao abrir a tela: ${esc(e.message)}</div>`;
  }
}

/** Aviso fixo quando os dados mudaram em outro lugar: esta tela para de salvar até recarregar. */
function showStale(msg) {
  let bar = $('.stale-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'stale-bar';
    bar.setAttribute('role', 'alert');
    bar.innerHTML = '<p></p><button class="btn primary" type="button">Recarregar dados</button>';
    document.body.appendChild(bar);
    bar.querySelector('button').onclick = async () => {
      const btn = bar.querySelector('button');
      btn.disabled = true;
      btn.textContent = 'Recarregando…';
      try {
        await loadDb();
        const name = $('[data-condo-name]');
        if (name) name.textContent = state.db.settings.condoName;
        bar.hidden = true;
        await go(current);
        toast('Dados atualizados');
      } catch (e) {
        toast(`Não foi possível recarregar: ${e.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Recarregar dados';
      }
    };
  }
  bar.querySelector('p').textContent = msg;
  bar.hidden = false;
}

export async function start() {
  await loadDb();
  $('#app').innerHTML = `
    <aside class="sidebar">
      <div class="brand"><span class="logo">AL</span><div><b>ALSindico</b><small data-condo-name>${esc(state.db.settings.condoName)}</small></div></div>
      <nav class="nav">${Object.entries(VIEWS).map(([k, [label, icon]]) => `<a href="#" data-view="${k}"><i>${icon}</i>${label}</a>`).join('')}</nav>
    </aside>
    <main id="main"></main>`;
  $$('.nav a').forEach((a) => (a.onclick = (e) => { e.preventDefault(); go(a.dataset.view); }));
  window.api.onBackupDone?.((info) => {
    if (info.error) toast(`Falha no backup automático: ${info.error}`, 'error');
    else if (info.reason === 'automático') toast('Backup automático concluído');
    if (current === 'inicio' || current === 'config') go(current);
  });
  window.api.onStale?.((msg) => showStale(msg));
  go(state.fresh ? 'config' : 'inicio');
  if (state.fresh) toast('Bem-vindo! Comece informando os dados do condomínio e o saldo inicial.');
}
