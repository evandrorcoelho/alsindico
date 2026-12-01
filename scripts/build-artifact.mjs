// Gera artifact/alsindico.html: o app inteiro (JS + CSS) numa única página para publicar como artefato do Claude.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'artifact', 'alsindico.html');

const result = await build({
  entryPoints: [path.join(root, 'src/web/main.js')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  write: false,
  legalComments: 'none',
  // Ícone do app instalado pelo Claude (Dock/Launchpad): PNG 256px de build/icon.png.
  define: {
    __ALS_ICON__: JSON.stringify('data:image/png;base64,' + fs.readFileSync(path.join(root, 'build/icon-256.png')).toString('base64')),
  },
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');

const html = `<title>ALSindico</title>
<link rel="artifact-thumbnail" href="thumb.png">
<meta name="claude:viewport-fit-sides" content="cover">
<style>
${css}
</style>
<div id="app" class="shell"></div>
<script>
${js}
</script>
`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`artifact -> ${path.relative(root, out)} (${(html.length / 1024).toFixed(0)} KB)`);
