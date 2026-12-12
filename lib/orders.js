// Pickup orders: checking an order against the menu, and the order book (daily numbers 1, 2, 3…).
// The order book runs inside one Durable Object (see orderDesk.js), so numbers never clash
// even when two customers press "Place order" in the same second.
import { OPTION_VALUES, OPTION_GROUP_ZH } from './catalog.js';

export const SPICE_ZH = { marked: ['小辣', '中辣', '大辣'], plain: ['不辣', '加辣'] };
export const SPICE_EN = { marked: ['Mild', 'Medium', 'Hot'], plain: ['Not spicy', 'Spicy'] };
export const STATUSES = ['new', 'accepted', 'ready', 'done', 'cancelled'];
const NEXT = { new: ['accepted', 'cancelled'], accepted: ['ready', 'cancelled', 'new'], ready: ['done', 'accepted', 'cancelled'], done: ['ready'], cancelled: ['new'] };
export const KEEP_CONTACT_DAYS = 30;       // name and phone are wiped after this; dishes and totals stay for statistics

// The restaurant's calendar day (Auckland time). A new day, and order number 1, starts at midnight.
export function nzDay(ts = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
}
export function nzTime(ts = Date.now()) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Pacific/Auckland', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts));
}

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const money = n => Math.round(n * 100) / 100;

// Check what the customer sent against the live menu and turn it into a fixed record:
// names, sizes and prices are copied in now, so later menu edits never change an old order.
export function buildOrder(menu, body) {
  const errors = [];
  const name = clean(body?.name, 40);
  const phone = clean(body?.phone, 20);
  const pickup = body?.pickup === 'asap' || /^([01]\d|2[0-3]):[0-5]\d$/.test(body?.pickup || '') ? body.pickup : 'asap';
  const note = clean(body?.note, 200);
  if (!name) errors.push('name');
  if (!/^\+?[\d\s()-]{6,20}$/.test(phone) || phone.replace(/\D/g, '').length < 6) errors.push('phone');
  const raw = Array.isArray(body?.lines) ? body.lines : [];
  if (!raw.length) errors.push('empty');
  if (raw.length > 40) errors.push('too_many_lines');

  const byId = new Map(menu.items.map(d => [d.id, d]));
  const lines = [], soldOut = [];
  for (const r of raw.slice(0, 40)) {
    const d = byId.get(String(r?.id));
    if (!d) { errors.push(`unknown:${r?.id}`); continue; }
    if (d.status !== 'on') { soldOut.push(d.zh); continue; }
    const si = Number.isInteger(r.size) ? r.size : 0;
    const size = d.sizes[si];
    if (!size) { errors.push(`size:${d.id}`); continue; }
    const qty = Math.min(20, Math.max(1, Math.floor(Number(r.qty) || 1)));
    let spice = null, spiceEn = null;
    if (!d.ns) {
      const kind = d.sp ? 'marked' : 'plain';
      const k = Number.isInteger(r.spice) && r.spice >= 0 && r.spice < SPICE_ZH[kind].length ? r.spice : (d.sp ? 1 : 0);
      spice = SPICE_ZH[kind][k]; spiceEn = SPICE_EN[kind][k];
    }
    const opts = [];
    for (const key of d.opt || []) {
      const v = r.opts?.[key];
      const idx = Number.isInteger(v) && v >= 0 && v < OPTION_VALUES[key].length ? v : 0;
      opts.push({ group: OPTION_GROUP_ZH[key] || key, value: OPTION_VALUES[key][idx] });
    }
    lines.push({ id: d.id, zh: d.zh, en: d.en, size: size.zh || '', sizeEn: size.en || '', spice, spiceEn, opts, qty, price: size.price, sum: money(size.price * qty) });
  }
  if (soldOut.length) errors.push(`sold_out:${soldOut.join('、')}`);
  const total = money(lines.reduce((s, l) => s + l.sum, 0));
  const count = lines.reduce((s, l) => s + l.qty, 0);
  if (count > 60 || total > 1500) errors.push('too_large');      // bigger orders: phone the shop
  return { errors, order: { name, phone, pickup, note, lines, total, count, lang: clean(body?.lang, 5) } };
}

// ---------- the order book ----------
// `sql` is anything with exec(query, ...params) → array of row objects
// (a Durable Object's storage.sql in production, node:sqlite in tests).
export class OrderBook {
  constructor(sql, now = () => Date.now()) {
    this.sql = sql; this.now = now;
    sql.exec(`CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, day TEXT NOT NULL, num INTEGER NOT NULL, created INTEGER NOT NULL,
      status TEXT NOT NULL, updated INTEGER NOT NULL, rev INTEGER NOT NULL, secret TEXT NOT NULL,
      total REAL NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(day, num))`);
    sql.exec('CREATE INDEX IF NOT EXISTS orders_rev ON orders(day, rev)');
    sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
  }
  nextRev() {
    const row = this.sql.exec("SELECT v FROM meta WHERE k = 'rev'")[0];
    const v = (row ? row.v : 0) + 1;
    this.sql.exec("INSERT INTO meta (k, v) VALUES ('rev', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", v);
    return v;
  }
  create(order) {
    const ts = this.now(), day = nzDay(ts);
    const num = (this.sql.exec('SELECT MAX(num) AS m FROM orders WHERE day = ?', day)[0]?.m || 0) + 1;
    const id = crypto.randomUUID(), secret = crypto.randomUUID().replace(/-/g, '').slice(0, 16), rev = this.nextRev();
    const { name, phone, ...rest } = order;
    this.sql.exec('INSERT INTO orders (id, day, num, created, status, updated, rev, secret, total, name, phone, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, day, num, ts, 'new', ts, rev, secret, order.total, name, phone, JSON.stringify(rest));
    this.forgetOldContacts(ts);
    return { id, secret, day, num, total: order.total, status: 'new', time: nzTime(ts) };
  }
  // Staff screen: everything for one day, or only what changed since `since`.
  list(day, since = 0) {
    const rows = this.sql.exec('SELECT * FROM orders WHERE day = ? AND rev > ? ORDER BY num', day, since);
    const rev = this.sql.exec("SELECT v FROM meta WHERE k = 'rev'")[0]?.v || 0;
    const st = this.sql.exec("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS t FROM orders WHERE day = ? AND status != 'cancelled'", day)[0];
    return { day, rev, orders: rows.map(r => this.view(r)), stats: { orders: st.n, total: Math.round(st.t * 100) / 100 } };
  }
  view(r) {
    return { ...JSON.parse(r.data), id: r.id, num: r.num, day: r.day, status: r.status, created: r.created, time: nzTime(r.created), updated: r.updated, name: r.name, phone: r.phone };
  }
  setStatus(id, status) {
    const r = this.sql.exec('SELECT * FROM orders WHERE id = ?', id)[0];
    if (!r) return { error: 'not_found' };
    if (!STATUSES.includes(status) || (r.status !== status && !NEXT[r.status].includes(status))) return { error: 'bad_status' };
    if (r.status !== status) {
      const ts = this.now();
      this.sql.exec('UPDATE orders SET status = ?, updated = ?, rev = ? WHERE id = ?', status, ts, this.nextRev(), id);
    }
    return { ok: true, order: this.view(this.sql.exec('SELECT * FROM orders WHERE id = ?', id)[0]) };
  }
  // Customer's own order (they hold the secret from when they placed it).
  status(id, secret) {
    const r = this.sql.exec('SELECT num, status, day, total FROM orders WHERE id = ? AND secret = ?', id, secret)[0];
    return r ? { num: r.num, status: r.status, day: r.day, total: r.total } : { error: 'not_found' };
  }
  // Daily totals for the last `days` days (for the owner's statistics).
  summary(days = 31) {
    const from = nzDay(this.now() - days * 86400000);
    return this.sql.exec(`SELECT day, COUNT(*) AS orders, SUM(CASE WHEN status != 'cancelled' THEN total ELSE 0 END) AS total,
      SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled FROM orders WHERE day >= ? GROUP BY day ORDER BY day DESC`, from)
      .map(r => ({ ...r, total: Math.round(r.total * 100) / 100 }));
  }
  forgetOldContacts(ts) {
    this.sql.exec("UPDATE orders SET name = '', phone = '' WHERE day < ? AND (name != '' OR phone != '')", nzDay(ts - KEEP_CONTACT_DAYS * 86400000));
  }
}
