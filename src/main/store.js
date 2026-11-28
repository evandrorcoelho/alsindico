// Persistência em arquivo JSON com gravação atômica.
import fs from 'node:fs';
import path from 'node:path';

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'dados.json');
    fs.mkdirSync(dir, { recursive: true });
    this.data = null;
    this.changedAt = 0;
  }

  load() {
    if (this.data) return this.data;
    for (const f of [this.file, this.file + '.anterior']) {
      try {
        this.data = JSON.parse(fs.readFileSync(f, 'utf8'));
        return this.data;
      } catch (e) {
        if (e.code !== 'ENOENT') console.error('Falha ao ler', f, e);
      }
    }
    return null;
  }

  save(data) {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.anterior');
    fs.renameSync(tmp, this.file);
    this.data = data;
    this.changedAt = Date.now();
  }
}
