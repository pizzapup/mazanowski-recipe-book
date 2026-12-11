// Writes data/package-sizes.xlsx (Lines / By ingredient / Need lookup) and data/package-sizes-lookup.md from site/data/recipes.json.
// Run after `npm run parse`. Sizes are in each row's `pkg`; original text is never changed.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(resolve(root, 'site/data/recipes.json'), 'utf8'));
const lines = [];
for (const r of data.recipes)
  for (const i of r.ingredients)
    if (i.pkg) lines.push({ recipe: r.title, recipeId: r.id, original: i.original, ...i.pkg, comments: (i.comments || []).length });
const needs = lines.filter((l) => l.basis === 'LOOKUP' || l.flags.length);

const wb = new ExcelJS.Workbook();
const sheet = (name, cols, rows) => {
  const ws = wb.addWorksheet(name);
  ws.columns = cols.map(([header, key, width]) => ({ header, key, width }));
  rows.forEach((r) => ws.addRow(r));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return ws;
};
const flat = (l) => ({ ...l, flags: l.flags.join(', '), count: l.count ?? '' });
const cols = [['Recipe', 'recipe', 30], ['Original line', 'original', 46], ['Container', 'container', 11], ['Qty', 'count', 6], ['Size', 'size', 11], ['Basis', 'basis', 9], ['Suggested (not applied)', 'suggest', 14], ['Note', 'note', 60], ['Flags', 'flags', 22]];
sheet('Lines', cols, lines.map(flat));
const groups = new Map();
for (const l of lines) {
  const k = l.note.split(':')[0] || '(other)';
  const g = groups.get(k) || { group: k, size: l.size || l.suggest, basis: l.basis, lines: 0, stated: new Set(), note: l.note };
  g.lines++;
  if (l.basis === 'STATED') g.stated.add(l.size);
  groups.set(k, g);
}
sheet('By ingredient', [['Ingredient group', 'group', 30], ['Lines', 'lines', 7], ['Sizes stated in lines', 'stated', 28], ['Standard used', 'size', 14], ['Basis', 'basis', 9], ['Note', 'note', 70]],
  [...groups.values()].sort((a, b) => b.lines - a.lines).map((g) => ({ ...g, stated: [...g.stated].join(', ') })));
sheet('Need lookup', [...cols, ['Your answer', 'answer', 18]], needs.map(flat));
await wb.xlsx.writeFile(resolve(root, 'data/package-sizes.xlsx'));

const basisCount = lines.reduce((m, l) => ((m[l.basis] = (m[l.basis] || 0) + 1), m), {});
let md = `# Package sizes to look up in the physical book\n\n${lines.length} container lines across ${new Set(lines.map((l) => l.recipeId)).size} recipes (${Object.entries(basisCount).map(([k, v]) => `${k} ${v}`).join(', ')}). ${needs.length} need a check.\n\n`;
md += `Enter answers in the review page ("Package sizes to look up"), which saves them to \`corrections.json\` > \`packageSizes\`.\n\n`;
for (const l of needs) md += `- **${l.recipe}**: "${l.original}"${l.suggest ? ` (guess ${l.suggest}, not applied)` : ''}${l.flags.length ? ` [${l.flags.join(', ')}]` : ''}${l.note ? ` - ${l.note}` : ''}\n`;
writeFileSync(resolve(root, 'data/package-sizes-lookup.md'), md);
console.log(`Wrote data/package-sizes.xlsx: ${lines.length} lines, ${needs.length} need lookup`);
