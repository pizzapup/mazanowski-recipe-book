// The "notes" mini-syntax used in the cleanup spreadsheet (and learned from the owner's own hand edits).
//   prep: finely chopped; variant: frozen; brand: Jiffy; size: 8 oz; note: for garnish
//   range: 1/4 to 1/2 cup        a quantity range written as text
//   1 can = 7 oz                  package size (sets the unit to "can" when the unit is blank)
//   split: salt                   also make a separate row "salt" with the same amount
//   sub: pizza dough              adds an optional substitute row (or: for an either/or row)
//   sub-for: red pepper, yellow pepper / or-for: ...   this row substitutes for / is an alternative to those rows
// Parts are separated by ";". A bare value like "julienne" is read as prep when it is a known prep word.
import { UNITS } from './ingredients.mjs';

export const NOTE_KEYS = {
  prep: 'prep', preparation: 'prep', cut: 'prep',
  variant: 'variant', type: 'variant', flavor: 'variant', desc: 'variant', kind: 'variant', spec: 'variant', form: 'variant',
  brand: 'brand', pref: 'brand',
  size: 'size', note: 'note', notes: 'note', range: 'range', split: 'split',
  sub: 'sub', alt: 'sub', 'opt-sub': 'sub', or: 'or',
  'sub-for': 'subFor', 'or-for': 'orFor',
};
const PREP_BARE = /^(chopped|sliced|diced|minced|grated|shredded|julienne|julienned|melted|crushed|cubed|peeled|drained|softened|beaten|cooked|divided|toasted|thawed|halved|crumbled|mashed|packed|sifted)$/i;
const SIZE_EQ = /^(?:[\d/ .]+)?\s*(can|jar|package|pkg|box|bottle|bag|stick|carton)?s?\s*=\s*(.+)$/i;
const nlc = (s) => String(s ?? '').trim().toLowerCase();
const orText = (s) => String(s).replace(/\s*\|\|\s*/g, ' or ');

// -> { fields:{prep,variant,brand,size,note,unit?,quantity?,quantityMax?}, subs:[{name,kind}], splits:[name], subFor:[names], orFor:[names], warnings:[] }
export function parseNotes(text) {
  const out = { fields: {}, subs: [], splits: [], subFor: [], orFor: [], warnings: [] };
  const add = (k, v) => {
    const have = out.fields[k] ? out.fields[k].split(', ') : [];
    if (!have.includes(v)) out.fields[k] = [...have, v].join(', ');
  };
  for (const part of String(text ?? '').split(/;|\n/).map((s) => s.trim()).filter(Boolean)) {
    const eq = part.match(SIZE_EQ);
    if (eq) {
      out.fields.size = eq[2].trim();
      if (eq[1]) out.fields.unitHint = { can: 'can', jar: 'jar', package: 'package', pkg: 'package', box: 'box', bottle: 'bottle', bag: 'bag', stick: 'stick', carton: 'carton' }[eq[1].toLowerCase()];
      continue;
    }
    const m = part.match(/^\??\s*([A-Za-z][\w -]*?(?:\/[\w-]+)?)\s*:\s*(.*)$/);
    if (m) {
      const rawKey = m[1].toLowerCase().replace(/\s+/g, '-');
      const key = NOTE_KEYS[rawKey] || NOTE_KEYS[rawKey.split('/')[0]] || NOTE_KEYS[rawKey.split('/').pop()];
      const v = m[2].trim();
      if (!key) { add('note', part); out.warnings.push(`unknown note key "${m[1]}": kept as a note`); continue; }
      if (key === 'prep') add('prep', nlc(v));
      else if (key === 'variant') add('variant', nlc(orText(v)));
      else if (key === 'brand') out.fields.brand = v;
      else if (key === 'size') out.fields.size = v;
      else if (key === 'note') add('note', v);
      else if (key === 'range') {
        const r = v.match(/^([\d\s/.]+?)\s*(?:-|–|to)\s*([\d\s/.]+?)\s*([a-z. ]*)$/i);
        if (r) Object.assign(out.fields, { rangeText: [r[1], r[2]], unitHint: out.fields.unitHint || r[3].trim() || undefined });
        else add('note', part);
      } else if (key === 'split') out.splits.push(...v.split(/\s*(?:,|\band\b)\s*/).filter(Boolean));
      else if (key === 'sub') out.subs.push(...v.split(/\s*\|\|\s*|,\s*/).filter(Boolean).map((name) => ({ name, kind: 'substitute' })));
      else if (key === 'or') out.subs.push(...v.split(/\s*\|\|\s*|,\s*/).filter(Boolean).map((name) => ({ name, kind: 'or' })));
      else if (key === 'subFor') out.subFor.push(...v.split(/\s*,\s*/).filter(Boolean));
      else if (key === 'orFor') out.orFor.push(...v.split(/\s*,\s*/).filter(Boolean));
      continue;
    }
    if (/^(to taste|as needed|optional|for garnish|for serving)$/i.test(part)) { out.fields.amountMode = part.toLowerCase(); continue; }
    const vp = part.match(/^variant\s*\(([^)]*)\)$/i);
    if (vp) { add('variant', nlc(orText(vp[1]))); continue; }
    if (PREP_BARE.test(part)) { add('prep', nlc(part)); continue; }
    const sp = part.match(/^([A-Z][A-Za-z' -]+?)\s*\(([^)]*)\)$/); // "Romano Cheese (grated)": a lumped-in ingredient
    if (sp) { out.splits.push(sp[1]); out.fields.splitPrep = { [sp[1]]: sp[2] }; continue; }
    add('note', part);
    out.warnings.push(`unclear note "${part}": kept as a note (use prep:/variant:/brand:/size:/note:)`);
  }
  return out;
}

// Row -> notes cell text (re-readable by parseNotes).
export function formatNotes(row, nameOf = () => '') {
  const p = [];
  if (row.variant) p.push(`variant: ${row.variant}`);
  if (row.prep) p.push(`prep: ${row.prep}`);
  if (row.brand) p.push(`brand: ${row.brand}`);
  if (row.size) p.push(`size: ${row.size}`);
  if (row.note) p.push(`note: ${row.note}`);
  if (row.alternativeTo?.length) p.push(`${row.altKind === 'or' ? 'or-for' : 'sub-for'}: ${row.alternativeTo.map(nameOf).filter(Boolean).join(', ')}`);
  return p.join('; ');
}

// Ingredient cell: "name" or "name (variant)", legacy "name (variant) [size], prep". "(type: ground)" is read as a note key.
export function parseNameCell(text, legacyComma) {
  const t = String(text ?? '').trim();
  const m = t.match(/^(.*?)(?:\s*\(([^)]*)\))?(?:\s*\[([^\]]*)\])?(?:,\s*(.*))?$/s);
  const res = { name: (m[1] || '').trim().toLowerCase(), notes: [] };
  if (m[2]) /^\w[\w -]*:/.test(m[2]) ? res.notes.push(m[2]) : res.notes.push('variant: ' + m[2]);
  if (m[3]) res.notes.push('size: ' + m[3]);
  if (m[4]) res.notes.push((legacyComma ? 'prep: ' : 'variant: ') + m[4]);
  return res;
}

// Words that, at the front of an ingredient name, are almost always a variant (kind of product) rather than part of its name.
const VARIANT_LEAD = new Set(['frozen', 'instant', 'salted', 'unsalted', 'unsweetened', 'semi-sweet', 'semisweet', 'canned', 'dry', 'dried', 'skim', 'self-rising', 'plain', 'lean', 'granulated', 'smooth', 'crunchy', 'unsifted', 'low-fat', 'nonfat', 'non-fat', 'fresh']);
const PREP_LEAD = new Set(['ground', 'chopped', 'grated', 'shredded', 'sliced', 'minced', 'diced', 'melted', 'crushed', 'cubed', 'toasted', 'crumbled']);
// Suggest variant/prep from an auto-parsed name ("frozen spinach" -> spinach (frozen)); returns null when nothing is confident.
export function suggestFromName(row, categories = {}) {
  const w = String(row.name || '').split(' ');
  if (w.length < 2 || row.edited) return null;
  const first = w[0].toLowerCase();
  const rest = w.slice(1).join(' ');
  if (VARIANT_LEAD.has(first) && !row.variant) return { name: rest, variant: first, why: `"${first}" at the start of the name is a kind of product (variant)` };
  if (first === 'ground' && /^(beef|pork|turkey|chicken|veal|lamb|sausage|meat|chuck|round)\b/.test(rest) && !row.variant) return { name: rest, variant: 'ground', why: 'ground meat is a cut/form (variant)' };
  if (PREP_LEAD.has(first) && !row.prep) return { name: rest, prep: first, why: `"${first}" at the start of the name is a preparation` };
  return null;
}
export const KNOWN_UNITS = UNITS;
