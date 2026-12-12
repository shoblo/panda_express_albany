// Order checking and the order book (daily numbers), run against node:sqlite.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { memorySql } from './sqlite.mjs';
import { csvToObjects } from '../lib/csv.js';
import { buildMenu, TABS } from '../lib/sheet.js';
import { buildOrder, OrderBook, nzDay } from '../lib/orders.js';

const load = t => csvToObjects(readFileSync(new URL(`./fixtures/${t}.csv`, import.meta.url), 'utf8'));
const { menu } = buildMenu(Object.fromEntries(Object.entries(TABS).map(([k, t]) => [k, load(t)])));

// ---- buildOrder ----
const good = { name: ' Wang ', phone: '021 123 4567', pickup: '18:30', note: '少盐', lang: 'zh',
  lines: [{ id: 'meat-12', size: 0, qty: 2, spice: 0, opts: {} }, { id: 'noodles-0', size: 2, qty: 1, spice: 2, opts: { base: 1 } }, { id: 'extra-0', size: 0, qty: 3 }] };
let { errors, order } = buildOrder(menu, good);
assert.deepEqual(errors, []);
assert.equal(order.name, 'Wang');
const m12 = menu.items.find(i => i.id === 'meat-12'), n0 = menu.items.find(i => i.id === 'noodles-0'), e0 = menu.items.find(i => i.id === 'extra-0');
assert.equal(order.total, Math.round((m12.sizes[0].price * 2 + n0.sizes[2].price + e0.sizes[0].price * 3) * 100) / 100);
console.log('lines:', order.lines.map(l => `${l.qty}×${l.zh} ${l.size} ${l.spice || ''} ${l.opts.map(o => o.value).join('/')} $${l.sum}`).join(' | '), 'total', order.total);
assert.equal(order.lines[1].opts[0].value, '米线');
// prices come from the menu, never from the browser
({ order } = buildOrder(menu, { ...good, lines: [{ id: 'meat-12', size: 0, qty: 1, price: 0.01 }] }));
assert.equal(order.total, m12.sizes[0].price);
// bad input
assert.deepEqual(buildOrder(menu, { ...good, name: '', phone: 'abc' }).errors, ['name', 'phone']);
assert.ok(buildOrder(menu, { ...good, lines: [] }).errors.includes('empty'));
assert.ok(buildOrder(menu, { ...good, lines: [{ id: 'nope-1' }] }).errors.includes('unknown:nope-1'));
assert.ok(buildOrder(menu, { ...good, lines: [{ id: 'meat-12', size: 9 }] }).errors.includes('size:meat-12'));
const soldMenu = { ...menu, items: menu.items.map(d => d.id === 'meat-12' ? { ...d, status: 'soldout' } : d) };
assert.ok(buildOrder(soldMenu, good).errors.some(e => e.startsWith('sold_out:')));
assert.equal(buildOrder(menu, { ...good, pickup: '<script>' }).order.pickup, 'asap');
console.log('buildOrder ok');

// ---- order book ----
let clock = Date.parse('2026-12-13T10:59:00Z');            // 23:59 in Auckland (NZDT, UTC+13)
const book = new OrderBook(memorySql(), () => clock);
const a = book.create(order), b = book.create(order);
assert.equal(a.num, 1); assert.equal(b.num, 2); assert.equal(a.day, '2026-12-13'); assert.equal(a.time, '23:59');
clock = Date.parse('2026-12-13T11:00:30Z');                // 00:00 next day in Auckland → back to 1
const c = book.create(order);
assert.equal(c.day, '2026-12-14'); assert.equal(c.num, 1);
console.log('daily numbers: 13th #1 #2, 14th #', c.num);

let l = book.list('2026-12-13');
assert.equal(l.orders.length, 2); assert.equal(l.stats.orders, 2); assert.equal(l.orders[0].name, 'Wang');
const rev = l.rev;
assert.equal(book.list('2026-12-13', rev).orders.length, 0);
assert.ok(book.setStatus(a.id, 'accepted').ok);
assert.equal(book.setStatus(a.id, 'done').error, 'bad_status');      // must be ready first
assert.ok(book.setStatus(a.id, 'ready').ok);
assert.ok(book.setStatus(b.id, 'cancelled').ok);
const delta = book.list('2026-12-13', rev);
assert.deepEqual(delta.orders.map(o => o.num + o.status), ['1ready', '2cancelled']);
assert.equal(delta.stats.orders, 1);
assert.equal(book.status(a.id, a.secret).status, 'ready');
assert.equal(book.status(a.id, 'wrong').error, 'not_found');
console.log('summary', JSON.stringify(book.summary(5)));

// contact details are wiped after 30 days, dishes and totals stay
clock += 31 * 86400000;
book.create(order);
const old = book.list('2026-12-13').orders[0];
assert.equal(old.name, ''); assert.equal(old.phone, ''); assert.equal(old.lines.length, order.lines.length);
assert.equal(nzDay(Date.parse('2026-07-01T11:59:00Z')), '2026-07-01');      // winter, UTC+12
assert.equal(nzDay(Date.parse('2026-07-01T12:00:00Z')), '2026-07-02');
console.log('ORDERS PASSED');
