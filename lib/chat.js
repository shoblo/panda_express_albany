// One customer turn: ask Claude, run its tool calls through strict checks, return
// {reply, cards, cartOps, askStaff}. Cards and cart operations carry ids and indexes only;
// the website shows names and prices from its own menu data.
import { MODEL, TOOLS, buildSystem } from './prompt.js';
import { OPTION_VALUES, SPICE_MARKED, SPICE_PLAIN } from './catalog.js';

const MAX_CALLS = 4;
const money = n => `$${Number(n).toFixed(2)}`;
const STATUS_WORD = { yes: 'yes', no: 'no', maybe: 'maybe (unconfirmed)', unknown: 'unknown' };

const FINAL_TOOLS = new Set(['show_dishes', 'add_to_cart', 'update_cart', 'ask_staff']);
const PROBLEM = /OVER BUDGET|Rejected|no such|does not exist|SOLD OUT|Unknown tool|Added: nothing|Shown 0/;

export async function callClaude(env, body, fetchImpl = fetch) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    const e = new Error(`Claude API ${res.status}: ${t.slice(0, 300)}`); e.status = res.status; throw e;
  }
  return res.json();
}

function cartText(menu, cart) {
  if (!cart.length) return '(empty)';
  return cart.map((c, i) => {
    const d = menu.items.find(x => x.id === c.id);
    if (!d) return `${i + 1}. (unknown item ${c.id})`;
    const s = d.sizes[c.size] || d.sizes[0];
    return `${i + 1}. ${d.id} ${d.zh} ${s.zh || ''} x${c.qty} = ${money(s.price * c.qty)}`;
  }).join('\n');
}

// Runs a tool call. Returns the text Claude sees; pushes accepted actions into `out`.
function runTool(menu, cart, name, input, out) {
  const byId = id => menu.items.find(x => x.id === id);
  const checkItem = (it, forCart) => {
    const d = byId(it.id);
    if (!d) return [null, `${it.id}: no such dish`];
    if (d.status !== 'on') return [null, `${it.id} ${d.zh}: sold out today`];
    const size = Number.isInteger(it.size) ? it.size : 0;
    if (size < 0 || size >= d.sizes.length) return [null, `${it.id}: size ${it.size} does not exist (0-${d.sizes.length - 1})`];
    const qty = Math.min(20, Math.max(1, Number.isInteger(it.qty) ? it.qty : 1));
    const line = { id: d.id, size, qty };
    if (forCart) {
      const choices = d.sp ? SPICE_MARKED : SPICE_PLAIN;
      const idx = choices.indexOf(it.spice);
      line.spice = d.ns ? 0 : (idx >= 0 ? idx : (d.sp ? 1 : 0));        // default: medium / not spicy
      line.opts = {};
      for (const k of d.opt) {
        const want = it.options?.[k];
        const idx = want ? OPTION_VALUES[k].indexOf(want) : 0;
        if (want && idx < 0) return [null, `${it.id}: option ${k} must be one of ${OPTION_VALUES[k].join('/')}`];
        line.opts[k] = Math.max(0, idx);
      }
    }
    return [line, null, d];
  };

  if (name === 'get_dish_details') {
    const ids = (input.ids || []).slice(0, 8);
    return ids.map(id => {
      const d = byId(id);
      if (!d) return `${id}: no such dish`;
      const al = Object.entries(d.al).map(([k, v]) => `${k}=${STATUS_WORD[v]}`).join(', ');
      return `${d.id} ${d.zh} / ${d.en}${d.status === 'soldout' ? ' [SOLD OUT]' : ''}
  description: ${d.dz} / ${d.de}
  ingredients: ${d.ing}; method: ${d.how}; spice ${d.spice}${d.sp ? ' (chilli-marked)' : ''}
  about ${d.kcal ?? '?'} kcal per first size (estimate); tags: ${d.tags}; serves: ${d.serves}
  sizes: ${d.sizes.map((s, i) => `${i}:${s.zh || 'standard'} ${money(s.price)}`).join(' / ')}
  allergens: ${al}`;
    }).join('\n');
  }

  if (name === 'show_dishes') {
    const ok = [], bad = [];
    for (const it of (input.items || []).slice(0, 8)) {
      const [line, e, d] = checkItem(it, false);
      if (e) { bad.push(e); continue; }
      ok.push({ ...line, note: String(it.reason || '').slice(0, 60), _price: d.sizes[line.size].price, _name: d.zh });
    }
    const total = ok.reduce((s, x) => s + x._price * x.qty, 0);
    out.cards = ok.map(({ _price, _name, ...c }) => c);
    const over = input.budget && total > input.budget;
    return `Shown ${ok.length} card(s): ${ok.map(x => `${x._name} x${x.qty} ${money(x._price * x.qty)}`).join('; ') || 'none'}. Total ${money(total)}.`
      + (input.budget ? ` Budget ${money(input.budget)}: ${over ? 'OVER BUDGET, call show_dishes again with cheaper choices.' : 'within budget.'}` : '')
      + (bad.length ? ` Rejected: ${bad.join('; ')}.` : '');
  }

  if (name === 'add_to_cart') {
    const ok = [], bad = [];
    for (const it of (input.items || []).slice(0, 8)) {
      const [line, e, d] = checkItem(it, true);
      if (e) { bad.push(e); continue; }
      out.cartOps.push({ op: 'add', ...line });
      ok.push(`${d.zh} x${line.qty} ${money(d.sizes[line.size].price * line.qty)}`);
    }
    return `Added: ${ok.join('; ') || 'nothing'}.` + (bad.length ? ` Rejected: ${bad.join('; ')}.` : '');
  }

  if (name === 'update_cart') {
    const n = Number(input.line), qty = Math.max(0, Math.min(20, Number(input.qty) || 0));
    if (!Number.isInteger(n) || n < 1 || n > cart.length) return `Line ${input.line} does not exist; the cart has ${cart.length} line(s).`;
    out.cartOps.push({ op: 'set', line: n - 1, qty });
    const d = byId(cart[n - 1].id);
    return qty === 0 ? `Removed line ${n} (${d?.zh || cart[n - 1].id}).` : `Line ${n} (${d?.zh || cart[n - 1].id}) set to x${qty}.`;
  }

  if (name === 'ask_staff') { out.askStaff = true; return 'The customer will be shown a note to ask the staff.'; }
  return `Unknown tool ${name}`;
}

const clean = s => String(s || '').replace(/[\u0000-\u001f]/g, ' ').trim();

// req: {text, lang, history:[{role,text}], cart:[{id,size,qty}]}
export async function handleChat(env, menu, req, { fetchImpl = fetch } = {}) {
  const text = clean(req.text).slice(0, 300);
  if (!text) return { reply: '', cards: [], cartOps: [], askStaff: false, usage: null };
  const cart = (Array.isArray(req.cart) ? req.cart : []).slice(0, 40)
    .map(c => ({ id: String(c.id || ''), size: Number(c.size) || 0, qty: Number(c.qty) || 1 }));
  const history = (Array.isArray(req.history) ? req.history : []).slice(-12)
    .filter(h => (h.role === 'user' || h.role === 'assistant') && h.text)
    .map(h => ({ role: h.role, content: clean(h.text).slice(0, 600) }));
  while (history.length && history[0].role !== 'user') history.shift();          // must start with a user turn
  const merged = [];                                                             // and alternate roles
  for (const h of history) { if (merged.length && merged.at(-1).role === h.role) merged.at(-1).content += '\n' + h.content; else merged.push({ ...h }); }
  if (merged.length && merged.at(-1).role === 'user') merged.pop();

  const user = `CURRENT CART\n${cartText(menu, cart)}\n\nLANGUAGE HINT: ${clean(req.lang || 'unknown')}\n\nCUSTOMER: ${text}`;
  const messages = [...merged, { role: 'user', content: user }];
  const system = buildSystem(menu, OPTION_VALUES);
  const out = { cards: [], cartOps: [], askStaff: false };
  const usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, calls: 0 };
  let reply = '';

  for (let i = 0; i < MAX_CALLS; i++) {
    // Thinking off and low effort: these are short, rule-following turns, and the customer is waiting.
    // max_tokens leaves room for a full show_dishes call; a cut-off tool call is never executed.
    const r = await callClaude(env, { model: MODEL, max_tokens: 1500, output_config: { effort: 'low' }, thinking: { type: 'disabled' },
      system, tools: TOOLS, messages }, fetchImpl);
    usage.calls++; usage.input += r.usage?.input_tokens || 0; usage.output += r.usage?.output_tokens || 0;
    usage.cacheRead += r.usage?.cache_read_input_tokens || 0; usage.cacheWrite += r.usage?.cache_creation_input_tokens || 0;
    const said = (r.content || []).filter(b => b.type === 'text').map(b => b.text).join(' ').trim();
    if (said) reply = said;
    const calls = (r.content || []).filter(b => b.type === 'tool_use');
    usage.stop = r.stop_reason;
    if (r.stop_reason !== 'tool_use' || !calls.length) break;
    const results = calls.map(c => ({ type: 'tool_result', tool_use_id: c.id, content: runTool(menu, cart, c.name, c.input || {}, out) }));
    // One round trip is enough when Claude already said something and every action went through cleanly;
    // otherwise send the results back so it can fix the choice (over budget, unknown id, sold out…).
    const clean = calls.every(c => FINAL_TOOLS.has(c.name)) && !results.some(x => PROBLEM.test(x.content));
    if (said && clean) break;
    messages.push({ role: 'assistant', content: r.content });
    messages.push({ role: 'user', content: results });
  }
  if (!reply) reply = out.cards.length || out.cartOps.length ? '' : '…';
  return { reply: reply.slice(0, 500), ...out, usage };
}
