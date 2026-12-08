// Validates site/data/recipes.json and copies site/ to dist/ for static hosting.
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(resolve(root, 'site/data/recipes.json'), 'utf8'));
const ids = new Set();
for (const r of data.recipes) {
  if (!r.id || !r.title || !r.category) throw new Error(`Bad recipe: ${JSON.stringify(r.id)}`);
  if (ids.has(r.id)) throw new Error(`Duplicate id ${r.id}`);
  ids.add(r.id);
}
rmSync(resolve(root, 'dist'), { recursive: true, force: true });
cpSync(resolve(root, 'site'), resolve(root, 'dist'), { recursive: true });
writeFileSync(resolve(root, 'dist/.nojekyll'), '');
console.log(`Built dist/ with ${data.recipes.length} recipes.`);
