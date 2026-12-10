// Fixed vocabulary shared by the sheet reader, the AI prompt and the tools.
// The sheet is the source of truth for dishes; this file only names the things
// the sheet refers to (categories, option groups, allergen columns).

// Category id comes from the dish id prefix ("meat-12" -> "meat").
export const CATEGORY_EN = {
  cold: 'Cold Dishes', seafood: 'Seafood', veg: 'Vegetables & Tofu', meat: 'Pork, Beef, Lamb & Chicken',
  maocai: 'Mao Cai (Hot Pot Dishes)', soup: 'Soups', noodles: 'Noodles', stirnoodle: 'Noodle Soup with Stir-Fry Topping',
  dumplings: 'Dumplings', wonton: 'Wontons', casserole: 'Casserole Rice Noodles', ricebowl: 'Rice Bowls',
  friedrice: 'Fried Rice & Fried Noodles', souprice: 'Rice in Soup', pita: 'Chinese Pitas & Buns',
  steamed: 'Steamed in Rice Flour', sweets: 'Desserts', extra: 'Extras',
};

// "可选项" column words -> option group key. "辣度" means the dish takes a spice choice.
export const OPTION_WORDS = { '可换面': 'base', '选馅料': 'filling', '清汤/红汤': 'broth', '卤肉/卤牛肉': 'meat', '辣/不辣': 'hot' };
// Option values in the order the website's cart stores them (index 0 = default).
export const OPTION_VALUES = {
  base: ['面条', '米线', '宽红薯粉', '细红薯粉'],
  filling: ['白菜猪肉', '韭菜猪肉'],
  broth: ['清汤', '红汤'],
  meat: ['卤肉', '卤牛肉'],
  hot: ['辣', '不辣'],
};
export const OPTION_GROUP_ZH ={ base: '换面', filling: '饺子馅', broth: '汤底', meat: '肉类', hot: '口味' };

// Spice choices, in the order the cart stores them (index = value the site uses).
export const SPICE_MARKED = ['mild', 'medium', 'hot'];      // chilli-marked dishes; default medium
export const SPICE_PLAIN = ['none', 'spicy'];              // other dishes; default none

// Allergen tab columns -> keys.
export const ALLERGEN_COLS = {
  '花生': 'peanut', '坚果（核桃等）': 'nuts', '芝麻': 'sesame', '麸质（小麦）': 'gluten', '蛋': 'egg', '奶': 'milk',
  '鱼': 'fish', '甲壳类（虾蟹）': 'crustacean', '软体类（鱿鱼等）': 'mollusc', '大豆': 'soy',
};
export const ALLERGEN_STATUS = { '含有': 'yes', '不含': 'no', '可能含有': 'maybe', '未知': 'unknown' };

export const STATUS = { '在售': 'on', '售罄': 'soldout', '下架': 'off' };

// "小份 S" -> {zh:'S', en:'S'}; "标准" -> single price; "小·8个" -> {zh:'小·8个', en:'S · 8 pcs'}
export function sizeLabel(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '标准') return { zh: '', en: '' };
  const m = s.match(/^(小|中|大)份\s*([SML])?$/);
  if (m) { const k = m[2] || { 小: 'S', 中: 'M', 大: 'L' }[m[1]]; return { zh: k, en: k }; }
  const c = s.match(/^(?:(小|中|大)\s*[·.]\s*)?(\d+)\s*个$/);
  if (c) {
    const n = Number(c[2]);
    const pcs = `${n} ${n === 1 ? 'pc' : 'pcs'}`;
    return { zh: s, en: c[1] ? `${{ 小: 'S', 中: 'M', 大: 'L' }[c[1]]} · ${pcs}` : pcs };
  }
  return { zh: s, en: s };
}
