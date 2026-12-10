// Builds the pass 2 Word document from the CURRENT parsed data (run it after the pass 1 structure import).
// Usage: node scripts/export-recipes-doc.mjs [--from N --to M] [--category slug] [--ids a,b] [--flagged] [--out file.docx]
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { writeDoc } from './docx-recipes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const a = process.argv.slice(2);
const opt = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
const { recipes } = JSON.parse(readFileSync(resolve(root, 'site/data/recipes.json'), 'utf8'));
let sel = recipes;
let tag = '';
if (opt('--from') || opt('--to')) { const lo = +(opt('--from') || 0), hi = +(opt('--to') || 1e9); sel = sel.filter((r) => r.bookOrder >= lo && r.bookOrder <= hi); tag = ` (recipes ${lo}\u2013${Math.min(hi, recipes.length)})`; }
if (opt('--category')) { sel = sel.filter((r) => r.categorySlug === opt('--category')); tag = ` (${opt('--category')})`; }
if (opt('--ids')) { const ids = new Set(opt('--ids').split(',')); sel = sel.filter((r) => ids.has(r.id)); tag = ' (selection)'; }
if (a.includes('--flagged')) { sel = sel.filter((r) => r.needsReview); tag = ' (flagged recipes)'; }
const out = resolve(opt('--out') || resolve(root, 'data/recipes-detail.docx'));
await writeDoc(sel, out, tag);
console.log(`Wrote ${sel.length} recipes to ${out}`);
