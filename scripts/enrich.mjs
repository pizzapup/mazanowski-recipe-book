// One-time enrichment of the ingredient catalog (run by hand; the result is committed as data/ingredient-enrichment.json).
//   node scripts/enrich.mjs --usda /path/to/FoodData_Central_sr_legacy_food_csv_2018-04 [--show 150]
// Source: USDA FoodData Central "SR Legacy" CSV download (public domain). No API calls at runtime or here.
// For each catalog ingredient it picks the best SR Legacy food (token scorer + curated overrides below), then writes
// nutrition per 100 g, gram weights for common measures, allergens and diet flags, each with a confidence and reason.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allergensFor, dietFor } from './allergens.mjs';
import { OVERRIDES, NO_NUTRITION } from './enrich-overrides.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const dir = arg('usda');
if (!dir || !existsSync(dir)) { console.error('Pass --usda <folder with food.csv, food_nutrient.csv, food_portion.csv>'); process.exit(1); }

function csv(file) {
  const text = readFileSync(resolve(dir, file), 'utf8');
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  const head = rows.shift();
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const foods = csv('food.csv').map((r) => ({ id: r.fdc_id, desc: r.description, cat: r.food_category_id }));
const NID = { calories: '1008', protein: '1003', fat: '1004', carbs: '1005', fiber: '1079', sugar: '2000', sodium: '1093', satFat: '1258', cholesterol: '1253' };
const byNid = Object.fromEntries(Object.entries(NID).map(([k, v]) => [v, k]));
const nutr = new Map();
for (const r of csv('food_nutrient.csv')) {
  const k = byNid[r.nutrient_id]; if (!k) continue;
  if (!nutr.has(r.fdc_id)) nutr.set(r.fdc_id, {});
  nutr.get(r.fdc_id)[k] = Number(r.amount);
}
const portions = new Map();
for (const r of csv('food_portion.csv')) {
  if (!portions.has(r.fdc_id)) portions.set(r.fdc_id, []);
  portions.get(r.fdc_id).push({ amt: Number(r.amount) || 1, desc: `${r.portion_description || ''} ${r.modifier || ''}`.trim().toLowerCase(), g: Number(r.gram_weight) });
}
const byDesc = new Map(foods.map((f) => [f.desc, f]));

const sing = (w) => w.replace(/ies$/, 'y').replace(/(ch|sh|x|s|o)es$/, '$1').replace(/([^s])s$/, '$1');
const toks = (s) => s.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z0-9]+/).filter(Boolean).map(sing);
const BAD = /\b(babyfood|restaurant|fast foods?|school|usda commodity|imitation|dehydrated|substitute|dietetic|low sodium|low fat|reduced|nonfat|fat free|light|diet|frozen|canned|cooked|prepared|mature seeds|from concentrate|ready-to-(serve|eat)|campbell|kraft|keebler|pillsbury|mcdonald|burger king|wendy|usda|whole grain|sweetened|unsweetened|sprouted|puffed|cracker|snack|candy|cereals?|beverages?|spice mix|seasoning|dry mix|mix,|pudding|dressing)\b/i;

function score(qTokens, f, opts) {
  const d = toks(f.desc);
  const dset = new Set(d);
  let hit = 0;
  for (const t of qTokens) if (dset.has(t)) hit++;
  if (!hit) return -1;
  let s = (hit / qTokens.length) * 10;
  const head = d[0];
  if (qTokens.includes(head)) s += 3;
  if (hit < qTokens.length) s -= 4 * (qTokens.length - hit) / qTokens.length;
  const extra = d.length - hit;
  s -= Math.min(extra, 10) * 0.35;
  if (/\braw\b/i.test(f.desc) && !opts.cooked) s += 0.8;
  if (/\bdry\b|\bdried\b/i.test(f.desc) && opts.dry) s += 1.5;
  for (const w of BAD.exec(f.desc) ? [1] : []) {
    const m = f.desc.toLowerCase().match(BAD)[0];
    if (!qTokens.some((t) => m.includes(t))) s -= 3;
  }
  if (/\bsalted\b/i.test(f.desc) && opts.salted) s += 1;
  if (/\bunsalted\b/i.test(f.desc) && !opts.salted) s += 0.3;
  return s;
}

const catalog = JSON.parse(readFileSync(resolve(root, 'data/ingredient-catalog.json'), 'utf8')).ingredients;
const NAME_FIX = (n) => n.replace(/\b(fresh|dried|ground|chopped|minced|large|small|medium|whole|finely|sliced|diced)\b/g, ' ').replace(/\s+/g, ' ').trim();

const out = {};
const stats = { high: 0, medium: 0, low: 0, none: 0 };
for (const e of catalog) {
  let ov = OVERRIDES[e.id];
  if (typeof ov === 'string' && ov[0] === '=') ov = OVERRIDES[ov.slice(1)];
  const rec = { id: e.id };
  const ag = allergensFor(e.name, e.category);
  rec.allergens = ag.tags; rec.allergenCheck = ag.check;
  rec.allergenConfidence = ag.check.length ? 'medium' : 'high';
  rec.diet = dietFor({ ...e, allergens: ag.tags });
  rec.dietConfidence = rec.allergenConfidence;
  if (NO_NUTRITION.includes(e.id)) { rec.match = { confidence: 'none', reason: 'not a food with nutrition (or negligible)' }; stats.none++; out[e.id] = rec; continue; }
  let chosen = null, conf = 'low', reason = '';
  const curated = typeof ov === 'string' ? foods.filter((f) => f.desc.startsWith(ov)).sort((a, b) => a.desc.length - b.desc.length)[0] : null;
  if (typeof ov === 'string' && !curated) console.warn('override not found:', e.id, '->', ov);
  if (curated) { chosen = curated; conf = 'high'; reason = 'curated match'; }
  else {
    const q = typeof ov === 'object' && ov ? ov.q : NAME_FIX(e.name);
    const qt = toks(typeof q === 'string' ? q : e.name);
    const opts = { cooked: /cooked|boiled|baked/.test(e.name), dry: /dry|powder|flake|ground|dried/.test(e.name), salted: /\bsalt\b|salted/.test(e.name) };
    const ranked = foods.map((f) => ({ f, s: score(qt, f, opts) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
    if (ranked.length) {
      chosen = ranked[0].f;
      const top = ranked[0].s, second = ranked[1] ? ranked[1].s : 0;
      const full = qt.every((t) => toks(chosen.desc).includes(t));
      conf = top >= 11 && full && top - second >= 0.3 ? 'high' : top >= 8 && full ? 'medium' : 'low';
      reason = `closest USDA name (${top.toFixed(1)})${conf === 'low' ? '; weak match, please review' : ''}`;
      rec.alternatives = ranked.slice(1, 4).map((x) => x.f.desc);
    }
  }
  if (!chosen) { rec.match = { confidence: 'none', reason: 'no USDA food found' }; stats.none++; out[e.id] = rec; continue; }
  const n = nutr.get(chosen.id) || {};
  rec.match = { fdcId: Number(chosen.id), description: chosen.desc, confidence: conf, reason, source: 'USDA FoodData Central SR Legacy (2018)' };
  rec.nutrition = {};
  for (const k of Object.keys(NID)) if (n[k] != null && !Number.isNaN(n[k])) rec.nutrition[k] = Math.round(n[k] * 100) / 100;
  // grams for common measures
  const g = {};
  for (const p of portions.get(chosen.id) || []) {
    const d = p.desc; const per = p.g / p.amt;
    const set = (k) => { if (g[k] == null) g[k] = Math.round(per * 10) / 10; };
    if (/^cup(?!,? (?:melted|diced|pieces|crumbs)\b)/.test(d) && !/^cup, (?:diced|melted)/.test(d)) set('cup');
    if (/^cup, (shredded|chopped|sliced|crumbled|grated)/.test(d)) set('cup:' + d.split(/[ ,]+/)[1]);
    if (/^(tbsp|tablespoon)/.test(d)) set('tbsp');
    if (/^(tsp|teaspoon)/.test(d)) set('tsp');
    if (/^(large|medium|small)\b/.test(d) || /^(each|unit|piece)\b/.test(d)) set(/^small/.test(d) ? 'small' : /^large/.test(d) ? 'large' : 'each');
    if (/^medium/.test(d)) set('each');
    if (/^(clove|slice|stick|can|package|pat)\b/.test(d)) set(d.split(/[ ,(]/)[0]);
    if (/^egg\b/.test(d) || /^large/.test(d)) set('each');
  }
  rec.grams = g;
  stats[conf]++;
  out[e.id] = rec;
}
const file = resolve(root, 'data/ingredient-enrichment.json');
writeFileSync(file, JSON.stringify({ source: 'USDA FoodData Central SR Legacy (April 2018), public domain; matched by scripts/enrich.mjs. Everything here is an estimate; allergen/diet flags come from a keyword rule map (scripts/allergens.mjs).', basis: 'per 100 g', generated: new Date().toISOString().slice(0, 10), items: out }, null, 1) + '\n');
console.log('wrote', file, stats);

const show = Number(arg('show', 0));
if (show) {
  const top = [...catalog].sort((a, b) => b.uses - a.uses).slice(0, show);
  for (const e of top) { const r = out[e.id]; console.log(`${String(e.uses).padStart(3)} ${e.id.padEnd(26)} ${r.match.confidence.padEnd(6)} ${r.match.description || r.match.reason}`); }
}
if (process.argv.includes('--low')) for (const e of catalog) { const r = out[e.id]; if (['low', 'none'].includes(r.match.confidence)) console.log(`${String(e.uses).padStart(3)} ${e.id.padEnd(26)} ${r.match.confidence.padEnd(6)} ${r.match.description || r.match.reason}`); }
