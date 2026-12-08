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
const QTY_RE = new RegExp(String.raw`^(${NUM})(?:\s*(?:-|–|to|or)\s*(${NUM}))?(?![\d/])\s*(.*)$`, 'i');
const toNum = (s) =>
  s == null
    ? null
    : Math.round(
        s.trim().split(/\s+/).reduce((a, p) => a + (p.includes('/') ? +p.split('/')[0] / +p.split('/')[1] : +p), 0) * 1000
      ) / 1000;

// Words that describe how an ingredient is prepared, not what it is.
const PREP_WORDS = new Set(
  ('chopped diced minced sliced crushed grated shredded melted softened beaten drained peeled cubed crumbled mashed cooked ' +
    'thawed divided sifted packed toasted rinsed trimmed halved quartered uncooked room-temperature cut finely coarsely ' +
    'roughly thinly lightly well').split(' ')
);
const KEEP_PLURAL = new Set([
  'oats', 'grits', 'molasses', 'hummus', 'asparagus', 'couscous', 'chips', 'crumbs', 'sprinkles', 'greens', 'noodles',
  'peas', 'beans', 'lentils', 'raisins', 'walnuts', 'pecans', 'almonds', 'cashews', 'peanuts', 'pistachios', 'sprouts',
  'cornflakes', 'flakes', 'brussels', 'swiss', 'watercress', 'chives', 'cloves', 'grapes', 'olives', 'pickles', 'berries',
  'cranberries', 'blueberries', 'strawberries', 'raspberries', 'cherries', 'bananas', 'cookies', 'crackers', 'apples', 'oranges',
]);

// Singular form of the last word, so "eggs"/"egg" and "onions"/"onion" count as one ingredient.
function singular(w) {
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

export function parseIngredient(text, group, original) {
  const row = {
    group: group || null, quantity: null, quantityMax: null, unit: null, size: null, name: '', prep: '',
    text, original: original ?? text, confidence: 'ok', notes: [],
  };
  const low = (why) => {
    row.confidence = 'low';
    row.notes.push(why);
  };
  let rest = text;
  const m = rest.match(QTY_RE);
  if (m) {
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
  if (row.quantity != null) {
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
  // "large onion" -> ingredient "onion", descriptor "large" (kept with the prep column)
  const sw = row.name.match(/^(small|medium|large)\s+(.+)$/);
  if (sw) {
    row.name = sw[2];
    row.prep = [sw[1], row.prep].filter(Boolean).join(', ');
  }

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

// Display line rebuilt from fields (used when a row was edited by hand).
export function rowText(r) {
  const q = (n) => {
    if (n == null || n === '') return '';
    const whole = Math.floor(n);
    const frac = Math.round((n - whole) * 1000) / 1000;
    const F = { 0.125: '1/8', 0.25: '1/4', 0.333: '1/3', 0.375: '3/8', 0.5: '1/2', 0.625: '5/8', 0.667: '2/3', 0.75: '3/4', 0.875: '7/8' };
    if (frac === 0) return String(whole);
    return F[frac] ? (whole ? whole + ' ' : '') + F[frac] : String(n);
  };
  const qty = r.quantityMax != null && r.quantityMax !== '' ? `${q(r.quantity)}-${q(r.quantityMax)}` : q(r.quantity);
  return [qty, r.unit, r.size ? `(${r.size})` : '', r.name].filter(Boolean).join(' ') + (r.prep ? ', ' + r.prep : '');
}

// Build a full row from hand-edited fields (corrections file / review page).
export function rowFromFields(f) {
  const n = (v) => (v === '' || v == null || Number.isNaN(+v) ? null : +v);
  const row = {
    group: f.group || null, quantity: n(f.quantity), quantityMax: n(f.quantityMax),
    unit: f.unit && UNITS.includes(f.unit) ? f.unit : null, size: f.size || null,
    name: (f.name || '').trim(), prep: (f.prep || '').trim(), original: f.original ?? '', confidence: 'ok', notes: [], edited: true,
  };
  row.text = rowText(row);
  if (!row.original) row.original = row.text;
  return row;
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
