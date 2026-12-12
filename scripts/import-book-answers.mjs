// Imports answers from a filled-in Book check (.docx, .xlsx or .csv).
//   node scripts/import-book-answers.mjs <file>            dry run: shows what would be imported
//   node scripts/import-book-answers.mjs <file> --apply    saves data/book-answers.json and updates data/corrections.json
// Then run `npm run parse`. Original text is never overwritten; answers become corrections.lineAnswers / packageSizes.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [file, ...flags] = process.argv.slice(2);
if (!file) { console.error('Usage: node scripts/import-book-answers.mjs <filled-in .docx|.xlsx|.csv> [--apply]'); process.exit(1); }
const apply = flags.includes('--apply');
const bc = JSON.parse(readFileSync(resolve(root, 'data/book-check.json'), 'utf8'));
const byId = new Map(bc.questions.map((q) => [q.id, q]));
const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const ID = /BK-[0-9A-F]{6}/;

const raw = []; // {id, answer, ticked}
const ext = extname(file).toLowerCase();
const clean = (t) => String(t || '').replace(/[☐☑☒]\s*(Right as is|Changed)/g, (m) => m).trim();
function fromAnswerText(id, text) {
  const ticked = /☒\s*Changed|☑\s*Changed/.test(text) ? 'changed' : /[☒☑]\s*Right as is/.test(text) ? 'ok' : '';
  const ans = text.replace(/[☐☑☒]\s*(Right as is|Changed)/g, '').replace(/^\s*Answer:\s*/i, '').replace(/\s+/g, ' ').trim();
  raw.push({ id, answer: ans || (ticked === 'ok' ? 'OK' : ''), ticked });
}
if (ext === '.docx') {
  const xml = await (await JSZip.loadAsync(readFileSync(file))).file('word/document.xml').async('string');
  for (const tr of xml.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []) {
    const cells = (tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []).map((c) => (c.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map((p) => (p.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')).join('\n'));
    const id = (cells[0] || '').match(ID)?.[0];
    if (id && cells[2] !== undefined) fromAnswerText(id, cells[2].replace(/\n/g, ' '));
  }
} else if (ext === '.xlsx') {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(file);
  const ws = wb.getWorksheet('Book check') || wb.worksheets[0];
  const head = ws.getRow(1).values.map((v) => String(v || ''));
  const ci = head.indexOf('ID'), ca = head.indexOf('Your answer');
  ws.eachRow((row, n) => { if (n > 1) { const id = String(row.getCell(ci).text || '').match(ID)?.[0]; if (id) raw.push({ id, answer: String(row.getCell(ca).text || '').trim(), ticked: '' }); } });
} else {
  const text = readFileSync(file, 'utf8'); const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += c; }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const ci = rows[0].indexOf('ID'), ca = rows[0].indexOf('Your answer');
  for (const r of rows.slice(1)) { const id = (r[ci] || '').match(ID)?.[0]; if (id) raw.push({ id, answer: (r[ca] || '').trim(), ticked: '' }); }
}

const SAME = /^(ok|okay|yes|y|right|right as is|correct|good|fine|✓|✔)\.?$/i;
const answers = {}, plan = { confirmed: [], line: [], package: [], note: [], unknown: [], blank: 0 };
for (const r of raw) {
  const q = byId.get(r.id);
  if (!q) { plan.unknown.push(r.id); continue; }
  if (!r.answer) { plan.blank++; continue; }
  const confirm = SAME.test(r.answer);
  answers[r.id] = { answer: r.answer, recipeId: q.recipeId, kind: q.kind, original: q.original, answeredAt: new Date().toISOString().slice(0, 10) };
  if (confirm) { plan.confirmed.push(r.id); continue; }
  if (q.kind === 'package') {
    const m = r.answer.match(/(\d+(?:\.\d+)?)\s*(oz|ounces?|lb|pounds?|g|grams?|ml|fl\.? ?oz)\b/i);
    if (m) { plan.package.push({ id: r.id, key: q.recipeId + '#' + q.original.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), size: `${m[1]} ${/^oz|^ounce/i.test(m[2]) ? 'oz' : m[2].toLowerCase()}`, q }); continue; }
  }
  if (['quantity', 'fix', 'unit', 'line', 'missing-amount'].includes(q.kind) || (q.kind === 'comment' && q.original && /\d/.test(r.answer) && r.answer.length < 120)) {
    plan.line.push({ id: r.id, key: q.recipeId + '#' + norm(q.original), text: q.kind === 'missing-amount' && !/\d/.test(r.answer) ? null : r.answer, q });
    if (plan.line.at(-1).text === null) { plan.line.pop(); plan.note.push(r.id); }
    continue;
  }
  plan.note.push(r.id);
}
console.log(`${apply ? 'APPLYING' : 'DRY RUN'}: ${raw.length} questions found in ${file}`);
console.log(`  blank (skipped): ${plan.blank}\n  confirmed as right: ${plan.confirmed.length}\n  line replacements (original text kept): ${plan.line.length}\n  package sizes: ${plan.package.length}\n  saved as notes only (need a person): ${plan.note.length}\n  unknown ids: ${plan.unknown.length}`);
for (const l of plan.line) console.log(`    ${l.id} ${l.q.recipe}: “${l.q.original}” -> “${l.text}”`);
for (const p of plan.package) console.log(`    ${p.id} ${p.q.recipe}: “${p.q.original}” -> ${p.size}`);
for (const id of plan.note) console.log(`    ${id} ${byId.get(id).recipe}: note “${answers[id].answer}”`);
if (!apply) { console.log('\nNothing saved. Re-run with --apply to save.'); process.exit(0); }
const af = resolve(root, 'data/book-answers.json');
const prev = existsSync(af) ? JSON.parse(readFileSync(af, 'utf8')).answers || {} : {};
writeFileSync(af, JSON.stringify({ answers: { ...prev, ...answers } }, null, 1) + '\n');
const cf = resolve(root, 'data/corrections.json');
const c = JSON.parse(readFileSync(cf, 'utf8'));
c.lineAnswers = c.lineAnswers || {}; c.packageSizes = c.packageSizes || {};
for (const l of plan.line) c.lineAnswers[l.key.replace(/^[^#]*#/, (m) => m)] = l.text;
for (const p of plan.package) c.packageSizes[p.key] = { size: p.size, note: 'looked up in the book (Book check ' + p.id + ')' };
writeFileSync(cf, JSON.stringify(c, null, 2) + '\n');
console.log('Saved. Now run: npm run parse && npm run package-sizes && npm run book-check');
