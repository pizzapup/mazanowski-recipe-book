// node scripts/diff-parses.mjs <old recipes.json> <new recipes.json> <out.md> [old label]
// Compares two parses by recipe id: added / removed / category / ingredient, step and comment count changes.
import { readFileSync, writeFileSync } from 'node:fs';
const [oldF, newF, outF, label = 'previous'] = process.argv.slice(2);
const a = JSON.parse(readFileSync(oldF, 'utf8')).recipes, b = JSON.parse(readFileSync(newF, 'utf8')).recipes;
const A = new Map(a.map((r) => [r.id, r])), B = new Map(b.map((r) => [r.id, r]));
const rem = a.filter((r) => !B.has(r.id)), add = b.filter((r) => !A.has(r.id));
const both = b.filter((r) => A.has(r.id));
const chg = (f) => both.filter((r) => f(A.get(r.id)) !== f(r)).map((r) => `- ${r.title}: ${f(A.get(r.id))} -> ${f(r)}`);
const L = [`# Diff vs ${label} parse`, '', `${a.length} -> ${b.length} recipes`, '',
  `## Removed (${rem.length})`, ...rem.map((r) => `- ${r.title} [${r.category}]`), '',
  `## Added (${add.length})`, ...add.map((r) => `- ${r.title} [${r.category}]`), '',
  '## Category changed', ...chg((r) => r.category), '',
  '## Ingredient count changed', ...chg((r) => r.ingredients.length), '',
  '## Step count changed', ...chg((r) => r.steps.filter((s) => !/^##/.test(s)).length), ''];
writeFileSync(outF, L.join('\n'));
console.log(`${label}: ${a.length}->${b.length}; removed ${rem.length}, added ${add.length}, ingredient changes ${chg((r) => r.ingredients.length).length}, step changes ${chg((r) => r.steps.length).length}`);
