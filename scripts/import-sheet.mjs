// Reads the edited cleanup spreadsheet (.xlsx or .csv) back into data/corrections.json, re-parses, and reports.
// Usage: node scripts/import-sheet.mjs [file] [--dry-run] [--accept-suggested] [--no-parse]
// Only cells you changed (compared with the snapshot column) override anything; everything else keeps the
// current state, so older corrections and edits made in review.html since the export are not lost.
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import ExcelJS from 'exceljs';
import { compactRow, rowFromFields, parseIngredient } from './ingredients.mjs';
import { COLUMNS, normTitle, ingredientCell, parseIngredientCell, parseQtyCell, parseUnitCell, suggestSteps, qtyCell } from './sheet.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const file = resolve(args.find((a) => !a.startsWith('--')) || resolve(root, 'data/recipes-cleanup.xlsx'));
const CORR = resolve(root, 'data/corrections.json');
const warnings = [];
const warn = (m) => warnings.push(m);

// ---------- read the sheet ----------
async function readTable(path) {
  if (/\.csv$/i.test(path)) return parseCsv(readFileSync(path, 'utf8').replace(/^\ufeff/, ''));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const ws = wb.getWorksheet('Recipes') || wb.worksheets[0];
  const out = [];
  ws.eachRow((row) => out.push(COLUMNS.map((_, i) => {
    const c = row.getCell(i + 1);
    const t = c.text ?? '';
    return typeof t === 'object' ? String(c.value ?? '') : String(t);
  })));
  return out;
}
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const table = await readTable(file);
const keys = COLUMNS.map(([k]) => k);
const sheet = table.slice(1).map((cells) => Object.fromEntries(keys.map((k, i) => [k, String(cells[i] ?? '').trim()])))
  .filter((r) => r.recipe_id && (r.type === 'ingredient' || r.type === 'step'));
if (!sheet.length) throw new Error('No ingredient/step rows found in ' + file);

// ---------- current state ----------
const data = JSON.parse(readFileSync(resolve(root, 'site/data/recipes.json'), 'utf8'));
const recById = new Map(data.recipes.map((r) => [r.id, r]));
const corrections = JSON.parse(readFileSync(CORR, 'utf8'));
const before = JSON.stringify(corrections);
corrections.recipes ||= {};
const curRows = new Map(); // ref -> row
const curSteps = new Map(); // ref -> suggested step entry
const exportedSteps = new Map(); // recipe id -> entries
for (const r of data.recipes) {
  for (const i of r.ingredients) curRows.set(`${r.id}:${i.id}`, i);
  const es = suggestSteps(r);
  exportedSteps.set(r.id, es);
  for (const s of es) curSteps.set(s.ref, s);
}
const titleToId = new Map();
for (const r of data.recipes) if (!titleToId.has(normTitle(r.title))) titleToId.set(normTitle(r.title), r.id);

// ---------- which recipe does each row belong to now? ----------
const originOf = (r) => r.ref.split(':')[0];
const groups = new Map(); // key -> {id|null, title, rows[], origins:Set}
const order = [];
for (const r of sheet) {
  const orig = recById.get(r.recipe_id);
  const title = r.recipe_title || orig?.title || r.recipe_id;
  let key;
  if (orig && normTitle(title) === normTitle(orig.title)) key = 'id:' + orig.id;
  else if (titleToId.has(normTitle(title))) key = 'id:' + titleToId.get(normTitle(title));
  else key = 'new:' + normTitle(title);
  if (!groups.has(key)) {
    groups.set(key, { key, id: key.startsWith('id:') ? key.slice(3) : null, title, rows: [], origins: new Set() });
    order.push(key);
  }
  const g = groups.get(key);
  g.rows.push(r);
  g.origins.add(r.recipe_id);
}
// a new title on every remaining row of one recipe is a rename, not a split
const idsWithRows = new Set(order.filter((k) => groups.get(k).id).map((k) => groups.get(k).id));
for (const k of order) {
  const g = groups.get(k);
  if (g.id) continue;
  const [origin] = g.origins;
  if (g.origins.size === 1 && !idsWithRows.has(origin) && recById.has(origin)) {
    g.id = origin;
    g.renamed = true;
  }
}
const newIds = new Set([...recById.keys()]);
const slug = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recipe';
const report = [];
let prevNew = null;
for (const k of order) {
  const g = groups.get(k);
  if (g.id) continue;
  let id = slug(g.title), n = 2;
  while (newIds.has(id) || corrections.recipes[id]) id = `${slug(g.title)}-${n++}`;
  newIds.add(id);
  g.id = id;
  g.isNew = true;
  g.after = [...g.origins].find((o) => recById.has(o)) || null;
}

// ---------- build each recipe ----------
const nextId = (rows) => 'i' + (rows.reduce((n, r) => Math.max(n, +(/^i(\d+)$/.exec(r.id || '') || [0, 0])[1]), 0) + 1);
function buildIngredient(sr, targetId) {
  const cur = curRows.get(sr.ref);
  let snap;
  try { snap = JSON.parse(sr.snap); } catch { snap = null; }
  const cells = [sr.qty, sr.unit, sr.ingredient];
  const changed = snap ? cells.map((c, i) => c !== snap[i]) : [true, true, true];
  if (cur && !changed.some(Boolean)) return { row: { ...compactRow(cur), ...(cur.fixes?.length && !cur.edited ? { note: [cur.note, ...cur.fixes.map((f) => `auto: ${f.from} → ${f.to}`)].filter(Boolean).join('; ') } : {}) }, changed: false };
  const label = `${recById.get(sr.recipe_id)?.title || sr.recipe_id}: ${sr.ref}`;
  if (!cur && !sr.qty && !sr.unit && /^\d/.test(sr.ingredient)) {
    const p = parseIngredient(sr.ingredient, null, sr.ingredient);
    return { row: compactRow(rowFromFields({ ...p, original: sr.ingredient })), changed: true };
  }
  const base = cur ? compactRow(cur) : {};
  const f = { ...base };
  if (changed[0] || !cur) {
    const q = parseQtyCell(sr.qty);
    if (q.error) warn(`${label}: ${q.error}; kept the old value`);
    else Object.assign(f, { quantity: q.quantity, quantityMax: q.quantityMax, amountMode: q.amountMode });
  }
  if (changed[1] || !cur) {
    const u = parseUnitCell(sr.unit);
    if (u.error) {
      warn(`${label}: ${u.error}; unit left blank and noted`);
      f.note = [f.note, `unit written as "${sr.unit}"`].filter(Boolean).join('; ');
    }
    f.unit = u.unit;
  }
  if (changed[2] || !cur) Object.assign(f, parseIngredientCell(sr.ingredient));
  if (!f.name) warn(`${label}: ingredient name is empty`);
  f.original = cur?.original || [sr.orig_qty, sr.orig_unit, sr.orig_ingredient].filter(Boolean).join(' ') || '(added in the spreadsheet)';
  return { row: compactRow(rowFromFields(f)), changed: true };
}

const touched = [];
for (const k of order) {
  const g = groups.get(k);
  const id = g.id;
  const cur = recById.get(id);
  const ingRows = g.rows.filter((r) => r.type === 'ingredient');
  const stepRows = g.rows.filter((r) => r.type === 'step');
  const c = corrections.recipes[id] ? { ...corrections.recipes[id] } : {};
  let dirty = false;

  // --- ingredients ---
  const built = ingRows.map((sr) => ({ sr, ...buildIngredient(sr, id) }));
  const curRefs = (cur?.ingredients || []).map((i) => `${id}:${i.id}`);
  const sameRefs = !g.isNew && built.length === curRefs.length && built.every((b, n) => b.sr.ref === curRefs[n]);
  if (g.isNew || !sameRefs || built.some((b) => b.changed)) {
    const rows = [];
    for (const b of built) {
      const row = { ...b.row };
      if (!row.id || rows.some((x) => x.id === row.id)) row.id = nextId(rows);
      rows.push(row);
    }
    // alternatives may only point at rows that are still in this recipe
    for (const r of rows) {
      if (!r.alternativeTo) continue;
      r.alternativeTo = r.alternativeTo.filter((a) => rows.some((x) => x.id === a));
      if (!r.alternativeTo.length) { delete r.alternativeTo; delete r.altKind; }
    }
    if (built.length || cur?.ingredients.length) c.ingredients = rows;
    dirty = true;
  }

  // --- steps ---
  const E = exportedSteps.get(id) || [];
  const sameStepRefs = !g.isNew && stepRows.length === E.length && stepRows.every((s, n) => s.ref === E[n].ref);
  const unchangedAll = sameStepRefs && stepRows.every((s) => s.step === s.snap);
  if (!unchangedAll || flag('--accept-suggested')) {
    if (unchangedAll && !E.some((e) => e.merged)) {
      // nothing to adopt
    } else {
      c.steps = stepRows.map((s) => {
        const e = curSteps.get(s.ref);
        const sameRecipe = s.ref.startsWith(id + ':');
        return s.step === s.snap && e && sameRecipe ? e.markup : s.step;
      }).filter((t) => String(t).trim());
      dirty = true;
    }
  }

  // --- title / new / delete ---
  if (g.isNew) {
    Object.assign(c, { new: true, title: g.title, after: prevNew && groups.get(prevNew).after === g.after ? prevNew : g.after, yield: '', tags: [] });
    prevNew = g.key;
    dirty = true;
    report.push(`NEW recipe "${g.title}" (${id}) from ${[...g.origins].join(', ')}: ${ingRows.length} ingredients, ${stepRows.length} steps`);
  } else if (g.renamed) {
    c.title = g.title;
    dirty = true;
    report.push(`RENAMED ${id}: "${cur.title}" → "${g.title}"`);
  }
  if (dirty) {
    corrections.recipes[id] = c;
    touched.push(id);
  }
}
// recipes that lost every row to other recipes are removed (nothing is left in them)
for (const r of data.recipes) {
  const had = sheet.some((s) => s.recipe_id === r.id);
  if (had && !idsWithRows.has(r.id) && ![...groups.values()].some((g) => g.id === r.id)) {
    corrections.recipes[r.id] = { ...(corrections.recipes[r.id] || {}), delete: true };
    report.push(`DELETED ${r.id}: every row was moved into another recipe`);
    touched.push(r.id);
  }
}

// ---------- write ----------
const after = JSON.stringify(corrections);
if (after === before) {
  console.log('No changes: the spreadsheet matches the current data.' + (warnings.length ? '\n' + warnings.map((w) => '  warning: ' + w).join('\n') : ''));
  process.exit(0);
}
console.log(`${touched.length} recipe(s) changed: ${touched.join(', ')}`);
report.forEach((l) => console.log('  ' + l));
warnings.forEach((w) => console.log('  warning: ' + w));
if (flag('--dry-run')) {
  console.log('(dry run: nothing written)');
  process.exit(0);
}
copyFileSync(CORR, resolve(root, 'data/corrections.backup.json'));
writeFileSync(CORR, JSON.stringify(corrections, null, 1) + '\n');
console.log('Updated data/corrections.json (backup: data/corrections.backup.json)');
if (!flag('--no-parse')) {
  console.log(execFileSync(process.execPath, [resolve(root, 'scripts/parse-cookbook.mjs')], { encoding: 'utf8' }).trim().split('\n').pop());
  console.log('Open data/review.html to keep cleaning up (use "Discard browser edits" there to pick up the new data).');
}
