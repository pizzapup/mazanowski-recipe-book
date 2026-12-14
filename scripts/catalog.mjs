// Ingredient catalog: one standard entry per ingredient, so nutrition, substitutions and allergens can hang off it.
//   recipe row  --ingredientId-->  catalog entry (name, category, storage, allergens, aliases, nutrition, substitutes)
// The row keeps its own variant ("ground", "sharp"), prep ("shredded") and original text; the catalog entry is the
// base item ("beef", "cheddar"). Entries a person has edited (status "confirmed"/"custom", saved in
// corrections.json -> ingredients) always win over what the parser guesses.
import { guessEntry } from './dictionary.mjs';
import { parseIngredient, canonBase, rowText, toNum } from './ingredients.mjs';

export const NUTRIENTS = ['calories', 'protein', 'fat', 'carbs', 'fiber', 'sugar', 'sodium'];
export const NUTRITION_BASIS = 'per 100 g';
export const ingId = (name) => String(name || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Adjectives that share a noun in "green or red pepper" (so the two options are "green pepper" and "red pepper").
const SHARED_ADJ = new Set(['green', 'red', 'white', 'yellow', 'regular', 'bittersweet', 'all-purpose', 'light', 'dark', 'sweet', 'hot', 'mild', 'whole', 'fresh', 'dried', 'plain', 'sharp', 'granulated', 'packed', 'loin', 'rib']);
const UNIT_RE = /^(tsp|tbsp|cups?|oz|lbs?|ounces?|teaspoons?|tablespoons?|pounds?)\b\.?/i;
const unitOf = (u) => (/^t(ea)?sp|^teaspoon/i.test(u) ? 'tsp' : /^tb|^tablespoon/i.test(u) ? 'tbsp' : /^c/i.test(u) ? 'cup' : /^(oz|ounce)/i.test(u) ? 'oz' : 'lb');

// Clean names the line parser could not read: stray ? or quotes, "plus 1 tbsp ..." / "to 16 oz of ..." glued to the name,
// cut-off "(3 can", and "X or Y" (the second option becomes an "or" alternative row). Originals are kept; every
// change is recorded in row.fixes with a reason. Returns the new row list.
export function standardizeRows(rows) {
  const out = [];
  for (const row of rows) {
    if (/^(?:each|package|can|jar|box|bag)s?\)$/i.test(row.name || '') && out.length) {
      // the tail of "(3 cans, 4 oz each)" that was cut into its own row; the detail is kept on the row before it
      const prev = out[out.length - 1];
      prev.fixes = [...(prev.fixes || []), { kind: 'name', from: row.original, to: prev.text, why: `a leftover “${row.name}” row (from “(… each)”) was merged into the line before it`, confidence: 'high' }];
      continue;
    }
    out.push(row);
    if (row.edited || !row.name || row.altKind) continue;
    const before = row.text || row.original;
    const why = [];
    let conf = 'high';
    let name = row.name;
    let m;
    const cut = (re, f) => { const m = name.match(re); if (m) { name = f(m); return true; } return false; };

    if (!row.unit && (m = name.match(/^(can|jar|bottle|package|pkg|box|bag)s?\s+(.+)$/i))) { row.unit = m[1].toLowerCase() === 'pkg' ? 'package' : m[1].toLowerCase(); name = m[2]; why.push(`“${m[1]}” was the unit, not part of the name`); }
    if (/^(diced|shredded|shelled|boneless|fine|firm|second|chopped|sliced)$/i.test(name)) row.catalogIssue = `The ingredient name reads just “${name}”; check this line against the book`;
    if (/stuff with \{|\{\d/.test(name)) {
      // a bad learned alias put step text into the name; rebuild the name from the original line
      const p = parseIngredient(row.text || row.original || '');
      if (p && p.name && !/[{}]/.test(p.name)) {
        const g = guessEntry(p.name);
        Object.assign(row, { name: p.name, variant: p.variant || '', family: g.family, form: g.form, storage: g.storage, category: g.category });
        row.fixes = [...(row.fixes || []), { kind: 'name', from: name, to: p.name, why: 'the name had picked up step text from a wrong learned alias; rebuilt from the original line', confidence: 'high' }];
        delete row.learned; continue;
      }
      row.catalogIssue = 'The ingredient name swallowed part of a step; check this line against the book'; continue;
    }
    if (cut(/^["“]?\s*\?\s*(.+)$/, (m) => m[1]) || cut(/^(.+?)\s*\?$/, (m) => m[1]) || cut(/^["“](.+)["”]$/, (m) => m[1])) {
      why.push('stray “?” or quote marks removed from the name');
      row.tags = row.tags || [];
    }
    // "plus 1 tbsp olive oil": the extra amount is a note; the quantity stays as read
    m = name.match(/^(?:plus\s+)?(\d[\d/ ]*)\s*(tsp|tbsp|cups?|oz|lbs?)\.?\s+(?:of\s+)?(.+)$/i);
    if (m && /plus|\+/.test(`${name} ${row.original}`)) {
      row.note = [row.note, `plus ${m[1].trim()} ${unitOf(m[2])}`].filter(Boolean).join('; ');
      if (!row.unit) row.unit = unitOf(m[2]);
      name = m[3];
      why.push(`“plus ${m[1].trim()} ${unitOf(m[2])}” moved from the name into a note`);
    } else if ((m = name.match(/^to\s+(\d[\d/ ]*)\s*(tsp|tbsp|cups?|oz|lbs?)?\.?\s*(?:of\s+)?(.+)$/i))) {
      const mx = toNum(m[1].trim());
      const u = m[2] ? unitOf(m[2]) : row.unit;
      if (!row.unit && m[2]) row.unit = u;
      if (mx && row.quantity != null && mx > row.quantity && (!m[2] || u === row.unit)) {
        row.quantityMax = mx;
        why.push(`“to ${m[1].trim()}” is the top of a range (${row.quantity} to ${mx})`);
      } else { why.push(`“to ${m[1].trim()}” removed from the name (the amount range looks garbled)`); conf = 'low'; }
      name = m[3];
    }
    if (/\?/.test(name)) { name = name.replace(/\s*\?\s*/g, ' ').trim(); why.push('“?” removed from the name'); row.catalogIssue = 'The book text had a “?” here; check this line against the book'; }
    // "(3 can" left over from "(3 cans, 4 oz each)"
    if (/\s*\(\d[^)]*$/.test(name)) {
      const pm = String(row.original || '').match(/\(([^)]*\d[^)]*)\)/);
      name = name.replace(/\s*\(\d[^)]*$/, '');
      if (pm && !String(row.note || '').includes(pm[1])) row.note = [row.note, pm[1]].filter(Boolean).join('; ');
      why.push('cut-off “(…” removed from the name; the package detail is kept as a note');
    }
    if ((m = name.match(/^(.+?)\s*\((\d[^)]*)\)$/)) && !/can|jar|pack|box|bottle|bag/i.test(m[2])) { name = m[1]; row.note = [row.note, m[2]].filter(Boolean).join('; '); why.push('a measurement in brackets moved from the name into a note'); }
    if ((m = name.match(/^unbaked (\d+-inch) (.+)$/i))) { row.variant = [row.variant, 'unbaked'].filter(Boolean).join(', '); row.note = [row.note, m[1]].filter(Boolean).join('; '); name = m[2]; why.push('size and “unbaked” moved out of the name'); }
    if (/\bplus enough\b/.test(name)) { row.catalogIssue = 'This line seems to hold two ingredients (“… plus enough …”); check against the book'; }
    // "X or Y" -> X plus an "or" alternative Y
    let alt = null;
    const orSplit = name.split(/\s*\|\|\s*|\s+or\s+/i);
    if (orSplit.length === 2 && !/\bplus\b/.test(name)) {
      let [a, b] = orSplit.map((s) => s.trim());
      if (a && b) {
        const aw = a.split(/\s+/);
        if (aw.length === 1 && SHARED_ADJ.has(a.toLowerCase()) && b.split(/\s+/).length >= 2) {
          // "green or red pepper", "all-purpose or bread flour"
          const bw = b.split(/\s+/);
          const head = bw.slice(1).join(' ');
          const bAdj = bw[0];
          // "regular or quick-acting active dry yeast" -> keep the whole second phrase's head
          a = `${a} ${head}`; b = `${bAdj} ${head}`;
        }
        const ar = parseIngredient(/^\d/.test(b) ? b : `1 ${b}`, null, row.original);
        alt = { name: ar.name || b, qty: /^\d/.test(b) ? ar.quantity : null, unit: /^\d/.test(b) ? ar.unit : null, variant: ar.variant, prep: ar.prep };
        name = a;
        why.push(`“${orSplit.join(' or ')}” holds two choices: “${a}” stays, “${alt.name}” is now an “or” alternative`);
        if (/^(?:regular|quick-acting)/i.test(orSplit[0]) && !SHARED_ADJ.has(orSplit[0])) conf = 'medium';
      }
    }
    if (!why.length) continue;
    row.name = name.trim();
    row.text = rowText(row);
    row.fixes = [...(row.fixes || []), { kind: 'name', from: before, to: row.text, why: why.join('; '), confidence: conf }];
    if (alt) {
      const altRow = {
        id: null, group: row.group, quantity: alt.qty ?? null, quantityMax: null, unit: alt.unit || null, amountMode: null, size: null,
        name: alt.name.toLowerCase(), variant: alt.variant || '', prep: alt.prep || '', brand: '', tags: [], note: '', alternativeTo: [row.id], altKind: 'or',
        text: '', original: row.original, confidence: 'ok', notes: [], fixes: [{ kind: 'name', from: row.original, to: row.original, why: 'split from an “or” line', confidence: conf }],
      };
      altRow.text = rowText(altRow);
      out.push(altRow);
    }
  }
  return out;
}

// Plural / singular spellings of the same ingredient collapse to the most common spelling.
const singKey = (s) => s.replace(/ies$/, 'y').replace(/(ch|sh|s|x|o)es$/, '$1').replace(/s$/, '');
export function pluralMerges(names) {
  const groups = new Map();
  for (const [n, c] of names) { const k = singKey(n); if (!groups.has(k)) groups.set(k, []); groups.get(k).push([n, c]); }
  const map = {};
  for (const g of groups.values()) if (g.length > 1) { g.sort((a, b) => b[1] - a[1]); for (const [n] of g.slice(1)) map[n] = g[0][0]; }
  return map;
}

// Everyday substitutions (suggested, medium confidence). Recipe-derived "or" pairs are added on top of these.
export const SUBSTITUTE_SEED = {
  butter: [{ name: 'margarine', ratio: '1:1', note: 'the book uses these interchangeably' }],
  margarine: [{ name: 'butter', ratio: '1:1' }],
  buttermilk: [{ name: 'milk + lemon juice or vinegar', ratio: '1 cup = 1 cup milk + 1 tbsp lemon juice, let stand 5 min' }],
  'sour cream': [{ name: 'plain yogurt', ratio: '1:1' }],
  'brown sugar': [{ name: 'white sugar + molasses', ratio: '1 cup = 1 cup sugar + 1 tbsp molasses' }],
  cornstarch: [{ name: 'flour', ratio: '2 tbsp flour per 1 tbsp cornstarch (thickening)' }],
  'baking powder': [{ name: 'baking soda + cream of tartar', ratio: '1 tsp = 1/4 tsp soda + 1/2 tsp cream of tartar' }],
  'half-and-half': [{ name: 'milk + cream', ratio: '1 cup = 3/4 cup milk + 1/4 cup heavy cream' }],
  'all-purpose flour': [{ name: 'bread flour', ratio: '1:1' }],
  'self-rising flour': [{ name: 'all-purpose flour + baking powder + salt', ratio: '1 cup = 1 cup flour + 1 1/2 tsp baking powder + 1/4 tsp salt' }],
  'cake flour': [{ name: 'all-purpose flour + cornstarch', ratio: '1 cup = 1 cup minus 2 tbsp flour + 2 tbsp cornstarch' }],
  'powdered sugar': [{ name: 'confectioners sugar', ratio: '1:1', note: 'same thing, different name' }],
  egg: [{ name: 'applesauce (baking)', ratio: '1 egg = 1/4 cup', note: 'not for every recipe' }],
  'chicken broth': [{ name: 'chicken bouillon + water', ratio: '1 cube per 1 cup water' }],
  'chicken stock': [{ name: 'chicken broth', ratio: '1:1' }],
  honey: [{ name: 'sugar', ratio: '1 cup = 1 1/4 cup sugar + 1/4 cup water' }],
  'lemon juice': [{ name: 'vinegar', ratio: '1:1 (in small amounts)' }],
  'vegetable oil': [{ name: 'canola oil', ratio: '1:1' }],
  shortening: [{ name: 'butter', ratio: '1:1', note: 'texture differs in pie crust' }],
};

const missingOf = (e) => {
  const m = [];
  if (!e.category || e.category === 'other') m.push('category');
  if (!e.storage) m.push('storage');
  if (!e.allergensChecked) m.push('allergens not confirmed');
  if (!e.nutrition || NUTRIENTS.every((k) => e.nutrition[k] == null)) m.push('nutrition');
  return m;
};
export const catalogMissing = missingOf;

const EDITABLE = ['name', 'family', 'category', 'storage', 'allergens', 'aliases', 'nutrition', 'substitutes', 'notes', 'allergensChecked', 'status'];

// rows: every recipe ingredient row that has e.entry (dictionary entry) already attached as row.family/category/storage/allergens.
// saved: corrections.ingredients (edits made in the editor), keyed by catalog id.
export function buildCatalog(recipes, saved = {}) {
  const cat = new Map();
  const get = (id, name) => { if (!cat.has(id)) cat.set(id, { id, name, family: '', category: 'other', storage: '', allergens: [], aliases: [], variants: {}, forms: [], uses: 0, recipes: new Set(), substitutes: [], seenOr: {}, nutrition: null, notes: '', status: 'auto', allergensChecked: false }); return cat.get(id); };
  for (const r of recipes) {
    for (const row of r.ingredients) {
      if (!row.name) continue;
      const base = canonBase(row.name);
      const id = ingId(base);
      if (!id) continue;
      row.ingredientId = id;
      const e = get(id, base);
      e.uses++; e.recipes.add(r.id);
      if (!e.family) { e.family = row.family || base; e.category = row.category || 'other'; e.storage = row.storage || ''; }
      // allergens: union across the rows of the same ingredient (an "or" alternative does not add to the base)
      for (const a of row.allergens || []) if (!e.allergens.includes(a)) e.allergens.push(a);
      if (row.variant) e.variants[row.variant] = (e.variants[row.variant] || 0) + 1;
      if (row.altKind === 'or' && row.alternativeTo?.length) {
        const main = r.ingredients.find((x) => x.id === row.alternativeTo[0]);
        if (main?.name) { const mid = ingId(canonBase(main.name)); const m = get(mid, canonBase(main.name)); m.seenOr[base] = (m.seenOr[base] || 0) + 1; }
      }
    }
  }
  for (const [id, e] of cat) {
    e.allergens.sort();
    e.recipes = e.recipes.size;
    e.forms = Object.entries(e.variants).sort((a, b) => b[1] - a[1]).map(([v]) => v);
    delete e.variants;
    const subs = [];
    for (const s of SUBSTITUTE_SEED[e.name] || []) subs.push({ ...s, source: 'common kitchen substitution', confidence: 'medium' });
    for (const [n, c] of Object.entries(e.seenOr)) if (!subs.some((s) => s.name === n)) subs.push({ name: n, ratio: '', note: `the book offers this as an “or” in ${c} recipe${c > 1 ? 's' : ''}`, source: 'recipes', confidence: 'high' });
    e.substitutes = subs;
    delete e.seenOr;
  }
  // person-made entries and edits win
  for (const [id, s] of Object.entries(saved || {})) {
    let e = cat.get(id);
    if (!e) { e = { id, name: s.name || id, family: s.name || id, category: 'other', storage: '', allergens: [], aliases: [], forms: [], uses: 0, recipes: 0, substitutes: [], nutrition: null, notes: '', status: 'custom', allergensChecked: false }; cat.set(id, e); }
    for (const k of EDITABLE) if (s[k] !== undefined && s[k] !== null) e[k] = s[k];
    if (e.status === 'auto') e.status = 'confirmed';
    if (s.name && e.uses) e.name = s.name;
  }
  const arr = [...cat.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const e of arr) e.missing = missingOf(e);
  return arr;
}

// What a recipe row gets from its catalog entry (edits made in the editor change every recipe at once).
export function applyCatalog(row, entry) {
  if (!entry) return;
  row.ingredientId = entry.id;
  if (entry.allergenMeta) row.allergens = [...(entry.allergens || [])].sort();
  if (entry.status !== 'auto') {
    row.category = entry.category || row.category;
    row.storage = entry.storage || row.storage;
    if (entry.allergensChecked || entry.status === 'custom' || entry.allergenMeta) row.allergens = [...(entry.allergens || [])].sort();
  }
}
