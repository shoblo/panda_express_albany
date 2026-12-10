// Reads the knowledge-base Google Sheet (shared "anyone with the link can view")
// and turns it into one checked JSON menu for the website and the AI.
import { csvToObjects } from './csv.js';
import { CATEGORY_EN, OPTION_WORDS, ALLERGEN_COLS, ALLERGEN_STATUS, STATUS, sizeLabel } from './catalog.js';

export const TABS = { dishes: '菜品', allergens: '过敏原', store: '店铺信息', translations: '翻译' };

// gids: {dishes:'544079956', ...} from the SHEET_GIDS variable. The per-tab export keeps every
// cell as typed; the gviz fallback drops text typed into a mostly-number column.
export function parseGids(str) {
  const o = {};
  for (const part of String(str || '').split(/[,;\s]+/)) { const [k, v] = part.split('='); if (k && v) o[k.trim()] = v.trim(); }
  return o;
}

export async function fetchTab(sheetId, key, gids = {}, fetchImpl = fetch) {
  const tab = TABS[key];
  const id = encodeURIComponent(sheetId);
  const url = gids[key]
    ? `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${encodeURIComponent(gids[key])}`
    : `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(tab)}`;
  const res = await fetchImpl(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`读取标签页「${tab}」失败：HTTP ${res.status}`);
  const text = await res.text();
  if (/^\s*</.test(text)) throw new Error(`读取标签页「${tab}」失败：表格可能没有设成"知道链接的人可查看"`);
  return csvToObjects(text);
}

export async function fetchSheet(sheetId, gids = {}, fetchImpl = fetch) {
  const out = {};
  await Promise.all(Object.keys(TABS).map(async k => { out[k] = await fetchTab(sheetId, k, gids, fetchImpl); }));
  return out;
}

const num = v => {
  const s = String(v ?? '').replace(/[$,\s]/g, '').replace(/NZD/i, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

const REQUIRED_COLS = ['编号', '状态', '中文名', 'English name', '规格1', '价格1 (NZD)', '辣度 0–3', '可选项'];

// tabs: {dishes, allergens, store, translations} as arrays of row objects.
// Returns {menu, errors, warnings}.
//  - errors: the sheet as a whole is broken (missing columns, no dishes, mass deletion).
//    Any error means this version is not used and the last good menu keeps serving.
//  - warnings: a problem in one row. That dish is hidden, or a safe default is used, and the
//    owner sees the list on /api/refresh. One typo never takes the whole menu down.
export function buildMenu(tabs, { previousCount = 0 } = {}) {
  const errors = [], warnings = [];
  const warn = (row, msg) => warnings.push(`菜品第 ${row} 行：${msg}`);

  const dishes = tabs.dishes || [];
  if (dishes.length) {
    const missing = REQUIRED_COLS.filter(c => !(c in dishes[0]));
    if (missing.length) errors.push(`菜品标签页缺少这些列：${missing.join('、')}（列名被改了？）`);
  }

  const al = new Map(), tr = new Map();
  for (const r of tabs.allergens || []) {
    if (!r['编号']) continue;
    const o = {};
    for (const [col, key] of Object.entries(ALLERGEN_COLS)) {
      const v = r[col] || '未知';
      if (!(v in ALLERGEN_STATUS)) warnings.push(`过敏原第 ${r._row} 行「${col}」：「${v}」不是 含有/可能含有/不含/未知，按"未知"处理`);
      o[key] = ALLERGEN_STATUS[v] || 'unknown';
    }
    al.set(r['编号'], o);
  }
  for (const r of tabs.translations || []) {
    if (r['编号']) tr.set(r['编号'], { ko: r['한국어'] || '', hi: r['हिन्दी'] || '', mi: r['Māori'] || '', sm: r['Samoa'] || '' });
  }

  const items = [], seen = new Set(), cats = new Map();
  for (const r of errors.length ? [] : dishes) {
    const id = (r['编号'] || '').trim();
    if (!id) { if (r['中文名']) warn(r._row, `「${r['中文名']}」没有编号，这道菜先不显示`); continue; }
    if (!/^[a-z]+-\d+$/.test(id)) { warn(r._row, `编号「${id}」格式不对（应该像 meat-12），这道菜先不显示`); continue; }
    if (seen.has(id)) { warn(r._row, `编号「${id}」和前面重复，这一行先不显示`); continue; }
    seen.add(id);
    let status = STATUS[r['状态'] || '在售'];
    if (!status) { warn(r._row, `状态「${r['状态']}」不是 在售/售罄/下架，按"在售"处理`); status = 'on'; }
    if (status === 'off') continue;
    const zh = r['中文名'], en = r['English name'];
    if (!zh) { warn(r._row, '中文名是空的，这道菜先不显示'); continue; }
    if (!en) warn(r._row, `${zh} 没有英文名`);

    const sizes = [];
    for (const k of [1, 2, 3]) {
      const label = r[`规格${k}`], raw = r[`价格${k} (NZD)`], price = num(raw);
      if (price === null && !label) continue;
      if (price === null || Number.isNaN(price) || price <= 0) { warn(r._row, `${zh} 的价格${k}「${raw || ''}」不是有效金额，这个规格先不显示`); continue; }
      sizes.push({ ...sizeLabel(label), price });
    }
    if (!sizes.length) { warn(r._row, `${zh} 没有有效价格，这道菜先不显示`); continue; }

    const sp = r['菜单辣椒标记'] === '是';
    let spice = num(r['辣度 0–3']);
    if (![0, 1, 2, 3].includes(spice)) {
      const fallback = sp ? 2 : 0;
      warn(r._row, `${zh} 的辣度「${r['辣度 0–3'] || ''}」不是 0–3 的一个数字，先按 ${fallback} 处理`);
      spice = fallback;
    }

    const optWords = (r['可选项'] || '').split(/[、,，]/).map(x => x.trim()).filter(Boolean);
    const opt = optWords.map(w => OPTION_WORDS[w]).filter(Boolean);
    const cat = id.split('-')[0];
    if (!cats.has(cat)) cats.set(cat, { id: cat, zh: r['分类'] || cat, en: CATEGORY_EN[cat] || r['分类'] || cat });
    const kcal = num(r['卡路里 约 (kcal)']);
    if (!al.has(id)) warnings.push(`过敏原标签页里没有 ${id}，按"未知"处理`);

    items.push({
      id, cat, status, zh, en: en || zh,
      tr: tr.get(id) || {},
      sizes, sp, spice,
      ns: !optWords.includes('辣度'),
      opt,
      sig: r['招牌'] === '是',
      serves: r['适合人数'] || '',
      dz: r['一句话介绍（中文）'] || '', de: r['One-line description (English)'] || '',
      ing: r['主要食材'] || '', how: r['做法'] || '',
      kcal: Number.isFinite(kcal) ? kcal : null,
      tags: r['饮食标签'] || '',
      al: al.get(id) || Object.fromEntries(Object.values(ALLERGEN_COLS).map(k => [k, 'unknown'])),
    });
  }

  if (!errors.length && items.length === 0) errors.push('菜品标签页没有读到任何可以显示的菜');
  if (previousCount && items.length && items.length < previousCount / 2) errors.push(`菜品数量从 ${previousCount} 道变成 ${items.length} 道，少了一半以上，可能误删了行，这次不更新`);

  const info = {};
  for (const r of tabs.store || []) if (r['项目']) info[r['项目']] = { zh: r['内容（中文）'] || '', en: r['Content (English)'] || '' };
  const store = { zh: info['店铺名称']?.zh || '', en: info['店铺名称']?.en || '', info };

  return { menu: { store, cats: [...cats.values()], items }, errors, warnings };
}
