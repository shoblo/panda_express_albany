import { readFileSync } from 'node:fs';
import { OrderBook } from '../lib/orders.js';
import { memorySql } from './sqlite.mjs';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/api/[[path]].js';
import { _resetMemo } from '../lib/menuStore.js';

const fixture = t => readFileSync(new URL(`./fixtures/${t}.csv`, import.meta.url), 'utf8');
const store = new Map();
const KV = {
  async get(k, t) { const v = store.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; },
  async put(k, v) { store.set(k, v); },
  async list({ prefix }) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }; },
};
let script = [], sent = [];
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url.includes('docs.google.com')) { const tab = decodeURIComponent(url.split('sheet=')[1]); return new Response(fixture(tab)); }
  if (url.includes('api.anthropic.com')) { sent.push(JSON.parse(init.body)); return Response.json(script.shift()); }
  throw new Error('unexpected fetch ' + url);
};
const book = new OrderBook(memorySql());
const env = { KV, SHEET_ID: 'x', ANTHROPIC_API_KEY: 'k', ADMIN_TOKEN: 't', STAFF_TOKEN: 'pin', ORDERS: { idFromName: () => 'main', get: () => book }, AI: { run: async () => ({ text: '两个人，预算八十，不吃辣', transcription_info: { language: 'zh' } }) } };
const waits = [];
const call = async (path, init = {}) => {
  const req = new Request('https://panda.pages.dev' + path, { headers: { origin: 'https://panda.pages.dev', 'content-type': 'application/json' }, ...init });
  const r = await onRequest({ request: req, env, waitUntil: p => waits.push(p) });
  return [r.status, await r.json()];
};
const tool = (name, input, id = 't' + Math.random()) => ({ type: 'tool_use', id, name, input });
const resp = (content, stop = 'tool_use') => ({ content, stop_reason: stop, usage: { input_tokens: 300, output_tokens: 80, cache_read_input_tokens: 7000, cache_creation_input_tokens: 0 } });

// menu
let [s, m] = await call('/api/menu');
assert.equal(s, 200); assert.equal(m.items.length, 173); console.log('menu ok', m.version);

// chat: recommendation with one bad id, one sold-out-like bad size, over budget then within budget
script = [
  resp([{ type: 'text', text: '' }, tool('show_dishes', { items: [{ id: 'meat-6', size: 0, qty: 1 }, { id: 'meat-28', size: 0, qty: 1 }, { id: 'meat-99', size: 0, qty: 1 }, { id: 'extra-0', size: 0, qty: 2 }], budget: 60 })]),
  resp([tool('show_dishes', { items: [{ id: 'veg-6', size: 0, qty: 1, reason: '干煸，不辣' }, { id: 'meat-4', size: 0, qty: 1 }, { id: 'veg-2', size: 5, qty: 1 }, { id: 'veg-2', size: 0, qty: 1 }, { id: 'extra-0', size: 0, qty: 2 }], budget: 80 })]),
  resp([{ type: 'text', text: '给两位推荐了三道不辣的菜，加两碗米饭共 $73。' }], 'end_turn'),
];
[s, m] = await call('/api/chat', { method: 'POST', body: JSON.stringify({ sid: 'abc', text: '两个人，预算80，不吃辣', lang: 'zh', history: [], cart: [] }) });
console.log(s, m);
const r1 = sent[1].messages.at(-1).content[0].content, r2 = sent[2].messages.at(-1).content[0].content;
console.log('tool result 1:', r1); console.log('tool result 2:', r2);
assert.match(r1, /OVER BUDGET/); assert.match(r1, /meat-99: no such dish/); assert.match(r2, /within budget/); assert.match(r2, /size 5 does not exist/);
assert.deepEqual(m.cards.map(c => c.id), ['veg-6', 'meat-4', 'veg-2', 'extra-0']);
console.log('system cache_control:', JSON.stringify(sent[0].system[0].cache_control), 'tools cached:', !!sent[0].tools.at(-1).cache_control, 'system chars', sent[0].system[0].text.length);

// add_to_cart with spice + option, invalid option, then update_cart
sent = [];
script = [
  resp([tool('add_to_cart', { items: [{ id: 'meat-12', size: 0, qty: 1, spice: 'mild' }, { id: 'noodles-0', size: 2, qty: 1, options: { base: '米线' } }, { id: 'noodles-0', size: 0, qty: 1, options: { base: '意面' } }] }), tool('update_cart', { line: 1, qty: 0 }), tool('update_cart', { line: 9, qty: 1 })]),
  resp([{ type: 'text', text: '已加入宫保鸡丁（小辣）和大份担担面（米线）。' }], 'end_turn'),
];
[s, m] = await call('/api/chat', { method: 'POST', body: JSON.stringify({ sid: 'abc', text: '来一份宫保鸡丁小辣，担担面大份换米线', lang: 'zh',
  history: [{ role: 'user', text: '你好' }, { role: 'assistant', text: '你好，想吃点什么？' }], cart: [{ id: 'veg-5', size: 0, qty: 1 }] }) });
console.log(s, JSON.stringify(m.cartOps));
console.log('results:', sent[1].messages.at(-1).content.map(c => c.content));
assert.deepEqual(m.cartOps[0], { op: 'add', id: 'meat-12', size: 0, qty: 1, spice: 0, opts: {} });
assert.deepEqual(m.cartOps[1], { op: 'add', id: 'noodles-0', size: 2, qty: 1, spice: 0, opts: { base: 1 } });
assert.equal(m.cartOps.length, 3);   // 2 adds + 1 valid set
assert.equal(sent[0].messages[0].role, 'user');

// guards
[s] = await call('/api/chat', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{"text":"hi"}' }); assert.equal(s, 403);
[s] = await call('/api/refresh?token=nope'); assert.equal(s, 403);
[s, m] = await call('/api/refresh?token=t'); console.log('refresh', s, m.ok, m.changed);
// stt
const wav = new Uint8Array(32044); [s, m] = await call('/api/stt', { method: 'POST', body: wav, headers: { origin: 'https://panda.pages.dev', 'content-type': 'audio/wav' } }); console.log('stt', s, m);
await Promise.all(waits);
[s, m] = await call('/api/logs?token=t'); console.log('logs', s, m.count, m.rows[0]?.usage);
// one round trip: text + a clean show_dishes means no second call
sent = [];
script = [resp([{ type: 'text', text: '给四位推荐这几道。' }, tool('show_dishes', { items: [{ id: 'meat-12', size: 0, qty: 1 }, { id: 'extra-0', size: 0, qty: 4 }], budget: 150 })])];
[s, m] = await call('/api/chat', { method: 'POST', body: JSON.stringify({ sid: 'q', text: '四个人预算150', lang: 'zh', history: [], cart: [] }) });
assert.equal(sent.length, 1); assert.equal(m.cards.length, 2); assert.equal(m.reply, '给四位推荐这几道。');
assert.equal(sent[0].thinking.type, 'disabled'); assert.equal(sent[0].output_config.effort, 'low');
console.log('single round trip ok');


// ---- pickup orders ----
const orderBody = { name: 'Li', phone: '021 555 0101', pickup: 'asap', note: '', lang: 'zh', lines: [{ id: 'meat-12', size: 0, qty: 1, spice: 1, opts: {} }] };
[s, m] = await call('/api/order', { method: 'POST', body: JSON.stringify(orderBody) });
assert.equal(s, 200); assert.equal(m.num, 1); assert.ok(m.key);
const firstOrder = m;
[s, m] = await call('/api/order', { method: 'POST', body: JSON.stringify(orderBody) });
assert.equal(m.num, 2);
[s, m] = await call('/api/order', { method: 'POST', body: JSON.stringify({ ...orderBody, phone: 'x' }) });
assert.equal(s, 400); assert.deepEqual(m.details, ['phone']);
[s, m] = await call('/api/order', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: JSON.stringify(orderBody) });
assert.equal(s, 403);
[s, m] = await call('/api/staff/orders');
assert.equal(s, 403);
const staff = { headers: { 'x-staff-token': 'pin', origin: 'https://panda.pages.dev', 'content-type': 'application/json' } };
[s, m] = await call('/api/staff/orders', staff);
assert.equal(s, 200); assert.equal(m.orders.length, 2); assert.equal(m.orders[0].lines[0].spice, '中辣'); assert.equal(m.stats.orders, 2);
const since = m.rev;
[s, m] = await call('/api/staff/status', { ...staff, method: 'POST', body: JSON.stringify({ id: firstOrder.id, status: 'accepted' }) });
assert.equal(s, 200);
[s, m] = await call('/api/staff/orders?since=' + since, staff);
assert.deepEqual(m.orders.map(o => o.num + o.status), ['1accepted']);
[s, m] = await call(`/api/order/status?id=${firstOrder.id}&key=${firstOrder.key}`);
assert.equal(m.status, 'accepted');
[s, m] = await call(`/api/order/status?id=${firstOrder.id}&key=nope`);
assert.equal(s, 404);
[s, m] = await call('/api/staff/orders', { headers: { 'x-staff-token': 't' } });   // owner token works too
assert.equal(s, 200);
console.log('orders api ok');

// broken sheet keeps old menu
const good = store.get('menu:current');
globalThis.fetch = async (url) => String(url).includes('docs.google') ? new Response('"编号","状态"\n"x","在售"\n') : null;
_resetMemo(); [s, m] = await call('/api/refresh?token=t'); console.log('bad refresh', s, m.errors.slice(0, 2)); assert.equal(store.get('menu:current'), good);

console.log('ALL PASSED');
