export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });

// POSTs must come from this site (same host). Browsers always send Origin on POST.
export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

// Best-effort limit per IP inside one Cloudflare isolate (no storage cost).
// The hard money limit is the monthly spend limit set in the Claude Console.
const hits = new Map();
export function rateLimited(request, key, perMinute) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const k = `${key}:${ip}`, now = Date.now();
  const arr = (hits.get(k) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(k, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > perMinute;
}

export function toBase64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Test-period conversation log in KV, kept 7 days. No names or phone numbers are ever sent here.
export async function logTurn(env, rec) {
  if (!env.KV || env.LOG_DAYS === '0') return;
  const days = Number(env.LOG_DAYS || 7);
  const now = new Date();
  const key = `log:${now.toISOString().slice(0, 10)}:${now.toISOString()}:${String(rec.sid || '').slice(0, 12)}`;
  await env.KV.put(key, JSON.stringify(rec), { expirationTtl: Math.max(1, days) * 86400 });
}
