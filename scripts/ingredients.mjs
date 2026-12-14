// Ingredient line -> structured row: quantity / quantityMax / unit / size / name / prep.
// Shared by the parser; the unit list is exported to the review page's dropdown.

// Controlled unit list. null (blank) means a plain count, e.g. "2 eggs".
export const UNITS = [
  // volume
  'tsp', 'tbsp', 'cup', 'fl oz', 'pt', 'qt', 'gal', 'ml', 'l',
  // weight
  'oz', 'lb', 'g', 'kg',
  // package / count style
  'package', 'can', 'jar', 'box', 'bottle', 'bag', 'carton', 'container',
  'stick', 'clove', 'pinch', 'dash', 'bunch', 'slice', 'head', 'stalk', 'sprig', 'piece', 'drop',
];

const UNIT_ALIASES = {
  tsp: 'tsp', tsps: 'tsp', tso: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbs: 'tbsp', tbsp: 'tbsp', tbsps: 'tbsp', tblsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  c: 'cup', cup: 'cup', cups: 'cup',
  pt: 'pt', pts: 'pt', pint: 'pt', pints: 'pt',
  qt: 'qt', qts: 'qt', quart: 'qt', quarts: 'qt',
  gal: 'gal', gallon: 'gal', gallons: 'gal',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml',
  l: 'l', liter: 'l', liters: 'l', litre: 'l',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  g: 'g', gm: 'g', gram: 'g', grams: 'g', kg: 'kg',
  pkg: 'package', pkgs: 'package', pkt: 'package', package: 'package', packages: 'package',
  env: 'package', envelope: 'package', envelopes: 'package',
  can: 'can', cans: 'can', jar: 'jar', jars: 'jar', box: 'box', boxes: 'box',
  bottle: 'bottle', bottles: 'bottle', bag: 'bag', bags: 'bag', carton: 'carton', container: 'container',
  stick: 'stick', sticks: 'stick', clove: 'clove', cloves: 'clove',
  pinch: 'pinch', pinches: 'pinch', dash: 'dash', dashes: 'dash',
  bunch: 'bunch', bunches: 'bunch', slice: 'slice', slices: 'slice',
  head: 'head', heads: 'head', stalk: 'stalk', stalks: 'stalk', sprig: 'sprig', sprigs: 'sprig',
  piece: 'piece', pieces: 'piece', drop: 'drop', drops: 'drop',
};
const PACKAGE_UNITS = new Set(['package', 'can', 'jar', 'box', 'bottle', 'bag', 'carton', 'container']);
const SIZE_WORDS = { sm: 'small', small: 'small', med: 'medium', medium: 'medium', lg: 'large', lrg: 'large', irg: 'large', large: 'large' };

const NUM = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?`;
const QTY_RE = new RegExp(String.raw`^(${NUM})(?:\s*(?:-|–|to|or)\s*(${NUM}))?(?![\d/])\.?\s*(.*)$`, 'i');
export const toNum = (s) =>
  s == null
    ? null
    : Math.round(
        s.trim().split(/\s+/).reduce((a, p) => a + (p.includes('/') ? +p.split('/')[0] / +p.split('/')[1] : +p), 0) * 1000
      ) / 1000;

// Words that describe how an ingredient is prepared, not what it is.
const PREP_WORDS = new Set(
  ('chopped diced minced sliced crushed grated shredded melted softened beaten drained peeled cubed crumbled mashed cooked ' +
    'thawed divided sifted packed toasted rinsed trimmed halved quartered uncooked room-temperature cut finely coarsely ' +
    'roughly thinly lightly well boneless skinless').split(' ')
);
const KEEP_PLURAL = new Set([
  'oats', 'grits', 'molasses', 'hummus', 'asparagus', 'couscous', 'chips', 'crumbs', 'sprinkles', 'greens', 'noodles',
  'peas', 'beans', 'lentils', 'raisins', 'walnuts', 'pecans', 'almonds', 'cashews', 'peanuts', 'pistachios', 'sprouts',
  'cornflakes', 'flakes', 'brussels', 'swiss', 'watercress', 'chives', 'cloves', 'grapes', 'olives', 'pickles', 'berries',
  'cranberries', 'blueberries', 'strawberries', 'raspberries', 'cherries', 'bananas', 'cookies', 'crackers', 'apples', 'oranges',
]);

// Singular form of the last word, so "eggs"/"egg" and "onions"/"onion" count as one ingredient.
export function singular(w) {
  if (KEEP_PLURAL.has(w)) return w;
  if (/(ss|us|is)$/.test(w) || w.length < 4) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(tomato|potato|mango|avocado)es$/.test(w)) return w.slice(0, -2);
  if (/(ch|sh|x|z)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

const NAME_OCR = [
  [/\bcom\b/g, 'corn'], [/\birg\b/g, 'lrg'], [/\bIb\b/g, 'lb'], [/\bsugat\b/g, 'sugar'], [/\bflout\b/g, 'flour'],
  [/\bbuttet\b/g, 'butter'], [/\bvanilia\b/g, 'vanilla'], [/\bcinnarnon\b/g, 'cinnamon'],
  [/\bchocolatc\b/g, 'chocolate'], [/\bpowdercd\b/g, 'powdered'],
  [/\bconfectioner'?s'?\b/g, "confectioners'"],
];

const stripEdges = (s) => s.replace(/^[\s.,;:\-–*•+_]+|[\s.,;:\-–*•+_]+$/g, '').replace(/\s{2,}/g, ' ');

export function normalizeName(raw) {
  let n = stripEdges(raw).toLowerCase();
  for (const [re, rep] of NAME_OCR) n = n.replace(re, rep);
  n = n.replace(/\b(sm|med|lg|lrg|irg)\b\.?/g, (_, w) => SIZE_WORDS[w]);
  n = n.replace(/^of\s+/, '').replace(/\s+/g, ' ');
  const parts = n.split(' ');
  // only singularize the head of "x or y" / "x and y" lists too: the last word of each alternative
  n = parts
    .map((w, i) => (i === parts.length - 1 || ['or', 'and'].includes(parts[i + 1]) ? singular(w) : w))
    .join(' ');
  return stripEdges(n);
}

// Split "garlic, crushed" / "onion chopped" / "butter (softened)" into name and prep.
function splitPrep(rest) {
  let name = rest;
  const prep = [];
  // trailing parentheses are notes unless they were a size (handled earlier)
  for (let m; (m = name.match(/^(.*?)\s*\(([^()]*)\)\s*\.?$/)); ) {
    name = m[1];
    prep.unshift(m[2]);
  }
  // "boneless, skinless chicken breast": leading descriptors before a comma belong to the prep, not the name
  for (let m; (m = name.match(/^(boneless|skinless|bone-in|skin-on|lean|trimmed)\s*,\s*(\S.*)$/i)); ) {
    prep.unshift(m[1]);
    name = m[2];
  }
  const ci = name.indexOf(',');
  if (ci > 0) {
    prep.unshift(name.slice(ci + 1));
    name = name.slice(0, ci);
  }
  name = stripEdges(name);
  let m = name.match(/^(.*?)\s+(to taste|optional|if desired|for garnish|for serving)$/i);
  if (m) {
    name = m[1];
    prep.push(m[2]);
  }
  const words = name.split(/\s+/);
  const lead = [];
  while (words.length > 1 && PREP_WORDS.has(words[0].toLowerCase().replace(/[.,]$/, ''))) lead.push(words.shift());
  const trail = [];
  while (words.length > 1 && PREP_WORDS.has(words[words.length - 1].toLowerCase().replace(/[.,]$/, ''))) trail.unshift(words.pop());
  return { name: words.join(' '), prep: stripEdges([...lead, ...trail, ...prep].join(', ')).toLowerCase() };
}

// Obvious OCR damage that is safe to repair automatically. Every repair is recorded in row.fixes (audit trail).
const FRAC_DEN = new Set([2, 3, 4, 8]);
const VOL_UNIT = String.raw`(?:cups?|c|tsp|tbsp|tbs|t|T|teaspoons?|tablespoons?)`;
function fixOcr(text, row) {
  let t = text;
  const fix = (to, why, low) => {
    row.fixes.push({ from: text, to, why, confidence: low ? 'medium' : 'high' });
    if (low) {
      row.confidence = 'low';
      row.notes.push('auto-fixed: ' + why);
    }
  };
  let m;
  if ((m = t.match(/^(\d+)\s*(?:&|and)\s+(\d+\/\d+)(?=\s)/i))) {
    t = `${m[1]} ${m[2]}` + t.slice(m[0].length);
    fix(t, `"${m[0]}" is the mixed number ${m[1]} ${m[2]}`);
  } else if ((m = t.match(new RegExp(String.raw`^(\d)(\d)(\d)(?=\.?\s*${VOL_UNIT}\b)`))) && +m[2] < +m[3] && FRAC_DEN.has(+m[3])) {
    t = `${m[1]} ${m[2]}/${m[3]}` + t.slice(m[0].length).replace(/^\./, '');
    fix(t, `"${m[0]}" is a mixed number whose fraction bar was lost (${m[1]} ${m[2]}/${m[3]}${m[2] === '1' ? `; it could also be ${m[1]}/${m[3]} with the bar read as a 1` : ''})`, m[2] === '1');
  } else if ((m = t.match(new RegExp(String.raw`^(\d+)\s+([1-3])([2348])(?=\.?\s*${VOL_UNIT}\b)`))) && +m[2] < +m[3]) {
    t = `${m[1]} ${m[2]}/${m[3]}` + t.slice(m[0].length);
    fix(t, `"${m[1]} ${m[2]}${m[3]}" lost its fraction bar (${m[1]} ${m[2]}/${m[3]})`);
  } else if ((m = t.match(/^([1-3])([2348])(?=\.?\s*(?:cups?|c|tsp)\b)/)) && +m[1] < +m[2]) {
    t = `${m[1]}/${m[2]}` + t.slice(m[0].length).replace(/^\./, '');
    fix(t, `"${m[0]}" is ${m[1]}/${m[2]} with the fraction bar lost`, /^\d+\s*cups\b/i.test(text));
  } else if ((m = t.match(/^(\d+)\s*[«¼]\s*(oz\b)\.?\s*(?=(?:can|jar|pkg|package|box|bottle|bag)s?\b)/i))) {
    t = `1 (${m[1]}.5 ${m[2]}) ` + t.slice(m[0].length);
    fix(t, `"${m[1]} «" is ${m[1]} 1/2 oz: read as one ${m[1]}.5 oz package`, true);
  } else if ((m = t.match(/^(\d+)\s*[«¼]\s*(oz\b)/i))) {
    t = `${m[1]}.5 ${m[2]}` + t.slice(m[0].length);
    fix(t, `"${m[1]} «" is ${m[1]} 1/2 (e.g. the common 14 1/2 oz can)`, true);
  }
  if ((m = t.match(/^(\d[\d\s/.]*?)\s*bs\.?(?=\s)/i))) {
    const solid = SOLID_RE.test(t);
    const u = solid ? 'lb' : 'tbs';
    t = m[1].trim() + ' ' + u + '.' + t.slice(m[0].length);
    fix(t, `"bs." is a lost letter: ${solid ? '"lbs." (a food usually sold by weight)' : '"tbs." (tablespoons)'}`, true);
  }
  return t;
}

export function parseIngredient(text, group, original) {
  const row = {
    id: null, group: group || null, quantity: null, quantityMax: null, unit: null, amountMode: null, size: null,
    name: '', variant: '', prep: '', brand: '', tags: [], note: '', alternativeTo: [], altKind: null,
    text, original: original ?? text, confidence: 'ok', notes: [], fixes: [],
  };
  const low = (why) => {
    row.confidence = 'low';
    row.notes.push(why);
  };
  let rest = fixOcr(text, row);
  // "2-14oz cans", "1-10oz pkg": the book's way of writing count-size, not a range
  const ns = rest.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+)\s*-\s*(\d+(?:\.\d+)?)(?:(oz|ounces?|lbs?|pounds?|g)\b|\s+(oz|ounces?|lbs?|pounds?|g)\.?\s+(?=(?:can|jar|pkg|package|box|bottle|bag)s?\b))\.?\s*(.*)$/i);
  const m = ns ? null : rest.match(QTY_RE);
  if (ns) {
    row.quantity = toNum(ns[1]);
    row.size = `${ns[2]} ${UNIT_ALIASES[(ns[3] || ns[4]).toLowerCase()]}`;
    rest = ns[5];
    const wm = rest.match(/^([A-Za-z]+)\.?\s*(.*)$/);
    if (wm && PACKAGE_UNITS.has(UNIT_ALIASES[wm[1].toLowerCase()])) {
      row.unit = UNIT_ALIASES[wm[1].toLowerCase()];
      rest = wm[2];
    } else {
      row.unit = 'package';
      low(`read "${ns[1]}-${ns[2]}" as ${ns[1]} package(s) of ${row.size}; check`);
    }
  } else if (m) {
    row.quantity = toNum(m[1]);
    row.quantityMax = toNum(m[2]);
    rest = m[3].trim();
  } else {
    const nm = rest.match(/^(pinch|dash|splash|handful)\b\.?\s*(?:of\s+)?(.*)$/i);
    if (nm) {
      row.unit = UNIT_ALIASES[nm[1].toLowerCase()] || null;
      rest = nm[2];
    }
  }
  if (row.quantity != null && !ns) {
    // "(8 oz)" or "8-oz" package size, before or after the unit
    const grabSize = () => {
      let sm = rest.match(/^\(([^()]*)\)\s*(.*)$/);
      if (sm) {
        row.size = sm[1].trim();
        rest = sm[2];
        return true;
      }
      sm = rest.match(/^(\d+(?:\.\d+)?)\s*-?\s*(oz|ounces?|lbs?|pounds?|g|grams?|ml)\.?\s+(?=(?:can|jar|pkg|package|box|bottle|bag|carton)s?\b)(.*)$/i);
      if (sm) {
        row.size = `${sm[1]} ${UNIT_ALIASES[sm[2].toLowerCase()]}`;
        rest = sm[3];
        return true;
      }
      return false;
    };
    grabSize();
    const fl = rest.match(/^(fl\.?|fluid)\s*(oz|ounces?)\.?\s*(.*)$/i);
    const um = rest.match(/^([A-Za-z]+)\.?(?=\s|$)\s*(.*)$/);
    if (fl) {
      row.unit = 'fl oz';
      rest = fl[3];
    } else if (um && UNIT_ALIASES[um[1].toLowerCase()]) {
      row.unit = UNIT_ALIASES[um[1].toLowerCase()];
      rest = um[2];
    }
    if (!row.size && PACKAGE_UNITS.has(row.unit)) {
      const sm = rest.match(/^\(([^()]*)\)\s*(.*)$/) || rest.match(/^(\d+(?:\.\d+)?\s*(?:oz|ounces?|lbs?|pounds?|g|ml)\b\.?)\s*(.*)$/i);
      if (sm) {
        row.size = sm[1].trim();
        rest = sm[2];
      }
    }
    rest = rest.replace(/^of\s+/i, '');
    if (row.size && row.unit == null) {
      // "1 (8 oz) cream cheese" — a counted package with a size
      row.unit = 'package';
      row.notes.push('unit "package" inferred from size');
    }
  }
  const sp = splitPrep(rest);
  row.name = normalizeName(sp.name);
  row.prep = sp.prep;
  // "large onion" -> ingredient "onion", variant "large"
  const sw = row.name.match(/^(small|medium|large)\s+(.+)$/);
  if (sw) {
    row.name = sw[2];
    row.variant = sw[1];
  }
  for (const mode of AMOUNT_MODES) {
    const re = new RegExp('(^|,\\s*)' + mode + '(\\s*,|$)', 'i');
    if (re.test(row.prep)) {
      row.amountMode = mode;
      row.prep = stripEdges(row.prep.replace(re, '$2'));
    }
  }
  if (row.quantity == null && !row.unit && !row.amountMode && SEASONING_RE.test(row.name)) row.amountMode = 'to taste';
  if (row.quantity != null && row.quantity >= 100 && Number.isInteger(row.quantity)) low(`quantity ${row.quantity} is probably an OCR error (e.g. "112" for 1/2)`);

  // confidence checks
  if (/^\d/.test(text) && row.quantity == null) low('quantity not understood');
  if (!row.name) low('no ingredient name');
  if (row.quantity != null && row.unit == null && /^[a-z]{1,5}\.\s|^[a-z]{1,4}\.$/i.test(rest) && !SIZE_WORDS[rest.split(/[\s.]/)[0].toLowerCase()]) low(`unknown unit "${rest.split(/\s/)[0]}"`);
  if (row.quantity == null && !row.unit && row.name.split(' ').length > 5) low('long line without a quantity');
  if (row.name.split(' ').length > 7) low('very long ingredient name; may be several ingredients or a step');
  if (/\d/.test(row.name)) low('digits left in ingredient name');
  if (row.quantity != null && row.quantityMax != null && row.quantityMax <= row.quantity) low('range looks wrong');
  return row;
}

export const AMOUNT_MODES = ['to taste', 'as needed', 'optional', 'for garnish', 'for serving'];
const SEASONING_RE = /^(salt|pepper|black pepper|white pepper|cayenne|cayenne pepper|paprika|seasoning|seasonings|seasoned salt|spices?|cinnamon|nutmeg|parsley|garlic powder|onion powder|italian seasoning|oregano|basil|thyme)(\s+(and|&)\s+\w+(\s\w+)?)?$/i;

// ---- display ----
export function fmtQty(n) {
  if (n == null || n === '' || Number.isNaN(+n)) return '';
  n = +n;
  const whole = Math.floor(n);
  const frac = Math.round((n - whole) * 1000) / 1000;
  const F = { 0.125: '1/8', 0.25: '1/4', 0.333: '1/3', 0.375: '3/8', 0.5: '1/2', 0.625: '5/8', 0.667: '2/3', 0.75: '3/4', 0.875: '7/8' };
  if (frac === 0) return String(whole);
  return F[frac] ? (whole ? whole + ' ' : '') + F[frac] : String(n);
}
const NO_PLURAL = new Set(['chicken', 'beef', 'pork', 'fish', 'turkey', 'lamb', 'bacon', 'ham', 'sausage', 'garlic', 'celery', 'broccoli', 'asparagus', 'cabbage', 'shrimp', 'ground beef']);
const pluralWord = (w) =>
  /(ch|sh|s|x|z)$/.test(w) ? w + 'es' : /[^aeiou]o$/.test(w) ? w + 'es' : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : w + 's';
const COUNT_UNITS = new Set(['package', 'can', 'jar', 'box', 'bottle', 'bag', 'carton', 'container', 'stick', 'clove', 'bunch', 'slice', 'head', 'stalk', 'sprig', 'piece', 'drop', 'pinch', 'dash']);
export const rowLabel = (r) => (r.variant ? `${r.name} (${r.variant})` : r.name);

// Display line rebuilt from fields (used when a row was edited by hand).
export function rowText(r) {
  const many = (r.quantityMax != null && r.quantityMax !== '') || (r.quantity != null && +r.quantity > 1);
  const qty = r.quantityMax != null && r.quantityMax !== '' ? `${fmtQty(r.quantity)}-${fmtQty(r.quantityMax)}` : fmtQty(r.quantity);
  let unit = r.unit || '';
  let name = r.name || '';
  if (many && COUNT_UNITS.has(unit)) unit = pluralWord(unit);
  else if (many && !unit && name && !/s$/.test(name.split(' ').pop()) && !NO_PLURAL.has(name.split(' ').pop())) {
    const w = name.split(' ');
    w[w.length - 1] = pluralWord(w[w.length - 1]);
    name = w.join(' ');
  }
  const body = [qty, unit, r.size ? `(${r.size})` : '', name, r.variant ? `(${r.variant})` : '', r.brand ? `(${r.brand} brand)` : ''].filter(Boolean).join(' ');
  return body + [r.prep, r.amountMode].filter(Boolean).map((x) => ', ' + x).join('');
}

// Fields a person can edit; everything else on a row is derived.
export const ROW_FIELDS = ['id', 'group', 'quantity', 'quantityMax', 'unit', 'amountMode', 'size', 'name', 'variant', 'prep', 'brand', 'tags', 'note', 'altKind', 'alternativeTo', 'original', 'boughtAs'];
// Compact form stored in corrections.json: empty values are left out.
export function compactRow(r) {
  const o = {};
  for (const k of ROW_FIELDS) {
    const v = r[k];
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (k === 'boughtAs' && r.boughtAsAuto) continue; // a suggestion, not something a person entered
    o[k] = Array.isArray(v) ? [...v] : v;
  }
  return o;
}

// Build a full row from hand-edited fields (corrections file / review page).
export function rowFromFields(f) {
  const n = (v) => (v === '' || v == null || Number.isNaN(+v) ? null : +v);
  const row = {
    id: f.id || null, group: f.group || null, quantity: n(f.quantity), quantityMax: n(f.quantityMax),
    unit: f.unit && UNITS.includes(f.unit) ? f.unit : null,
    amountMode: AMOUNT_MODES.includes(f.amountMode) ? f.amountMode : null, size: f.size || null,
    name: (f.name || '').trim(), variant: (f.variant || '').trim(), prep: (f.prep || '').trim(), brand: (f.brand || '').trim(), boughtAs: (f.boughtAs || '').trim(),
    tags: Array.isArray(f.tags) ? f.tags : [], note: f.note || '',
    altKind: f.altKind || null, alternativeTo: Array.isArray(f.alternativeTo) ? f.alternativeTo : [],
    original: f.original ?? '', confidence: 'ok', notes: [], edited: true,
  };
  row.text = rowText(row);
  if (!row.original) row.original = row.text;
  return row;
}

// Upgrade rows written with earlier conventions (parentheses in names, "!! x", "[[tag]]" in the size cell,
// "(substitute for x) name") to the current fields. Safe to run repeatedly.
export function migrateRow(f) {
  const r = { ...f };
  r.name = String(r.name ?? '').trim();
  r.variant = String(r.variant ?? '').trim();
  r.prep = String(r.prep ?? '').trim().toLowerCase();
  r.tags = [...(r.tags || [])];
  r.note = r.note || '';
  r.alternativeTo = [...(r.alternativeTo || [])];
  const sub = r.name.match(/^\(\s*substitute for (.*)\)\s+(\S.*)$/i);
  if (sub) {
    r.altKind = 'substitute';
    r._altTargetName = sub[1].trim();
    r.name = sub[2].trim();
  }
  const pm = r.name.match(/^(.*?)\s*\(([^()]*)\)?\s*$/);
  if (pm && pm[1]) {
    r.name = pm[1].trim();
    r.variant = r.variant || pm[2].trim();
  }
  r.name = r.name.toLowerCase();
  r.variant = r.variant.toLowerCase();
  if (typeof r.size === 'string' && r.size.trim()) {
    const sz = r.size.trim();
    const tag = sz.match(/^\[\[(.+)\]\]$/);
    if (tag) r.tags.push(tag[1].trim().toLowerCase());
    else if (!/\d/.test(sz)) r.note = [r.note, sz.replace(/^!!\s*/, 'lumped with ')].filter(Boolean).join('; ');
    if (tag || !/\d/.test(sz)) r.size = null;
  }
  r.tags = [...new Set(r.tags)];
  if (!r.amountMode && r.quantity == null && !r.unit && SEASONING_RE.test(r.name)) r.amountMode = 'to taste';
  if (!r.amountMode && r.quantity == null && !r.unit) {
    const m = AMOUNT_MODES.find((x) => new RegExp('\\b' + x + '\\b', 'i').test(r.original || '') || new RegExp('\\b' + x + '\\b', 'i').test(r.prep));
    if (m) {
      r.amountMode = m;
      r.prep = r.prep.replace(new RegExp(',?\\s*' + m, 'i'), '').trim();
    }
  }
  return r;
}

// One-click fixes for lines the OCR likely garbled. Each hint: {label, why, patch}.
const SOLID_RE = /chicken|beef|pork|sausage|meat|fish|salmon|shrimp|cheese|roast|steak|turkey|ham|bacon|potato|tomato|apple|onion|carrot|flour|sugar|butter|chuck|squash|zucchini/i;
export function rowHints(row) {
  const o = row.original || '';
  const out = [];
  const same = (patch) => Object.entries(patch).every(([k, v]) => (row[k] ?? null) === v);
  const add = (label, why, patch) => {
    if (!same(patch)) out.push({ label, why, patch });
  };
  if (/(^|\s)\d[\d\s/]*\s*bs\.?(\s|$)/i.test(o)) {
    const solid = SOLID_RE.test(`${row.name} ${o}`);
    const pair = [
      ['lb', '"bs." is probably "lbs." with the L lost (this book writes 53 weights as lb/lbs)'],
      ['tbsp', '"bs." is probably "tbs." with the T lost (the book writes tablespoons as "tbs." 297 times)'],
    ];
    (solid ? pair : pair.reverse()).forEach(([u, why]) => add(u, why, { unit: u }));
  }
  if (/(^|\s)\d[\d\s/]*\s*t\.(\s|$)/.test(o)) add('tsp', '"t." (lower case) is usually teaspoon', { unit: 'tsp' });
  if (/(^|\s)\d[\d\s/]*\s*T\.(\s|$)/.test(o)) add('tbsp', '"T." (capital) is usually tablespoon', { unit: 'tbsp' });
  const ns = o.match(/^(\d+(?:\s+\d\/\d)?)\s*-\s*(\d+(?:\.\d+)?)\s*(oz|lbs?)\.?\s*(can|jar|pkg|package|box|bottle|bag)?s?\b/i);
  if (ns && (row.quantityMax != null || row.size == null)) {
    const unit = ns[4] ? UNIT_ALIASES[ns[4].toLowerCase()] : 'package';
    add(`${fmtQty(toNum(ns[1]))} ${unit} (${ns[2]} ${UNIT_ALIASES[ns[3].toLowerCase()]})`, 'The book writes "count-size" like 2-14oz cans: 2 cans of 14 oz each, not a range', {
      quantity: toNum(ns[1]), quantityMax: null, unit, size: `${ns[2]} ${UNIT_ALIASES[ns[3].toLowerCase()]}`,
    });
  }
  const sl = o.match(/^11(\d)\.?\s/);
  if (sl) {
    add(`1/${sl[1]}`, 'OCR often reads the slash in 1/2 as a "1"', { quantity: Math.round(1000 / sl[1]) / 1000 });
    add(`1 1/${sl[1]}`, 'or it could really be 1 1/2', { quantity: 1 + Math.round(1000 / sl[1]) / 1000 });
  }
  if (row.quantity != null && row.quantityMax != null && row.quantityMax <= row.quantity) add('remove the range', 'the "to" number is not larger than the first number', { quantityMax: null });
  return out;
}

// "salt and pepper" -> ['salt', 'pepper']; used by the split action and the parser.
export function splitNames(name) {
  return name.split(/\s*(?:,|\+|&|\band\b)\s*/i).filter(Boolean);
}

// One ingredient line may hold several ingredients or a substitution note. Returns rows.
const PKG_PAREN_RE = /^(.*?\S)\s*\(((?:x\s*)?\d+(?:\/\d+)?\s*(?:x\s*)?(?:\d+(?:\.\d+)?\s*(?:oz|ounces?|lbs?|g|ml)\.?\s*)?(?:(?:large|small|medium)\s+)?(?:cans?|jars?|packages?|pkgs?|boxes|box|bottles?|bags?|sticks?|containers?|cartons?)(?:\s*=\s*[^()]*)?)\)\s*(.*)$/i;
// The owner's inline note syntax: "2 onions - prep: grated", "1 cup mayonnaise – preference: Hellmann's", "(brand preference: X)".
const INLINE_KEYS = {
  prep: 'prep', preparation: 'prep', cut: 'prep',
  variant: 'variant', type: 'variant', flavor: 'variant', flavour: 'variant', kind: 'variant', form: 'variant',
  brand: 'brand', preference: 'brand', pref: 'brand', 'brand preference': 'brand',
  specified: 'variant', specification: 'variant',
  size: 'size', note: 'note', notes: 'note', optional: 'note', substitute: 'note', sub: 'note',
};
export const unknownNoteKeys = new Map();
const INLINE_START = /\s+[-–—]\s*[A-Za-z][A-Za-z /]{1,30}:/;
const INLINE_PAREN_RE = /\s*\(\s*([A-Za-z][A-Za-z ]{1,24}?):\s*([^)]+)\)/g;
function extractInline(text) {
  const found = [];
  const i = text.search(INLINE_START);
  if (i > 0) {
    const parts = text.slice(i).replace(/^\s*[-–—]\s*/, '').split(/\s*;\s*|\s+[-–—]\s*(?=[A-Za-z /]{2,30}:)/).filter(Boolean);
    const parsed = parts.map((p) => p.match(/^([A-Za-z][A-Za-z /]{1,30}?):\s*(.+)$/));
    if (parsed.every(Boolean)) {
      for (const m of parsed) {
        const key = m[1].trim().toLowerCase();
        const mapped = INLINE_KEYS[key] || INLINE_KEYS[key.split('/')[0]];
        if (mapped) found.push([mapped, m[2].trim(), key]);
        else { unknownNoteKeys.set(key, (unknownNoteKeys.get(key) || 0) + 1); found.push(['note', `${key}: ${m[2].trim()}`, key]); }
      }
      text = text.slice(0, i);
    }
  }
  text = text.replace(INLINE_PAREN_RE, (all, k, v) => { const key = k.trim().toLowerCase(); if (INLINE_KEYS[key]) { found.push([INLINE_KEYS[key], v.trim(), key]); return ''; } return all; });
  return { text: text.trim(), found };
}
export function parseIngredientLine(text, group, original) {
  if (/^add:?$/i.test(text.trim())) return [];
  const lead = text.match(/^(optional|to[- ]taste)(?:\/(optional|to[- ]taste))?:\s*(.+)$/i);
  if (lead) {
    const rows = parseIngredientLine(lead[3], group, original);
    const taste = /taste/i.test(lead[1] + (lead[2] || ''));
    rows.forEach((r) => { if (!r.amountMode) r.amountMode = taste ? 'to taste' : 'optional'; r.fixes = [...(r.fixes || []), { kind: 'note', from: text, to: r.amountMode, why: 'a leading "' + lead[1] + ':" label means the amount mode', confidence: 'high' }]; });
    return rows;
  }
  const unsure = text.startsWith('?');
  if (unsure) text = text.replace(/^\?\s*/, '');
  const ex = extractInline(text);
  if (ex.found.length || unsure) {
    const rows = parseIngredientLineBase(ex.text, group, original);
    const row = rows[0];
    for (const [key, v, raw] of ex.found) {
      if (key === 'prep' || key === 'variant') row[key] = [row[key], key === 'prep' ? v.toLowerCase() : v.toLowerCase()].filter(Boolean).join(', ');
      else if (key === 'brand') { row.brand = v; if (raw !== 'brand') row.notes.push(`${raw}: ${v}`); }
      else if (key === 'size') row.size = row.size || v;
      else row.note = [row.note, v].filter(Boolean).join('; ');
      row.fixes = [...(row.fixes || []), { kind: 'note', from: `- ${raw}: ${v}`, to: key + ': ' + v, why: 'read from the inline note syntax', confidence: 'high' }];
    }
    if (unsure) { row.confidence = 'low'; row.notes.push('the line starts with "?": the owner was unsure about it'); }
    return rows;
  }
  return parseIngredientLineBase(text, group, original);
}
function parseIngredientLineBase(text, group, original) {
  // "14 oz ketchup (x1 14 oz bottle)": the parenthesis only restates the container; keep it as a note instead of splitting the line on its numbers
  const pp = text.match(PKG_PAREN_RE);
  if (pp && /^\d/.test(pp[1])) {
    const rows = parseIngredientLineBase((pp[1] + ' ' + pp[3]).trim(), group, original);
    if (rows[0]) rows[0].note = [rows[0].note, 'container: ' + pp[2].trim()].filter(Boolean).join('; ');
    return rows;
  }
  let m = text.match(/^\(?\s*(?:you\s+)?(?:can|may)?\s*substitut\w*\s+(?:with\s+)?(.*?)\)?\.?$/i);
  if (m) {
    return m[1].split(/\s*(?:,|\bor\b)\s*/i).filter(Boolean).map((part) => {
      const row = parseIngredient(part, group, original);
      row.altKind = 'substitute';
      row._altPrev = true;
      row.confidence = 'low';
      row.notes.push('substitution: check which ingredient(s) it replaces');
      return row;
    });
  }
  m = text.match(/^(.*?\S)\s+(\d+(?:\s\d\/\d|\/\d)?\s*(?:tsp|tbsp|tbs|cups?|c\.|oz|lbs?|pkg)\b\.?\s.*)$/i);
  if (m && !/(\bor|\band|&|\bplus|\bto|\+|-|\()$/i.test(m[1]) && !/^[\d\s/]+$/.test(m[1])) {
    const rows = [parseIngredient(m[1], group, original), parseIngredient(m[2], group, original)];
    rows.forEach((r) => {
      r.confidence = 'low';
      r.notes.push('split from a line holding two ingredients; check both');
    });
    return rows;
  }
  const row = parseIngredient(text, group, original);
  if (row.quantity == null && !row.unit && /^\w+(\s\w+)?\s+(and|&)\s+\w+(\s\w+)?$/.test(row.name) && splitNames(row.name).every((n) => SEASONING_RE.test(n))) {
    return splitNames(row.name).map((n) => ({ ...row, name: n, amountMode: 'to taste', notes: [...row.notes, 'split from "' + row.name + '"'] }));
  }
  return [row];
}

// ---- audit helpers ----
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// Returns [{names:[a,b], why}] of distinct names that probably mean the same thing.
export function suggestMerges(counts) {
  const names = [...counts.keys()];
  const out = [];
  const core = (n) => n.replace(/\b(fresh|large|small|medium|whole|plain|regular|pure|real)\b\s*/g, '').replace(/[^a-z ]/g, '').trim();
  const seen = new Set();
  const add = (a, b, why) => {
    const k = [a, b].sort().join('|');
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ names: counts.get(a) >= counts.get(b) ? [a, b] : [b, a], why });
    }
  };
  for (let i = 0; i < names.length; i++)
    for (let j = i + 1; j < names.length; j++) {
      const a = names[i], b = names[j];
      if (!a || !b) continue;
      if (core(a) && core(a) === core(b)) add(a, b, 'same apart from size/adjective');
      else if (a.split(' ').sort().join(' ') === b.split(' ').sort().join(' ')) add(a, b, 'same words, different order');
      else if (a.length >= 6 && b.length >= 6 && lev(a, b, 2) <= (a.length >= 10 ? 2 : 1)) add(a, b, 'spelling is very close (possible OCR error)');
    }
  return out.sort((x, y) => counts.get(y.names[0]) + counts.get(y.names[1]) - counts.get(x.names[0]) - counts.get(x.names[1]));
}

// ----- preparation vs. ingredient -----
// "shredded Cheddar" is Cheddar (the ingredient you buy) + shredded (what you do to it). The ingredient name, family and
// shopping/scaling/search all use the plain item; `prep` holds the preparation; `boughtAs` is an optional hint that the
// prepared form is commonly sold ("pre-shredded") and never changes the ingredient. Material measure differences
// (1 cup shredded vs. 4 oz block) are only flagged, via prepMeasureNote(), never converted.
const PREP_ONLY = 'shredded|grated|sliced|chopped|diced|minced|cubed|crumbled|julienned|peeled';
const PREP_LEAD_RE = new RegExp(`^((?:(?:freshly|finely|thinly|coarsely|roughly|thinnest|and|fresh)\\s+)*(?:${PREP_ONLY}))\\s+(?!and\\b)(.+)$`, 'i');
const PREP_WORD_RE = new RegExp(`\\b(?:${PREP_ONLY})\\b`, 'i');
export const KNOWN_CHEESES = ['cheddar', 'swiss', 'parmesan', 'mozzarella', 'monterey jack', 'pepper jack', 'provolone', 'romano', 'feta', 'colby', 'american', 'gouda', 'havarti', 'brie', 'gruyere', 'velveeta', 'ricotta', 'asiago', 'muenster'];
const CHEESE_LEAD = new Set(['sharp', 'mild', 'medium', 'extra sharp', 'aged', 'soft', 'low fat', 'low-fat']);
// plain item a name stands for: "cheddar cheese" -> "cheddar"
export function canonBase(name) {
  const n = String(name || '').toLowerCase().trim();
  const m = n.match(/^(.+?)\s+cheese$/);
  return m && KNOWN_CHEESES.includes(m[1]) ? m[1] : n;
}
const BOUGHT = [
  [new RegExp(`^(${KNOWN_CHEESES.join('|')}|cheese|mexican blend|italian blend)$`), { shredded: 'pre-shredded (bagged)', grated: 'pre-grated or pre-shredded', sliced: 'pre-sliced (deli or packaged slices)' }],
  [/^(onion|green onion|celery|green pepper|bell pepper|red pepper|mushroom|mushrooms)$/, { chopped: 'pre-chopped (refrigerated or frozen)', diced: 'pre-diced (refrigerated or frozen)', sliced: 'pre-sliced' }],
  [/^garlic$/, { minced: 'jarred minced garlic', chopped: 'jarred chopped garlic' }],
  [/^(carrot|carrots|cabbage|lettuce)$/, { shredded: 'pre-shredded (bagged)', grated: 'pre-shredded (bagged)' }],
  [/^potato$/, { shredded: 'frozen hash browns', grated: 'frozen hash browns' }],
  [/^(pecans|walnuts|nuts|almonds|peanuts)$/, { chopped: 'pre-chopped nuts' }],
];
// -> "pre-shredded (bagged)" or '' when the prepared form is not a usual shop item
export function boughtAsHint(row) {
  const base = canonBase(row.name).replace(/^lb\.\s*/, '');
  const prep = String(row.prep || '').toLowerCase();
  for (const [re, forms] of BOUGHT) if (re.test(base)) for (const [k, v] of Object.entries(forms)) if (new RegExp(`\\b${k}\\b`).test(prep)) return v;
  return '';
}
// A flagged note when pre-prepared and whole forms are measured differently; null when there is nothing to say.
export function prepMeasureNote(row) {
  const base = canonBase(row.name);
  const prep = String(row.prep || '').toLowerCase();
  if (!KNOWN_CHEESES.includes(base) && base !== 'cheese') return null;
  if (!/\b(shredded|grated)\b/.test(prep)) return null;
  const hard = /parmesan|romano|asiago/.test(base);
  const perCup = hard ? 3 : 4;
  if (row.unit === 'cup') return `Measured shredded: 1 cup is about ${perCup} oz (${hard ? '3/4' : '1/4'} lb) of block cheese. Bagged pre-shredded cheese is sold by weight, so check the bag.`;
  if (row.unit === 'oz' || row.unit === 'lb') {
    const oz = row.unit === 'lb' ? row.quantity * 16 : row.quantity;
    return oz ? `Written by weight: about ${fmtQty(Math.round((oz / perCup) * 4) / 4)} cups once shredded (1 cup is about ${perCup} oz).` : null;
  }
  return null;
}
// Moves preparation words out of the ingredient name/variant into `prep` and records every change in row.fixes.
export function normalizePrep(row) {
  if (row.edited || !row.name) return [];
  const changes = [];
  const before = rowText(row);
  const note = (why, confidence = 'high') => changes.push({ why, confidence });
  // "lb.chicken", "ib.ham": the unit stuck to the name
  let m = row.name.match(/^(lb|ib|oz)\.\s*(.+)$/i);
  if (m && !row.unit) { row.unit = /^oz$/i.test(m[1]) ? 'oz' : 'lb'; row.name = m[2].trim(); note(`"${m[1]}." was the unit (written without a space)`, /^ib$/i.test(m[1]) ? 'medium' : 'high'); }
  // "shredded Cheddar", "finely chopped onion", "and diced squash"
  const lead = row.name.match(PREP_LEAD_RE);
  if (lead && !/^(canned|frozen)$/i.test(row.variant || '') && !/\b(tomato|olive)/i.test(row.name)) {
    const p = lead[1].replace(/^(?:and|fresh)\s+/i, '').toLowerCase();
    row.prep = [p, row.prep].filter(Boolean).join(', ');
    row.name = lead[2].trim();
    note(`"${lead[1]}" is a preparation, not part of the ingredient name`);
  }
  // variant "shredded" / "frozen, chopped": preparation words belong in prep
  if (row.variant && PREP_WORD_RE.test(row.variant)) {
    const keep = [], moved = [];
    for (const v of row.variant.split(/\s*,\s*/)) (PREP_WORD_RE.test(v) ? moved : keep).push(v.toLowerCase());
    const have = String(row.prep || '').split(/\s*,\s*/).filter(Boolean);
    row.variant = keep.join(', ');
    row.prep = [...have, ...moved.filter((x) => !have.includes(x))].join(', ');
    note(`"${moved.join(', ')}" is a preparation (prep), not a kind of product (variant)`);
  }
  // "sharp cheddar" / "cheddar cheese": plain item + variant
  const cm = row.name.match(/^(sharp|mild|medium|extra sharp|aged|soft)\s+(.+?)(?:\s+cheese)?$/i);
  if (cm && KNOWN_CHEESES.includes(cm[2].toLowerCase())) {
    row.variant = [cm[1].toLowerCase(), row.variant].filter(Boolean).join(', ');
    row.name = cm[2].toLowerCase();
    note(`"${cm[1]}" is a kind of ${row.name} (variant)`);
  }
  if (changes.length) {
    row.text = rowText(row);
    row.fixes = [...(row.fixes || []), { kind: 'prep', from: before, to: row.text, why: changes.map((c) => c.why).join('; '), confidence: changes.some((c) => c.confidence === 'medium') ? 'medium' : 'high' }];
  }
  return changes;
}
