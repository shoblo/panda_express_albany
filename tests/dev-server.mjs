// Local preview: serves site/ and runs the real /api function with a fake KV, fake Whisper and a
// scripted stand-in for Claude, so the whole page can be tried without any keys.
//   node tests/dev-server.mjs   → http://localhost:8788
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { onRequest } from '../functions/api/[[path]].js';
import { OrderBook } from '../lib/orders.js';
import { memorySql } from './sqlite.mjs';

const root = new URL('../site/', import.meta.url).pathname;
const fixture = t => readFileSync(new URL(`./fixtures/${t}.csv`, import.meta.url), 'utf8');
const store = new Map();
const KV = {
  async get(k, t) { const v = store.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; },
  async put(k, v) { store.set(k, v); },
  async list({ prefix }) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }; },
};
const tool = (name, input) => ({ type: 'tool_use', id: 't' + Math.random().toString(36).slice(2), name, input });
const usage = { input_tokens: 300, output_tokens: 60, cache_read_input_tokens: 7000, cache_creation_input_tokens: 0 };
// Very small "Claude": decides from the customer's words, answers after one tool round.
function fakeClaude(body) {
  const last = body.messages.at(-1);
  if (Array.isArray(last.content) && last.content[0]?.type === 'tool_result') {
    const firstUser = body.messages.findLast(m => typeof m.content === 'string').content;
    const en = /CUSTOMER: [A-Za-z]/.test(firstUser);
    return { content: [{ type: 'text', text: en ? 'Here are three mild dishes for two, about $73 with rice.' : '给两位推荐三道不辣的菜，加两碗米饭约 $73。' }], stop_reason: 'end_turn', usage };
  }
  const q = String(last.content).split('CUSTOMER:')[1] || '';
  if (/来一份|one |add /i.test(q)) return { content: [tool('add_to_cart', { items: [{ id: 'cold-7', size: 0, qty: 1, spice: 'mild' }, { id: 'extra-0', size: 0, qty: 1 }] })], stop_reason: 'tool_use', usage };
  if (/花生|peanut/i.test(q)) return { content: [tool('ask_staff', { reason: 'allergy' })], stop_reason: 'tool_use', usage };
  return { content: [tool('show_dishes', { items: [{ id: 'veg-6', size: 0, qty: 1, reason: '不辣' }, { id: 'meat-4', size: 0, qty: 1 }, { id: 'veg-2', size: 0, qty: 1 }, { id: 'extra-0', size: 0, qty: 2 }], budget: 80 })], stop_reason: 'tool_use', usage };
}
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url.includes('docs.google.com')) { const tab = decodeURIComponent(url.split('sheet=')[1]); return new Response(fixture(tab)); }
  if (url.includes('api.anthropic.com')) { await new Promise(r => setTimeout(r, 300)); return Response.json(fakeClaude(JSON.parse(init.body))); }
  throw new Error('unexpected fetch ' + url);
};
const book = new OrderBook(memorySql());
const env = { KV, SHEET_ID: 'x', ANTHROPIC_API_KEY: 'k', ADMIN_TOKEN: 't', STAFF_TOKEN: '1234',
  ORDERS: { idFromName: () => 'main', get: () => book },
  AI: { run: async (_m, { audio }) => ({ text: audio.length > 2000 ? '两个人，预算八十，不吃辣' : '', transcription_info: { language: 'zh' } }) } };
const TYPES = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.js': 'text/javascript', '.css': 'text/css' };
const port = Number(process.env.PORT || 8788);
createServer(async (req, res) => {
  const url = `http://localhost:${port}${req.url}`;
  if (req.url.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = { ...req.headers }; headers.origin ??= `http://localhost:${port}`;
    const r = await onRequest({ request: new Request(url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), env, waitUntil: () => {} });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  const file = join(root, req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
  if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file));
}).listen(port, () => console.log(`preview on http://localhost:${port}`));
