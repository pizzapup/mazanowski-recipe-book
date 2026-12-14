// Short review list of enrichment matches/flags for the owner: data/enrichment-review.csv
import fs from 'node:fs';
const cat = JSON.parse(fs.readFileSync('data/ingredient-catalog.json', 'utf8')).ingredients;
const recipes = JSON.parse(fs.readFileSync('site/data/recipes.json', 'utf8'));
const rs = recipes.recipes || recipes;
const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
const out = [['priority', 'type', 'ingredient or recipe', 'used in', 'what we have', 'question / reason', 'your answer']];
for (const e of cat) {
  const m = e.nutritionMeta;
  if (/not a food/.test(m?.reason || '')) continue;
  if (m?.confidence === 'low' || (!e.nutrition && e.uses >= 2 && !/^(water)$/.test(e.id)))
    out.push([1, 'nutrition match', e.name, e.uses + ' uses', m?.description || '(no match)', m ? `Low-confidence USDA match: ${m.reason || ''}. Right food?` : 'No USDA match found; give a similar food or leave blank', '']);
}
for (const e of cat) {
  const m = e.nutritionMeta;
  if (m?.confidence === 'medium' && e.uses >= 5) out.push([3, 'nutrition match', e.name, e.uses + ' uses', m.description, 'Medium-confidence USDA match; glance to confirm', '']);
}
for (const e of cat) {
  const chk = e.allergenMeta?.check || [];
  if (chk.length && e.uses >= 5) out.push([2, 'label check', e.name, e.uses + ' uses', (e.allergens || []).join(', ') || 'no allergens flagged', chk.join('; '), '']);
}
for (const r of rs) {
  const c = r.nutrition?.coverage;
  if (c && c.pct < 60 && !(r.nutrition.total.calories === 0 && c.counted === 0)) out.push([3, 'low nutrition coverage', r.title, '', `${c.pct}% of lines counted`, 'Missing: ' + (r.nutrition.missing || []).slice(0, 5).map((x) => x.line + ' (' + x.why + ')').join('; '), '']);
}
const unrev = cat.reduce((n, e) => n + (e.substitutes || []).filter((s) => !s.reviewed).length, 0);
out.push([4, 'substitutions', 'all', '', `${unrev} suggested substitutions`, 'Marked "suggested, unreviewed". Review in the editor: Ingredients > filter "Unreviewed substitutions"', '']);
out.sort((a, b) => a[0] - b[0]);
fs.writeFileSync('data/enrichment-review.csv', out.map((r) => r.map(q).join(',')).join('\n') + '\n');
console.log('review rows', out.length - 1);
