// API router: every /api/* request lands here (worker.js passes them on).
// Bindings (wrangler.jsonc): KV, AI (Workers AI), ORDERS (Durable Object order book).
// Variables: SHEET_ID, SHEET_GIDS, LOG_DAYS. Secrets: ANTHROPIC_API_KEY, ADMIN_TOKEN, STAFF_TOKEN (front desk; falls back to ADMIN_TOKEN).
import { json, sameOrigin, rateLimited, toBase64, logTurn } from '../../lib/util.js';
import { getMenu, refreshMenu } from '../../lib/menuStore.js';
import { handleChat } from '../../lib/chat.js';
import { buildOrder, nzDay } from '../../lib/orders.js';

const desk = env => env.ORDERS.get(env.ORDERS.idFromName('main'));
const isStaff = (request, env) => {
  const t = request.headers.get('x-staff-token') || '';
  return Boolean(t) && (t === env.STAFF_TOKEN || t === env.ADMIN_TOKEN);
};

const MAX_AUDIO = 1024 * 1024;           // about 30 s of 16 kHz mono WAV; the site sends at most 15 s

export async function onRequest(context) {
  const { request, env } = context;
  const waitUntil = p => context.waitUntil(p);
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  try {
    if (route === 'health' && request.method === 'GET') {
      const rec = await env.KV?.get('menu:current', 'json');
      return json({ ok: true, ai: Boolean(env.ANTHROPIC_API_KEY), stt: Boolean(env.AI), menu: rec?.version || null, updatedAt: rec?.updatedAt || null });
    }

    if (route === 'menu' && request.method === 'GET') {
      const rec = await getMenu(env, waitUntil);
      return json({ version: rec.version, updatedAt: rec.updatedAt, ...rec.menu }, 200, { 'cache-control': 'public, max-age=60' });
    }

    if (route === 'refresh') {                       // owner: /api/refresh?token=...
      if (!env.ADMIN_TOKEN || url.searchParams.get('token') !== env.ADMIN_TOKEN) return json({ error: 'forbidden' }, 403);
      const r = await refreshMenu(env);
      const last = r.ok ? null : await env.KV.get('menu:lastError', 'json');
      return json({ ...r, lastError: last }, r.ok ? 200 : 422);
    }

    if (route === 'logs' && request.method === 'GET') {   // owner: /api/logs?token=...&day=2026-12-11
      if (!env.ADMIN_TOKEN || url.searchParams.get('token') !== env.ADMIN_TOKEN) return json({ error: 'forbidden' }, 403);
      const day = url.searchParams.get('day') || new Date().toISOString().slice(0, 10);
      const list = await env.KV.list({ prefix: `log:${day}`, limit: 200 });
      const rows = await Promise.all(list.keys.map(k => env.KV.get(k.name, 'json')));
      return json({ day, count: rows.length, rows });
    }

    if (route === 'stt' && request.method === 'POST') {
      if (!sameOrigin(request)) return json({ error: 'forbidden' }, 403);
      if (rateLimited(request, 'stt', 12)) return json({ error: 'too_many' }, 429);
      if (!env.AI) return json({ error: 'stt_unavailable' }, 503);
      const buf = await request.arrayBuffer();
      if (buf.byteLength < 2000) return json({ error: 'too_short' }, 400);
      if (buf.byteLength > MAX_AUDIO) return json({ error: 'too_long' }, 413);
      const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: toBase64(buf), vad_filter: true });
      const text = String(r?.text || '').trim();
      return json({ text, lang: r?.transcription_info?.language || null });
    }

    if (route === 'chat' && request.method === 'POST') {
      if (!sameOrigin(request)) return json({ error: 'forbidden' }, 403);
      if (rateLimited(request, 'chat', 12)) return json({ error: 'too_many' }, 429);
      if (!env.ANTHROPIC_API_KEY) return json({ error: 'ai_unavailable' }, 503);
      const body = await request.json().catch(() => null);
      if (!body || typeof body.text !== 'string') return json({ error: 'bad_request' }, 400);
      if ((body.history || []).length > 30) return json({ error: 'conversation_too_long' }, 400);
      const rec = await getMenu(env, waitUntil);
      const t0 = Date.now();
      const out = await handleChat(env, rec.menu, body);
      const ms = Date.now() - t0;
      waitUntil(logTurn(env, { sid: body.sid, at: new Date().toISOString(), lang: body.lang, text: body.text.slice(0, 300), reply: out.reply, cards: out.cards, cartOps: out.cartOps, askStaff: out.askStaff, usage: out.usage, ms, menu: rec.version }).catch(() => {}));
      return json({ reply: out.reply, cards: out.cards, cartOps: out.cartOps, askStaff: out.askStaff, ms });
    }

    // ---------- pickup orders ----------
    if (route === 'order' && request.method === 'POST') {       // customer places an order (pay at the counter)
      if (!sameOrigin(request)) return json({ error: 'forbidden' }, 403);
      if (rateLimited(request, 'order', 3)) return json({ error: 'too_many' }, 429);
      if (!env.ORDERS) return json({ error: 'orders_unavailable' }, 503);
      const body = await request.json().catch(() => null);
      const rec = await getMenu(env, waitUntil);
      const { errors, order } = buildOrder(rec.menu, body);
      if (errors.length) return json({ error: 'invalid_order', details: errors }, 400);
      if (body?.website) return json({ error: 'invalid_order', details: ['bot'] }, 400);   // hidden field only bots fill in
      const r = await desk(env).create(order);
      return json({ id: r.id, key: r.secret, num: r.num, day: r.day, time: r.time, total: r.total, status: r.status });
    }

    if (route === 'order/status' && request.method === 'GET') {   // customer checks their own order
      if (!env.ORDERS) return json({ error: 'orders_unavailable' }, 503);
      const r = await desk(env).status(url.searchParams.get('id') || '', url.searchParams.get('key') || '');
      return json(r, r.error ? 404 : 200);
    }

    if (route.startsWith('staff/')) {                            // front desk screen (header x-staff-token)
      if (!isStaff(request, env)) return json({ error: 'forbidden' }, 403);
      if (!env.ORDERS) return json({ error: 'orders_unavailable' }, 503);
      if (route === 'staff/orders' && request.method === 'GET') {
        const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('day') || '') ? url.searchParams.get('day') : nzDay();
        return json({ today: nzDay(), ...(await desk(env).list(day, Number(url.searchParams.get('since')) || 0)) });
      }
      if (route === 'staff/status' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const r = await desk(env).setStatus(String(body.id || ''), String(body.status || ''));
        return json(r, r.error ? 400 : 200);
      }
      if (route === 'staff/summary' && request.method === 'GET') {
        return json({ days: await desk(env).summary(Math.min(366, Number(url.searchParams.get('days')) || 31)) });
      }
    }

    return json({ error: 'not_found' }, 404);
  } catch (e) {
    const status = e.status === 429 || e.status === 529 ? 503 : 500;
    console.error(route, e?.stack || e);
    return json({ error: status === 503 ? 'busy' : 'server_error', detail: String(e.message || e).slice(0, 200) }, status);
  }
}
