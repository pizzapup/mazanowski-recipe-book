#!/usr/bin/env node
// Parses src/assets/cookbook.docx (2020 OCR text) into site/data/recipes.json
// and a human review report at data/review-report.md. No npm dependencies;
// requires Node 18+ and the `unzip` command.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCX = process.argv[2] || resolve(root, 'src/assets/cookbook.docx');
const OUT_JSON = resolve(root, 'site/data/recipes.json');
const OUT_REPORT = resolve(root, 'data/review-report.md');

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
  /^(mix|add|bake|combine|beat|cook|stir|heat|pour|place|put|melt|brown|bring|boil|simmer|saute|sauté|spread|form|fold|blend|cream|cut|chop|drain|preheat|remove|serve|sprinkle|top|whisk|cover|let|dissolve|in a|in|using|spray|grease|roll|knead|crush|wrap|fry|broil|microwave|set|take|toss|marinate|refrigerate|chill|freeze|dip|drop|fill|line|layer|sift|slice|mash|season|garnish|use|makes?|can be|if|when|after|until|for|to|cool|reduce|continue|do not)\b/i;

const isStepLike = (l) =>
  !QTY_START.test(l) && (STEP_VERBS.test(l) || (l.length > 70 && /[.!)]$/.test(l)));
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
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  if (!l) {
    afterBlank = true;
    continue;
  }
  if (/^\d{4,}$/.test(l)) continue; // stray OCR number such as "38995"
  if (isSectionHeading(l)) {
    pushCur();
    const name = SECTION_FIXES[l] || titleCase(l);
    if (!(sections.length === 1 && curSection.recipes.length === 0 && /^appetizers/i.test(name))) {
      curSection = { name, recipes: [] };
      sections.push(curSection);
    }
    afterBlank = true;
    continue;
  }
  const next = lines.slice(i + 1).find(Boolean);
  const lastLine = cur && cur.lines[cur.lines.length - 1];
  const prevIsStep = !cur || !lastLine || isStepLike(lastLine);
  const titleCased = /^[A-Z][^\s]*(\s+(?:[A-Z][^\s]*|and|of|the|with|w\/|in|a|for|n'))+$/.test(l) && !/[()]/.test(l);
  const prevIsIngredient = lastLine && !isStepLike(lastLine);
  if (isTitleCandidate(l, next) && (afterBlank || prevIsStep || (prevIsIngredient && titleCased))) {
    pushCur();
    cur = { titleRaw: l, lines: [] };
    afterBlank = false;
    continue;
  }
  if (!cur) cur = { titleRaw: '(untitled)', lines: [] };
  cur.lines.push(l);
  afterBlank = false;
}
pushCur();

// ---------- 3. cleaning ----------
const UNIT_MAP = {
  tsp: 'tsp', tsps: 'tsp', tso: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbs: 'tbsp', tbsp: 'tbsp', tbsps: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  c: 'cup', cup: 'cup', cups: 'cup',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  pkg: 'pkg', pkgs: 'pkg', package: 'pkg', packages: 'pkg',
  can: 'can', cans: 'can', box: 'box', bottle: 'bottle', jar: 'jar',
  stick: 'stick', sticks: 'stick', clove: 'clove', cloves: 'clove', pinch: 'pinch',
  qt: 'qt', qts: 'qt', quart: 'qt', quarts: 'qt', pt: 'pt', pint: 'pt', gal: 'gal',
  slice: 'slice', slices: 'slice', dash: 'dash', head: 'head',
};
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
const num = (s) =>
  s
    ? s
        .trim()
        .split(/\s+/)
        .reduce((a, p) => a + (p.includes('/') ? +p.split('/')[0] / +p.split('/')[1] : +p), 0)
    : null;

function parseIngredient(text, group) {
  const m = text.match(
    /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(?:\s*-\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?))?\s*(.*)$/
  );
  const base = { group: group || null, text, quantity: null, quantityMax: null, unit: null, name: text };
  if (!m) return base;
  let rest = m[3].trim();
  let size = null;
  const sm = rest.match(/^\(([^)]*)\)\s*(.*)$/);
  if (sm) {
    size = sm[1];
    rest = sm[2];
  }
  const um = rest.match(/^([A-Za-z]+)\.?\s*(.*)$/);
  let unit = null;
  if (um && UNIT_MAP[um[1].toLowerCase()]) {
    unit = UNIT_MAP[um[1].toLowerCase()];
    rest = um[2];
  }
  return {
    group: group || null,
    text,
    quantity: num(m[1]),
    quantityMax: num(m[2]),
    unit,
    name: rest.replace(/^of\s+/i, '').trim() || text,
    ...(size ? { packageSize: size } : {}),
  };
}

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
      flags.push('Title was guessed from the first line; confirm boundaries');
    }
    if (!title || title === '(untitled)') flags.push('No title found');
    if (/\d/.test(title)) flags.push('Title contains numbers/OCR noise: ' + title);

    const ingredients = [];
    const steps = [];
    let group = null;
    let inSteps = false;
    let ingAfterSteps = false;
    for (const rawLine of r.lines) {
      let line = rawLine;
      const gm = line.match(GROUP_LABEL);
      if (gm && !isStepLike(gm[1]) ) {
        group = gm[1][0].toUpperCase() + gm[1].slice(1).toLowerCase();
        line = gm[2];
        inSteps = false;
        if (!line) continue;
      }
      const [clean, ch] = cleanText(line);
      ch.forEach((c) => fixes.add(c));
      if (!clean) continue;
      if (!inSteps && isStepLike(clean)) inSteps = true;
      const looksIngredient =
        QTY_START.test(clean) && clean.length < 70 && !/^\d+\s*(-\s*\d+\s*)?(minutes?|hrs?|hours?|degrees)\b/i.test(clean);
      if (inSteps && looksIngredient) {
        ingredients.push(parseIngredient(clean, group));
        ingAfterSteps = true;
      } else if (inSteps) {
        splitSteps(clean).forEach((s) => steps.push(s));
      } else {
        ingredients.push(parseIngredient(clean, group));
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
    for (const s of steps)
      if (/[«»{}|_~^\\]|\b\d{4,}\b/.test(s)) flags.push(`Suspicious OCR text in step: "${s.slice(0, 80)}"`);
    if (/[«»{}|_~^\\]/.test(r.titleRaw)) flags.push('Odd characters in title');

    const rawText = [r.titleRaw === '(untitled)' ? title : r.titleRaw, ...r.lines].join('\n');
    const tags = new Set(SECTION_TAG[sec.name] || []);
    for (const [tag, re] of TAG_RULES) if (re.test(rawText)) tags.add(tag);
    if (/\b(freeze|frozen|freezer)\b/i.test(steps.join(' '))) tags.add('freezable');
    if (/\b(bake|baked|oven|@\s*\d{3})/i.test(rawText)) tags.add('baked');

    let id = slugify(title) || `recipe-${order}`;
    for (let n = 2; usedIds.has(id); n++) id = `${slugify(title)}-${n}`;
    usedIds.add(id);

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
      needsReview: flags.length > 0,
      reviewFlags: [...new Set(flags)],
      autoFixes: [...fixes],
      rawText,
    });
  }
}

// ---------- 5. outputs ----------
const categories = sections
  .filter((s) => s.recipes.length)
  .map((s) => ({ name: s.name, slug: slugify(s.name), count: s.recipes.length }));
mkdirSync(dirname(OUT_JSON), { recursive: true });
mkdirSync(dirname(OUT_REPORT), { recursive: true });
writeFileSync(
  OUT_JSON,
  JSON.stringify(
    { schemaVersion: 1, generatedFrom: 'src/assets/cookbook.docx', recipeCount: recipes.length, categories, recipes },
    null,
    1
  ) + '\n'
);

const flagged = recipes.filter((r) => r.needsReview);
let rep = `# Recipe review report\n\nGenerated by \`scripts/parse-cookbook.mjs\`. ${recipes.length} recipes parsed; ${flagged.length} flagged for review.\n\n`;
rep += `Every recipe keeps its untouched OCR text in \`rawText\` (in \`site/data/recipes.json\`) and shows it on its page under "Original text", so nothing is lost.\n\n`;
rep += `## Categories\n\n${categories.map((c) => `- ${c.name}: ${c.count}`).join('\n')}\n\n## Flagged recipes\n\n`;
for (const r of flagged)
  rep += `### ${r.bookOrder}. ${r.title} (${r.category})\n${r.reviewFlags.map((f) => `- ${f}`).join('\n')}\n\n`;
writeFileSync(OUT_REPORT, rep);
console.log(`Parsed ${recipes.length} recipes in ${categories.length} categories; ${flagged.length} flagged.`);
