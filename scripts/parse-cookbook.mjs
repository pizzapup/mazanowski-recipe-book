#!/usr/bin/env node
// Parses src/assets/cookbook.docx (2020 OCR text) into site/data/recipes.json
// and a human review report at data/review-report.md. No npm dependencies;
// requires Node 18+ and the `unzip` command.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIngredientLine, rowFromFields, migrateRow, compactRow, rowHints, rowText, suggestMerges, normalizePrep, canonBase, boughtAsHint, prepMeasureNote, UNITS, AMOUNT_MODES, unknownNoteKeys } from './ingredients.mjs';
import { analyzeSteps, aggregateIngredients, assignRowIds, isHeader, srcHash } from './steps.mjs';
import { standardizeRows, pluralMerges, buildCatalog, applyCatalog, NUTRIENTS, NUTRITION_BASIS } from './catalog.mjs';
import { guessEntry, lookupEntry, dictKey, ALLERGEN_TAGS, STORAGE, CATEGORIES } from './dictionary.mjs';
import { suggestFromName } from './notes.mjs';
import { toJsonLd } from '../site/jsonld.js';
import { readStyled } from './docx-styled.mjs';
import { applyPackages, lookupList } from './package-sizes.mjs';
import { mergeEnrichment, recipeNutrition, recipeDiets } from './nutrition.mjs';
import { buildBookCheck } from './book-check.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCX = process.argv[2] || resolve(root, 'src/assets/cookbook.docx');
const OUT_JSON = resolve(root, 'site/data/recipes.json');
const OUT_REPORT = resolve(root, 'data/review-report.md');
const OUT_CSV = resolve(root, 'data/recipes.csv');
const OUT_REVIEW = resolve(root, 'data/review.html');
const OUT_ING_CSV = resolve(root, 'data/ingredients.csv');
const OUT_AUDIT = resolve(root, 'data/ingredient-audit.md');
const CORRECTIONS = resolve(root, 'data/corrections.json');
const DICT_FILE = resolve(root, 'data/ingredient-dictionary.json');
const STRUCTURE = resolve(root, 'data/structure.json');
const OUT_LINES = resolve(root, 'data/structure-lines.json');
const OUT_JSONLD = resolve(root, 'data/recipes.jsonld');

// Manual fixes that survive re-runs; see README ("Reviewing and correcting").
const corrections = existsSync(CORRECTIONS)
  ? JSON.parse(readFileSync(CORRECTIONS, 'utf8'))
  : { splitBefore: [], recipes: {} };
const splitBefore = new Set((corrections.splitBefore || []).map((x) => x.trim()));

// ---------- 1. docx -> lines ----------
const xml = execFileSync('unzip', ['-p', DOCX, 'word/document.xml'], {
  encoding: 'utf8',
  maxBuffer: 1 << 28,
});
// A document that uses the Word styles Recipe / Ingredients / Category is segmented by those styles (STYLED);
// otherwise the older heuristics below decide everything.
const styled = await readStyled(DOCX);
// Style scheme 2 (CookbookSection / RecipeTitle / Ingredient / Step / Component / Variation / RecipeNote / RecipeInfo and the "-Q" question variants)
// is mapped onto the same internal labels, so one parser serves both schemes. Per-paragraph extras live in paraMeta.
const SCHEME2 = styled.paragraphs.some((p) => p.style === 'RecipeTitle');
const paraMeta = {};
if (SCHEME2) {
  const MAP = { CookbookSection: 'Category', RecipeTitle: 'Recipe', Ingredient: 'Ingredients', 'Ingredient-Q': 'Ingredients', 'Ingredient-QS': 'Ingredients', IngredientAlt: 'Ingredients', Component: 'RecipeSubsection', Step: 'Recipe-Instructions', 'Other-Q': 'Ignored', Variation: 'Variation', RecipeNote: 'RecipeNote', RecipeInfo: 'RecipeInfo' };
  for (const p of styled.paragraphs) {
    const was = p.style;
    p.style = MAP[was] || p.style;
    const meta = {};
    if (was === 'IngredientAlt') meta.alt = true;
    if (p.style === 'Recipe-Instructions' || was === 'Other-Q') {
      const num = p.text.match(/^\d{1,2}[.)]\s*(?=\D|$)/);
      if (num) { p.text = p.text.slice(num[0].length); meta.whole = true; if (was === 'Other-Q') p.style = 'Recipe-Instructions'; }
      else if (was === 'Recipe-Instructions') meta.whole = true;
    }
    if (Object.keys(meta).length) paraMeta[p.i] = meta;
  }
}
const STYLED = styled.paragraphs.some((p) => p.style === 'Recipe');
const decode = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const lines = xml
  .split('</w:p>')
  .map((p) =>
    decode(
      p
        .replace(/<w:tab\/>/g, ' ')
        .replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<[^>]+>/g, '')
    )
  )
  .flatMap((p) => p.split('\n'))
  .map((p) => p.replace(/[\u200b-\u200f\ufeff\u00a0]/g, ' ').replace(/\s+/g, ' ').trim());
// styled documents: one line per Word paragraph, so line numbers are paragraph numbers
const styledLines = styled.paragraphs.map((p) => p.text);
if (STYLED) { lines.length = 0; lines.push(...styledLines); }
const STYLE_OF = (i) => styled.paragraphs[i]?.style;
// recipes whose Word paragraphs contain no Ingredients/Frosting style: their ingredient lines are untagged
const untaggedAt = new Set();
if (STYLED) {
  let start = -1, tagged = false;
  const close = () => { if (start >= 0 && !tagged) untaggedAt.add(start); };
  styled.paragraphs.forEach((p) => {
    if (p.style === 'Recipe') { close(); start = p.i; tagged = false; }
    else if (p.style === 'Category') { close(); start = -1; }
    else if (p.style === 'Ingredients') tagged = true;
  });
  close();
}

// ---------- 2. section + recipe segmentation ----------
// data/structure.json (written by import-structure) holds the owner's per-line decisions:
// { lines: { "<line>": { label, text? }, "<line>.<n>": {label, text} (inserted after <line>) } }
// labels: section | title | ingredient | step | note | ignore | cont (continues the previous line)
const SO = (existsSync(STRUCTURE) ? JSON.parse(readFileSync(STRUCTURE, 'utf8')).lines : null) || {};
const work = [];
lines.forEach((t, i) => {
  const o = SO[i];
  work.push({ i: String(i), text: o?.text != null ? String(o.text).replace(/\s+/g, ' ').trim() : t, orig: t });
  for (let n = 1; SO[`${i}.${n}`]; n++) work.push({ i: `${i}.${n}`, text: String(SO[`${i}.${n}`].text || '').replace(/\s+/g, ' ').trim(), orig: '' });
});
const lineLabel = {}; // line key -> section | title | ignore | body
const SECTION_FIXES = {
  'SALADS, DRESSINGS & CONDIMEN IS': 'Salads, Dressings & Condiments',
  'PORK/HAM': 'Pork & Ham',
  'PIZZA, ETC.': 'Pizza, Etc.',
  'DESSERTS (CAKES, PIES, ETC.)': 'Desserts (Cakes, Pies, Etc.)',
};
// OCR damage in category names: Cyrillic look-alikes, "IS" for "TS", etc. Matched against the known category list.
const LOOKALIKE = { А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', О: 'O', Р: 'P', Т: 'T', Х: 'X', І: 'I', Ѕ: 'S' };
const KNOWN_CATEGORIES = ['Appetizers and Dips', 'Bread', 'Salads, Dressings & Condiments', 'Soups', 'Poultry', 'Beef', 'Lamb', 'Pork & Ham', 'Fish', 'Pasta and Sauces', 'Pizza, Etc.', 'Vegetarian', 'Vegetables and Side Dishes', 'Breakfast Foods', 'Sweet Breads', 'Coffee Cakes, Morning Rolls and Buns', 'Desserts (Cakes, Pies, Etc.)', 'Cookies and Brownies', 'Candy', 'Beverages'];
const catKey = (x) => x.toUpperCase().replace(/[А-ЯІЅ]/g, (c) => LOOKALIKE[c] || c).replace(/\bAND\b/g, '&').replace(/[^A-Z0-9&]/g, '');
const editDist = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
const categoryFixes = [];
const canonCategory = (raw) => {
  const k = catKey(raw);
  let best = null, bd = 99;
  for (const c of KNOWN_CATEGORIES) { const dd = editDist(k, catKey(c)); if (dd < bd) { bd = dd; best = c; } }
  if (best && bd <= Math.max(2, Math.floor(k.length / 6))) { if (best !== raw) categoryFixes.push([raw, best]); return best; }
  categoryFixes.push([raw, '(not recognised, kept as written)']);
  return null;
};
const titleCase = (s) =>
  s
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bAnd\b/g, 'and');
const isSectionHeading = (l) => /^[A-Z0-9 &,.:/()-]{4,}$/.test(l) && /[A-Z]{3}/.test(l);

const QTY_START = /^(\d|[¼½¾⅓⅔⅛]|(a|one|two|three)\s)/i;
const STEP_VERBS =
  /^(mix|add|bake|combine|beat|cook|stir|heat|pour|place|put|melt|brown|bring|boil|simmer|saute|sauté|spread|form|fold|blend|cream|cut|chop|drain|preheat|remove|serve|sprinkle|top|whisk|cover|let|dissolve|in a|in|using|spray|grease|roll|knead|crush|wrap|fry|broil|microwave|set|take|toss|marinate|refrigerate|chill|freeze|dip|drop|fill|line|layer|sift|slice|mash|season|garnish|use|makes?|can be|if|when|after|until|for|to|cool|reduce|continue|do not|rinse|sort|wash|stem|peel|prepare|drizzle|arrange|divide|press|stuff|soak|steam|scrape|squeeze|shape|turn|transfer|carefully|gently|meanwhile|then|also|keep|stirring|pre-heat|prick|brush|dust|flatten|insert|open|lightly|thaw|dilute|strain|process|pulse|scoop|stack|stretch|trim|unwrap|warm|work|allow|sear|saut)\b/i;

const isStepLike = (l) =>
  !QTY_START.test(l) && (STEP_VERBS.test(l) || (l.length > 70 && /[.!)]$/.test(l)) || l.length > 110);
// Title-like line sitting right after a step paragraph (used to split and to flag merged recipes)
const looksLikeTitleAfterStep = (ln, prev, next) => {
  const w = ln.split(' ');
  return (
    prev && next !== undefined && isStepLike(prev) && w.length >= 2 && w.length <= 7 && ln.length < 50 &&
    /^[A-Z0-9]/.test(ln) && !/[.:,;]$/.test(ln) && !isStepLike(ln) &&
    w.filter((x) => /^[A-Z0-9]/.test(x)).length >= Math.ceil(w.length * 0.75) &&
    !/\b(tsp|tbs|oz|lbs?|cups?)\b/i.test(ln) && !isStepLike(next)
  );
};
const isTitleCandidate = (l, next) =>
  l.length >= 3 &&
  l.length <= 70 &&
  /^[A-Z]/.test(l) &&
  !QTY_START.test(l) &&
  !/[.!?]$/.test(l) &&
  !/:/.test(l) &&
  !isStepLike(l) &&
  next !== undefined &&
  (QTY_START.test(next) || /^preheat/i.test(next));

const sections = [];
let curSection = { name: 'Appetizers and Dips', recipes: [] };
sections.push(curSection);
let cur = null;
const pushCur = () => {
  if (cur && cur.lines.length) curSection.recipes.push(cur);
  cur = null;
};
let afterBlank = true;
const pendingComments = [];
const newRec = (titleRaw, titleIdx) => ({ titleRaw, titleIdx, lines: [], idx: [], forced: {}, kinds: [], comments: [], untagged: false });
const STYLE_LABEL = { Category: 'section', Recipe: 'title', Ingredients: 'ingredient', Frosting: 'group', RecipeSubsection: 'group', 'Recipe-Instructions': 'step', Variation: 'variation', RecipeNote: 'note', RecipeInfo: 'info', Ignored: 'ignore', Normal: 'step', ListParagraph: 'step' };
const orphanComments = [];
const seenComments = new Set();
const catOf = (name) => canonCategory(name) || SECTION_FIXES[name] || (/[a-z]/.test(name) ? name : titleCase(name));
const SECTION_OPEN = (name) => {
  if (!(sections.length === 1 && curSection.recipes.length === 0 && /^appetizers/i.test(name))) {
    curSection = { name, recipes: [] };
    sections.push(curSection);
  }
};
for (let i = 0; i < work.length; i++) {
  const key = work[i].i, pi = STYLED && /^\d+$/.test(key) ? Number(key) : null;
  const l = work[i].text;
  let lab = SO[key]?.label;
  if (!lab && pi != null) {
    lab = STYLE_LABEL[STYLE_OF(pi)];
    // a recipe with no Ingredients style: its Normal paragraphs are classified by the old heuristics
    if (lab === 'step' && cur && cur.untagged && STYLE_OF(pi) !== 'Recipe-Instructions') lab = undefined;
  }
  if (pi != null && styled.paragraphs[pi].comments.length) {
    // a comment on a title belongs to the recipe that title starts; otherwise to the recipe in progress
    const cs = styled.paragraphs[pi].comments.filter((id) => !seenComments.has(id) && seenComments.add(id)).map((id) => ({ ...styled.comments.get(id), line: l, kind: lab === 'title' ? 'title' : lab === 'ingredient' ? 'ingredient' : 'step' }));
    if (lab === 'title' || lab === 'section') pendingComments.push(...cs);
    else if (cur) cur.comments.push(...cs);
    else orphanComments.push(...cs);
  }
  if (!l) {
    afterBlank = true;
    continue;
  }
  if (lab === 'ignore' || (!lab && /^\d{4,}$/.test(l))) { lineLabel[key] = 'ignore'; continue; } // e.g. stray OCR number "38995"
  if (lab === 'variation' && SCHEME2 && cur) {
    // a Variation is its own recipe (own page), linked to the recipe it follows
    const parent = cur.variantOf || cur;
    pushCur();
    cur = newRec(l, key);
    cur.variantOf = parent;
    lineLabel[key] = 'title';
    afterBlank = false;
    continue;
  }
  if (lab === 'cont' && cur) {
    if (cur.lines.length) cur.lines[cur.lines.length - 1] += ' ' + l;
    else cur.titleRaw += ' ' + l;
    lineLabel[key] = 'cont';
    continue;
  }
  if (lab === 'section') {
    pushCur();
    SECTION_OPEN(catOf(l));
    lineLabel[key] = 'section';
    afterBlank = true;
    continue;
  }
  if (lab === 'title') {
    pushCur();
    cur = newRec(l, key);
    if (pi != null) cur.untagged = untaggedAt.has(pi);
    cur.comments.push(...pendingComments.splice(0));
    lineLabel[key] = 'title';
    afterBlank = false;
    continue;
  }
  if (['ingredient', 'step', 'note', 'group', 'variation', 'info', 'question'].includes(lab)) {
    if (!cur) cur = newRec('(untitled)', null);
    cur.lines.push(l);
    cur.idx.push(key);
    cur.forced[cur.lines.length - 1] = lab;
    afterBlank = false;
    continue;
  }
  if (STYLED && pi != null) {
    if (!cur) cur = newRec('(untitled)', null);
    cur.lines.push(l);
    cur.idx.push(key);
    afterBlank = false;
    continue;
  }
  if (isSectionHeading(l)) {
    pushCur();
    lineLabel[key] = 'section';
    const name = catOf(l);
    SECTION_OPEN(name);
    afterBlank = true;
    continue;
  }
  const next = work.slice(i + 1).map((w) => w.text).find(Boolean);
  const lastLine = cur && cur.lines[cur.lines.length - 1];
  const prevIsStep = !cur || !lastLine || isStepLike(lastLine);
  const titleCased = /^[A-Z][^\s]*(\s+(?:[A-Z][^\s]*|and|of|the|with|w\/|in|a|for|n'))+$/.test(l) && !/[()]/.test(l);
  const prevIsIngredient = lastLine && !isStepLike(lastLine);
  // e.g. "5 Bean Soup": a title that starts with a digit, right after a recipe's steps
  const digitTitle =
    /^\d+\s+[A-Z][A-Za-z'’-]*(\s+[A-Z][A-Za-z'’-]*)*$/.test(l) &&
    !/^\d+\s+(Tsp|Tbs|Tbsp|Oz|Lbs?|Cups?|Cans?|Pkg|Large|Small|Medium)\b/i.test(l) &&
    next !== undefined && QTY_START.test(next) && lastLine && isStepLike(lastLine);
  const forcedSplit = splitBefore.has(l) && cur;
  const mergedTitle = cur && looksLikeTitleAfterStep(l, lastLine, next);
  if (forcedSplit || digitTitle || mergedTitle || (isTitleCandidate(l, next) && (afterBlank || prevIsStep || (prevIsIngredient && titleCased)))) {
    pushCur();
    cur = newRec(l, key);
    lineLabel[key] = 'title';
    afterBlank = false;
    continue;
  }
  if (!cur) cur = newRec('(untitled)', null);
  cur.lines.push(l);
  cur.idx.push(key);
  afterBlank = false;
}
pushCur();

// ---------- 3. cleaning ----------
const FRACTIONS = { '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8' };

// Conservative OCR fixes; returns [cleaned, labels of fixes applied].
function cleanText(text) {
  const changes = [];
  let t = text;
  const rule = (re, rep, label) => {
    const before = t;
    t = t.replace(re, rep);
    if (t !== before) changes.push(label);
  };
  rule(/[¼½¾⅓⅔⅛]/g, (m) => ' ' + FRACTIONS[m] + ' ', 'unicode fraction');
  rule(/(\d)\s*Ib(s?)\b/g, '$1 lb$2', 'Ib→lb');
  rule(/\bIb(s?)\./g, 'lb$1.', 'Ib→lb');
  rule(/\bIrg\b/g, 'lrg', 'Irg→lrg');
  rule(/\btso\./gi, 'tsp.', 'tso→tsp');
  rule(/\b(can|cream|light|dark|sweet) com\b/gi, '$1 corn', 'com→corn');
  rule(/\bcom syrup\b/gi, 'corn syrup', 'com→corn');
  rule(/\b(\d)(\d\/\d)\b/g, '$1 $2', 'fraction spacing');
  rule(/(\d)(oz|lbs?|cups?|tsp|tbs|hrs|minutes?)\b/gi, '$1 $2', 'unit spacing');
  rule(/\s{2,}/g, ' ', 'whitespace');
  rule(/\s+([,;:])/g, '$1', 'punctuation spacing');
  rule(/\.\.+/g, '.', 'double period');
  return [t.trim(), [...new Set(changes)]];
}

// ---------- 4. structured recipe building ----------
const ABBREV = /(\b(?:tbs|tsp|oz|lb|lbs|c|pkg|sm|lg|lrg|med|reg|temp|min|approx|[a-z])|\d)\.$/i;
// "@350°" -> "at 350°F", "400° degrees" -> "400°F", "1hour" -> "1 hour"
function normStep(t) {
  return t
    .replace(/\s*@\s*(\d{3})(?:\s*°)?(?:\s*degrees?\b)?(?![FC]\b)/gi, (all, d) => (+d >= 150 && +d <= 575 ? ` at ${d}°F` : all))
    .replace(/(\d{3})\s*°(?:\s*degrees?\b)?(?![FC]\b)/gi, '$1°F')
    .replace(/(\d)(hours?|hrs?|minutes?|mins?)\b/gi, '$1 $2')
    .replace(/\bat at\b/gi, 'at').replace(/\s{2,}/g, ' ').replace(/\s+([.,;])/g, '$1').trim();
}
function splitSteps(paragraph) {
  const out = [];
  let buf = '';
  for (const p of paragraph.split(/(?<=[.!?])\s+(?=[A-Za-z])/)) {
    buf = buf ? buf + ' ' + p : p;
    if (!ABBREV.test(buf)) {
      out.push(buf);
      buf = '';
    }
  }
  if (buf) out.push(buf);
  return out.map((s) => s.charAt(0).toUpperCase() + s.slice(1));
}

const TAG_RULES = [
  ['chicken', /\bchicken\b/i], ['turkey', /\bturkey\b/i],
  ['beef', /\b(beef|steak|brisket)\b/i], ['pork', /\b(pork|bacon|ham|sausage)\b/i],
  ['lamb', /\blamb\b/i],
  ['seafood', /\b(shrimp|crab|crabmeat|salmon|tuna|fish|oysters?|scallops?|lobster)\b/i],
  ['pasta', /\b(pasta|spaghetti|noodles?|macaroni|lasagna|penne|linguine)\b/i],
  ['rice', /\brice\b/i], ['cheese', /\b(cheese|cheddar|parmesan|mozzarella|ricotta|velveeta)\b/i],
  ['chocolate', /\b(chocolate|cocoa)\b/i], ['peanut-butter', /peanut butter/i],
  ['nuts', /\b(nuts?|pecans?|walnuts?|almonds?|pine\s?nuts?|peanuts?)\b/i],
  ['apple', /\bapples?\b/i], ['banana', /\bbananas?\b/i], ['pumpkin', /\bpumpkin\b/i],
  ['lemon', /\blemons?\b/i], ['eggs', /\beggs?\b/i],
  ['beans', /\b(beans?|lentils|garbanzo|chickpeas?)\b/i],
  ['potato', /\bpotato(es)?\b/i], ['mushroom', /\bmushrooms?\b/i],
  ['contains-alcohol', /\b(beer|wine|rum|brandy|champagne|kalhua|kahlua|vodka|bourbon|whiskey|liqueur)\b/i],
  ['slow-cooker', /crock\s?pot|slow cooker/i], ['microwave', /microwave/i],
];
const SECTION_TAG = {
  'Appetizers and Dips': ['appetizer'], Beef: ['main-dish'], Bread: ['bread'], Soups: ['soup'], Poultry: ['main-dish'],
  Lamb: ['main-dish'], 'Pork & Ham': ['main-dish'], Fish: ['main-dish'],
  'Pasta and Sauces': ['pasta'], 'Pizza, Etc.': ['main-dish'], Vegetarian: ['main-dish'],
  'Vegetables and Side Dishes': ['side-dish', 'vegetable'], 'Breakfast Foods': ['breakfast'],
  'Sweet Breads': ['bread', 'sweet'], 'Coffee Cakes, Morning Rolls and Buns': ['breakfast', 'sweet'],
  'Desserts (Cakes, Pies, Etc.)': ['dessert'], 'Cookies and Brownies': ['dessert', 'cookies'],
  Candy: ['candy', 'sweet'], Beverages: ['drink'],
};

const slugify = (s) =>
  s.toLowerCase().replace(/&/g, 'and').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// RecipeSubsection / Frosting paragraphs are often written "Recipe title | Part" or "Part | Recipe title"; keep the part.
const subsectionName = (text, title) => {
  const t = text.replace(/[:\s]+$/, '');
  const key = slugify(title);
  const near = (x) => { const k = slugify(x); return k && (k === key || key.includes(k) || k.includes(key)); };
  for (const sep of ['|', ' - ', ' – ']) {
    const parts = t.split(sep).map((x) => x.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) continue;
    const [a, b] = parts;
    if (slugify(a) === key) return b;
    if (slugify(b) === key) return a;
    if (near(a) && !near(b)) return b;
    if (near(b) && !near(a)) return a;
    if (sep === '|') return /frosting|topping|glaze|icing|sauce|crust|filling/i.test(b) ? b : /frosting|topping|glaze|icing|sauce|crust|filling/i.test(a) ? a : b;
  }
  return t;
};
const GROUP_LABEL = /^(?!add\b|optional\b|note\b)([A-Za-z][A-Za-z ]{1,25}?)\s*:\s*(.*)$/i;

// Recipes with no directions at all: a plain step or two from the ingredient list and the kind of recipe (always marked low confidence).
function inferSteps(title, section, ings) {
  const names = ings.map((i) => `${i.name} ${i.unit || ''}`).join(' ').toLowerCase();
  const t = `${title} ${section}`.toLowerCase();
  let steps, kind;
  if (/marinade/.test(t)) { kind = 'marinade'; steps = ['Combine all ingredients and mix well.', 'Pour over the meat, cover, and refrigerate to marinate before cooking.']; }
  else if (/batter/.test(t)) { kind = 'batter'; steps = ['Combine all ingredients and stir until smooth.', 'Use to coat food before frying.']; }
  else if (/daiquiri|frozen/.test(t) && /\b(rum|ice)\b/.test(names + t)) { kind = 'frozen drink'; steps = ['Blend all ingredients with ice until smooth.', 'Serve right away.']; }
  else if (section === 'Beverages') { kind = 'drink'; steps = ['Combine all ingredients and chill.', 'Serve cold.']; }
  else { kind = 'mixture'; steps = ['Combine all ingredients and mix well.']; }
  return { steps, reason: `The Word file has no directions for this ${kind}; these steps are a guess from the ingredient list and recipe type. Replace them with the book's directions if it has any.` };
}

const recipes = [];
const usedIds = new Set();
let order = 0;

for (const sec of sections) {
  let secOrder = 0;
  for (const r of sec.recipes) {
    order++;
    secOrder++;
    const flags = [];
    const fixes = new Set();
    const notes = [];
    let title = r.titleRaw;
    let source = null;
    let mm = title.match(/^(.*?)\s*--+\s*(.+)$/);
    if (mm) {
      title = mm[1];
      source = mm[2].trim();
    }
    mm = title.match(/^(.*?)\s+(preheat\b.*|even parts:?)$/i);
    if (mm) {
      title = mm[1];
      notes.push(mm[2].replace(/:$/, '').replace(/^preheat/i, 'Preheat'));
    }
    mm = title.match(/^(.*?)\s*[-–]?\s*((?:makes\b|\d+\s+(?:dozen|sandwiches|servings)).*)$/i);
    if (mm && mm[1]) {
      title = mm[1];
      notes.push(mm[2][0].toUpperCase() + mm[2].slice(1));
    }
    title = title.replace(/\s+/g, ' ').replace(/[:,\s]+$/, '').trim();
    if (title === '(untitled)' && r.lines[0] && r.lines[0].length < 70 && /^[A-Z]/.test(r.lines[0]) && !isStepLike(r.lines[0])) {
      title = r.lines.shift();
      r.titleIdx = r.idx.shift();
      r.kinds.shift();
      lineLabel[r.titleIdx] = 'title';
      flags.push('Title was guessed from the first line; confirm boundaries');
    }
    if (!title || title === '(untitled)') flags.push('No title found');
    if (/\d/.test(title)) flags.push('Title contains numbers/OCR noise: ' + title);

    const ingredients = [];
    const steps = [];
    let group = null;
    let inSteps = false;
    let ingAfterSteps = false;
    const subsections = r.lines.filter((_, k) => r.forced[k] === 'group').length;
    let stepGroup = null;
    let varGroup = null;
    const variations = [], info = [];
    for (let k = 0; k < r.lines.length; k++) {
      const rawLine = r.lines[k];
      let line = rawLine;
      r.kinds[k] = 'ingredient';
      const meta = (SCHEME2 && paraMeta[r.idx[k]]) || {};
      const fl = r.forced[k];
      if (fl === 'variation') {
        group = varGroup = line.replace(/[:\s]+$/, '');
        variations.push(group);
        inSteps = false;
        r.kinds[k] = 'group';
        continue;
      }
      if (fl === 'info') {
        r.kinds[k] = 'note';
        const om = line.match(/^oven\s+(\d{3})\s*°?\s*F?$/i);
        if (om) info.push({ oven: `${om[1]}°F`, text: line });
        else if (/^(makes?|yields?|serves)\b/i.test(line)) info.push({ yield: line });
        else notes.push(line);
        continue;
      }
      if (fl === 'note' && SCHEME2 && /^\(?\s*(makes?|yields?|serves)\b/i.test(line)) { r.kinds[k] = 'note'; info.push({ yield: line.replace(/^\(\s*|\s*\)$/g, '').replace(/\.$/, '') }); continue; }
      if (fl === 'group') {
        // RecipeSubsection: "Cheesecake | Crust", "Cannelloni - cream sauce:", "Filling:" -> group name
        const g = SCHEME2 ? line.replace(/[:\s]+$/, '') : subsectionName(line, title);
        group = g ? g[0].toUpperCase() + g.slice(1) : null;
        inSteps = false;
        r.kinds[k] = 'group';
        continue;
      }
      const gm = r.forced[k] ? null : line.match(GROUP_LABEL);
      if (gm && !isStepLike(gm[1]) ) {
        group = gm[1][0].toUpperCase() + gm[1].slice(1).toLowerCase();
        line = gm[2];
        inSteps = false;
        if (!line) continue;
      }
      // answers typed into the Book check (data/book-answers.json import) replace the text of one line; the original line is kept
      const lineAnswer = (corrections.lineAnswers || {})[slugify(title) + '#' + String(rawLine).toLowerCase().replace(/[^a-z0-9]+/g, '')];
      const [clean, ch] = cleanText(lineAnswer || line);
      ch.forEach((c) => fixes.add(c));
      if (!clean) { r.kinds[k] = 'ignore'; continue; }
      const fk = r.forced[k];
      if (fk === 'note') { r.kinds[k] = 'note'; notes.push(clean); continue; }
      if (fk === 'step') {
        r.kinds[k] = 'step';
        inSteps = true;
        if (SCHEME2) {
          if (varGroup && varGroup !== stepGroup) { steps.push('## ' + varGroup); stepGroup = varGroup; }
          // one Word paragraph is one step in this scheme
          steps.push(meta.whole ? clean.charAt(0).toUpperCase() + clean.slice(1) : clean);
          if (!meta.whole) { steps.pop(); splitSteps(clean).forEach((x) => steps.push(x)); }
          continue;
        }
        if (subsections > 1 && group && group !== stepGroup) { steps.push('## ' + group); stepGroup = group; }
        splitSteps(clean).forEach((s) => steps.push(s));
        continue;
      }
      if (fk === 'ingredient') {
        const rows = parseIngredientLine(meta.alt ? clean.replace(/^or\s+/i, '') : clean, group, line);
        for (const row of rows) {
          if (meta.alt && !row.altKind) { row.altKind = 'or'; row._altPrev = true; }
        }
        ingredients.push(...rows);
        continue;
      }
      if (!inSteps && isStepLike(clean)) inSteps = true;
      const looksIngredient =
        QTY_START.test(clean) && clean.length < 70 && !/^\d+\s*(-\s*\d+\s*)?(minutes?|hrs?|hours?|degrees)\b/i.test(clean);
      if (inSteps && looksIngredient) {
        ingredients.push(...parseIngredientLine(clean, group, line));
        ingAfterSteps = true;
      } else if (inSteps) {
        r.kinds[k] = 'step';
        splitSteps(clean).forEach((s) => steps.push(s));
      } else {
        ingredients.push(...parseIngredientLine(clean, group, line));
      }
    }
    let yieldText = info.find((x) => x.yield)?.yield || null;
    for (let i = steps.length - 1; i >= 0; i--) {
      if (/^(makes?|yields?|serves)\b/i.test(steps[i])) {
        yieldText = steps[i];
        steps.splice(i, 1);
      }
    }

    if (r.untagged) flags.push('Ingredients are not tagged in the Word file: split into ingredients and steps by guesswork');
    if (ingredients.length === 0 && !r.variantOf) flags.push('No ingredients detected');
    let inferredSteps = null;
    if (steps.length === 0 && ingredients.length && !r.variantOf) {
      inferredSteps = inferSteps(title, sec.name, ingredients);
      steps.push(...inferredSteps.steps);
      flags.push('No steps in the Word file: simple steps were inferred (low confidence)');
    } else if (steps.length === 0 && !r.variantOf) flags.push('No steps detected');
    if (ingAfterSteps) flags.push('Ingredient lines appear after steps; check order/grouping');
    if (/^(top|add|serve|cook|mix|bake)\b/i.test(title)) flags.push('Title looks like an instruction; recipe boundary may be wrong');
    for (const ing of ingredients) {
      if (!/^[\d\s/.]+\s*(to|-|–)\s*\d/.test(ing.text) && /.\s\d+(\s\d\/\d)?\s*(tsp|tbsp|tbs|cups?|c\.|oz|lbs?)\b/i.test(ing.text))
        flags.push(`Possibly several ingredients on one line: "${ing.text}"`);
      if (/[«»{}|_~^<>\\]|\b\d{4,}\b|\btos\.|\bcom\b|\b\d+ \d{2}\b/.test(ing.text))
        flags.push(`Suspicious OCR text: "${ing.text}"`);
      if (ing.quantity == null && /^\d/.test(ing.text)) flags.push(`Quantity not understood: "${ing.text}"`);
    }
    const lowRows = ingredients.filter((i) => i.confidence === 'low' && !(i.quantity == null && /^\d/.test(i.text)));
    if (lowRows.length) flags.push(`Unsure how to read ${lowRows.length} ingredient line(s): "${lowRows[0].text}"${lowRows.length > 1 ? ' …' : ''}`);
    for (const s of steps)
      if (/[«»{}|_~^\\]|\b\d{4,}\b/.test(s)) flags.push(`Suspicious OCR text in step: "${s.slice(0, 80)}"`);
    if (/[«»{}|_~^\\]/.test(r.titleRaw)) flags.push('Odd characters in title');

    // Merge/split detection: title-like lines hiding in the body of a recipe
    r.lines.forEach((ln, k) => {
      const prev = r.lines[k - 1];
      const wordsOk = ln.split(' ').length >= 2 && ln.split(' ').length <= 7;
      if (
        k > 0 && wordsOk && ln.length < 50 && /^[A-Z0-9]/.test(ln) && !/[.:,;]$/.test(ln) &&
        !isStepLike(ln) && ln.split(' ').filter((w) => /^[A-Z0-9]/.test(w)).length >= Math.ceil(ln.split(' ').length * 0.75) &&
        !/\b(tsp|tbs|oz|lbs?|cups?)\b/i.test(ln) && prev && isStepLike(prev) && r.lines[k + 1]
      )
        flags.push('Possible second recipe starting at "' + ln + '" (not split automatically)');
    });
    if (/^[a-z]/.test(title) || title.split(' ').length > 9 || title.length > 60)
      flags.push('Title looks garbled or too long: ' + title);
    if (ingredients.length > 30) flags.push('Very long ingredient list; may contain two recipes');
    if (steps.length > 40) flags.push('Very long step list; may contain two recipes');

    const rawText = [r.titleRaw === '(untitled)' ? title : r.titleRaw, ...r.lines].join('\n');
    const tags = new Set(SECTION_TAG[sec.name] || []);
    for (const [tag, re] of TAG_RULES) if (re.test(rawText)) tags.add(tag);
    if (/\b(freeze|frozen|freezer)\b/i.test(steps.join(' '))) tags.add('freezable');
    if (/\b(bake|baked|oven|@\s*\d{3})/i.test(rawText)) tags.add('baked');

    let id = slugify(r.variantOf ? `${r.variantOf._title} ${title}` : title) || `recipe-${order}`;
    for (let n = 2; usedIds.has(id); n++) id = `${slugify(title)}-${n}`;
    usedIds.add(id);
    r._id = id; r._title = title;

    const flagList = [...new Set(flags)];
    recipes.push({
      id,
      title,
      category: sec.name,
      categorySlug: slugify(sec.name),
      bookOrder: order,
      orderInCategory: secOrder,
      source,
      yield: yieldText,
      oven: info.find((x) => x.oven)?.oven || undefined,
      variantOf: r.variantOf ? r.variantOf._id : undefined,
      variantTitle: r.variantOf ? title : undefined,
      inferredSteps: inferredSteps ? { confidence: 'low', reason: inferredSteps.reason } : undefined,
      notes,
      tags: [...tags].sort(),
      ingredients,
      steps,
      // Reserved for later features; intentionally empty in v1.
      servings: null,
      nutrition: null,
      allergens: [],
      substitutions: [],
      remixOf: null,
      needsReview: flagList.length > 0,
      reviewFlags: flagList,
      reviewScore: 0,
      autoFixes: [...fixes],
      rawText,
      untagged: !!r.untagged,
      comments: r.comments.map(({ id, text, author, line, kind }) => ({ id, text, author, line, kind })),
      _src: { titleIdx: r.titleIdx ?? null, idx: r.idx, kinds: r.kinds },
    });
  }
}

for (const v of recipes.filter((x) => x.variantOf)) {
  const par = recipes.find((x) => x.id === v.variantOf);
  if (par) (par.variations ||= []).push({ id: v.id, title: v.variantTitle });
  v.title = v.variantTitle;
}

// ---------- 5. corrections, scoring, outputs ----------
const FLAG_WEIGHTS = [
  [/^No title|^Possible second|^Title looks|^Title was guessed|^Very long/, 5],
  [/^No ingredients/, 5],
  [/^Book check/, 2],
  [/^Title contains/, 3],
  [/^Ingredient lines appear after/, 3],
  [/^Possibly several|^Quantity not understood|^No steps/, 2],
  [/./, 1],
];
const score = (flags) => flags.reduce((n, f) => n + FLAG_WEIGHTS.find(([re]) => re.test(f))[1], 0);
const ingLine = (i) => (i.group ? i.group + ': ' : '') + i.text;
// Corrections may list ingredients as text lines (re-parsed) or as row objects (older rows are migrated).
const parseIngLines = (arr) =>
  arr.flatMap((l) => {
    if (l && typeof l === 'object') {
      const m = migrateRow(l);
      const row = rowFromFields(m);
      if (m._altTargetName) row._altTargetName = m._altTargetName;
      return [row];
    }
    const gm = l.match(/^([A-Za-z][A-Za-z ]{1,25}?):\s*(.+)$/);
    return parseIngredientLine(cleanText(gm ? gm[2] : l)[0], gm ? gm[1] : null, l);
  });
const editable = (i) => compactRow(i);

// Per-line proposal for the structure sheet (data/structure-lines.json): what each source line became.
{
  const byLine = new Map();
  const secOf = new Map();
  for (const sec of sections) for (const r of sec.recipes) secOf.set(r, sec.name);
  for (const r of recipes) {
    const src = r._src; if (!src) continue;
    if (src.titleIdx != null) byLine.set(src.titleIdx, { label: 'title', recipe: r.id, flag: '' });
    src.idx.forEach((k, n) => byLine.set(k, { label: src.kinds[n] === 'ignore' ? 'ignore' : src.kinds[n], recipe: r.id, flag: '' }));
  }
  const strong = /^(No title|Title|Possible second|Very long|No ingredients|No steps|Ingredient lines appear)/;
  for (const r of recipes) {
    const src = r._src; if (!src) continue;
    const fl = r.reviewFlags.filter((f) => strong.test(f));
    if (!fl.length) continue;
    const t = byLine.get(src.titleIdx);
    if (t) t.flag = fl.join('; ');
    for (const f of fl) {
      const m = f.match(/^Possible second recipe starting at "(.*)"/);
      if (m) for (const [k, v] of byLine) if (v.recipe === r.id && v.label !== 'title' && (work.find((w) => w.i === k)?.text || '') === m[1]) v.flag = 'might be a new recipe title';
    }
  }
  const out = [];
  for (const w of work) {
    if (!w.text) continue;
    const info = byLine.get(w.i);
    const label = lineLabel[w.i] === 'section' ? 'section' : lineLabel[w.i] === 'ignore' ? 'ignore' : lineLabel[w.i] === 'cont' ? 'cont' : info?.label || 'ignore';
    out.push({ line: w.i, label, text: w.text, orig: w.orig, recipe: info?.recipe || '', flag: info?.flag || '' });
  }
  writeFileSync(OUT_LINES, JSON.stringify(out));
  for (const r of recipes) delete r._src;
}

// nameMerges in corrections.json rename an ingredient everywhere, e.g. {"powdered sugar": "confectioners' sugar"}
const nameMerges = corrections.nameMerges || {};
for (const r of recipes)
  for (const i of r.ingredients)
    if (nameMerges[i.name]) {
      i.notes.push(`name merged from "${i.name}"`);
      i.name = nameMerges[i.name];
    }

// Suggestions learned from the owner's own cleanup (data/learned-aliases.json) plus rule-based
// variant/prep extraction. Only auto-parsed rows get these; hand-edited rows replace them later.
const learnedFile = resolve(root, 'data/learned-aliases.json');
const learnedAliases = existsSync(learnedFile) ? JSON.parse(readFileSync(learnedFile, 'utf8')).aliases || {} : {};
for (const r of recipes)
  for (const i of r.ingredients) {
    const al = learnedAliases[i.name];
    const why = [];
    if (al && al.name !== i.name) {
      why.push(`name "${i.name}" → "${al.name}"`);
      i.name = al.name;
      if (al.variant && !i.variant) { i.variant = al.variant; why.push(`variant: ${al.variant}`); }
    }
    const sg = suggestFromName(i);
    if (sg) {
      i.name = sg.name;
      if (sg.variant && !i.variant) i.variant = sg.variant;
      if (sg.prep && !i.prep) i.prep = sg.prep;
      why.push(sg.why);
    }
    if (why.length) i.learned = why;
  }

const applied = [];
for (const r of recipes) assignRowIds(r.ingredients);
for (const r of recipes) r.base = { title: r.title, ingredients: r.ingredients.map(editable), steps: [...r.steps] };
// Recipes created in the review page by moving rows/steps out of another recipe
for (const [nid, c] of Object.entries(corrections.recipes || {})) {
  if (!c.new || recipes.some((x) => x.id === nid)) continue;
  const at = recipes.findIndex((x) => x.id === c.after);
  const parent = recipes[at] || recipes[recipes.length - 1];
  recipes.splice(recipes.indexOf(parent) + 1, 0, {
    ...parent, id: nid, title: c.title || nid, ingredients: [], steps: [], notes: [], tags: [...parent.tags], reviewFlags: [], needsReview: false,
    autoFixes: [], rawText: `(split out of "${parent.title}" in the review page; original text below)\n${parent.rawText}`, base: { title: '', ingredients: [], steps: [] },
    splitFrom: parent.id,
  });
}
// The Word file is the owner's hand-cleaned source. A correction that replaces ingredients/steps is only kept while the
// recipe's source text is the same as in the previous parse; otherwise it is archived (never deleted) and listed in the report.
const baselineFile = resolve(root, 'data/previous-parse.json');
const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')).recipes : [];
const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const archivedNow = [];
{
  let changed = false;
  corrections.archived ||= {};
  const oldRaw = new Map(baseline.map((b) => [b.id, b.rawText]));
  for (const r of recipes) {
    const c = (corrections.recipes || {})[r.id];
    if (!c || c.new || c.delete || !(c.ingredients || c.steps)) continue;
    if (c.src ? c.src === srcHash(r.rawText) : (!oldRaw.has(r.id) || norm(oldRaw.get(r.id)) === norm(r.rawText))) continue;
    corrections.archived[r.id] = { ...(corrections.archived[r.id] || {}), reason: 'Word source text changed since this edit was made', ingredients: c.ingredients, steps: c.steps };
    delete c.ingredients;
    delete c.steps;
    delete c.src;
    if (!Object.keys(c).length) delete corrections.recipes[r.id];
    archivedNow.push({ id: r.id, title: r.title, why: 'source text changed in the cleaned Word file' });
    changed = true;
  }
  for (const id of Object.keys(corrections.recipes || {})) {
    const c = corrections.recipes[id];
    if (recipes.some((r) => r.id === id) || (c.new && recipes.some((r) => r.id === c.after))) continue;
    corrections.archived[id] = { ...(corrections.archived[id] || {}), ...c, reason: 'no recipe with this title in the cleaned Word file' };
    delete corrections.recipes[id];
    const old = baseline.find((b) => b.id === id);
    archivedNow.push({ id, title: old?.title || id, why: 'recipe title no longer exists' });
    changed = true;
  }
  if (changed) {
    writeFileSync(resolve(root, 'data/corrections.backup.json'), readFileSync(CORRECTIONS));
    writeFileSync(CORRECTIONS, JSON.stringify(corrections, null, 2) + '\n');
  }
}
for (const r of [...recipes]) {
  const c = (corrections.recipes || {})[r.id];
  if (!c) continue;
  if (c.delete) {
    recipes.splice(recipes.indexOf(r), 1);
    applied.push(r.id);
    continue;
  }
  if (c.title) r.title = c.title;
  if (c.category) {
    r.category = c.category;
    r.categorySlug = slugify(c.category);
  }
  for (const k of ['source', 'yield', 'notes', 'tags', 'steps']) if (c[k] !== undefined) r[k] = c[k];
  if (c.ingredients) r.ingredients = parseIngLines(c.ingredients);
  if (c.reviewed) {
    r.reviewFlags = [];
    r.needsReview = false;
    r.reviewed = true;
  }
  r.corrected = true;
  applied.push(r.id);
}
// Re-use earlier hand corrections row by row where the same line still exists and the parser is unsure; the archived entry itself is kept.
// Only gaps are filled: old edits were stored as whole rows made with older parser rules, so they must not override a cleaner parse of the owner's tidied text.
const RESTORE_FIELDS = ['quantity', 'quantityMax', 'unit', 'amountMode', 'size'];
let restoredRows = 0;
const restoredRecipes = new Set();
for (const r of recipes) {
  const a = (corrections.archived || {})[r.id];
  if (!a || !a.ingredients || (corrections.recipes || {})[r.id]?.ingredients) continue;
  const byOrig = new Map();
  for (const ar of a.ingredients) if (ar.original && !ar.altKind && !(ar.alternativeTo || []).length) byOrig.set(norm(ar.original), ar);
  for (const row of r.ingredients) {
    const ar = byOrig.get(norm(row.original));
    if (!ar || row.altKind || row.alternativeTo?.length) continue;
    if (row.confidence === 'ok' && !(row.quantity == null && !row.amountMode && ar.quantity != null)) continue;
    const changes = RESTORE_FIELDS.filter((f) => ar[f] !== undefined && JSON.stringify(ar[f] ?? null) !== JSON.stringify(row[f] ?? null) && !(f === 'tags' && !(ar[f] || []).length && !(row[f] || []).length));
    if (!changes.length) continue;
    const from = rowText(row);
    for (const f of changes) row[f] = ar[f];
    row.edited = true;
    row.confidence = 'ok';
    row.fixes = [...(row.fixes || []), { from, to: rowText(row), why: 'filled from your earlier hand correction (same line still in the Word file; the parser was unsure)', confidence: 'high', kind: 'restored' }];
    restoredRows++;
    restoredRecipes.add(r.id);
  }
}
// Ingredient dictionary (name -> family/form/storage/category/allergen tags); new names get a guessed entry marked auto
const dict = existsSync(DICT_FILE) ? JSON.parse(readFileSync(DICT_FILE, 'utf8')) : {};
const usedKeys = new Set();
function entryFor(name, variant) {
  let key = dictKey(name, variant);
  if (!dict[name] || dict[name].auto) dict[name] = guessEntry(name); // hand-edited entries (no auto flag) are kept
  usedKeys.add(name);
  if (variant) {
    const g = guessEntry(name, variant);
    const base = dict[name];
    const differs = ['family', 'storage', 'category'].some((k) => g[k] !== base[k]) || g.tags.join() !== (base.tags || []).join();
    if (dict[key]) usedKeys.add(key);
    else if (differs && g.form) {
      dict[key] = g;
      usedKeys.add(key);
    }
  }
  return lookupEntry(dict, name, variant);
}
// Spelling variants of one ingredient (apple/apples) take the most common spelling everywhere
{
  const counts = new Map();
  for (const r of recipes) for (const row of r.ingredients) if (row.name) counts.set(row.name, (counts.get(row.name) || 0) + 1);
  const merges = pluralMerges([...counts]);
  for (const r of recipes) for (const row of r.ingredients) {
    const to = merges[row.name];
    if (to && !row.edited) {
      const from = row.text || row.original;
      row.name = to; row.text = rowText(row);
      row.fixes = [...(row.fixes || []), { kind: 'name', from, to: row.text, why: `“${to}” is the standard spelling of this ingredient`, confidence: 'high' }];
    }
  }
}
// Link steps to ingredients, derive equipment / combined amounts, and flag suspicious structure
for (const r of recipes) {
  assignRowIds(r.ingredients);
  r.stepFixes = [];
  r.steps = r.steps.map((st, si) => {
    if (isHeader(st)) return st;
    const n = normStep(st);
    if (n !== st) r.stepFixes.push({ step: si, from: st, to: n, why: 'temperatures and spacing written in one standard way', confidence: 'high' });
    return n;
  });
  for (const row of r.ingredients) normalizePrep(row);
  r.ingredients = standardizeRows(r.ingredients);
  assignRowIds(r.ingredients);
  const an = analyzeSteps(r.steps, r.ingredients);
  const plainMarkup = r.steps.filter((m) => !isHeader(m));
  r.stepMarkup = plainMarkup.length !== r.steps.length || plainMarkup.some((m, i) => m !== an.steps[i].text) ? [...r.steps] : undefined;
  r.sections = an.sections;
  r.steps = an.steps.map((x) => x.text);
  r.stepDetails = an.steps.map(({ markup, ...d }) => d);
  r.equipment = an.equipment;
  r.preheat = an.preheat ? an.preheat.text : null;
  r.components = an.components;
  for (const row of r.ingredients) row.usedInSteps = (an.usage.get(row.id) || []).map((u) => u.step);
  r.ingredientTotals = aggregateIngredients(r.ingredients, an.usage);
  const allergens = new Set();
  for (const row of r.ingredients) {
    if (!row.name) continue;
    const e = entryFor(row.name, row.variant);
    row.family = !e.auto ? e.family || row.name : canonBase(e.family || row.name).replace(/^lb\.\s*/, '');
    if (!row.boughtAs) { const h = boughtAsHint(row); if (h) { row.boughtAs = h; row.boughtAsAuto = true; } }
    const pm = prepMeasureNote(row); if (pm) row.prepNote = pm;
    row.form = e.form || '';
    row.storage = e.storage;
    row.category = e.category;
    row.allergens = [...new Set([...(e.tags || []), ...(row.tags || []).filter((t) => ALLERGEN_TAGS.includes(t))])].sort();
    if (!row.altKind) row.allergens.forEach((a) => allergens.add(a));
  }
  r.allergens = [...allergens].sort();
  const real = r.ingredients.filter((i) => !i.altKind && i.name);
  const warn = an.steps.flatMap((x, i) => x.warnings.map((w) => `step ${i + 1}: ${w}`));
  if (!r.reviewed && r.steps.length && real.length >= 8 && an.unused.length >= real.length * 0.6 &&
    !r.steps.some((t) => /\b(remaining|other|rest of the|all|these|the|dry|wet) ingredients|seasonings?\b/i.test(t)))
    r.reviewFlags.push(`${an.unused.length} of ${real.length} ingredients are never mentioned in the steps (possibly a merged recipe)`);
  if (!r.reviewed && warn.length) r.reviewFlags.push(`Step markup problems: ${warn[0]}${warn.length > 1 ? ' …' : ''}`);
  // Word comments are the owner's "check against the physical book" notes: attach to the row they anchor on and keep as flags even if reviewed
  for (const cm of r.comments || []) {
    const hit = cm.kind === 'ingredient' ? r.ingredients.filter((row) => norm(row.original) === norm(cm.line)) : [];
    hit.forEach((row) => (row.comments = [...(row.comments || []), cm.id]));
    cm.rowIds = hit.map((row) => row.id);
    r.reviewFlags.push(cm.kind === 'title' ? `Book check: ${cm.text}` : `Book check at "${cm.line.slice(0, 70)}": ${cm.text}`);
  }
  r.needsReview = r.reviewFlags.length > 0;
}
// Ingredient catalog: one standard entry per base ingredient; edits saved from the editor (corrections.ingredients) win
const catalog = buildCatalog(recipes, corrections.ingredients || {});
const ENRICH_FILE = resolve(root, 'data/ingredient-enrichment.json');
mergeEnrichment(catalog, existsSync(ENRICH_FILE) ? JSON.parse(readFileSync(ENRICH_FILE, 'utf8')) : null, corrections.ingredients || {});
const catById = new Map(catalog.map((e) => [e.id, e]));
for (const r of recipes) {
  const al = new Set();
  for (const row of r.ingredients) {
    if (!row.name) continue;
    applyCatalog(row, catById.get(row.ingredientId));
    if (!row.altKind) (row.allergens || []).forEach((x) => al.add(x));
  }
  r.allergens = [...al].sort();
  const dd = recipeDiets(r, catById);
  r.diets = dd.diets; r.labelCheck = dd.labelCheck;
}
for (const r of recipes) for (const row of r.ingredients) if (row.catalogIssue && !r.reviewed) r.reviewFlags.push(`Ingredient check: ${row.catalogIssue} (“${row.original}”)`);
writeFileSync(resolve(root, 'data/ingredient-catalog.json'), JSON.stringify({ basis: NUTRITION_BASIS, nutrients: NUTRIENTS, ingredients: catalog }, null, 1) + '\n');
writeFileSync(resolve(root, 'site/data/ingredients.json'), JSON.stringify(catalog) + '\n');
const csvq = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
writeFileSync(resolve(root, 'data/ingredient-catalog.csv'), [['id', 'name', 'category', 'storage', 'allergens', 'status', 'used_in_recipes', 'rows', 'common_kinds', 'aliases', 'substitutes', ...NUTRIENTS.map((n) => 'nutrition_' + n), 'still_missing']].concat(catalog.map((e) => [e.id, e.name, e.category, e.storage, e.allergens.join('; '), e.status, e.recipes, e.uses, e.forms.slice(0, 4).join('; '), (e.aliases || []).join('; '), (e.substitutes || []).map((x) => x.name).join('; '), ...NUTRIENTS.map((n) => e.nutrition?.[n] ?? ''), e.missing.join('; ')])).map((r) => r.map(csvq).join(',')).join('\n') + '\n');
{
  const other = catalog.filter((e) => e.category === 'other');
  const nm = catalog.filter((e) => /\d|\?|\bor\b|\(/.test(e.name));
  const noAl = catalog.filter((e) => !e.allergens.length);
  const byCat = {};
  for (const e of catalog) byCat[e.category] = (byCat[e.category] || 0) + 1;
  let md = `# Ingredient catalog\n\nGenerated by scripts/parse-cookbook.mjs from the recipes plus your edits (corrections.json → ingredients). One standard entry per base ingredient ("beef", "cheddar"); recipe rows point to it with \`ingredientId\` and keep their own variant (ground), prep (shredded) and original text.\n\n`;
  md += `- ${catalog.length} ingredients (${catalog.filter((e) => e.status !== 'auto').length} confirmed or added by you)\n- With substitutions: ${catalog.filter((e) => e.substitutes.length).length}\n- With allergens listed: ${catalog.length - noAl.length}; none listed: ${noAl.length} (automatic guess from the name; confirm in the editor's Ingredients list)\n- Nutrition filled in: ${catalog.filter((e) => e.nutrition).length} (basis ${NUTRITION_BASIS}; fields ${NUTRIENTS.join(', ')})\n- Category not decided ("other"): ${other.length}\n- Names that still look unclean: ${nm.length}\n\n## Categories\n\n${Object.entries(byCat).map(([k, v]) => `- ${k}: ${v}`).join('\n')}\n\n`;
  md += `## Category not decided\n\n${other.map((e) => `- ${e.name} (${e.uses})`).join('\n') || 'none'}\n\n## Names that still look unclean\n\n${nm.map((e) => `- ${e.name} (${e.uses})`).join('\n') || 'none'}\n`;
  writeFileSync(resolve(root, 'data/ingredient-catalog.md'), md);
  console.log(`Ingredient catalog: ${catalog.length} ingredients, ${other.length} without category, ${nm.length} unclean names`);
}
recipes.forEach((r, i) => {
  r.bookOrder = i + 1;
  r.reviewScore = score(r.reviewFlags);
});
// Package sizes are computed after all corrections so they see the final rows; original text is never touched
const packageLines = applyPackages(recipes, corrections.packageSizes || {});
for (const r of recipes) r.nutrition = recipeNutrition(r, catById);
const unknownCorrections = Object.keys(corrections.recipes || {}).filter((id) => !recipes.some((r) => r.id === id) && !applied.includes(id));

const catOrder = [];
for (const r of recipes) if (!catOrder.some((c) => c.slug === r.categorySlug)) catOrder.push({ name: r.category, slug: r.categorySlug, count: 0 });
for (const r of recipes) catOrder.find((c) => c.slug === r.categorySlug).count++;
const categories = catOrder;
mkdirSync(dirname(OUT_JSON), { recursive: true });
mkdirSync(dirname(OUT_REPORT), { recursive: true });
const publicRecipes = recipes.map(({ base, ...rest }) => ({
  ...rest,
  origSteps: base.steps,
  ingredients: rest.ingredients.map(({ _altPrev, _altTargetName, ...i }) => i),
}));
for (const k of Object.keys(dict)) if (dict[k].auto && !usedKeys.has(k)) delete dict[k];
writeFileSync(DICT_FILE, JSON.stringify(Object.fromEntries(Object.entries(dict).sort(([a], [b]) => a.localeCompare(b))), null, 1) + '\n');
writeFileSync(
  OUT_JSON,
  JSON.stringify(
    { schemaVersion: 3, amountModes: AMOUNT_MODES, units: UNITS, generatedFrom: 'src/assets/cookbook.docx', recipeCount: recipes.length, categories, recipes: publicRecipes },
    null,
    1
  ) + '\n'
);

writeFileSync(OUT_JSONLD, JSON.stringify(publicRecipes.map(toJsonLd), null, 1) + '\n');

// Flat CSV for Excel/pandas (UTF-8 with BOM)
const csvCell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
const csvRows = [['id', 'title', 'category', 'book_order', 'ingredients', 'steps', 'notes', 'tags', 'equipment', 'flags', 'word_comments', 'review_score', 'raw_text']];
for (const r of recipes)
  csvRows.push([
    r.id, r.title, r.category, r.bookOrder,
    r.ingredients.map(ingLine).join('\n'),
    r.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'),
    [r.source && 'From: ' + r.source, r.yield, ...r.notes].filter(Boolean).join('; '),
    r.tags.join('; '),
    r.equipment.join('; '),
    r.reviewFlags.join(' | '),
    (r.comments || []).map((c) => `${c.text} [${c.line.slice(0, 50)}]`).join(' | '),
    r.reviewScore,
    r.rawText,
  ]);
writeFileSync(OUT_CSV, '\ufeff' + csvRows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n');

// One row per ingredient (qty / unit / ingredient / prep), for pandas or a spreadsheet
const ingRows = [['recipe_id', 'recipe_title', 'row', 'id', 'group', 'quantity', 'quantity_max', 'unit', 'size', 'amount_mode', 'ingredient', 'variant', 'prep', 'tags', 'alt_kind', 'alternative_to', 'note', 'used_in_steps', 'family', 'form', 'storage', 'category', 'allergens', 'original_line', 'confidence', 'notes', 'word_comment', 'package_size', 'package_basis', 'package_note', 'bought_as', 'prep_measure_note']];
for (const r of recipes)
  r.ingredients.forEach((i, n) =>
    ingRows.push([r.id, r.title, n + 1, i.id, i.group, i.quantity, i.quantityMax, i.unit, i.size, i.amountMode, i.name, i.variant, i.prep, (i.tags || []).join('; '), i.altKind, (i.alternativeTo || []).join('; '), i.note, (i.usedInSteps || []).join('; '), i.family, i.form, i.storage, i.category, (i.allergens || []).join('; '), i.original, i.confidence, i.notes.join('; '), (i.comments || []).map((id) => (recipes.find((x) => x.id === r.id).comments.find((c) => c.id === id) || {}).text).join(' | '), i.pkg ? i.pkg.size : '', i.pkg ? i.pkg.basis : '', i.pkg ? i.pkg.note : '', i.boughtAs || '', i.prepNote || ''])
  );
writeFileSync(OUT_ING_CSV, '\ufeff' + ingRows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n');

// Unit / name audit
const allIng = recipes.flatMap((r) => r.ingredients.map((i) => ({ r, i })));
const BLANK = '(blank: plain count)';
const unitCounts = new Map();
for (const { i } of allIng) unitCounts.set(i.unit || BLANK, (unitCounts.get(i.unit || BLANK) || 0) + 1);
const nameCounts = new Map();
for (const { i } of allIng) if (i.name) nameCounts.set(i.name, (nameCounts.get(i.name) || 0) + 1);
const topNames = [...nameCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const merges = suggestMerges(nameCounts);
const lowRows = allIng.filter(({ i }) => i.confidence === 'low');
const pipe = (s) => String(s ?? '').replace(/\|/g, '/');
let audit = `# Ingredient unit and name audit\n\nGenerated by scripts/parse-cookbook.mjs. ${allIng.length} ingredient rows, ${nameCounts.size} distinct ingredient names.\n\n`;
audit += `## Units in use\n\nOnly units from the controlled list appear. Plain counts ("2 eggs") have a blank unit.\n\n| Unit | Rows |\n|---|---|\n`;
audit += [...unitCounts].sort((a, b) => b[1] - a[1]).map(([u, n]) => `| ${u} | ${n} |`).join('\n') + '\n\n';
audit += `Controlled list: ${UNITS.join(', ')}\n\n`;
audit += `## Suggested name merges\n\nTo apply one everywhere, add \`"from": "to"\` under \`nameMerges\` in data/corrections.json and re-run the parser.\n\n`;
audit += merges.slice(0, 150).map((m) => `- \`${m.names[1]}\` (${nameCounts.get(m.names[1])}) → \`${m.names[0]}\` (${nameCounts.get(m.names[0])}): ${m.why}`).join('\n') + '\n\n';
audit += `## Most common ingredient names\n\n` + topNames.slice(0, 60).map(([n, c]) => `- ${n}: ${c}`).join('\n') + '\n\n';
const hintRows = allIng.map(({ r, i }) => ({ r, i, h: rowHints(i) })).filter((x) => x.h.length);
audit += `## Likely OCR unit/quantity fixes (${hintRows.length})\n\nThe review page offers these as one-click suggestions.\n\n` + hintRows.map(({ r, i, h }) => `- ${r.title}: "${i.original}" → ${h.map((x) => x.label).join(' or ')}`).join('\n') + '\n\n';
const fixRows = allIng.filter(({ i }) => i.fixes && i.fixes.length);
audit += `## Automatic OCR fixes (${fixRows.length})\n\nApplied by the parser and re-applied on every run. Edit the row in the review page (or add a corrections entry) to override one.\n\n| Recipe | Original line | Now reads | Why |\n|---|---|---|---|\n` + fixRows.map(({ r, i }) => `| ${pipe(r.title)} | ${pipe(i.original)} | ${pipe(rowText(i))} | ${pipe(i.fixes.map((f) => f.why).join('; '))} |`).join('\n') + '\n\n';
audit += `## Lines the parser was not confident about (${lowRows.length})\n\n| Recipe | Original line | Read as | Why |\n|---|---|---|---|\n`;
audit += lowRows
  .map(({ r, i }) => `| ${pipe(r.title)} | ${pipe(i.original)} | ${pipe([i.quantity, i.unit, i.name, i.prep && '(' + i.prep + ')'].filter((x) => x != null && x !== '').join(' '))} | ${pipe(i.notes.join('; '))} |`)
  .join('\n') + '\n';
writeFileSync(OUT_AUDIT, audit);

// Self-contained review page, worst first. The shared libraries are inlined so the page parses exactly like this script.
const inlineLib = () =>
  ['ingredients.mjs', 'dictionary.mjs', 'steps.mjs', 'catalog.mjs']
    .map((f) => readFileSync(resolve(root, 'scripts', f), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, ''))
    .join('\n');
const reviewData = [...recipes].sort((a, b) => b.reviewScore - a.reviewScore || a.bookOrder - b.bookOrder);
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
writeFileSync(
  OUT_REVIEW,
  readFileSync(resolve(root, 'scripts/review-page.html'), 'utf8')
    .replace('/*LIB*/', () => inlineLib())
    .replace('/*DATA*/null', () => safeJson(reviewData))
    .replace('/*DICT*/null', () => safeJson(dict))
    .replace('/*CORRECTIONS*/null', () => safeJson({ splitBefore: corrections.splitBefore || [], nameMerges: corrections.nameMerges || {}, recipes: corrections.recipes || {}, archived: corrections.archived || {}, packageSizes: corrections.packageSizes || {} }))
);

const flagged = recipes.filter((r) => r.needsReview).sort((a, b) => b.reviewScore - a.reviewScore || a.bookOrder - b.bookOrder);
let rep = `# Recipe review report\n\nGenerated by \`scripts/parse-cookbook.mjs\`. ${recipes.length} recipes parsed; ${flagged.length} flagged for review.\n\n`;
rep += `Every recipe keeps its untouched OCR text in \`rawText\` (in \`site/data/recipes.json\`) and shows it on its page under "Original text", so nothing is lost.\n\n`;
rep += `Flagged recipes are listed worst first. For side-by-side review, open data/review.html in a browser.\n\n`;
rep += `## Categories\n\n${categories.map((c) => `- ${c.name}: ${c.count}`).join('\n')}\n\n## Flagged recipes\n\n`;
for (const r of flagged)
  rep += `### ${r.bookOrder}. ${r.title} (${r.category}) – priority ${r.reviewScore}\n${r.reviewFlags.map((f) => `- ${f}`).join('\n')}\n\n`;
const allComments = recipes.flatMap((r) => (r.comments || []).map((c) => ({ ...c, recipe: r.title, bookOrder: r.bookOrder })));
rep += `## Verify against the book: Word comments (${allComments.length})\n\nThe owner's own comments from the Word file, attached to the recipe/line they sit on. They are also shown in review.html and kept in recipes.json, recipes.csv and ingredients.csv.\n\n`;
for (const c of allComments) rep += `- **${c.recipe}**${c.kind === 'title' ? ' (title)' : ` - "${c.line.slice(0, 80)}"`}: ${c.text}${c.author ? ` (${c.author})` : ''}\n`;
const lookups = lookupList(packageLines);
rep += `\n## Package sizes to look up (${lookups.length})\n\nSee data/package-sizes-lookup.md and data/package-sizes.xlsx.\n\n`;
for (const l of lookups) rep += `- ${l.recipe}: "${l.original}"${l.suggest ? ` (guess ${l.suggest})` : ''}${l.flags.length ? ` [${l.flags.join(', ')}]` : ''}\n`;
writeFileSync(OUT_REPORT, rep);

// Import report: what the styled Word file produced and what could not be mapped
const archivedAll = Object.entries(corrections.archived || {}).map(([id, a]) => ({ id, title: (recipes.find((r) => r.id === id) || baseline.find((b) => b.id === id) || {}).title || id, why: a.reason }));
const untagged = recipes.filter((r) => r.untagged);
const mapped = new Set(allComments.map((c) => c.id));
let imp = `# Import report (styled Word file)\n\nSource: src/assets/cookbook.docx. Segmentation follows the Word paragraph styles.\n\n- Recipes identified: **${recipes.length}**\n- Categories: ${categories.length}\n- Word comments attached: ${mapped.size} of ${styled.comments.size}\n- Recipes with no Ingredients-styled paragraph (heuristic fallback): ${untagged.length}\n- Earlier corrections archived (not applied, not lost): ${archivedAll.length}; still applied: ${Object.keys(corrections.recipes || {}).length}\n\n## Recipes per category\n\n${categories.map((c) => `- ${c.name}: ${c.count}`).join('\n')}\n\n## Category names repaired\n\n${categoryFixes.map(([a, b]) => `- "${a}" -> "${b}"`).join('\n') || '- none'}\n\n`;
imp += `## Recipes without Ingredients-styled paragraphs (${untagged.length})\n\nIngredients here were found by the older heuristics and need a glance.\n\n`;
for (const r of untagged) imp += `- ${r.title} (${r.category}): ${r.ingredients.length} ingredients, ${r.steps.length} steps\n`;
imp += `\n## Unmapped / failed\n\n- Comments not attached to a recipe: ${orphanComments.length}\n- Recipes without any ingredients: ${recipes.filter((r) => !r.ingredients.length).map((r) => r.title).join(', ') || 'none'}\n- Corrections ids matching no recipe: ${unknownCorrections.join(', ') || 'none'}\n\n## Archived corrections (kept in corrections.json > archived)\n\n`;
imp += archivedAll.map((a) => `- ${a.title} (${a.id}): ${a.why}`).join('\n') + '\n';
const riIds = new Set(), normIds = new Set();
{
  let curTitle = null;
  for (const p of styled.paragraphs) {
    if (p.style === 'Recipe') curTitle = slugify(p.text);
    else if (p.style === 'Category') curTitle = null;
    else if (curTitle && p.text.trim()) { if (p.style === 'Recipe-Instructions') riIds.add(curTitle); else if (p.style === 'Normal') normIds.add(curTitle); }
  }
}
const recSlug = (r) => r.id.replace(/-\d+$/, '');
const withRI = recipes.filter((r) => riIds.has(recSlug(r))).length;
const normOnly = recipes.filter((r) => !riIds.has(recSlug(r)) && normIds.has(recSlug(r))).length;
const noSteps = recipes.filter((r) => !r.steps.length).length;
const stepFixCount = recipes.reduce((n, r) => n + (r.stepFixes || []).length, 0);
const noteFixCount = recipes.reduce((n, r) => n + r.ingredients.filter((i) => (i.fixes || []).some((f) => f.kind === 'note')).length, 0);
imp += `\n## Instructions and notes (styles-driven)\n\n- Recipes with Recipe-Instructions paragraphs: ${withRI}\n- Recipes whose steps are only Normal paragraphs (heuristics + flags): ${normOnly}\n- Recipes with no steps: ${noSteps}\n- Step texts normalised (temperatures, spacing): ${stepFixCount}\n- Ingredient lines with inline notes read (prep:/preference:/...): ${noteFixCount}\n- Unknown note keywords (kept as a note): ${unknownNoteKeys.size ? [...unknownNoteKeys].map(([k, n]) => k + ' x' + n).join(', ') : 'none'}\n`;
writeFileSync(resolve(root, 'data/import-report.md'), imp);

const answersFile = resolve(root, 'data/book-answers.json');
const bookAnswers = existsSync(answersFile) ? JSON.parse(readFileSync(answersFile, 'utf8')).answers || {} : {};
const bc = buildBookCheck({ recipes, packageLines, answers: bookAnswers });
for (const inf of bc.inferred) { const rr = recipes.find((x) => x.id === inf.recipeId); if (rr) rr.inferred = { ...(rr.inferred || {}), [inf.field]: { value: inf.value, from: inf.from, confidence: inf.confidence } }; }
writeFileSync(resolve(root, 'data/book-check.json'), JSON.stringify({ generatedFrom: 'src/assets/cookbook.docx', recipeCount: recipes.length, questions: bc.questions, inferred: bc.inferred }, null, 1) + '\n');
// Friendly editor page (no login): same corrections store as review.html
const slim = ({ id, title, category, bookOrder, rawText, ingredients, steps, stepMarkup, base, reviewFlags, reviewScore, comments, yield: y, nutrition, diets, labelCheck, variantOf, variations, inferredSteps }) => ({ nutrition, diets, labelCheck, variantOf, variations, inferredSteps, id, title, category, bookOrder, rawText, ingredients, steps, stepMarkup, base, reviewFlags, reviewScore, comments, yield: y });
writeFileSync(
  resolve(root, 'data/editor.html'),
  readFileSync(resolve(root, 'scripts/editor-page.html'), 'utf8')
    .replace('/*LIB*/', () => inlineLib())
    .replace('/*DATA*/null', () => safeJson([...recipes].sort((a, b) => a.bookOrder - b.bookOrder).map(slim)))
    .replace('/*BOOK*/null', () => safeJson(bc.questions.map((q) => ({ recipeId: q.recipeId, id: q.id, kind: q.kind, question: q.question, original: q.original, answered: q.answered }))))
    .replace('/*CORRECTIONS*/null', () => safeJson({ splitBefore: corrections.splitBefore || [], nameMerges: corrections.nameMerges || {}, recipes: corrections.recipes || {}, archived: corrections.archived || {}, packageSizes: corrections.packageSizes || {}, ingredients: corrections.ingredients || {} }))
    .replace('/*CATALOG*/null', () => safeJson(catalog))
);
console.log(`Book check: ${bc.questions.length} questions in ${new Set(bc.questions.map((q) => q.recipeId)).size} recipes`);

// Diff against the previous 245-recipe parse
const prev = JSON.parse(readFileSync(resolve(root, 'data/previous-parse.json'), 'utf8')).recipes;
const pById = new Map(prev.map((p) => [p.id, p]));
const nById = new Map(recipes.map((r) => [r.id, r]));
const added = recipes.filter((r) => !pById.has(r.id));
const removed = prev.filter((p) => !nById.has(p.id));
const words = (t) => new Set(String(t).toLowerCase().match(/[a-z]{3,}/g) || []);
const sim = (a, b) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.max(1, Math.min(A.size, B.size)); };
const catChanged = recipes.filter((r) => pById.has(r.id) && pById.get(r.id).category !== r.category);
let dif = `# Diff against the previous parse (${prev.length} recipes) -> now ${recipes.length}\n\n- Same id in both: ${recipes.length - added.length}\n- New: ${added.length}\n- Gone (title/id changed or removed): ${removed.length}\n\n## Gone\n\n`;
for (const p of removed) { const best = [...added].map((a) => [a, sim(p.title, a.title)]).sort((x, y) => y[1] - x[1])[0]; dif += `- ${p.title} (${p.category})${best && best[1] >= 0.5 ? ` - probably now "${best[0].title}"` : ''}\n`; }
dif += `\n## New\n\n${added.map((a) => `- ${a.title} (${a.category})`).join('\n')}\n\n## Category changed (previous category names were OCR damaged, so many differ only in spelling)\n\n${catChanged.map((r) => `- ${r.title}: ${pById.get(r.id).category} -> ${r.category}`).join('\n') || '- none'}\n`;
writeFileSync(resolve(root, 'data/diff-previous-parse.md'), dif);
if (unknownCorrections.length) console.warn('corrections.json ids not found (ids come from the parsed title): ' + unknownCorrections.join(', '));
console.log(`Wrote ${OUT_CSV} and ${OUT_REVIEW}`);
console.log(`Parsed ${recipes.length} recipes in ${categories.length} categories; ${flagged.length} flagged.`);
