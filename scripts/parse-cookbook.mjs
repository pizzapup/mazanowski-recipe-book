#!/usr/bin/env node
// Parses src/assets/cookbook.docx (2020 OCR text) into site/data/recipes.json
// and a human review report at data/review-report.md. No npm dependencies;
// requires Node 18+ and the `unzip` command.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIngredientLine, rowFromFields, migrateRow, compactRow, rowHints, rowText, suggestMerges, UNITS, AMOUNT_MODES } from './ingredients.mjs';
import { analyzeSteps, aggregateIngredients, assignRowIds, isHeader } from './steps.mjs';
import { guessEntry, lookupEntry, dictKey, ALLERGEN_TAGS, STORAGE, CATEGORIES } from './dictionary.mjs';
import { suggestFromName } from './notes.mjs';
import { toJsonLd } from '../site/jsonld.js';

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
const newRec = (titleRaw, titleIdx) => ({ titleRaw, titleIdx, lines: [], idx: [], forced: {}, kinds: [] });
const SECTION_OPEN = (name) => {
  if (!(sections.length === 1 && curSection.recipes.length === 0 && /^appetizers/i.test(name))) {
    curSection = { name, recipes: [] };
    sections.push(curSection);
  }
};
for (let i = 0; i < work.length; i++) {
  const l = work[i].text, key = work[i].i, lab = SO[key]?.label;
  if (!l) {
    afterBlank = true;
    continue;
  }
  if (lab === 'ignore' || (!lab && /^\d{4,}$/.test(l))) { lineLabel[key] = 'ignore'; continue; } // e.g. stray OCR number "38995"
  if (lab === 'cont' && cur) {
    if (cur.lines.length) cur.lines[cur.lines.length - 1] += ' ' + l;
    else cur.titleRaw += ' ' + l;
    lineLabel[key] = 'cont';
    continue;
  }
  if (lab === 'section') {
    pushCur();
    SECTION_OPEN(SECTION_FIXES[l] || (/[a-z]/.test(l) ? l : titleCase(l)));
    lineLabel[key] = 'section';
    afterBlank = true;
    continue;
  }
  if (lab === 'title') {
    pushCur();
    cur = newRec(l, key);
    lineLabel[key] = 'title';
    afterBlank = false;
    continue;
  }
  if (['ingredient', 'step', 'note'].includes(lab)) {
    if (!cur) cur = newRec('(untitled)', null);
    cur.lines.push(l);
    cur.idx.push(key);
    cur.forced[cur.lines.length - 1] = lab;
    afterBlank = false;
    continue;
  }
  if (isSectionHeading(l)) {
    pushCur();
    lineLabel[key] = 'section';
    const name = SECTION_FIXES[l] || titleCase(l);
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
  'Appetizers and Dips': ['appetizer'], Bread: ['bread'], Soups: ['soup'], Poultry: ['main-dish'],
  Lamb: ['main-dish'], 'Pork & Ham': ['main-dish'], Fish: ['main-dish'],
  'Pasta and Sauces': ['pasta'], 'Pizza, Etc.': ['main-dish'], Vegetarian: ['main-dish'],
  'Vegetables and Side Dishes': ['side-dish', 'vegetable'], 'Breakfast Foods': ['breakfast'],
  'Sweet Breads': ['bread', 'sweet'], 'Coffee Cakes, Morning Rolls and Buns': ['breakfast', 'sweet'],
  'Desserts (Cakes, Pies, Etc.)': ['dessert'], 'Cookies and Brownies': ['dessert', 'cookies'],
  Candy: ['candy', 'sweet'], Beverages: ['drink'],
};

const slugify = (s) =>
  s.toLowerCase().replace(/&/g, 'and').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const GROUP_LABEL = /^(?!add\b|optional\b|note\b)([A-Za-z][A-Za-z ]{1,25}?)\s*:\s*(.*)$/i;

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
    for (let k = 0; k < r.lines.length; k++) {
      const rawLine = r.lines[k];
      let line = rawLine;
      r.kinds[k] = 'ingredient';
      const gm = r.forced[k] ? null : line.match(GROUP_LABEL);
      if (gm && !isStepLike(gm[1]) ) {
        group = gm[1][0].toUpperCase() + gm[1].slice(1).toLowerCase();
        line = gm[2];
        inSteps = false;
        if (!line) continue;
      }
      const [clean, ch] = cleanText(line);
      ch.forEach((c) => fixes.add(c));
      if (!clean) { r.kinds[k] = 'ignore'; continue; }
      const fk = r.forced[k];
      if (fk === 'note') { r.kinds[k] = 'note'; notes.push(clean); continue; }
      if (fk === 'step') { r.kinds[k] = 'step'; inSteps = true; splitSteps(clean).forEach((s) => steps.push(s)); continue; }
      if (fk === 'ingredient') { ingredients.push(...parseIngredientLine(clean, group, line)); continue; }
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
    let yieldText = null;
    for (let i = steps.length - 1; i >= 0; i--) {
      if (/^(makes?|yields?|serves)\b/i.test(steps[i])) {
        yieldText = steps[i];
        steps.splice(i, 1);
      }
    }

    if (ingredients.length === 0) flags.push('No ingredients detected');
    if (steps.length === 0) flags.push('No steps detected');
    if (ingAfterSteps) flags.push('Ingredient lines appear after steps; check order/grouping');
    if (/^(top|add|serve|cook|mix|bake)\b/i.test(title)) flags.push('Title looks like an instruction; recipe boundary may be wrong');
    for (const ing of ingredients) {
      if (/.\s\d+(\s\d\/\d)?\s*(tsp|tbsp|tbs|cups?|c\.|oz|lbs?)\b/i.test(ing.text))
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

    let id = slugify(title) || `recipe-${order}`;
    for (let n = 2; usedIds.has(id); n++) id = `${slugify(title)}-${n}`;
    usedIds.add(id);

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
      _src: { titleIdx: r.titleIdx ?? null, idx: r.idx, kinds: r.kinds },
    });
  }
}

// ---------- 5. corrections, scoring, outputs ----------
const FLAG_WEIGHTS = [
  [/^No title|^Possible second|^Title looks|^Title was guessed|^Very long/, 5],
  [/^No ingredients/, 5],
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
// Ingredient dictionary (name -> family/form/storage/category/allergen tags); new names get a guessed entry marked auto
const dict = existsSync(DICT_FILE) ? JSON.parse(readFileSync(DICT_FILE, 'utf8')) : {};
const usedKeys = new Set();
function entryFor(name, variant) {
  let key = dictKey(name, variant);
  if (!dict[name]) dict[name] = guessEntry(name);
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
// Link steps to ingredients, derive equipment / combined amounts, and flag suspicious structure
for (const r of recipes) {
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
    row.family = e.family || row.name;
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
  r.needsReview = r.reviewFlags.length > 0;
}
recipes.forEach((r, i) => {
  r.bookOrder = i + 1;
  r.reviewScore = score(r.reviewFlags);
});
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
const csvRows = [['id', 'title', 'category', 'book_order', 'ingredients', 'steps', 'notes', 'tags', 'equipment', 'flags', 'review_score', 'raw_text']];
for (const r of recipes)
  csvRows.push([
    r.id, r.title, r.category, r.bookOrder,
    r.ingredients.map(ingLine).join('\n'),
    r.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'),
    [r.source && 'From: ' + r.source, r.yield, ...r.notes].filter(Boolean).join('; '),
    r.tags.join('; '),
    r.equipment.join('; '),
    r.reviewFlags.join(' | '),
    r.reviewScore,
    r.rawText,
  ]);
writeFileSync(OUT_CSV, '\ufeff' + csvRows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n');

// One row per ingredient (qty / unit / ingredient / prep), for pandas or a spreadsheet
const ingRows = [['recipe_id', 'recipe_title', 'row', 'id', 'group', 'quantity', 'quantity_max', 'unit', 'size', 'amount_mode', 'ingredient', 'variant', 'prep', 'tags', 'alt_kind', 'alternative_to', 'note', 'used_in_steps', 'family', 'form', 'storage', 'category', 'allergens', 'original_line', 'confidence', 'notes']];
for (const r of recipes)
  r.ingredients.forEach((i, n) =>
    ingRows.push([r.id, r.title, n + 1, i.id, i.group, i.quantity, i.quantityMax, i.unit, i.size, i.amountMode, i.name, i.variant, i.prep, (i.tags || []).join('; '), i.altKind, (i.alternativeTo || []).join('; '), i.note, (i.usedInSteps || []).join('; '), i.family, i.form, i.storage, i.category, (i.allergens || []).join('; '), i.original, i.confidence, i.notes.join('; ')])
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
  ['ingredients.mjs', 'dictionary.mjs', 'steps.mjs']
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
    .replace('/*CORRECTIONS*/null', () => safeJson({ splitBefore: corrections.splitBefore || [], nameMerges: corrections.nameMerges || {}, recipes: corrections.recipes || {} }))
);

const flagged = recipes.filter((r) => r.needsReview).sort((a, b) => b.reviewScore - a.reviewScore || a.bookOrder - b.bookOrder);
let rep = `# Recipe review report\n\nGenerated by \`scripts/parse-cookbook.mjs\`. ${recipes.length} recipes parsed; ${flagged.length} flagged for review.\n\n`;
rep += `Every recipe keeps its untouched OCR text in \`rawText\` (in \`site/data/recipes.json\`) and shows it on its page under "Original text", so nothing is lost.\n\n`;
rep += `Flagged recipes are listed worst first. For side-by-side review, open data/review.html in a browser.\n\n`;
rep += `## Categories\n\n${categories.map((c) => `- ${c.name}: ${c.count}`).join('\n')}\n\n## Flagged recipes\n\n`;
for (const r of flagged)
  rep += `### ${r.bookOrder}. ${r.title} (${r.category}) – priority ${r.reviewScore}\n${r.reviewFlags.map((f) => `- ${f}`).join('\n')}\n\n`;
writeFileSync(OUT_REPORT, rep);
if (unknownCorrections.length) console.warn('corrections.json ids not found (ids come from the parsed title): ' + unknownCorrections.join(', '));
console.log(`Wrote ${OUT_CSV} and ${OUT_REVIEW}`);
console.log(`Parsed ${recipes.length} recipes in ${categories.length} categories; ${flagged.length} flagged.`);
