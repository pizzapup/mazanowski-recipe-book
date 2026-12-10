// Stage 1 import: reads the edited data/structure.xlsx, saves the line decisions to data/structure.json,
// re-parses the book from them and keeps earlier hand edits attached to the right recipes.
// Usage: node scripts/import-structure.mjs [file.xlsx] [--dry-run]   (--dry-run restores everything afterwards)
import { readFileSync, writeFileSync, existsSync, cpSync, rmSync, mkdtempSync } from 'fs';
import { resolve, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import ExcelJS from 'exceljs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const file = resolve(args.find((a) => !a.startsWith('--')) || resolve(root, 'data/structure.xlsx'));
const STRUCT = resolve(root, 'data/structure.json');
const CORR = resolve(root, 'data/corrections.json');
const LABELS = { title: 'title', t: 'title', section: 'section', category: 'section', ingredient: 'ingredient', ing: 'ingredient', step: 'step', note: 'note',
  ignore: 'ignore', junk: 'ignore', x: 'ignore', cont: 'cont', continuation: 'cont', continue: 'cont' };
const warnings = [];

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);
const ws = wb.getWorksheet('Structure') || wb.worksheets[0];
const head = [];
ws.getRow(1).eachCell((c, n) => (head[n] = String(c.text).toLowerCase().replace(/\s*\(.*$/, '').trim()));
const col = (name) => head.findIndex((h) => h && h.startsWith(name));
const C = { line: col('line'), label: col('label'), text: col('text'), orig: col('original'), snap: col('snapshot') };
if ([C.line, C.label, C.text, C.snap].some((v) => v < 1)) throw new Error('This does not look like the structure sheet (missing line/label/text/snapshot columns).');
const cell = (row, i) => (i > 0 ? String(row.getCell(i).text ?? '').trim() : '');

const old = existsSync(STRUCT) ? JSON.parse(readFileSync(STRUCT, 'utf8')) : { lines: {} };
const next = {};
let lastBase = '-1', insN = 0;
ws.eachRow((row, n) => {
  if (n === 1) return;
  let line = cell(row, C.line);
  const rawLabel = cell(row, C.label).toLowerCase();
  const text = String(row.getCell(C.text).text ?? '').replace(/\s+/g, ' ').trim();
  const label = LABELS[rawLabel];
  if (!rawLabel && !text) return;
  if (!label) { warnings.push(`row ${n}: unknown label "${rawLabel}" (use ${Object.keys(LABELS).slice(0, 7).join('/')}); kept the old label`); }
  if (!line) {
    // a row inserted by the owner: attaches after the previous real line
    insN += 1;
    line = `${lastBase}.${insN}`;
    if (!text) return;
    next[line] = { label: label || 'ignore', text };
    return;
  }
  const base = line.split('.')[0];
  if (base !== lastBase) { lastBase = base; insN = 0; }
  if (line.includes('.')) { insN = Math.max(insN, +line.split('.')[1]); next[line] = { label: label || old.lines[line]?.label || 'ignore', text }; return; }
  const snap = cell(row, C.snap), orig = String(row.getCell(C.orig).text ?? '').trim();
  const prev = old.lines[line] || {};
  const o = {};
  const lab = label || snap;
  if (lab !== snap) o.label = lab; else if (prev.label) o.label = prev.label;
  if (text !== orig) o.text = text; // edited title/section/line text
  if (o.label || o.text != null) next[line] = o;
});
// decisions for lines whose rows were deleted from the sheet are kept
const inSheet = new Set();
ws.eachRow((row, n) => { if (n > 1) inSheet.add(cell(row, C.line)); });
for (const [k, v] of Object.entries(old.lines)) if (!(k in next) && !inSheet.has(k)) next[k] = v;
for (const [k, v] of Object.entries(next)) if (v.label === undefined && v.text === undefined) delete next[k];
const newStruct = { lines: next };
const same = JSON.stringify(newStruct.lines) === JSON.stringify(old.lines);

// ---- apply: back up, write structure, parse, re-attach corrections, parse again ----
const parse = () => execFileSync(process.execPath, [resolve(root, 'scripts/parse-cookbook.mjs')], { encoding: 'utf8' }).trim().split('\n').pop();
const recipesOf = () => JSON.parse(readFileSync(resolve(root, 'site/data/recipes.json'), 'utf8')).recipes;
const bodyOf = (r) => r.rawText.split('\n').slice(1).join('\n');
if (same && !warnings.length) { console.log('No changes: the sheet matches the current structure.'); process.exit(0); }

const tmp = mkdtempSync(resolve(tmpdir(), 'struct-'));
cpSync(resolve(root, 'data'), resolve(tmp, 'data'), { recursive: true });
cpSync(resolve(root, 'site/data'), resolve(tmp, 'site-data'), { recursive: true });
const beforeRecs = recipesOf();
const corrections = JSON.parse(readFileSync(CORR, 'utf8'));
corrections.recipes ||= {};
writeFileSync(STRUCT, JSON.stringify(newStruct, null, 1) + '\n');
parse();
const afterRecs = recipesOf();

const report = [];
const afterById = new Map(afterRecs.map((r) => [r.id, r]));
const beforeById = new Map(beforeRecs.map((r) => [r.id, r]));
const afterByBody = new Map(afterRecs.map((r) => [bodyOf(r), r]));
const moved = [];
for (const [id, c] of Object.entries(corrections.recipes)) {
  const b = beforeById.get(id);
  if (!b || c.new) continue; // recipes made in the review page keep their own rows
  const a = afterById.get(id);
  if (a && a.rawText === b.rawText) continue; // unchanged recipe: edits stay
  const twin = afterByBody.get(bodyOf(b));
  if (twin && twin.id !== id && !corrections.recipes[twin.id]) {
    // same lines, new title/id: carry the edits over
    corrections.recipes[twin.id] = c;
    delete corrections.recipes[id];
    moved.push(`${id} → ${twin.id}`);
    continue;
  }
  if (a && (c.ingredients || c.steps)) {
    corrections.archived ||= {};
    corrections.archived[id] = { ...(corrections.archived[id] || {}), ingredients: c.ingredients, steps: c.steps };
    delete c.ingredients; delete c.steps;
    report.push(`lines changed in "${b.title}": your earlier ingredient/step edits were saved under archived.${id} in corrections.json (redo them in pass 2, which starts from the new structure)`);
  } else if (!a) report.push(`"${b.title}" (${id}) no longer exists; its corrections were left in corrections.json`);
}
writeFileSync(CORR, JSON.stringify(corrections, null, 1) + '\n');
const summary = parse();

// readable change report
const rep = [];
for (const r of afterRecs) {
  const b = beforeById.get(r.id);
  if (!b) rep.push(`NEW      ${r.title} (${r.ingredients.length} ingredients, ${r.steps.length} steps)`);
  else if (b.rawText !== r.rawText || b.ingredients.length !== r.ingredients.length || b.steps.length !== r.steps.length) rep.push(`CHANGED  ${r.title}: ${b.ingredients.length}→${r.ingredients.length} ingredients, ${b.steps.length}→${r.steps.length} steps`);
}
for (const b of beforeRecs) if (!afterById.has(b.id)) rep.push(`GONE     ${b.title} (${b.id})`);
const md = `# Structure import report\n\n${beforeRecs.length} → ${afterRecs.length} recipes.\n\n` + (rep.length ? rep.map((l) => '- ' + l).join('\n') : 'No recipe changed.') +
  (moved.length ? `\n\n## Edits carried to a retitled recipe\n\n${moved.map((m) => '- ' + m).join('\n')}` : '') +
  (report.length ? `\n\n## Earlier edits set aside\n\n${report.map((m) => '- ' + m).join('\n')}` : '') +
  (warnings.length ? `\n\n## Warnings\n\n${warnings.map((m) => '- ' + m).join('\n')}` : '') + '\n';
writeFileSync(resolve(tmp, 'report.md'), md);
console.log(md);
if (dry) {
  rmSync(resolve(root, 'data'), { recursive: true });
  cpSync(resolve(tmp, 'data'), resolve(root, 'data'), { recursive: true });
  rmSync(resolve(root, 'site/data'), { recursive: true });
  cpSync(resolve(tmp, 'site-data'), resolve(root, 'site/data'), { recursive: true });
  writeFileSync(resolve(root, 'data/structure-report.md'), md);
  console.log('(dry run: everything restored; the report is in data/structure-report.md)');
} else {
  writeFileSync(resolve(root, 'data/structure-report.md'), md);
  console.log(summary + '\nNext: npm run export-recipes-doc to get the pass 2 document built from this structure.');
}
rmSync(tmp, { recursive: true });
