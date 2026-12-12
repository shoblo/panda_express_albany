// node:sqlite in the shape a Durable Object's storage.sql is used in lib/orders.js
import { DatabaseSync } from 'node:sqlite';
export function memorySql() {
  const db = new DatabaseSync(':memory:');
  return { exec: (q, ...p) => { const st = db.prepare(q); return /^\s*(SELECT|WITH)/i.test(q) ? st.all(...p) : (st.run(...p), []); } };
}
