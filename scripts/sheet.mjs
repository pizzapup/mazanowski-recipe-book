// Shared logic for the cleanup spreadsheet (export-sheet.mjs / import-sheet.mjs).
// One "long" table: one row per ingredient line and one per step, ORIGINAL columns beside SUGGESTED ones.
import { UNITS, AMOUNT_MODES, fmtQty, parseIngredient } from './ingredients.mjs';
import { compileStep, mergeFragments, isHeader } from './steps.mjs';
import { formatNotes, parseNameCell, parseNotes } from './notes.mjs';

export const COLUMNS = [
  ['id', 'id', 6],
  ['recipe_id', 'recipe_id', 12],
  ['recipe_title', 'recipe_title', 34],
  ['type', 'type', 11],
  ['order', 'order', 7],
  ['orig_qty', 'original qty', 10],
  ['orig_unit', 'original unit', 10],
  ['orig_ingredient', 'original ingredient', 34],
  ['qty', 'SUGGESTED qty', 11],
  ['unit', 'SUGGESTED unit', 12],
  ['ingredient', 'SUGGESTED ingredient', 30],
  ['notes', 'SUGGESTED notes (prep: / variant: / brand: / size: / note:)', 40],
  ['orig_step', 'original step', 50],
  ['step', 'SUGGESTED step', 50],
  ['flag', 'flag', 34],
  ['ref', 'ref (do not edit)', 14],
  ['snap', 'snapshot (do not edit)', 14],
];
export const HIDDEN = ['ref', 'snap'];
// Map a header cell (ours or the owner's edited copy, where the notes column is called "Column1") to a column key.
export function headerKey(h) {
  const t = String(h ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const direct = { id: 'id', recipe_id: 'recipe_id', recipe_title: 'recipe_title', type: 'type', order: 'order', 'original qty': 'orig_qty', 'original unit': 'orig_unit',
    'original ingredient': 'orig_ingredient', 'suggested qty': 'qty', 'suggested unit': 'unit', 'suggested ingredient': 'ingredient', 'original step': 'orig_step', 'suggested step': 'step', flag: 'flag' };
  if (direct[t]) return direct[t];
  if (/^column\d+$/.test(t) || /^(suggested )?notes\b/.test(t)) return 'notes';
  if (t.startsWith('ref')) return 'ref';
  if (t.startsWith('snapshot')) return 'snap';
  return null;
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[.,;:]/g, '').replace(/\s+/g, ' ').trim();
export const normTitle = norm;

// ---- cells <-> row fields ----
export function qtyCell(row) {
  if (row.quantity == null) return row.amountMode || '';
  return fmtQty(row.quantity) + (row.quantityMax != null ? '-' + fmtQty(row.quantityMax) : '');
}
// "name (variant) [size], prep"
export function ingredientCell(row) {
  return [row.name, row.variant ? ` (${row.variant})` : '', row.size ? ` [${row.size}]` : '', row.prep ? `, ${row.prep}` : ''].join('');
}
export function parseIngredientCell(text) {
  const m = String(text ?? '').trim().match(/^(.*?)(?:\s*\(([^)]*)\))?(?:\s*\[([^\]]*)\])?(?:,\s*(.*))?$/s);
  return { name: (m[1] || '').trim().toLowerCase(), variant: (m[2] || '').trim().toLowerCase(), size: (m[3] || '').trim(), prep: (m[4] || '').trim() };
}
// New layout: the ingredient cell holds the plain name; everything else is in the notes cell.
export const nameCell = (row) => row.name || '';
export const notesCell = (row, nameOf) => formatNotes(row, nameOf);
const UF = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
function oneNumber(t) {
  t = t.trim().replace(/[¼½¾⅓⅔⅛]/g, (c) => ' ' + UF[c]);
  if (/^\d*\.?\d+$/.test(t.trim())) return +t;
  const m = t.trim().match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/);
  return m ? (m[1] ? +m[1] : 0) + +m[2] / +m[3] : NaN;
}
// -> {quantity, quantityMax, amountMode} or {error}
export function parseQtyCell(text) {
  let t = String(text ?? '').trim();
  if (!t) return { quantity: null, quantityMax: null, amountMode: null };
  if (/^garnish$/i.test(t)) t = 'for garnish';
  if (/^taste$/i.test(t)) t = 'to taste';
  if (AMOUNT_MODES.includes(t.toLowerCase())) return { quantity: null, quantityMax: null, amountMode: t.toLowerCase() };
  const parts = t.split(/\s*(?:-|–|—|\bto\b)\s*/);
  const nums = parts.map(oneNumber);
  if (parts.length > 2 || nums.some(Number.isNaN)) return { error: `can't read quantity "${t}"` };
  return { quantity: nums[0], quantityMax: nums[1] ?? null, amountMode: null };
}
export function parseUnitCell(text) {
  const t = String(text ?? '').trim();
  if (!t) return { unit: null };
  if (UNITS.includes(t)) return { unit: t };
  const p = parseIngredient(`1 ${t} salt`);
  if (p.unit) return { unit: p.unit };
  return { unit: null, error: `unknown unit "${t}" (use one from the drop-down)` };
}

// naive split of the raw OCR line into qty | unit | rest, for the ORIGINAL columns only
export function splitOriginal(line, row) {
  const raw = String(line ?? '').replace(/^\s*[A-Za-z ]{2,25}:\s*(?=\d)/, '').trim();
  if (!raw || raw === '(added by hand)') return ['', '', ''];
  const m = raw.match(/^([\d¼½¾⅓⅔⅛][\d\s/.\-–¼½¾⅓⅔⅛]*?)\s+(.*)$/s);
  if (!m) return ['', '', raw];
  let [, q, rest] = m;
  let unit = '';
  const w = rest.match(/^([A-Za-z«]{1,10}\.?)\s+(.*)$/s) || rest.match(/^([A-Za-z]{1,10}\.)()$/);
  if (w && row.unit) {
    unit = w[1];
    rest = w[2];
  }
  return [q.trim(), unit, rest.trim()];
}

// ---- steps ----
// Suggested steps for a recipe: [{ref, cell, markup, from:[...], merged}]
export function suggestSteps(r) {
  const out = [];
  if (r.stepMarkup) {
    let k = 0;
    r.stepMarkup.forEach((m, idx) => {
      if (isHeader(m)) out.push({ ref: `${r.id}:s${idx}`, cell: String(m).trim(), markup: m, from: [], header: true });
      else out.push({ ref: `${r.id}:s${idx}`, cell: r.steps[k], markup: m, from: [k++], merged: false });
    });
    return out;
  }
  const items = r.steps.map((m) => ({ m: String(m), c: compileStep(String(m), r.ingredients) }));
  mergeFragments(items, r.ingredients).forEach((it) =>
    out.push({ ref: `${r.id}:s${it.from[0]}`, cell: it.from.length > 1 ? it.m : r.steps[it.from[0]], markup: it.from.length > 1 ? it.m : r.stepMarkup?.[it.from[0]] ?? r.steps[it.from[0]], from: it.from, merged: it.from.length > 1 })
  );
  return out;
}

const snapIng = (q, u, i, n) => JSON.stringify([q, u, i, n]);
export const ingRef = (rid, row) => `${rid}:${row.id}`;

// ---- build the table ----
export function buildRows(recipes) {
  const rows = [];
  for (const r of recipes) {
    const base = { recipe_id: r.id, recipe_title: r.title };
    let n = 0;
    for (const i of r.ingredients) {
      const [oq, ou, oi] = splitOriginal(i.original, i);
      const nameOf = (id) => r.ingredients.find((x) => x.id === id)?.name || '';
      const q = qtyCell(i), u = i.unit || '', ing = nameCell(i), notes = notesCell(i, nameOf);
      const flags = [];
      if (i.confidence === 'low') flags.push('low confidence');
      for (const f of i.fixes || []) flags.push(`OCR fix: ${f.from} → ${f.to} (${f.why})`);
      if (i.altKind && i.alternativeTo?.length) flags.push(`${i.altKind === 'or' ? 'or' : 'substitute'} for ${i.alternativeTo.join(', ')}`);
      if (i.edited && !(i.fixes || []).length) flags.push('hand-edited earlier');
      for (const l of i.learned || []) flags.push(`suggested from your earlier edits: ${l}`);
      if (i.note) flags.push(i.note);
      rows.push({
        ...base, type: 'ingredient', order: ++n, orig_qty: oq, orig_unit: ou, orig_ingredient: oi, qty: q, unit: u, ingredient: ing, notes,
        flag: flags.join('; '), ref: ingRef(r.id, i), snap: snapIng(q, u, ing, notes),
        hl: { qty: !!oq !== !!q || norm(oq) !== norm(q), unit: norm(ou) !== norm(u), ingredient: norm(oi) !== norm(ing), notes: !!notes },
      });
    }
    n = 0;
    const orig = r.origSteps || [];
    for (const s of suggestSteps(r)) {
      const os = s.header ? '' : s.from.map((k) => orig[k]).filter(Boolean).join(' ');
      const flags = [];
      if (s.merged) flags.push(`merged ${s.from.length} fragments into one step`);
      if (s.header) flags.push('section heading');
      rows.push({
        ...base, type: 'step', order: ++n, orig_step: os, step: s.cell, flag: flags.join('; '), ref: s.ref, snap: s.cell,
        hl: { step: !s.header && norm(os) !== norm(s.cell) },
      });
    }
  }
  return rows;
}

export const INSTRUCTIONS = [
  ['Recipe cleanup sheet'],
  [''],
  ['What this is'],
  ['One row per ingredient line and one per step, grouped by recipe. Every field shows the ORIGINAL (from the 2020 text recognition) next to a SUGGESTED version with the automatic fixes applied (fractions like 112 → 1 1/2, "bs." → tbsp/lb, units and names tidied, steps joined where a step was split in two).'],
  ['Yellow suggested cells differ from the original. The "flag" column explains low-confidence guesses, OCR fixes and earlier hand edits.'],
  [''],
  ['What to edit'],
  ['Edit ONLY the SUGGESTED columns (qty, unit, ingredient, notes, step) and the recipe_title column. The original columns are for reference and are ignored on import. You can sort or filter the sheet any way you like (for example by ingredient to fix every "sugar" at once): rows are matched by the hidden ref column, and the "order" column keeps each recipe\'s lines in order.'],
  ['qty: 1, 1/2, 1 1/2, 1.5, a range like 1-2, or one of: to taste, as needed, optional, for garnish, for serving (for salt/pepper with no amount). Type fractions as text (the column is formatted for that) so Excel does not turn 1/2 into a date.'],
  ['unit: pick from the drop-down (tsp, tbsp, cup, oz, lb, package, can, clove, pinch …). Leave blank for plain counts like "2 eggs".'],
  ['ingredient: the plain canonical name only, e.g. Sugar, Black Pepper, Cream Cheese (capitals do not matter). Everything else goes in the notes column.'],
  ['notes: parts separated by ";" using these keys:  prep: finely chopped   variant: frozen   brand: Jiffy   size: 8 oz   note: for garnish   range: 1/4 to 1/2 cup'],
  ['     also:  1 can = 7 oz (package size)   split: salt (make a separate "salt" row with the same amount)   sub: pizza dough (an optional substitute row)   or: lamb (an either/or row)   sub-for: red pepper, yellow pepper / or-for: … (this row replaces those rows)'],
  ['     Use || for "or" inside a variant (variant: white || yellow). A bare word like julienne is read as prep. Anything unclear is kept as a note and listed as a warning on import.'],
  ['steps: edit the text. A line starting with ## is a section heading (e.g. ## Cream sauce). Steps and headings keep the order you put them in.'],
  [''],
  ['Splitting a recipe'],
  ['Select the rows (ingredients and steps) that belong to the new recipe and type the new name into their recipe_title cell (copy it down all of those rows). Rows with a title the importer has not seen become a NEW recipe placed after the original. If you change the title on every row of a recipe it is simply renamed.'],
  ['To move rows into another existing recipe, set their recipe_title to exactly that recipe\'s title.'],
  ['Rows can be reordered or deleted; deleting a row removes that ingredient/step. To add a line, insert a row, copy the recipe_id/recipe_title/type, and fill the SUGGESTED columns.'],
  [''],
  ['Importing back'],
  ['Save the file (keep it .xlsx), then run:   npm run import-sheet -- data/recipes-cleanup.xlsx'],
  ['Add --dry-run to just see what would change, and --accept-suggested to also adopt the suggested step merges for recipes you did not touch.'],
  ['Your edits go into data/corrections.json (older corrections are kept; a backup is saved as data/corrections.backup.json), the recipes are re-parsed, and you can keep cleaning up in data/review.html.'],
  ['Do not edit the grey "ref" and "snapshot" columns: they let the importer tell what you changed.'],
];
