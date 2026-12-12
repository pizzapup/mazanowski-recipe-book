// Writes the printable "Book check" (data/book-check.docx), a spreadsheet (xlsx) and a CSV from data/book-check.json.
// Run after `npm run parse`. Copies the files to BOOK_CHECK_COPY_DIR (or the default session folder) if it exists.
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { PRIORITY } from './book-check.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bc = JSON.parse(readFileSync(resolve(root, 'data/book-check.json'), 'utf8'));
const qs = bc.questions;
const recipesAffected = new Set(qs.map((q) => q.recipeId)).size;
const open = qs.filter((q) => !q.answered);
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const KIND = { comment: 'Your note', quantity: 'Amount', fix: 'Amount', unit: 'Unit', 'missing-amount': 'Missing amount', 'missing-ingredients': 'Missing ingredients', 'missing-steps': 'Missing directions', merged: 'Mixed-up recipe?', untagged: 'Ingredient list', title: 'Title', duplicate: 'Repeated line', 'step-ingredient': 'Misplaced line', line: 'Odd line', package: 'Package size' };
const kindName = (k) => KIND[k] || k;

// ---------- docx ----------
const run = (t, o = {}) => `<w:r><w:rPr>${o.b ? '<w:b/>' : ''}${o.i ? '<w:i/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}${o.sz ? `<w:sz w:val="${o.sz}"/>` : ''}</w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (runs, o = {}) => `<w:p><w:pPr>${o.style ? `<w:pStyle w:val="${o.style}"/>` : ''}${o.keep ? '<w:keepNext/>' : ''}<w:spacing w:after="${o.after ?? 80}"/></w:pPr>${runs}</w:p>`;
const cell = (content, w, shade) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ''}</w:tcPr>${content}</w:tc>`;
const W = [1100, 6000, 2700];
const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="999999"/>`).join('');
const table = (rows) => `<w:tbl><w:tblPr><w:tblW w:w="${W[0] + W[1] + W[2]}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${W.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`;
const headRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${['ID', 'The question', 'Your answer'].map((h, i) => cell(para(run(h, { b: 1 }), { after: 0 }), W[i], 'DDDDDD')).join('')}</w:tr>`;

function qRow(q) {
  const left = para(run(q.id, { b: 1, sz: 18 }), { after: 0 }) + para(run(PRIORITY[q.priority], { sz: 16, color: '666666' }), { after: 0 });
  let mid = para(run(kindName(q.kind) + ': ', { b: 1 }) + run(q.question), { after: 60 });
  if (q.original) mid += para(run('Printed in our copy: ', { sz: 18, color: '555555' }) + run(`“${q.original}”`, { i: 1, sz: 18 }), { after: 40 });
  if (q.current && q.current !== q.original) mid += para(run('We currently have: ', { sz: 18, color: '555555' }) + run(q.current, { sz: 18 }), { after: 40 });
  if (q.guess && q.guess !== q.current) mid += para(run('Our guess: ', { sz: 18, color: '555555' }) + run(`${q.guess}${q.confidence ? ` (${q.confidence} confidence)` : ''}`, { sz: 18 }), { after: 40 });
  const right = para(run('☐ Right as is   ☐ Changed', { sz: 18 }), { after: 60 }) + para(run('Answer:', { sz: 18, color: '555555' }), { after: 400 });
  return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(left, W[0])}${cell(mid, W[1])}${cell(right, W[2])}</w:tr>`;
}

let body = para(run('Recipe Book Check', { b: 1, sz: 40 }), { after: 120 });
body += para(run(`${qs.length} questions about ${recipesAffected} of ${bc.recipeCount} recipes.`, { sz: 26 }), { after: 160 });
body += para(run('How to use this', { b: 1, sz: 28 }), { after: 60 });
for (const t of [
  'Have the family cookbook open next to you. Recipes are in the same order as the book.',
  'Find each recipe, look at the line in the book, and answer in the “Your answer” box.',
  'If our text is right, tick “Right as is”. If it is wrong, tick “Changed” and write what the book really says (the whole line is best, e.g. “1 1/2 cups olive oil”).',
  'Don’t know or can’t read it? Leave it blank. Each question has a code like BK-1A2B3C. Please keep the codes: they let us enter your answers automatically.',
  'Within each recipe, the most important questions are first.',
]) body += para(run('•  ' + t), { after: 40 });
body += para(run(''), {});
let lastCat = null;
for (const rid of [...new Set(qs.map((q) => q.recipeId))]) {
  const rq = qs.filter((q) => q.recipeId === rid);
  if (rq[0].category !== lastCat) { lastCat = rq[0].category; body += para(run(lastCat, { b: 1, sz: 32, color: '7A3E00' }), { keep: 1, after: 100 }); }
  body += para(run(rq[0].recipe, { b: 1, sz: 26 }) + run(`   ${rq.length} question${rq.length > 1 ? 's' : ''}`, { sz: 18, color: '666666' }), { keep: 1, after: 60 });
  body += table(headRow + rq.map(qRow).join('')) + para(run(''), { after: 120 });
}
const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="900" w:right="1000" w:bottom="900" w:left="1000" w:header="450" w:footer="450" w:gutter="0"/></w:sectPr></w:body></w:document>`;
const zip = new JSZip();
zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
zip.file('word/document.xml', docXml);
writeFileSync(resolve(root, 'data/book-check.docx'), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));

// ---------- xlsx + csv ----------
const cols = [['ID', 'id', 12], ['Chapter', 'category', 18], ['Recipe', 'recipe', 30], ['How important', 'imp', 14], ['Type', 'type', 16], ['Printed in our copy', 'original', 48], ['We currently have', 'current', 34], ['Our guess', 'guess', 24], ['Question', 'question', 60], ['Your answer', 'answer', 40]];
const rows = qs.map((q) => ({ ...q, imp: PRIORITY[q.priority], type: kindName(q.kind) }));
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Book check');
ws.columns = cols.map(([header, key, width]) => ({ header, key, width }));
rows.forEach((r) => ws.addRow(r));
ws.getRow(1).font = { bold: true };
ws.views = [{ state: 'frozen', ySplit: 1 }];
ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
ws.eachRow((row) => row.eachCell((c) => { c.alignment = { wrapText: true, vertical: 'top' }; }));
ws.getColumn('answer').eachCell((c, n) => { if (n > 1) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } }; });
const sum = wb.addWorksheet('Read me', { views: [{ showGridLines: false }] });
sum.columns = [{ width: 110 }];
[`Recipe Book Check: ${qs.length} questions about ${recipesAffected} recipes`, 'Recipes are in book order. Type your answer in the yellow “Your answer” column of the Book check sheet.', 'If our text is right, type OK. If not, type what the book says (best: the whole line, e.g. 1 1/2 cups olive oil).', 'Leave it blank if you do not know. Please do not change the ID column.'].forEach((t, i) => { sum.addRow([t]); if (!i) sum.getRow(1).font = { bold: true, size: 14 }; });
await wb.xlsx.writeFile(resolve(root, 'data/book-check.xlsx'));
const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
writeFileSync(resolve(root, 'data/book-check.csv'), [cols.map((c) => csv(c[0])).join(','), ...rows.map((r) => cols.map((c) => csv(r[c[1]])).join(','))].join('\n') + '\n');
console.log(`Wrote book-check.docx/.xlsx/.csv (${qs.length} questions, ${recipesAffected} recipes; ${open.length} unanswered)`);

const copyDir = process.env.BOOK_CHECK_COPY_DIR || '/Users/pizzapup/.copilot/session-state/eac57a90-1eb4-4134-be50-18751e934f39/files';
if (existsSync(copyDir)) for (const f of ['book-check.docx', 'book-check.xlsx', 'book-check.csv']) copyFileSync(resolve(root, 'data', f), join(copyDir, f));
