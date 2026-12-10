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
import { COLUMNS, headerKey, normTitle, parseQtyCell, parseUnitCell, suggestSteps, buildRows } from './sheet.mjs';
import { readDoc } from './docx-recipes.mjs';
import { parseNotes, parseNameCell } from './notes.mjs';
import { rowText } from './ingredients.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const file = resolve(args.find((a) => !a.startsWith('--')) || resolve(root, 'data/recipes-cleanup.xlsx'));
const CORR = resolve(root, 'data/corrections.json');
const warnings = [];
const fold = (x) => String(x ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
const warn = (m) => warnings.push(m);

// ---------- read the sheet ----------
async function readTable(path) {
  if (/\.csv$/i.test(path)) return parseCsv(readFileSync(path, 'utf8').replace(/^\ufeff/, ''));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const ws = wb.getWorksheet('Recipes') || wb.worksheets[0];
  const out = [];
  const width = Math.max(ws.columnCount, COLUMNS.length);
  ws.eachRow((row) => out.push(Array.from({ length: width }, (_, i) => {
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

const data = JSON.parse(readFileSync(resolve(root, 'site/data/recipes.json'), 'utf8'));
let docMeta = new Map();
const isDoc = /\.docx$/i.test(file);
let table, docRows;
if (isDoc) {
  const d = await readDoc(file, buildRows(data.recipes));
  d.warnings.forEach(warn);
  docMeta = d.meta;
  docRows = d.rows;
} else table = await readTable(file);
// Columns are found by header name, so the owner's edited copy (extra id and notes columns, any column order) works too.
let colKeys = isDoc ? [] : table[0].map(headerKey);
if (!colKeys.includes('recipe_id') && !isDoc) colKeys = COLUMNS.map(([k]) => k).filter((k) => k !== 'id' && k !== 'notes');
const hasNotes = isDoc || colKeys.includes('notes');
const allRows = isDoc ? docRows.map((r) => { const o = { ...r }; for (const [k] of COLUMNS) o[k] ??= ''; return o; }) : table.slice(1).map((cells, pos) => {
  const o = { pos };
  colKeys.forEach((k, i) => { if (k) o[k] = String(cells[i] ?? '').trim(); });
  for (const [k] of COLUMNS) o[k] ??= '';
  return o;
});
const orphans = allRows.filter((r) => !r.recipe_id && [r.qty, r.unit, r.ingredient, r.step, r.notes].some(Boolean));
const sheet = allRows.filter((r) => r.recipe_id && (r.type === 'ingredient' || r.type === 'step'));
if (!sheet.length) throw new Error('No ingredient/step rows found in ' + file);
// within a recipe, lines keep the book order even if the sheet was sorted by ingredient (ties keep sheet order)
const ord = (r) => (Number.isFinite(parseFloat(r.order)) ? parseFloat(r.order) : 1e9);

// ---------- current state ----------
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

const recPos = new Map(data.recipes.map((r, n) => [r.id, n]));
sheet.sort((a, b) => (recPos.get(a.recipe_id) ?? 1e9) - (recPos.get(b.recipe_id) ?? 1e9) || ord(a) - ord(b) || a.pos - b.pos);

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
const changeLog = [];
const learnedAliases = []; // [oldName, newName] pairs from rows whose name really changed
// -> { row, changed, extras:[{kind:'split'|'sub', ...}], subFor:[names], orFor:[names] }
function buildIngredient(sr) {
  const cur = curRows.get(sr.ref);
  let snap = null;
  try { snap = JSON.parse(sr.snap); } catch { /* new row */ }
  const newLayout = Array.isArray(snap) && snap.length >= 4; // notes column authoritative
  const cells = [sr.qty, sr.unit, sr.ingredient, sr.notes];
  const changed = snap ? cells.map((c, i) => c !== (snap[i] ?? '')) : [true, true, true, true];
  const keepAsIs = (row) => ({ row, changed: false, extras: [], subFor: [], orFor: [] });
  if (cur && !changed.some(Boolean)) return keepAsIs({ ...compactRow(cur), ...(cur.fixes?.length && !cur.edited ? { note: [cur.note, ...cur.fixes.map((f) => `auto: ${f.from} → ${f.to}`)].filter(Boolean).join('; ') } : {}) });
  const label = `${recById.get(sr.recipe_id)?.title || sr.recipe_id}: ${sr.ref}`;
  if (!cur && !sr.qty && !sr.unit && /^\d/.test(sr.ingredient)) {
    const p = parseIngredient(sr.ingredient, null, sr.ingredient);
    return { row: compactRow(rowFromFields({ ...p, original: sr.ingredient })), changed: true, extras: [], subFor: [], orFor: [] };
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
  const nameCell = parseNameCell(sr.ingredient, !hasNotes);
  const noteText = [...nameCell.notes, sr.notes].filter(Boolean).join('; ');
  const pn = parseNotes(noteText);
  pn.warnings.forEach((w) => warn(`${label}: ${w}`));
  if (changed[2] || !cur) {
    const oldName = f.name;
    f.name = nameCell.name;
    if (cur && oldName && nameCell.name && oldName !== nameCell.name) learnedAliases.push([oldName, { name: nameCell.name, variant: pn.fields.variant || '' }]);
  }
  if (!f.name) warn(`${label}: ingredient name is empty`);
  if (changed[2] || changed[3] || !cur) {
    // with the new layout the notes cell fully describes the row; with an old sheet it only adds to what is there
    const reset = newLayout || !cur ? { variant: '', prep: '', brand: '', size: '', note: '' } : {};
    if (reset.note !== undefined && f.note && /^unit written as/.test(f.note)) reset.note = f.note;
    Object.assign(f, reset);
    for (const k of ['variant', 'prep', 'brand', 'size', 'note']) if (pn.fields[k]) f[k] = k === 'note' && f[k] && f[k] !== pn.fields[k] ? `${f[k]}; ${pn.fields[k]}` : pn.fields[k];
    if (pn.fields.rangeText) {
      const lo = parseQtyCell(pn.fields.rangeText[0]), hi = parseQtyCell(pn.fields.rangeText[1]);
      if (lo.error || hi.error) warn(`${label}: can't read the range`);
      else Object.assign(f, { quantity: lo.quantity, quantityMax: hi.quantity, amountMode: null });
    }
    if (pn.fields.amountMode && f.quantity == null) f.amountMode = pn.fields.amountMode;
    if (pn.fields.unitHint && !f.unit) {
      const u = parseUnitCell(pn.fields.unitHint);
      if (u.unit) f.unit = u.unit;
    }
    if (newLayout && !pn.subFor.length && !pn.orFor.length) { delete f.alternativeTo; delete f.altKind; }
  }
  if (!cur) f.original = [sr.orig_qty, sr.orig_unit, sr.orig_ingredient].filter(Boolean).join(' ') || '(added in the spreadsheet)';
  else f.original = cur.original;
  const extras = [
    ...pn.splits.map((name) => ({ kind: 'split', name, prep: pn.fields.splitPrep?.[name] })),
    ...pn.subs.map((x) => ({ kind: 'sub', name: x.name, altKind: x.kind })),
  ];
  const row = compactRow(rowFromFields(f));
  // a rebuilt row identical to the stored one is not an edit (e.g. only the capitalisation changed)
  const same = cur && !extras.length && !pn.subFor.length && !pn.orFor.length && JSON.stringify(row) === JSON.stringify({ ...compactRow(cur) }) ;
  if (!same && cur) changeLog.push({ title: recById.get(sr.recipe_id)?.title, original: cur.original, before: rowText(rowFromFields(compactRow(cur))), after: rowText(rowFromFields(row)), notes: sr.notes });
  return { row, changed: !same, extras, subFor: pn.subFor, orFor: pn.orFor };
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
  const built = ingRows.map((sr) => ({ sr, ...buildIngredient(sr) }));
  const curRefs = (cur?.ingredients || []).map((i) => `${id}:${i.id}`);
  const sameRefs = !g.isNew && built.length === curRefs.length && built.every((b, n) => b.sr.ref === curRefs[n]);
  if (g.isNew || !sameRefs || built.some((b) => b.changed)) {
    const rows = [];
    const pending = []; // [row, builtEntry]
    for (const b of built) {
      const row = { ...b.row };
      if (!row.id || rows.some((x) => x.id === row.id)) row.id = nextId(rows);
      rows.push(row);
      pending.push([row, b]);
      for (const x of b.extras) {
        const extra = x.kind === 'split'
          ? compactRow(rowFromFields({ ...row, id: null, name: x.name.toLowerCase(), variant: '', prep: x.prep || row.prep || '', alternativeTo: [], altKind: null, original: row.original }))
          : compactRow(rowFromFields({ name: x.name.toLowerCase(), original: row.original, altKind: x.altKind, alternativeTo: [row.id] }));
        extra.id = nextId(rows);
        rows.push(extra);
        report.push(`${id}: ${x.kind === 'split' ? 'split off' : 'added ' + (x.altKind === 'or' ? 'alternative' : 'substitute')} "${x.name}" from "${row.name}"`);
      }
    }
    // sub-for / or-for name the rows this one replaces
    for (const [row, b] of pending) {
      for (const [names, kind] of [[b.subFor, 'substitute'], [b.orFor, 'or']]) {
        if (!names.length) continue;
        const ids = names.flatMap((nm) => rows.filter((x) => x.id !== row.id && !x.alternativeTo?.length && (x.name === nm.toLowerCase() || (x.name || '').includes(nm.toLowerCase()))).map((x) => x.id));
        if (ids.length) { row.alternativeTo = [...new Set([...(row.alternativeTo || []), ...ids])]; row.altKind = kind; }
        else warn(`${id}: ${row.name}: no ingredient row matches "${names.join(', ')}" for ${kind === 'or' ? 'or-for' : 'sub-for'}`);
      }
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

  // --- recipe details from the Word document (category, yield, source, tags, notes) ---
  const dm = !g.isNew && !g.renamed ? docMeta.get(id) : null;
  if (dm && cur) {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const upd = (key, val, curVal) => { if (val !== undefined && fold(val) !== fold(curVal ?? '')) { c[key] = val; dirty = true; report.push(`${id}: ${key} → ${val}`); } };
    upd('category', dm.category, cur.category);
    upd('yield', dm.yield, cur.yield);
    upd('source', dm.source, cur.source);
    if (dm.tags !== undefined) {
      const t = dm.tags.split(/\s*,\s*/).filter(Boolean).map((x) => x.toLowerCase());
      if (!same(t, cur.tags || [])) { c.tags = t; dirty = true; report.push(`${id}: tags → ${t.join(', ')}`); }
    }
    if (!same(dm.note.map(fold), (cur.notes || []).map(fold))) { c.notes = dm.note; dirty = true; report.push(`${id}: notes edited`); }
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

// ---------- learned name aliases (consistent renames in this sheet become suggestions for untouched rows) ----------
const ALIASES = resolve(root, 'data/learned-aliases.json');
const aliasFile = existsSync(ALIASES) ? JSON.parse(readFileSync(ALIASES, 'utf8')) : { aliases: {} };
const beforeAliases = JSON.stringify(aliasFile);
{
  const by = new Map();
  for (const [from, to] of learnedAliases) {
    const m = by.get(from) || new Map();
    const k = JSON.stringify(to);
    m.set(k, (m.get(k) || 0) + 1);
    by.set(from, m);
  }
  for (const [from, m] of by) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const [to, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    if (n / total >= 0.8) { const v = JSON.parse(to); if (!v.variant) delete v.variant; aliasFile.aliases[from] = v; }
  }
}
const aliasChanged = JSON.stringify(aliasFile) !== beforeAliases;
if (orphans.length) warn(`${orphans.length} row(s) have no recipe_id and were skipped: ` + orphans.slice(0, 6).map((r) => `[${[r.qty, r.unit, r.ingredient || r.step].filter(Boolean).join(' ')}]`).join(' ') + (orphans.length > 6 ? ' …' : '') + ' (fill in recipe_id/recipe_title/type and re-import to keep them)');

// ---------- write ----------
const after = JSON.stringify(corrections);
if (after === before && !aliasChanged) {
  console.log('No changes: the spreadsheet matches the current data.' + (warnings.length ? '\n' + warnings.map((w) => '  warning: ' + w).join('\n') : ''));
  process.exit(0);
}
console.log(`${touched.length} recipe(s) changed: ${touched.join(', ').slice(0, 300)}`);
if (aliasChanged) console.log(`  learned ${Object.keys(aliasFile.aliases).length} name aliases (applied by the parser to rows you did not edit)`);
report.forEach((l) => console.log('  ' + l));
warnings.forEach((w) => console.log('  warning: ' + w));
if (flag('--report') || flag('--dry-run')) {
  const esc = (t) => String(t ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
  writeFileSync(resolve(root, 'data/import-changes.md'), `# Ingredient rows this import would change (${changeLog.length})\n\n| Recipe | Original OCR line | Before | After | Notes you wrote |\n|---|---|---|---|---|\n` + changeLog.map((c) => `| ${esc(c.title)} | ${esc(c.original)} | ${esc(c.before)} | ${esc(c.after)} | ${esc(c.notes)} |`).join('\n') + '\n');
  console.log(`  ${changeLog.length} ingredient rows differ from the current data: see data/import-changes.md`);
}
if (flag('--dry-run')) {
  console.log('(dry run: nothing written)');
  process.exit(0);
}
copyFileSync(CORR, resolve(root, 'data/corrections.backup.json'));
writeFileSync(CORR, JSON.stringify(corrections, null, 1) + '\n');
if (aliasChanged) writeFileSync(ALIASES, JSON.stringify(aliasFile, null, 1) + '\n');
console.log('Updated data/corrections.json (backup: data/corrections.backup.json)');
if (!flag('--no-parse')) {
  console.log(execFileSync(process.execPath, [resolve(root, 'scripts/parse-cookbook.mjs')], { encoding: 'utf8' }).trim().split('\n').pop());
  console.log('Open data/review.html to keep cleaning up (use "Discard browser edits" there to pick up the new data).');
}
