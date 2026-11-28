import { state, save } from '../state.js';
import { scanDuplicates, mergeTransactions } from '../../shared/dedupe.js';
import { fmtDate, fmtMoney, esc, uid, parseMoney } from '../../shared/util.js';
import { unitLabel, unitById } from '../../shared/model.js';
import { modal, toast, confirmDialog, moneyInputValue, options, $, $$ } from '../ui.js';
import { txSummary, sourceLabel } from '../txform.js';
import { migrate } from '../../shared/model.js';
import { pickFile } from '../fileio.js';
import { go } from '../app.js';

const INTERVALS = [[6, 'A cada 6 horas'], [12, 'A cada 12 horas'], [24, 'Diariamente'], [72, 'A cada 3 dias'], [168, 'Semanalmente']];

export async function render(el) {
  const db = state.db;
  const s = db.settings;
  const bk = await window.api.listBackups();
  const info = await window.api.info();

  el.innerHTML = `
    <header class="page-head"><div><h1>Configurações</h1><p class="muted">Condomínio, saldo inicial, categorias e backup</p></div></header>

    <section class="card">
      <h3>Condomínio</h3>
      <form class="form" data-condo>
        <div class="grid g3">
          <label>Nome<input name="condoName" value="${esc(s.condoName)}"></label>
          <label>CNPJ<input name="cnpj" value="${esc(s.cnpj)}"></label>
          <label>Síndico(a)<input name="sindico" value="${esc(s.sindico)}"></label>
        </div>
        <div class="grid g3">
          <label>Início do controle<input type="date" name="openingDate" value="${esc(s.openingDate)}"></label>
          <label>Saldo da conta corrente nessa data<input name="openingBalance" inputmode="decimal" value="${moneyInputValue(s.openingBalance)}"></label>
          <div class="label-like"><span>&nbsp;</span><button class="btn primary">Salvar</button></div>
        </div>
        <p class="hint">O saldo inicial é o saldo da conta no Inter no começo do dia de início. Saldos dos investimentos são informados em cada investimento.
        Lançamentos anteriores a essa data não entram nos saldos.</p>
      </form>
    </section>

    ${bk.mode === 'web' ? webBackupHtml(bk) : desktopBackupHtml(bk)}

    <section class="card">
      <h3>Categorias</h3>
      <div class="cats">
        ${['receita', 'despesa'].map((kind) => `<div><h4>${kind === 'receita' ? 'Receitas' : 'Despesas'}</h4>
          <ul>${db.categories.filter((c) => c.kind === kind).map((c) => `<li data-cat="${c.id}"><span>${esc(c.name)}</span>${c.fixed ? '<span class="chip muted">padrão</span>' : `<button class="icon-btn" data-ren title="Renomear">✎</button><button class="icon-btn" data-delcat title="Excluir">🗑</button>`}</li>`).join('')}</ul>
          <form class="input-row" data-addcat="${kind}"><input name="n" placeholder="Nova categoria de ${kind}"><button class="btn small">Adicionar</button></form></div>`).join('')}
      </div>
    </section>

    <section class="card">
      <h3>Ferramentas</h3>
      <div class="actions left-align"><button class="btn" data-dups>Verificar lançamentos duplicados</button></div>
      <p class="muted small">Dados em: ${esc(info.dataFile)} · ALSindico ${esc(info.version)}</p>
    </section>`;

  const rerender = () => render(el);
  const f = $('[data-condo]', el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const ob = parseMoney(f.openingBalance.value || '0');
    if (!Number.isFinite(ob)) return toast('Saldo inicial inválido', 'error');
    Object.assign(s, { condoName: f.condoName.value.trim() || 'Condomínio', cnpj: f.cnpj.value.trim(), sindico: f.sindico.value.trim(), openingDate: f.openingDate.value, openingBalance: ob });
    await save();
    document.querySelector('[data-condo-name]').textContent = s.condoName;
    toast('Configurações salvas');
  };

  const saveBackupCfg = async (patch) => { Object.assign(s.backup, patch); await save(); rerender(); };
  $('[data-interval]', el).onchange = (e) => saveBackupCfg({ intervalHours: Number(e.target.value) });
  $('[data-keep]', el).onchange = (e) => saveBackupCfg({ keep: Number(e.target.value) });
  if (bk.mode === 'web') wireWebBackup(el, bk, rerender);
  else wireDesktopBackup(el, bk, rerender, saveBackupCfg);

  $$('[data-addcat]', el).forEach((form) => (form.onsubmit = async (e) => {
    e.preventDefault();
    const name = form.n.value.trim();
    if (!name) return;
    db.categories.push({ id: uid(form.dataset.addcat === 'receita' ? 'rec' : 'des'), name, kind: form.dataset.addcat });
    await save();
    rerender();
  }));
  $$('[data-cat]', el).forEach((li) => {
    const c = db.categories.find((x) => x.id === li.dataset.cat);
    $('[data-ren]', li)?.addEventListener('click', async () => {
      const name = await promptText('Renomear categoria', c.name);
      if (!name) return;
      c.name = name;
      await save();
      rerender();
    });
    $('[data-delcat]', li)?.addEventListener('click', async () => {
      const used = db.transactions.filter((t) => (t.splits || []).some((sp) => sp.categoryId === c.id)).length;
      if (used) return toast(`Categoria usada em ${used} lançamento(s); não pode ser excluída.`, 'error');
      db.categories = db.categories.filter((x) => x.id !== c.id);
      await save();
      rerender();
    });
  });
  $('[data-dups]', el).onclick = () => openDuplicateScan(rerender);
}

function promptText(title, value) {
  return new Promise((resolve) => {
    let done = false;
    modal({
      title,
      onClose: () => { if (!done) resolve(null); },
      body: (b, close) => {
        b.innerHTML = `<form class="form"><input name="v" value="${esc(value)}"><div class="actions"><button type="button" class="btn" data-c>Cancelar</button><button class="btn primary">OK</button></div></form>`;
        $('[data-c]', b).onclick = close;
        $('form', b).onsubmit = (e) => { e.preventDefault(); done = true; resolve($('form', b).v.value.trim()); close(); };
      },
    });
  });
}

const KEEP = [[10, '10 backups'], [30, '30 backups'], [60, '60 backups'], [120, '120 backups'], [365, '365 backups']];
const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR') : '');

function desktopBackupHtml(bk) {
  return `<section class="card">
      <h3>Backup</h3>
      <div class="grid g3 form">
        <label>Pasta<div class="input-row"><input readonly value="${esc(bk.dir)}"><button class="btn small" data-dir>Alterar…</button></div></label>
        <label>Frequência<select data-interval>${options(INTERVALS, bk.intervalHours)}</select></label>
        <label>Manter os últimos<select data-keep>${options(KEEP, bk.keep)}</select></label>
      </div>
      <p class="hint">O backup automático roda com o app aberto, na frequência escolhida, e também ao fechar o app se houver alterações.
      Dica: escolha uma pasta no <b>iCloud Drive</b> ou OneDrive para ter cópia fora do Mac.</p>
      <p>${bk.state?.lastBackupAt ? `Último backup: <b>${fmtWhen(bk.state.lastBackupAt)}</b>` : 'Nenhum backup ainda.'}
        ${bk.state?.lastError ? `<br><span class="neg">Último erro: ${esc(bk.state.lastError)}</span>` : ''}</p>
      <div class="actions left-align">
        <button class="btn primary" data-backup>Fazer backup agora</button>
        <button class="btn" data-open-dir>Abrir pasta</button>
        <button class="btn" data-restore-file>Restaurar de um arquivo…</button>
      </div>
      ${bk.files.length ? `<details class="backups"><summary>${bk.files.length} backup(s) nesta pasta</summary>
        <table class="table compact">${bk.files.slice(0, 30).map((f) => `<tr><td>${esc(f.name)}</td><td>${(f.size / 1024).toFixed(0)} KB</td><td><button class="btn small" data-restore="${esc(f.file)}">Restaurar</button></td></tr>`).join('')}</table></details>` : ''}
    </section>`;
}

function wireDesktopBackup(el, bk, rerender, saveBackupCfg) {
  $('[data-dir]', el).onclick = async () => { const d = await window.api.chooseBackupDir(); if (d) await saveBackupCfg({ dir: d }); };
  $('[data-backup]', el).onclick = async () => {
    try { const p = await window.api.backupNow(); toast('Backup salvo: ' + p.split('/').pop()); rerender(); } catch (e) { toast(e.message, 'error'); }
  };
  $('[data-open-dir]', el).onclick = () => window.api.showInFolder(bk.state?.lastFile || bk.dir + '/');
  $('[data-restore-file]', el).onclick = async () => { const p = await window.api.pickBackupFile(); if (p) restore(p); };
  $$('[data-restore]', el).forEach((b) => (b.onclick = () => restore(b.dataset.restore)));
}

function webBackupHtml(bk) {
  const snaps = bk.snapshots || [];
  return `<section class="card">
      <h3>Backup</h3>
      <div class="grid g3 form">
        <label>Backup automático<select data-interval>${options(INTERVALS, bk.intervalHours)}</select></label>
        <label>Manter os últimos<select data-keep>${options(KEEP, bk.keep)}</select></label>
        <div class="label-like"><span>Último backup automático</span><b>${bk.state?.lastBackupAt ? fmtWhen(bk.state.lastBackupAt) : 'ainda não feito'}</b></div>
      </div>
      <p class="hint">Os backups automáticos ficam guardados dentro deste app, na frequência escolhida, sempre que ele estiver aberto.
      Para ter uma cópia fora do Claude, baixe o arquivo de backup de vez em quando e guarde no OneDrive ou iCloud.
      ${bk.state?.lastFileAt ? `Último arquivo baixado: <b>${fmtWhen(bk.state.lastFileAt)}</b>.` : 'Nenhum arquivo baixado ainda.'}</p>
      ${bk.state?.lastError ? `<p class="neg">Último erro: ${esc(bk.state.lastError)}</p>` : ''}
      <div class="actions left-align">
        <button class="btn" data-backup>Fazer backup agora</button>
        <button class="btn primary" data-download>Baixar arquivo de backup</button>
        <button class="btn" data-restore-file>Restaurar de um arquivo…</button>
      </div>
      ${snaps.length ? `<details class="backups"><summary>${snaps.length} backup(s) guardado(s) no app</summary>
        <div class="table-scroll"><table class="table compact">${snaps.map((b) => `<tr><td>${fmtWhen(b.createdAt)}</td><td>${esc(b.reason || '')}</td><td>${b.transactions} lançamentos</td>
          <td class="row-actions"><button class="btn small" data-restore-snap="${esc(b.id)}">Restaurar</button> <button class="icon-btn" data-del-snap="${esc(b.id)}" title="Apagar" aria-label="Apagar backup">🗑</button></td></tr>`).join('')}</table></div></details>` : ''}
    </section>`;
}

function wireWebBackup(el, bk, rerender) {
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { toast(e.message || String(e), 'error'); } finally { btn.disabled = false; } };
  $('[data-backup]', el).onclick = (e) => busy(e.currentTarget, async () => { const r = await window.api.backupNow(); if (r) toast(r + ' salvo'); rerender(); });
  $('[data-download]', el).onclick = (e) => busy(e.currentTarget, async () => { const r = await window.api.downloadBackup(); if (r) { toast('Arquivo de backup salvo'); rerender(); } });
  $('[data-restore-file]', el).onclick = (e) => busy(e.currentTarget, async () => {
    const file = await pickFile('.json,.alsindico,application/json');
    if (!file) return;
    const meta = await window.api.readBackupFile(file);
    await confirmRestore(meta, null);
  });
  $$('[data-restore-snap]', el).forEach((b) => (b.onclick = (e) => busy(e.currentTarget, async () => {
    const meta = await window.api.readSnapshotMeta(b.dataset.restoreSnap);
    const when = bk.snapshots.find((x) => x.id === b.dataset.restoreSnap)?.createdAt;
    await confirmRestore(meta, when);
  })));
  $$('[data-del-snap]', el).forEach((b) => (b.onclick = async () => {
    if (!(await confirmDialog({ title: 'Apagar backup', message: 'Apagar este backup guardado no app? Isso não pode ser desfeito.', ok: 'Apagar', danger: true }))) return;
    await window.api.deleteSnapshot(b.dataset.delSnap);
    rerender();
  }));
}

async function confirmRestore(meta, when) {
  const ok = await confirmDialog({
    title: 'Restaurar backup',
    message: `Restaurar ${when ? `o backup de <b>${fmtWhen(when)}</b>` : 'este arquivo'} (${esc(meta.condoName || '')}, ${meta.transactions} lançamentos, ${meta.units} apartamentos)?<br><br>
      Os dados atuais serão substituídos. Antes disso, um backup dos dados atuais é guardado no app.`,
    ok: 'Restaurar',
    danger: true,
  });
  if (!ok) return;
  const data = await window.api.restoreData(meta.data);
  state.db = migrate(data);
  document.querySelector('[data-condo-name]').textContent = state.db.settings.condoName;
  toast('Backup restaurado');
  go('inicio');
}

async function restore(file) {
  try {
    const meta = await window.api.readBackup(file);
    const ok = await confirmDialog({
      title: 'Restaurar backup',
      message: `Restaurar o backup de <b>${meta.createdAt ? new Date(meta.createdAt).toLocaleString('pt-BR') : '?'}</b> (${esc(meta.condoName)}, ${meta.transactions} lançamentos, ${meta.units} apartamentos)?<br><br>
        Os dados atuais serão substituídos. Antes disso, um backup dos dados atuais é gerado automaticamente.`,
      ok: 'Restaurar',
      danger: true,
    });
    if (!ok) return;
    await window.api.restoreBackup(file);
    location.reload();
  } catch (e) {
    toast(e.message, 'error');
  }
}

/** Lista pares suspeitos de duplicidade para mesclar ou marcar como "não é duplicado". */
export function openDuplicateScan(onDone) {
  const db = state.db;
  db.dupIgnore = db.dupIgnore || [];
  const keyOf = (p) => [p.a.id, p.b.id].sort().join('|');
  const side = (t) => `<div class="dup-side"><b>${fmtDate(t.date)}</b> · ${fmtMoney(t.amount)} · ${sourceLabel(t.source)}<br>${esc(t.description)}
    <div class="sub">${esc(txSummary(t))}${t.unitId ? ` · apto ${esc(unitLabel(unitById(db, t.unitId)))}` : ''}${t.bankDescription && t.bankDescription !== t.description ? ` · extrato: ${esc(t.bankDescription)}` : ''}</div></div>`;
  modal({
    title: 'Lançamentos possivelmente duplicados',
    wide: true,
    onClose: onDone,
    body: (b) => {
      const draw = () => {
        const pairs = scanDuplicates(db.transactions).filter((p) => !db.dupIgnore.includes(keyOf(p)));
        b.innerHTML = pairs.length
          ? `<p class="muted">Mesclar mantém a classificação manual e os dados do extrato em um único lançamento.</p>${pairs.map((p, i) => `
            <div class="dup-pair" data-i="${i}">${side(p.a)}<div class="dup-mid">⇄<div class="sub">${esc(p.reason)}</div></div>${side(p.b)}
              <div class="dup-actions"><button class="btn small primary" data-merge>Mesclar</button><button class="btn small" data-ignore>Não é duplicado</button></div></div>`).join('')}`
          : '<p class="empty">Nenhum duplicado encontrado. 🎉</p>';
        $$('.dup-pair', b).forEach((row) => {
          const p = pairs[Number(row.dataset.i)];
          $('[data-merge]', row).onclick = async () => {
            const m = mergeTransactions(p.a, p.b);
            db.transactions = db.transactions.filter((t) => t.id !== p.a.id && t.id !== p.b.id);
            db.transactions.push(m);
            await save();
            toast('Mesclado');
            draw();
          };
          $('[data-ignore]', row).onclick = async () => {
            db.dupIgnore.push(keyOf(p));
            await save();
            draw();
          };
        });
      };
      draw();
    },
  });
}
