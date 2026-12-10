import { readFileSync } from 'node:fs';
import { csvToObjects } from '../lib/csv.js';
import { buildMenu, TABS } from '../lib/sheet.js';
const load = t => csvToObjects(readFileSync(new URL(`./fixtures/${t}.csv`, import.meta.url), 'utf8'));
const tabs = Object.fromEntries(Object.entries(TABS).map(([k, t]) => [k, load(t)]));
const { menu, errors, warnings } = buildMenu(tabs);
console.log('items', menu.items.length, 'cats', menu.cats.length, 'errors', errors.length, 'warnings', warnings.length);
const show = id => { const d = menu.items.find(i => i.id === id); console.log(id, d.zh, JSON.stringify(d.sizes), 'sp', d.sp, 'spice', d.spice, 'ns', d.ns, 'opt', d.opt, 'al.peanut', d.al.peanut, 'tr.ko', d.tr.ko); };
['cold-0','cold-11','noodles-3','noodles-12','dumplings-1','sweets-4','extra-0','pita-1'].forEach(show);
console.log(menu.cats.map(c => c.id + ':' + c.en).join(' | '));
console.log(Object.keys(menu.store.info));
// bad data checks
const bad = JSON.parse(JSON.stringify(tabs));
bad.dishes[0]['价格1 (NZD)'] = 'abc'; bad.dishes[1]['编号'] = bad.dishes[2]['编号']; bad.dishes[3]['辣度 0–3'] = '5'; bad.allergens[0]['花生'] = '有';
const b = buildMenu(bad); console.log('bad errors', b.errors, 'items', b.menu.items.length); console.log(b.warnings);
const s2 = JSON.parse(JSON.stringify(tabs)); s2.dishes[2]['辣度 0–3'] = '0-3'; const b2 = buildMenu(s2); console.log('0-3 ->', b2.menu.items.find(i=>i.id==='cold-2').spice, b2.warnings);
const s3 = JSON.parse(JSON.stringify(tabs)); s3.dishes.forEach(r => { r['价格'] = r['价格1 (NZD)']; delete r['价格1 (NZD)']; }); console.log('renamed col ->', buildMenu(s3).errors);
console.log(buildMenu({ ...tabs, dishes: tabs.dishes.slice(0, 50) }, { previousCount: 173 }).errors);
