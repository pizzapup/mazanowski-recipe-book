// Stage 1 of the cleanup: writes data/structure.xlsx (+ .csv), the WHOLE original text, one line per row,
// with the parser's proposed label for each line and the recipe it was assigned to.
// Usage: node scripts/export-structure.mjs   (run the parser first)
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';

export const LABELS = ['title', 'section', 'ingredient', 'step', 'note', 'ignore', 'cont'];
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lines = JSON.parse(readFileSync(resolve(root, 'data/structure-lines.json'), 'utf8'));
const recs = new Map(JSON.parse(readFileSync(resolve(root, 'site/data/recipes.json'), 'utf8')).recipes.map((r) => [r.id, r]));

const COLS = [
  ['line', 'line', 7], ['label', 'LABEL (edit)', 12], ['text', 'text (titles/sections: edit the name)', 70],
  ['recipe', 'belongs to recipe', 30], ['category', 'category', 22], ['flag', 'check this', 38], ['orig', 'original text (do not edit)', 10], ['snap', 'snapshot (do not edit)', 10],
];
const rows = lines.map((l) => {
  const r = recs.get(l.recipe);
  return { line: l.line, label: l.label, text: l.text, recipe: r?.title || (l.label === 'section' ? '' : '(none)'), category: l.label === 'section' ? l.text : r?.category || '', flag: l.flag, orig: l.orig, snap: l.label };
});

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Structure', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] });
ws.columns = COLS.map(([key, header, width]) => ({ key, header, width, hidden: key === 'orig' || key === 'snap' }));
ws.getRow(1).font = { bold: true };
ws.autoFilter = { from: 'A1', to: 'F1' };
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
rows.forEach((r, n) => {
  const row = ws.addRow({ ...r, line: /^\d+$/.test(r.line) ? +r.line : r.line });
  row.getCell('text').alignment = { wrapText: true, vertical: 'top' };
  row.getCell('line').numFmt = '@';
  const lab = row.getCell('label');
  lab.dataValidation = { type: 'list', allowBlank: false, formulae: [`"${LABELS.join(',')}"`] };
  if (r.label === 'title') { row.font = { bold: true }; row.eachCell((c) => (c.fill = fill('FFCDE8C8'))); }
  else if (r.label === 'section') { row.font = { bold: true }; row.eachCell((c) => (c.fill = fill('FFBFD7F2'))); }
  else if (r.label === 'ignore') row.font = { color: { argb: 'FF999999' } };
  if (r.flag) ['flag', 'label', 'text'].forEach((k) => (row.getCell(k).fill = fill('FFFFD966')));
});
const help = wb.addWorksheet('Instructions');
help.getColumn(1).width = 120;
[
  ['Pass 1: where does each recipe start and end?'],
  [''],
  ['This sheet is ALL of the original text in book order, one line per row. Column B is the label the program proposes for each line. You only fix structure here; ingredient amounts, units and step wording come in pass 2.'],
  ['Green rows = recipe titles. Blue rows = category headings. Yellow cells = the program is unsure (see "check this"). Column D shows which recipe each line currently belongs to.'],
  [''],
  ['Labels (pick from the drop-down in column B):'],
  ['  title        this line starts a NEW recipe; everything below it belongs to it until the next title/section. Edit column C if the title is garbled.'],
  ['  section      a category heading (Soups, Desserts…). Edit column C for the name.'],
  ['  ingredient   an ingredient line.      step   an instruction line.      note   a note/comment/source for the recipe.'],
  ['  ignore       junk: page numbers, headers, stray characters. Dropped from the recipe (the line stays in the original text).'],
  ['  cont         continues the line ABOVE it (a line broken in the middle). It is glued onto the previous line.'],
  [''],
  ['Common fixes'],
  ['  Two recipes merged: find the second title (look for yellow "might be a new recipe title") and set its label to title.'],
  ['  One recipe split in two / a wrong title: set the wrongly-marked title row to ingredient/step (or cont) and it joins the recipe above.'],
  ['  A line in the wrong recipe: the recipe is decided by position, so change labels so the boundary falls in the right place. To add a missing line, insert a row and leave column A empty.'],
  ['  Misread line (ingredient labelled step or the reverse): just change the label. The program will then parse it as you say.'],
  [''],
  ['Leave columns G and H alone. Save as .xlsx and run:   npm run import-structure -- --dry-run   (preview), then   npm run import-structure   (apply).'],
  ['Hand edits you already made to a recipe are kept; if a recipe\'s lines change, its earlier ingredient/step edits are saved aside in corrections.json under "archived" and listed in the report.'],
].forEach((r) => help.addRow(r));
help.getColumn(1).alignment = { wrapText: true, vertical: 'top' };
help.getRow(1).font = { bold: true, size: 14 };
const out = resolve(root, 'data/structure.xlsx');
await wb.xlsx.writeFile(out);
const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
writeFileSync(resolve(root, 'data/structure.csv'), COLS.map((c) => q(c[1])).join(',') + '\n' + rows.map((r) => COLS.map(([k]) => q(r[k])).join(',')).join('\n') + '\n');
console.log(`Wrote data/structure.xlsx and .csv (${rows.length} lines, ${rows.filter((r) => r.label === 'title').length} recipes, ${rows.filter((r) => r.flag).length} flagged)`);
