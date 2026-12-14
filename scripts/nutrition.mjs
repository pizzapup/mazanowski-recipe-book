// Nutrition, allergen and diet data for catalog entries, and per-recipe estimates.
// Source data: data/ingredient-enrichment.json (made once by scripts/enrich.mjs from USDA SR Legacy; read-only here).
// Nothing here is exact: amounts are converted to grams with USDA portion weights and standard unit ratios, and every
// estimate carries a coverage % and a confidence. Edits made in the editor (corrections.json -> ingredients) win.
import { STANDARD_SUBS } from './substitutions.mjs';
import { DIETS, BIG_ALLERGENS } from './allergens.mjs';

export const NUTR_KEYS = ['calories', 'protein', 'fat', 'carbs', 'fiber', 'sugar', 'sodium'];
const DIET_KEY = { vegan: 'vegan', vegetarian: 'vegetarian', 'gluten-free': 'glutenFree', 'dairy-free': 'dairyFree', 'nut-free': 'nutFree' };

export function mergeEnrichment(catalog, enrich, saved = {}) {
  const items = (enrich && enrich.items) || {};
  const byId = new Map(catalog.map((e) => [e.id, e]));
  for (const e of catalog) {
    const it = items[e.id];
    const s = saved[e.id] || {};
    if (it) {
      e.grams = it.grams || {};
      if (it.nutrition && !(s.nutrition && Object.keys(s.nutrition).length)) {
        e.nutrition = Object.fromEntries(NUTR_KEYS.filter((k) => it.nutrition[k] != null).map((k) => [k, it.nutrition[k]]));
        if (it.nutrition.satFat != null) e.nutrition.satFat = it.nutrition.satFat;
        e.nutritionMeta = { source: 'USDA SR Legacy', fdcId: it.match.fdcId, description: it.match.description, confidence: it.match.confidence, reason: it.match.reason, estimate: true };
      } else if (it.match && it.match.confidence === 'none') e.nutritionMeta = { source: '', confidence: 'none', reason: it.match.reason };
      if (!s.allergens && !e.allergensChecked) { e.allergens = [...it.allergens]; e.allergenMeta = { source: 'keyword rules', confidence: it.allergenConfidence, check: it.allergenCheck }; }
      e.diet = s.diet || { ...it.diet };
      e.dietMeta = { source: 'derived from allergens + keyword rules', confidence: it.dietConfidence };
    }
    if (!e.diet) e.diet = {};
  }
  // substitutions: keep seeded/recipe ones (preference/availability, unreviewed) and add standard ones
  for (const e of catalog) {
    for (const s of e.substitutes) { s.type = s.type || (s.source === 'recipes' ? 'preference' : 'availability'); s.reviewed = s.reviewed || false; }
  }
  for (const [id, name, ratio, type, note] of STANDARD_SUBS) {
    const e = byId.get(id);
    if (!e || e.substitutes.some((s) => s.name === name)) continue;
    e.substitutes.push({ name, ratio, note, type, source: 'standard kitchen substitution', confidence: 'medium', reviewed: false });
  }
  for (const e of catalog) for (const s of e.substitutes) s.status = s.reviewed ? 'reviewed' : 'suggested, unreviewed';
  return catalog;
}

const OZ = 28.3495, LB = 453.592;
const CUP_OF = { cup: 1, tbsp: 1 / 16, tsp: 1 / 48, pt: 2, qt: 4, l: 4.227, gal: 16 };
const TINY = { pinch: 0.4, dash: 0.6, drop: 0.05 };

// grams for one recipe row, or null with a reason
export function rowGrams(row, entry) {
  const q0 = Number(row.quantity), q1 = Number(row.quantityMax);
  const q = Number.isFinite(q0) && q0 > 0 ? (Number.isFinite(q1) && q1 > q0 ? (q0 + q1) / 2 : q0) : null;
  const unit = row.unit || '';
  const g = (entry && entry.grams) || {};
  if (TINY[unit]) return { g: (q || 1) * TINY[unit], how: 'tiny amount' };
  if (q == null) return { g: null, why: row.amountMode ? 'no amount (' + row.amountMode + ')' : 'no amount' };
  if (unit === 'oz') return { g: q * OZ, how: 'weight' };
  if (unit === 'lb') return { g: q * LB, how: 'weight' };
  if (row.pkg && row.pkg.size && ['can', 'package', 'bottle', 'box', 'jar', 'bag', 'container'].includes(unit)) {
    const m = String(row.pkg.size).match(/([\d.]+)\s*(oz|lb)/i);
    if (m && row.pkg.basis !== 'LOOKUP') return { g: q * Number(m[1]) * (/lb/i.test(m[2]) ? LB : OZ), how: 'package size ' + row.pkg.size };
    return { g: null, why: 'package size not known' };
  }
  if (CUP_OF[unit] != null) {
    let perCup = g.cup;
    if (unit === 'tbsp' && g.tbsp) return { g: q * g.tbsp, how: 'USDA tablespoon weight' };
    if (unit === 'tsp' && g.tsp) return { g: q * g.tsp, how: 'USDA teaspoon weight' };
    if (!perCup && g['cup:chopped']) perCup = g['cup:chopped'];
    if (!perCup && g.tbsp) perCup = g.tbsp * 16;
    if (!perCup) return { g: null, why: 'no weight per cup available' };
    return { g: q * CUP_OF[unit] * perCup, how: 'USDA cup weight' };
  }
  if (!unit || ['each', 'large', 'medium', 'small'].includes(unit)) {
    const key = /\blarge\b/.test(row.size || row.name || '') && g.large ? 'large' : /\bsmall\b/.test(row.size || '') && g.small ? 'small' : g.each ? 'each' : g.large || g.small ? (g.large ? 'large' : 'small') : null;
    if (key) return { g: q * g[key], how: 'USDA each weight' };
    return { g: null, why: 'no weight per piece available' };
  }
  if (g[unit]) return { g: q * g[unit], how: 'USDA ' + unit + ' weight' };
  return { g: null, why: `no weight for “${unit}”` };
}

export function parseServings(yieldText) {
  const m = String(yieldText || '').match(/(?:serves?|makes?|yield|servings?)\D{0,6}(\d+)(?:\s*(?:-|to)\s*(\d+))?/i);
  if (!m) return null;
  const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
  return /serve|servings/i.test(m[0]) ? { n: Math.round((a + b) / 2), unit: 'servings' } : { n: Math.round((a + b) / 2), unit: 'pieces' };
}

export function recipeNutrition(recipe, catById) {
  const totals = Object.fromEntries(NUTR_KEYS.map((k) => [k, 0]));
  let counted = 0, converted = 0, lowConf = 0;
  const missing = [];
  for (const row of recipe.ingredients || []) {
    if (!row.name || row.altKind) continue;
    const entry = catById.get(row.ingredientId);
    if (entry && entry.nutritionMeta && entry.nutritionMeta.confidence === 'none' && !entry.nutrition) continue; // water, coloring…
    if (!row.quantity && row.amountMode) continue; // "salt to taste": no amount, negligible
    counted++;
    if (!entry || !entry.nutrition) { missing.push({ line: row.text || row.original, why: 'no nutrition data for this ingredient' }); continue; }
    const r = rowGrams(row, entry);
    if (r.g == null) { missing.push({ line: row.text || row.original, why: r.why }); continue; }
    converted++;
    if (entry.nutritionMeta && entry.nutritionMeta.confidence === 'low') lowConf++;
    for (const k of NUTR_KEYS) totals[k] += (entry.nutrition[k] || 0) * r.g / 100;
  }
  if (!counted) return null;
  const pct = Math.round((converted / counted) * 100);
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * (k === 'calories' || k === 'sodium' ? 1 : 10)) / (k === 'calories' || k === 'sodium' ? 1 : 10)]));
  const out = { estimate: true, basis: 'whole recipe as written', total: round(totals), coverage: { counted, converted, pct }, missing, confidence: pct >= 90 && !lowConf ? 'medium' : pct >= 70 ? 'low' : 'very low' };
  const sv = parseServings(recipe.yield);
  if (sv && sv.n > 0) out.perServing = { n: sv.n, unit: sv.unit, ...round(Object.fromEntries(NUTR_KEYS.map((k) => [k, totals[k] / sv.n]))) };
  return out;
}

// recipe-level "contains" and diet badges from the (non-alternative) ingredient rows
export function recipeDiets(recipe, catById) {
  const rows = (recipe.ingredients || []).filter((r) => r.name && !r.altKind);
  const entries = rows.map((r) => catById.get(r.ingredientId)).filter(Boolean);
  const contains = [...new Set(entries.flatMap((e) => e.allergens || []))].filter((a) => BIG_ALLERGENS.includes(a)).sort();
  const diets = DIETS.filter((d) => entries.length && entries.every((e) => (e.diet || {})[DIET_KEY[d]] !== false));
  const check = [...new Set(entries.filter((e) => e.allergenMeta && e.allergenMeta.check && e.allergenMeta.check.length).map((e) => e.name))];
  return { contains, diets, labelCheck: check };
}
