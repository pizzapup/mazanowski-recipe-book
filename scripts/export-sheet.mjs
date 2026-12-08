// Writes data/recipes-cleanup.xlsx (+ .csv): ORIGINAL vs SUGGESTED ingredients and steps, one row per line.
// Usage: node scripts/export-sheet.mjs   (run the parser first so site/data/recipes.json is current)
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import { UNITS } from './ingredients.mjs';
import { COLUMNS, HIDDEN, INSTRUCTIONS, buildRows } from './sheet.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(resolve(root, 'site/data/recipes.json'), 'utf8'));
const rows = buildRows(data.recipes);

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Recipes', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] });
ws.columns = COLUMNS.map(([key, header, width]) => ({ key, header, width, hidden: HIDDEN.includes(key) }));
const head = ws.getRow(1);
head.font = { bold: true };
head.eachCell((c, n) => {
  const sugg = /SUGGESTED/.test(COLUMNS[n - 1][1]);
  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sugg ? 'FFCDE8C8' : 'FFE6E0D0' } };
});
const YELLOW = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2A8' } };
const TITLE = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1EBDD' } };
let last = null;
for (const r of rows) {
  const row = ws.addRow(Object.fromEntries(COLUMNS.map(([k]) => [k, r[k] ?? ''])));
  for (const k of ['qty', 'unit', 'ingredient', 'step']) if (r.hl?.[k]) row.getCell(k).fill = YELLOW;
  if (/low confidence|OCR fix/.test(r.flag)) row.getCell('flag').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFD9B3' } };
  row.getCell('ref').font = row.getCell('snap').font = { color: { argb: 'FF999999' } };
  if (r.recipe_id !== last) {
    row.eachCell((c) => (c.border = { top: { style: 'medium', color: { argb: 'FF8A2F1B' } } }));
    row.getCell('recipe_title').font = { bold: true };
    last = r.recipe_id;
  }
  row.getCell('recipe_id').fill = row.getCell('recipe_title').fill = TITLE;
  row.getCell('unit').dataValidation = { type: 'list', allowBlank: true, formulae: [`"${UNITS.join(',')}"`], showErrorMessage: false };
  for (const k of ['orig_step', 'step', 'orig_ingredient', 'ingredient', 'flag']) row.getCell(k).alignment = { wrapText: true, vertical: 'top' };
  for (const k of ['qty', 'orig_qty', 'unit', 'orig_unit']) row.getCell(k).numFmt = '@';
}
ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: COLUMNS.length } };

const ins = wb.addWorksheet('Instructions', { properties: { tabColor: { argb: 'FF8A2F1B' } } });
ins.getColumn(1).width = 120;
INSTRUCTIONS.forEach((l, i) => {
  const row = ins.addRow(l);
  row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
  if (i === 0 || ['What this is', 'What to edit', 'Splitting a recipe', 'Importing back'].includes(l[0])) row.font = { bold: true, size: i === 0 ? 14 : 12 };
});
wb.views = [{ activeTab: 0 }];

const xlsx = resolve(root, 'data/recipes-cleanup.xlsx');
await wb.xlsx.writeFile(xlsx);

const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
writeFileSync(
  resolve(root, 'data/recipes-cleanup.csv'),
  '\ufeff' + [COLUMNS.map(([, h]) => csv(h)).join(','), ...rows.map((r) => COLUMNS.map(([k]) => csv(r[k])).join(','))].join('\r\n') + '\r\n'
);
console.log(`Wrote ${xlsx} and data/recipes-cleanup.csv (${rows.length} rows, ${data.recipes.length} recipes)`);
