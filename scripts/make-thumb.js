// Gera artifact/thumb.png (1200x630), miniatura do card do artefato, sem dados do condomínio: npm run thumb
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'artifact', 'thumb.png');
const rows = [['Taxas condominiais', 78], ['Fundo de Reserva', 52], ['Limpeza', 34], ['Manutenções', 61], ['Energia', 18], ['Água', 26]];
const bars = rows.map(([l, w], i) => `<div class="r"><span>${l}</span><i style="width:${w}%;background:${i < 2 ? '#34a582' : '#cfe3dc'}"></i></div>`).join('');
const months = ['Out', 'Nov', 'Dez', 'Jan', 'Fev', 'Mar'];
const cols = [44, 70, 58, 66, 52, 74].map((h, i) => `<div class="c"><b style="height:${h}%"></b><em>${months[i]}</em></div>`).join('');
const html = `<html><head><style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;font-family:-apple-system,'Helvetica Neue',Arial,sans-serif;background:linear-gradient(135deg,#17594a 0%,#1f6f5c 45%,#2f9474 100%);color:#fff;display:flex;padding:72px 72px;gap:56px;overflow:hidden}
.l{flex:0 0 470px;display:flex;flex-direction:column;justify-content:center;gap:26px}
.logo{width:108px;height:108px;border-radius:26px;background:rgba(255,255,255,.14);border:2px solid rgba(255,255,255,.28);display:grid;place-items:center;font-weight:800;font-size:46px;letter-spacing:-1px;position:relative}
.logo:before{content:'';position:absolute;top:18px;left:30px;width:44px;height:44px;border-left:5px solid #fff;border-top:5px solid #fff;transform:rotate(45deg) translate(6px,6px);opacity:.85;border-radius:3px}
.logo span{margin-top:28px}
h1{font-size:76px;font-weight:800;letter-spacing:-2px;line-height:1}
p{font-size:27px;line-height:1.35;color:#d9efe7;max-width:440px}
.card{flex:1;background:#fff;border-radius:22px;padding:34px 34px 28px;color:#1d2a26;box-shadow:0 30px 60px rgba(0,0,0,.25);display:flex;flex-direction:column;gap:22px;transform:rotate(-1.5deg);margin-top:6px}
.h{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #1f6f5c;padding-bottom:14px}
.h b{font-size:24px}.h span{font-size:16px;color:#6b7a74;background:#dff0ea;color:#1f6f5c;padding:6px 12px;border-radius:999px;font-weight:600}
.r{display:grid;grid-template-columns:190px 1fr;align-items:center;gap:14px;font-size:17px;color:#45534e}
.r i{display:block;height:14px;border-radius:7px}
.ch{display:flex;align-items:flex-end;gap:18px;height:120px;padding-top:6px;border-top:1px solid #e3e9e6}
.c{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:6px}
.c b{width:100%;background:#1f6f5c;border-radius:6px 6px 2px 2px;opacity:.85}.c em{font-style:normal;font-size:14px;color:#6b7a74}
</style></head><body>
<div class="l"><div class="logo"><span>AL</span></div><h1>ALSindico</h1><p>Receitas por apartamento, despesas, aplicação e o balancete do mês.</p></div>
<div class="card"><div class="h"><b>Balancete</b><span>mensal</span></div>${bars}<div class="ch">${cols}</div></div>
</body></html>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1200, height: 630, show: false, frame: false, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 400));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: 1200, height: 630 });
  fs.writeFileSync(out, img.resize({ width: 1200, height: 630 }).toPNG());
  console.log('ok', fs.statSync(out).size);
  app.quit();
});
