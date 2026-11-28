import { esc, fmtMoney } from '../shared/util.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  let box = document.querySelector('.toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    document.body.appendChild(box);
  }
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, type === 'error' ? 6000 : 3200);
}

/** Abre um modal. `build(body, close)` preenche o conteúdo. Retorna função close. */
export function modal({ title, body, wide = false, onClose }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    <header><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Fechar">✕</button></header>
    <div class="modal-body"></div></div>`;
  document.body.appendChild(back);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.querySelector('[data-close]').onclick = close;
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  const bodyEl = back.querySelector('.modal-body');
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else body(bodyEl, close);
  setTimeout(() => bodyEl.querySelector('input:not([type=hidden]),select,textarea')?.focus(), 30);
  return close;
}

export function confirmDialog({ title = 'Confirmar', message, ok = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    modal({
      title,
      onClose: () => { if (!done) resolve(false); },
      body: (b, close) => {
        b.innerHTML = `<p class="confirm-msg">${message}</p>
          <div class="actions"><button class="btn" data-no>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(ok)}</button></div>`;
        b.querySelector('[data-no]').onclick = () => close();
        b.querySelector('[data-yes]').onclick = () => { done = true; resolve(true); close(); };
      },
    });
  });
}

export function options(list, selected, { empty } = {}) {
  return (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') +
    list.map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

export function moneyInputValue(cents) {
  if (cents === null || cents === undefined || cents === '') return '';
  return (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function moneyCell(cents, { signed = false } = {}) {
  const cls = signed ? (cents < 0 ? 'neg' : cents > 0 ? 'pos' : '') : '';
  return `<span class="money ${cls}">${fmtMoney(cents)}</span>`;
}

export function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}
