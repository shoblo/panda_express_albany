// Keeps the last good menu in KV and refreshes it from the sheet at most every 10 minutes.
// A sheet version with errors is never used: the previous good one keeps serving.
import { fetchSheet, buildMenu, parseGids } from './sheet.js';

const REFRESH_MS = 10 * 60 * 1000;
const MEMO_MS = 60 * 1000;
const KEY = 'menu:current';
let memo = null, memoAt = 0, lastCheck = 0;

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function refreshMenu(env, { fetchImpl = fetch } = {}) {
  if (!env.SHEET_ID) return { ok: false, errors: ['没有设置 SHEET_ID 环境变量'] };
  const current = await env.KV.get(KEY, 'json');
  let tabs;
  try { tabs = await fetchSheet(env.SHEET_ID, parseGids(env.SHEET_GIDS), fetchImpl); }
  catch (e) { return { ok: false, errors: [String(e.message || e)] }; }
  const { menu, errors, warnings } = buildMenu(tabs, { previousCount: current?.menu?.items?.length || 0 });
  lastCheck = Date.now();
  if (errors.length) {
    await env.KV.put('menu:lastError', JSON.stringify({ at: new Date().toISOString(), errors: errors.slice(0, 50) }), { expirationTtl: 7 * 86400 });
    return { ok: false, errors, warnings, kept: current?.version || null };
  }
  const version = await sha(JSON.stringify(menu));
  if (current?.version === version) { memo = current; memoAt = Date.now(); return { ok: true, changed: false, version, warnings }; }
  const rec = { version, updatedAt: new Date().toISOString(), menu, warnings };
  await env.KV.put(KEY, JSON.stringify(rec));
  await env.KV.put(`menu:v:${rec.updatedAt}`, JSON.stringify(rec), { expirationTtl: 30 * 86400 });   // history for roll-back
  memo = rec; memoAt = Date.now();
  return { ok: true, changed: true, version, items: menu.items.length, warnings };
}

// Returns the current good menu record {version, updatedAt, menu}; refreshes in the background when stale.
export async function getMenu(env, waitUntil = p => p) {
  if (!memo || Date.now() - memoAt > MEMO_MS) {
    const rec = await env.KV.get(KEY, 'json');
    if (rec) { memo = rec; memoAt = Date.now(); }
  }
  if (!memo) {                                     // first run: nothing cached yet
    const r = await refreshMenu(env);
    if (!r.ok) throw new Error('菜单还没有可用的数据：' + r.errors.slice(0, 3).join('；'));
    return memo;
  }
  if (Date.now() - lastCheck > REFRESH_MS) { lastCheck = Date.now(); waitUntil(refreshMenu(env).catch(() => {})); }
  return memo;
}

export function _resetMemo() { memo = null; memoAt = 0; lastCheck = 0; }
