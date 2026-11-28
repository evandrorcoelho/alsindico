import { migrate, emptyDb } from '../shared/model.js';
import { todayISO } from '../shared/util.js';

export const state = { db: null, month: todayISO().slice(0, 7), fresh: false };

export async function loadDb() {
  const raw = await window.api.loadDb();
  state.fresh = !raw;
  state.db = migrate(raw || emptyDb());
  if (!raw) await save();
}

export async function save() {
  await window.api.saveDb(state.db);
}
