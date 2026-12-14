// Step markup: links steps to ingredients and records time / equipment / temperature.
// No DOM or Node APIs here: the review page inlines this file (see parse-cookbook.mjs).
import { parseIngredient, singular, fmtQty, rowLabel, canonBase } from './ingredients.mjs';

/*
Markup inside a step (everything is optional; plain steps work and get auto-detected):
  {olive oil}                 ingredient, by name
  {butter: 3 tbsp}            ingredient with the part used in this step (shows "3 tbsp butter")
  {peppers = red pepper + yellow pepper}   a label covering several ingredients
  {{sauce}}                   a component (something made along the way) used here
  {{peppers + wine -> sauce}} this step turns those into "sauce"
  [d: 5 min]  [u: skillet]  [p: 350F]  [t: 400F]   duration, utensil/dish, preheat, temperature
  [x: g:sausage]  [x: d:20 min]  [x: u:skillet]  [x: t:350°F]   an automatic detection the user removed (kept, so it is not added back)
*/

const norm = (s) =>
  String(s ?? '').toLowerCase().replace(/[“”"‘’]/g, '').replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => norm(s).split(' ').filter(Boolean).map(singular);
const phraseKey = (s) => words(s).join(' ');

// Rows a typed label can refer to: exact name/variant forms first, then word overlap.
export function findRows(label, rows) {
  const byId = rows.find((r) => r.id && r.id.toLowerCase() === String(label).trim().toLowerCase());
  if (byId) return [byId]; // {i7} points at one exact row
  const n = phraseKey(label);
  if (!n) return [];
  const real = rows.filter((r) => !r.altKind && r.name);
  const forms = (r) => [r.name, r.variant && `${r.variant} ${r.name}`, r.variant && `${r.name} ${r.variant}`].filter(Boolean).map(phraseKey);
  let hit = real.filter((r) => forms(r)[0] === n);
  if (!hit.length) hit = real.filter((r) => forms(r).includes(n));
  if (!hit.length) {
    const lw = n.split(' ');
    hit = real.filter((r) => {
      const rw = phraseKey(`${r.name} ${r.variant || ''}`).split(' ');
      return lw.every((w) => rw.includes(w)) || phraseKey(r.name).split(' ').every((w) => lw.includes(w));
    });
  }
  return hit;
}

const STOP_HEADS = new Set(['sauce', 'mixture', 'mix', 'water', 'dish', 'pan', 'oil', 'cream', 'pepper', 'cheese']);
// Auto-detect ingredient mentions in plain text. Returns [{start, end, ids, key}], non-overlapping.
export function detectMentions(text, rows) {
  const real = rows.filter((r) => !r.altKind && r.name);
  const heads = new Map();
  for (const r of real) {
    const h = singular(norm(r.name).split(' ').pop());
    heads.set(h, new Set([...(heads.get(h) || []), phraseKey(r.name)]));
  }
  const cands = []; // [phrase, key]
  for (const r of real) {
    const key = phraseKey(r.name) + '|' + phraseKey(r.variant || '');
    const nm = norm(r.name);
    cands.push([nm, key], ...(r.variant ? [[`${norm(r.variant)} ${nm}`, key], [`${nm} ${norm(r.variant)}`, key]] : []));
    const head = norm(r.name).split(' ').pop();
    if (head.length >= 4 && nm.includes(' ') && heads.get(singular(head)).size === 1 && !STOP_HEADS.has(singular(head))) cands.push([head, key]);
  }
  cands.sort((a, b) => b[0].length - a[0].length);
  const taken = [];
  const out = [];
  const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [phrase, key] of cands) {
    if (phrase.replace(/[^a-z]/g, '').length < 3) continue;
    const parts = phrase.split(' ');
    const last = parts.pop();
    const re = new RegExp(`\\b${[...parts.map(esc), esc(last.replace(/(es|s)$/, '')) + '(?:es|s)?'].join('\\s+')}\\b`, 'gi');
    for (let m; (m = re.exec(text)); ) {
      if (!m[0]) { re.lastIndex++; continue; }
      const [start, end] = [m.index, m.index + m[0].length];
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      taken.push([start, end]);
      const ids = real.filter((r) => phraseKey(r.name) + '|' + phraseKey(r.variant || '') === key || key.split('|')[0] === phraseKey(r.name)).map((r) => r.id);
      out.push({ start, end, ids, key, text: m[0] });
    }
  }
  // Second pass: single words that name an ingredient without matching its whole name
  // ("sausage" for "hot Italian sausage roll", "cheese" for Cheddar + Swiss, "meats" for beef + pork).
  const idx = fallbackIndex(real);
  const wre = /[A-Za-z][A-Za-z'-]*/g;
  for (let m; (m = wre.exec(text)); ) {
    const [start, end] = [m.index, m.index + m[0].length];
    if (taken.some(([a, b]) => start < b && end > a)) continue;
    const key = singular(m[0].toLowerCase());
    const ids = idx.lookup(key);
    if (!ids.length) continue;
    taken.push([start, end]);
    out.push({ start, end, ids, key: 'word:' + key, text: m[0] });
  }
  return out.sort((a, b) => a.start - b.start);
}

const SKIP_WORDS = new Set(('brown cool place purpose baking olive extra virgin light dark white black red green hot sweet good quality plus original whole fresh large small medium ' +
  'ground piece chip roll cut mix mixture dry wet cold warm soft hard heavy thick thin self rising instant plain regular lean fat low free style mild sharp lb ib oz can cup tbsp tsp package pkg jar box bottle bag ' +
  'and or the for with all other more some each into over until about then well cook heat bake serve stir top side cover remove add pour drain turn hand time aside bowl dish pan pot').split(' '));
const TAIL_WORDS = new Set(['roll', 'piece', 'cube', 'granule', 'fillet', 'leaf', 'leave', 'stalk', 'clove', 'slice', 'strip', 'halve', 'heart', 'link', 'patty', 'wedge', 'sprig', 'bunch', 'head', 'mix', 'mixture']);
const CUT_WORDS = new Set(['breast', 'thigh', 'leg', 'wing', 'tenderloin', 'drumstick', 'loin', 'chop']);
const CATEGORY_WORDS = (() => {
  const meat = /\b(beef|pork|sausage|bacon|ham|chicken|turkey|lamb|veal|steak|chuck|hot dog|pepperoni|salami|prosciutto|meatball|venison)\b/;
  const spice = /\b(salt|pepper|paprika|cumin|oregano|basil|thyme|garlic powder|onion powder|chili powder|cayenne|cinnamon|nutmeg|rosemary|sage|coriander|curry|allspice|seasoning|parsley flakes|dill)\b/;
  const o = {
    cheese: /\b(cheese|cheddar|mozzarella|parmesan|swiss|feta|provolone|romano|monterey jack|colby|ricotta|velveeta|gouda|brie|american|gruyere)\b/,
    meat, seasoning: spice, spice, herb: /\b(basil|parsley|oregano|thyme|rosemary|sage|cilantro|dill|chives?|mint|tarragon)\b/,
    vegetable: /\b(onion|pepper|carrot|celery|broccoli|zucchini|tomato|mushroom|potato|corn|peas?|beans?|squash|spinach|cabbage|cucumber|lettuce|garlic)\b/,
    nut: /\b(pecan|walnut|almond|cashew|peanut|pistachio|nuts?)\b/, noodle: /\b(noodle|pasta|spaghetti|macaroni|vermicelli|fettuccine|linguine|penne)\b/,
  };
  o.pasta = o.noodle;
  return o;
})();
function coreOf(r) {
  const w = norm(r.name).split(' ').map(singular).filter((x) => x && !/^\d/.test(x) && !SKIP_WORDS.has(x));
  const cut = w.indexOf('in');
  return cut > 0 ? w.slice(0, cut) : w;
}
// word -> ids of the rows it can stand for; ambiguous single words stay unlinked
function fallbackIndex(real) {
  const info = real.map((r) => {
    const name = norm(r.name).split(' ').map(singular).filter((x) => x && !/^\d/.test(x) && !['lb', 'ib', 'oz', 'can'].includes(x));
    const cut = name.indexOf('in');
    const full = (cut > 0 ? name.slice(0, cut) : name);
    const core = coreOf(r);
    const nonTail = full.filter((x) => !TAIL_WORDS.has(x));
    const heads = new Set();
    if (!full.includes('of') && nonTail.length) {
      heads.add(nonTail[nonTail.length - 1]);
      if (nonTail.length > 1 && CUT_WORDS.has(nonTail[nonTail.length - 1])) heads.add(nonTail[0]);
      if (nonTail.length > 1 && nonTail[nonTail.length - 1] === 'cheese') heads.add(nonTail[nonTail.length - 2]);
    }
    return { id: r.id, core, heads, text: norm(`${r.name} ${r.variant || ''}`) };
  });
  const cache = new Map();
  return {
    lookup(key) {
      if (key.length < 3 || SKIP_WORDS.has(key)) return [];
      if (cache.has(key)) return cache.get(key);
      let ids = [];
      const cat = CATEGORY_WORDS[key];
      if (cat) ids = info.filter((i) => cat.test(i.text)).map((i) => i.id);
      else {
        const byHead = info.filter((i) => i.heads.has(key));
        if (byHead.length && byHead.length <= 2) ids = byHead.map((i) => i.id);
        else if (!byHead.length) {
          const byCore = info.filter((i) => i.core.includes(key) && !i.core.includes('of'));
          if (byCore.length === 1) ids = [byCore[0].id];
        }
      }
      cache.set(key, ids);
      return ids;
    },
  };
}

const UTENSILS = [
  'shallow dish', 'baking dish', 'casserole dish', 'casserole', 'baking sheet', 'cookie sheet', 'sheet pan', 'baking pan', 'cake pan',
  'loaf pan', 'muffin tin', 'pie plate', 'dutch oven', 'food processor', 'blender', 'mixer', 'saucepan', 'skillet', 'frying pan', 'stockpot',
  'large pot', 'pot', 'slow cooker', 'crock pot', 'crockpot', 'microwave', 'grill', 'broiler', 'colander', 'whisk', 'rolling pin', 'wire rack',
  'bowl', 'mixing bowl', 'pan', 'dish', 'wok', 'steamer', 'foil', 'parchment',
].sort((a, b) => b.length - a.length);
const UTENSIL_RE = new RegExp(`\\b(?:(?:large|small|medium|heavy|deep|shallow|nonstick|greased|\\d(?:nd|rd|th)?)\\s+)*(?:${UTENSILS.join('|')})\\b`, 'gi');
const DUR_RE = /(?:about\s+|up to\s+|<\s*)?(\d+(?:\s*[-–]\s*\d+)?)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)\b/gi;
const TEMP_RE = /(?:@\s*|at\s+|to\s+)?(\d{3})\s*(?:°|º|degrees?|deg\.?)\s*([FC])?/gi;

function toMinutes(n, unit) {
  const u = unit.toLowerCase();
  return u.startsWith('s') ? n / 60 : u.startsWith('h') ? n * 60 : u.startsWith('d') ? n * 1440 : n;
}
export function parseDuration(t) {
  t = String(t).trim();
  if (/overnight/i.test(t)) return { text: 'overnight', minMinutes: 480, maxMinutes: 720 };
  const m = /(\d+)(?:\s*[-–]\s*(\d+))?\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)\b/i.exec(t);
  if (!m) return { text: t, minMinutes: null, maxMinutes: null };
  const lo = toMinutes(+m[1], m[3]);
  const hi = m[2] ? toMinutes(+m[2], m[3]) : lo;
  const text = `${m[1]}${m[2] ? '-' + m[2] : ''} ${/^h/i.test(m[3]) ? 'hr' : /^s/i.test(m[3]) ? 'sec' : /^d/i.test(m[3]) ? 'day' : 'min'}`;
  return { text: (/</.test(t) ? '<' : '') + text, minMinutes: lo, maxMinutes: hi };
}
function parseTemp(t, preheat) {
  const m = /(\d{3})\s*(?:°|º|degrees?)?\s*([FC])?/i.exec(t);
  return m ? { value: +m[1], unit: (m[2] || 'F').toUpperCase(), preheat, text: `${m[1]}°${(m[2] || 'F').toUpperCase()}` } : { text: t.trim(), preheat };
}

// How a row reads inside a sentence: "lemon" + juice -> "lemon juice", "broth" + chicken -> "chicken broth", "red pepper" + medium -> "red pepper"
const FORM_VARIANTS = new Set(['juice', 'zest', 'flakes', 'powder', 'breast', 'breasts', 'thigh', 'thighs', 'wing', 'wings', 'leg', 'legs', 'paste', 'extract', 'oil', 'sauce', 'canned', 'ground', 'dried', 'fresh', 'frozen', 'smoked']);
const FRONT_NAMES = new Set(['broth', 'stock', 'bouillon', 'soup']);
export function stepName(r) {
  const v = (r.variant || '').toLowerCase();
  if (!v) return r.name;
  if (FRONT_NAMES.has(r.name)) return `${v} ${r.name}`;
  if (['canned', 'ground', 'dried', 'fresh', 'frozen', 'smoked'].includes(v)) return `${v} ${r.name}`;
  return FORM_VARIANTS.has(v) ? `${r.name} ${v}` : r.name;
}
const stripQuotes = (s) => s.replace(/[“”"]/g, '').trim();
const ARROW = /\s*(?:-+>|—+>|–+>|→|=>)\s*/;

// Parse one step's markup into plain text + structure.
export function compileStep(markup, rows, opts = {}) {
  const auto = opts.auto !== false;
  const warnings = [];
  const src = String(markup ?? '').replace(/\{[“”"']*(\{\{[^{}]+\}\})[“”"']*\}/g, '$1');
  const TOK = /\{\{+\s*([^{}]*?)\s*\}+\}|\{\s*([dupt])\s*:\s*([^{}]*)\}|\[\s*([A-Za-z]+)\s*:\s*([^\]]*)\]|\{([^{}]*)\}/g;
  const raw = []; // {t:'text'|'ing'|'comp'|'meta', ...}
  let last = 0;
  const durations = [], equipment = [], temps = [];
  let explicit = { d: false, u: false, t: false };
  const dismissed = new Set(); // [x: g:sausage] / [x: d:20 min] / [x: u:skillet] / [x: t:350°F]: auto-detections the user removed
  for (let m; (m = TOK.exec(src)); ) {
    if (m.index > last) raw.push({ t: 'text', v: src.slice(last, m.index) });
    last = TOK.lastIndex;
    if (m[1] != null) {
      const parts = m[1].split(ARROW);
      const makes = parts.length > 1 ? stripQuotes(parts.pop()) : null;
      const uses = parts.join(' ').split(/\s*[+/]\s*/).map(stripQuotes).filter(Boolean);
      raw.push({ t: 'comp', uses, makes });
    } else if (m[2] || m[4]) {
      const k = (m[2] || m[4]).toLowerCase();
      const v = (m[3] ?? m[5]).trim();
      if (k === 'd' || k === 'duration' || k === 'time') {
        explicit.d = true;
        durations.push(parseDuration(v));
      } else if (k === 'u' || k === 'utensil') {
        explicit.u = true;
        v.split(/\s*[,;]\s*/).filter(Boolean).forEach((x) => equipment.push(norm(x)));
      } else if (k === 'p' || k === 'preheat') {
        explicit.t = true;
        temps.push(parseTemp(v, true));
      } else if (k === 't' || k === 'temp') {
        explicit.t = true;
        temps.push(parseTemp(v, false));
      } else if (k === 'x') {
        dismissed.add(v.toLowerCase());
      } else warnings.push(`Unknown tag "${k}:" (use d: duration, u: utensil, p: preheat, t: temperature)`);
    } else {
      let c = stripQuotes(m[6]);
      let label, targets, amount = null;
      const eq = c.match(/^(.*?)\s*(?:=|;)\s*(.+)$/);
      if (eq) {
        label = eq[1].trim();
        targets = eq[2].split(/\s*(?:\+|,|\band\b)\s*/);
      } else {
        const am = c.match(/^(.*?)\s*[:,]\s*((?:\d|an? |one |half )[^]*)$/i);
        if (am) {
          c = am[1].trim();
          const a = parseIngredient(am[2].trim(), null);
          amount = { quantity: a.quantity, quantityMax: a.quantityMax, unit: a.unit, text: am[2].trim() };
        }
        label = c;
        targets = c.split(/\s*\+\s*/);
      }
      const ids = [];
      for (const t of targets) {
        const found = findRows(t, rows);
        if (!found.length) warnings.push(`No ingredient matches "${t}"`);
        found.forEach((r) => ids.push(r.id));
      }
      let shown = (eq ? label : targets.join(' + ')).replace(/\s*\([^)]*$/, '');
      const idRow = targets.length === 1 && !eq && rows.find((r) => r.id && r.id.toLowerCase() === targets[0].trim().toLowerCase());
      if (idRow) shown = stepName(idRow);
      raw.push({ t: 'ing', label: shown, ids: [...new Set(ids)], amount, auto: false });
    }
  }
  if (last < src.length) raw.push({ t: 'text', v: src.slice(last) });

  // auto-detect inside plain text
  const segments = [];
  const autoRefs = [];
  for (const seg of raw) {
    if (seg.t !== 'text' || !auto) {
      segments.push(seg);
      continue;
    }
    let pos = 0;
    for (const hit of detectMentions(seg.v, rows)) {
      if (hit.start > pos) segments.push({ t: 'text', v: seg.v.slice(pos, hit.start) });
      if (dismissed.has('g:' + hit.text.toLowerCase())) { segments.push({ t: 'text', v: hit.text }); pos = hit.end; continue; }
      segments.push({ t: 'ing', label: hit.text, ids: hit.ids, amount: null, auto: true });
      pos = hit.end;
    }
    if (pos < seg.v.length) segments.push({ t: 'text', v: seg.v.slice(pos) });
  }
  const plainBits = segments.filter((s) => s.t === 'text').map((s) => s.v).join(' ');
  if (auto) {
    if (!explicit.d) {
      for (const m of plainBits.matchAll(DUR_RE)) { const d = parseDuration(m[0]); if (!dismissed.has('d:' + d.text.toLowerCase())) durations.push({ ...d, auto: true }); }
      if (/overnight/i.test(plainBits)) durations.push({ ...parseDuration('overnight'), auto: true });
    }
    if (!explicit.u)
      for (const m of plainBits.matchAll(UTENSIL_RE)) {
        const before = plainBits.slice(Math.max(0, m.index - 12), m.index).toLowerCase();
        // "Whisk together" / "broil or grill" use the word as a verb, not a tool
        if (/^(?:whisk|grill|broiler|microwave|steamer)$/i.test(m[0]) && !/\b(?:the|a|an|on|in|your|under|to|use)\s+$/.test(before)) continue;
        if (!dismissed.has('u:' + norm(m[0]))) equipment.push(norm(m[0]));
      }
    if (!explicit.t) {
      for (const m of plainBits.matchAll(TEMP_RE)) { const t = parseTemp(m[0], /preheat|heat (the )?oven/i.test(plainBits)); if (!dismissed.has((t.preheat ? 'p:' : 't:') + t.text.toLowerCase())) temps.push({ ...t, auto: true }); }
    }
  }
  // annotation: component tags after the last piece of prose are shown as small labels, not inline
  let lastTextIdx = -1;
  segments.forEach((s, i) => {
    if (s.t === 'text' && /\w/.test(s.v)) lastTextIdx = i;
    if (s.t === 'ing' && i > lastTextIdx) lastTextIdx = Math.max(lastTextIdx, i);
  });
  segments.forEach((s, i) => {
    if (s.t !== 'comp') return;
    const prevText = segments.slice(0, i).reverse().find((x) => x.t === 'text' && x.v.trim());
    // a label after the last sentence ("... set aside. {{peppers}}") is an annotation; "with the {{filling}}." is prose
    s.annotation = s.makes != null || (i > lastTextIdx + 0 && (!prevText || /[.!?;:]\s*$/.test(prevText.v))) || (i > lastTextIdx && !prevText);
  });

  const bit = (s) =>
    s.t === 'text' ? s.v : s.t === 'ing' ? (s.amount ? `${s.amount.text} ${s.label}` : s.label) : s.t === 'comp' && !s.annotation ? (s.uses[0] || s.makes || '') : '';
  const text = segments.map(bit).join('').replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
  const refs = segments.filter((s) => s.t === 'ing').map((s) => ({ label: s.label, ids: s.ids, amount: s.amount, auto: s.auto }));
  const comps = segments.filter((s) => s.t === 'comp');
  const uniq = (a) => [...new Set(a)];
  return {
    markup: String(markup ?? ''), text, segments, refs,
    uses: uniq(comps.flatMap((c) => c.uses)), makes: comps.find((c) => c.makes)?.makes ?? null,
    durations, equipment: uniq(equipment).filter((e, _, all) => !all.some((o) => o !== e && o.endsWith(' ' + e))), temps, warnings, dismissed: [...dismissed],
  };
}

// ---- markup-first editing helpers ----
// MK_TOK finds every markup token in a step: {{component}}, {d: ...}, [d: ...] / [u: ...] / [p: ...] / [t: ...] / [x: ...], {ingredient}.
export const MK_TOK = /\{\{+[^{}]*?\}+\}|\{\s*[dupt]\s*:\s*[^{}]*\}|\[\s*[A-Za-z]+\s*:\s*[^\]]*\]|\{[^{}]*\}/g;
// The key stored in [x: ...] for something the user removed: g:<label>, d:<duration>, u:<utensil>, p:/t:<temperature>
export function dismissKey(kind, value) {
  const v = String(value ?? '').trim();
  if (kind === 'd') return 'd:' + parseDuration(v).text.toLowerCase();
  if (kind === 'u') return 'u:' + norm(v);
  if (kind === 'p' || kind === 't') return kind + ':' + parseTemp(v, kind === 'p').text.toLowerCase();
  return 'g:' + v.toLowerCase();
}
// Writes what auto-detection finds into the step text as real markup: ingredients inline as {word}, time/utensil/temperature as
// trailing [d:] [u:] [p:] [t:] tokens. Existing tokens and [x:] dismissals are respected; the original wording is untouched.
// tail:false returns only the inline part (used to place the caret).
export function materialize(markup, rows, { tail = true } = {}) {
  const src = String(markup ?? '');
  if (isHeader(src) || !src.trim()) return src;
  const c = compileStep(src, rows);
  const dis = new Set(c.dismissed);
  const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  // {word} when the word alone finds the same rows; otherwise {word = row + row} so the link is exactly what was detected
  const link = (h) => {
    if (same(findRows(h.text, rows).map((r) => r.id), h.ids)) return `{${h.text}}`;
    const names = h.ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean).map((r) => (!/[{}\[\]=+]/.test(r.name) && same(findRows(r.name, rows).map((x) => x.id), [r.id]) ? r.name : r.id));
    return names.length ? `{${h.text} = ${names.join(' + ')}}` : h.text;
  };
  const wrap = (t) => {
    let o = '', p = 0;
    for (const h of detectMentions(t, rows)) {
      o += t.slice(p, h.start) + (dis.has('g:' + h.text.toLowerCase()) ? h.text : link(h));
      p = h.end;
    }
    return o + t.slice(p);
  };
  let out = '', last = 0;
  for (const m of src.matchAll(MK_TOK)) { out += wrap(src.slice(last, m.index)) + m[0]; last = m.index + m[0].length; }
  out += wrap(src.slice(last));
  if (!tail) return out;
  const has = (re) => re.test(src);
  const add = [];
  if (!has(/[\[{]\s*(?:d|duration|time)\s*:/i)) for (const d of c.durations) if (d.auto) add.push(`[d: ${d.text}]`);
  if (!has(/[\[{]\s*(?:u|utensil)\s*:/i)) for (const e of c.equipment) add.push(`[u: ${e}]`);
  if (!has(/[\[{]\s*(?:p|preheat|t|temp)\s*:/i)) for (const t of c.temps) if (t.auto && t.value) add.push(`[${t.preheat ? 'p' : 't'}: ${t.text}]`);
  if (!add.length) return out;
  const xs = out.match(/(?:\s*\[x:[^\]]*\])+\s*$/);
  return xs ? out.slice(0, xs.index) + ' ' + add.join(' ') + xs[0] : out.trimEnd() + ' ' + add.join(' ');
}

// Fingerprint of a recipe's Word text; exports stamp it so edits are only archived when the Word text really changed after they were made.
export const srcHash = (t) => { let h = 5381; for (const ch of String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '')) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0; return h.toString(36); };

export const isHeader = (m) => /^\s*##\s*\S/.test(String(m ?? ''));
export const headerTitle = (m) => String(m).replace(/^\s*##\s*/, '').trim();

// Compile every step and derive usage / equipment / components / sections for a recipe.
// A markup entry starting with "## " is a section heading, not a step; sections group the steps that follow it.
export function analyzeSteps(markups, rows, opts) {
  const steps = [];
  const sections = [];
  let cur = null;
  let hasHeader = false;
  for (const m of markups) {
    if (isHeader(m)) {
      hasHeader = true;
      cur = { title: headerTitle(m), steps: [] };
      sections.push(cur);
      continue;
    }
    if (!cur) sections.push((cur = { title: '', steps: [] }));
    const c = compileStep(m, rows, opts);
    c.section = sections.indexOf(cur);
    cur.steps.push(steps.length);
    steps.push(c);
  }
  const usage = new Map(); // row id -> [{step, amount}]
  steps.forEach((s, i) =>
    s.refs.forEach((r) => r.ids.forEach((id) => usage.set(id, [...(usage.get(id) || []), { step: i + 1, amount: r.amount?.text || null }])))
  );
  const equipment = [...new Set(steps.flatMap((s) => s.equipment))].filter((e, _, all) => !all.some((o) => o !== e && o.endsWith(' ' + e)));
  const comps = new Map();
  steps.forEach((s, i) => {
    for (const u of s.uses) comps.set(u.toLowerCase(), { name: u, madeIn: comps.get(u.toLowerCase())?.madeIn ?? null, usedIn: [...(comps.get(u.toLowerCase())?.usedIn || []), i + 1] });
    if (s.makes) comps.set(s.makes.toLowerCase(), { name: s.makes, usedIn: comps.get(s.makes.toLowerCase())?.usedIn || [], madeIn: i + 1 });
  });
  const preheat = steps.flatMap((s) => s.temps).find((t) => t.preheat && t.value) || null;
  const unused = rows.filter((r) => !r.altKind && r.name && !usage.has(r.id));
  // per-section ingredient subsets (first use order), with the portion a step names, and what each section makes / needs
  const madeEarlier = new Set();
  const outSections = sections.map((sec, si) => {
    const ing = new Map();
    const produces = [], needs = [], equip = new Set();
    let minutes = 0;
    for (const i of sec.steps) {
      const st = steps[i];
      for (const r of st.refs)
        for (const id of r.ids) {
          const e = ing.get(id) || { id, amounts: [], whole: false };
          if (r.amount) e.amounts.push(r.amount.text);
          else e.whole = true;
          ing.set(id, e);
        }
      if (st.makes) produces.push(st.makes);
      for (const u of st.uses) if (!produces.some((p) => p.toLowerCase() === u.toLowerCase()) && !needs.includes(u)) needs.push(u);
      st.equipment.forEach((e) => equip.add(e));
      const d = st.durations.find((x) => x.maxMinutes != null && x.maxMinutes < 720);
      if (d) minutes += d.maxMinutes;
    }
    return { title: sec.title, steps: sec.steps, ingredients: [...ing.values()].map((e) => ({ id: e.id, amount: e.amounts.length ? e.amounts.join(' + ') : null, whole: e.whole })), produces: [...new Set(produces)], needs, equipment: [...equip], minutes: minutes || null };
  });
  return { steps, usage, equipment, components: [...comps.values()], preheat, unused, sections: hasHeader ? outSections : [], hasSections: hasHeader };
}

// ---- assisted restructure: merge fragment steps and group steps into sections ----
const COMPONENT_NOUNS = 'sauce|filling|marinade|topping|crust|dressing|batter|glaze|stuffing|gravy|syrup|frosting|icing|dough|custard|streusel|crumble|sponge|ganache|roux|salsa|dip|meringue';
const COMP_RE = new RegExp(`\\b(?:(\\w+)\\s+)?(${COMPONENT_NOUNS})\\b`, 'i');
const NOT_ADJ = new Set(['the', 'a', 'an', 'to', 'until', 'in', 'and', 'of', 'with', 'for', 'over', 'into', 'that', 'this', 'your', 'it', 'its', 'remaining', 'reserved', 'hot', 'cold', 'warm', 'add', 'pour', 'stir', 'mix', 'heat', 'half', 'whipped', 'sour', 'heavy', 'cup', 'cups', 'tbsp', 'more', 'some', 'little', 'bit', 'other', 'on', 'or', 'at', 'from', 'then', 'is', 'are', 'ing', 'each', 'both']);
const PREP_VERB = /^(preheat|heat the oven|chop|slice|dice|mince|peel|grate|trim|wash|rinse|thaw|soften|measure|grease|line|cut|shred|pat|season|marinate|combine|whisk|mix|blend|cream|beat|sift)\b/i;
const HEAT_VERB = /^(melt|saut|fry|cook|boil|simmer|brown|bring|heat|bake|roast|broil|grill|steam|sear|toast|reduce|add (?:the )?(?:meat|oil))\b/i;
const FRAGMENT_START = /^(set (?:it |them )?aside|reserve|keep warm|transfer|drain|and\b|remove (?:from|and|to|it|them|the (?:meat|chicken|onions?|peppers|vegetables)))/i;
const FOLLOWUP = /^(stir|cook|simmer|whisk|mix|blend|beat|chill|refrigerate|cool|let|reduce|bring|boil|heat)\b/i;
const ASSEMBLE = /^(to assemble|assemble|layer|arrange|stuff|spoon|pour|spread|place|put|combine|fold|cover|top|sprinkle|mix with|toss)\b/i;
const FINISH = /^(bake|broil|roast|grill|serve|garnish|top with|cut|slice)\b/i;
const wordCount = (t) => t.split(/\s+/).filter(Boolean).length;
const capWords = (t) => t.replace(/\b\w/g, (c) => c.toUpperCase());
const endSentence = (t) => (/[.!?]$/.test(t.trim()) ? t.trim() : t.trim() + '.');

// Joins fragment steps ("Sauté..." + "Remove and set aside.") into the step they belong to.
// items: [{m: markup, c: compiled}]; each result keeps the indexes it came from in `from`.
export function mergeFragments(items, rows, changes = []) {
  const merged = [];
  items.forEach((it, idx) => {
    const prev = merged[merged.length - 1];
    const t = it.c.text;
    const frag = prev && wordCount(t) <= 9 && FRAGMENT_START.test(t) && !/^serve/i.test(t);
    const follow = prev && wordCount(t) <= 7 && it.c.refs.length === 0 && FOLLOWUP.test(t) && /^(add|pour|stir in|melt|combine|mix in|beat)\b/i.test(prev.c.text) && wordCount(prev.c.text) <= 14;
    if (frag || follow) {
      changes.push(`merged "${t}" into "${prev.c.text.slice(0, 50)}${prev.c.text.length > 50 ? '…' : ''}"`);
      const joined = endSentence(prev.m) + ' ' + it.m.trim();
      merged[merged.length - 1] = { m: joined, c: compileStep(joined, rows), parts: (prev.parts || 1) + 1, from: [...prev.from, idx] };
    } else merged.push({ ...it, parts: 1, from: [idx] });
  });
  return merged;
}
export function proposeStructure(markups, rows, opts = {}) {
  const changes = [];
  let items = markups.filter((m) => !isHeader(m)).map((m) => ({ m: String(m), c: compileStep(m, rows) }));
  const hadHeaders = markups.some(isHeader);
  const merged = mergeFragments(items, rows, changes);
  if (hadHeaders) return { steps: markups.filter((m) => !isHeader(m)).length === merged.length ? markups : mergeKeepHeaders(markups, merged), changes, sections: [], note: 'kept your existing section headings' };

  // 2. decide where sections start
  const startsAt = new Map(); // index -> title
  const seen = new Set();
  const made = new Set();
  const name = (m) => {
    const adj = m[1] && !NOT_ADJ.has(m[1].toLowerCase()) ? m[1] + ' ' : '';
    return capWords(adj + m[2]);
  };
  let phase = 'start';
  merged.forEach((it, i) => {
    const t = it.c.text;
    const comp = COMP_RE.exec(t);
    const makes = it.c.makes;
    const uses = it.c.uses.filter((u) => made.has(u.toLowerCase()));
    let title = null;
    if (makes && !made.has(makes.toLowerCase()) && !/^(chicken|peppers?)$/i.test(makes)) title = capWords(makes);
    else if (comp && !seen.has(comp[2].toLowerCase()) && (/^(for|make|prepare|to make)\b/i.test(t) || /^[A-Za-z ]{3,25}:/.test(t) || /\b(?:whisk|mix|combine|stir|blend|beat|cream)\b/i.test(t.split(/[.;]/)[0])) && !/^(pour|spoon|top|cover|serve|spread)\b/i.test(t)) title = name(comp);
    if (comp) seen.add(comp[2].toLowerCase());
    if (makes) made.add(makes.toLowerCase());
    if (!title && /^(to assemble|assemble)\b/i.test(t)) title = 'Assemble';
    else if (!title && phase !== 'assemble' && phase !== 'finish' && ASSEMBLE.test(t) && (uses.length || /\b(sauce|filling|marinade|mixture|noodles|layers?)\b/i.test(t)) && i >= 3) title = 'Assemble';
    else if (!title && phase !== 'finish' && /^(bake|broil|roast|grill)\b/i.test(t) && i >= 3) title = /^bake/i.test(t) ? 'Bake' : /^grill/i.test(t) ? 'Grill' : 'Cook';
    else if (!title && phase !== 'finish' && /^(serve|garnish)\b/i.test(t) && i > 0) title = 'Serve';
    if (title) {
      const key = title.toLowerCase();
      if ([...startsAt.values()].some((v) => v.toLowerCase() === key)) return; // never repeat a title
      startsAt.set(i, title);
      phase = /^assemble/i.test(title) ? 'assemble' : /^(bake|grill|cook|serve)$/i.test(title) ? 'finish' : 'component';
    }
  });
  // leading steps before the first section
  const firstStart = startsAt.size ? Math.min(...startsAt.keys()) : -1;
  if (firstStart > 0) {
    const lead = merged.slice(0, firstStart);
    startsAt.set(0, lead.filter((x) => PREP_VERB.test(x.c.text)).length >= Math.ceil(lead.length / 2) ? 'Prep' : 'Getting started');
  } else if (firstStart === 0) {
    // already titled
  }
  const out = [];
  merged.forEach((it, i) => {
    if (startsAt.has(i) && startsAt.size > 1) out.push('## ' + startsAt.get(i));
    out.push(it.m);
  });
  if (startsAt.size > 1) changes.push(`grouped into ${startsAt.size} sections: ${[...startsAt.values()].join(', ')}`);
  return { steps: out, changes, sections: [...startsAt.values()] };
}
function mergeKeepHeaders(markups, merged) {
  // existing headings are kept; fragment merging inside them is not attempted
  return markups;
}

// ---- combining the same ingredient used in several rows ----
const VOL = { tsp: 1, tbsp: 3, 'fl oz': 6, cup: 48, pt: 96, qt: 192, gal: 768, ml: 0.2029, l: 202.9 };
const WT = { g: 1, oz: 28.35, lb: 453.6, kg: 1000 };

export function aggregateIngredients(rows, usage = new Map()) {
  const groups = new Map();
  for (const r of rows) {
    if (r.altKind || !r.name) continue;
    const key = phraseKey(canonBase(r.name)) + '|' + phraseKey(r.variant || '');
    if (!groups.has(key)) groups.set(key, { key, name: r.name, variant: r.variant || '', rows: [], buckets: new Map(), modes: new Set() });
    const g = groups.get(key);
    g.rows.push(r);
    if (r.amountMode) g.modes.add(r.amountMode);
    if (r.quantity == null) continue;
    const q = (r.quantity + (r.quantityMax ?? r.quantity)) / 2;
    const kind = VOL[r.unit] ? 'vol' : WT[r.unit] ? 'wt' : `n:${r.unit || ''}:${r.size || ''}`;
    const b = g.buckets.get(kind) || { kind, total: 0, units: new Set(), unit: r.unit, size: r.size, ranged: false };
    b.total += (VOL[r.unit] ?? WT[r.unit] ?? 1) * q;
    b.ranged ||= r.quantityMax != null;
    b.units.add(r.unit);
    g.buckets.set(kind, b);
  }
  const out = [];
  for (const g of groups.values()) {
    const lines = [];
    for (const b of g.buckets.values()) {
      if (b.kind === 'vol' || b.kind === 'wt') {
        const table = b.kind === 'vol' ? VOL : WT;
        const units = [...b.units].sort((a, c) => table[c] - table[a]);
        let rest = b.total;
        const parts = [];
        units.forEach((u, i) => {
          const last = i === units.length - 1;
          const n = last ? rest / table[u] : Math.floor((rest / table[u]) * 4 + 1e-6) / 4;
          if (n > 1e-6) parts.push(`${fmtQty(Math.round(n * 1000) / 1000)} ${u}`);
          rest -= n * table[u];
        });
        lines.push(parts.join(' + '));
      } else {
        const n = Math.round(b.total * 1000) / 1000;
        lines.push([fmtQty(n), b.unit, b.size ? `(${b.size})` : ''].filter(Boolean).join(' '));
      }
    }
    const ids = g.rows.map((r) => r.id);
    const steps = [...new Set(ids.flatMap((id) => (usage.get(id) || []).map((u) => u.step)))].sort((a, b) => a - b);
    const sections = [...new Set(g.rows.map((r) => r.group).filter(Boolean))];
    out.push({
      name: g.name, variant: g.variant, label: rowLabel(g), amounts: lines, modes: [...g.modes], rowIds: ids,
      sections, usedInSteps: steps, combined: g.rows.length > 1,
    });
  }
  return out;
}

// Give every row a stable id ("i1", "i2"...), resolving substitution links written by name.
export function assignRowIds(rows) {
  let n = 0;
  for (const r of rows) {
    const m = /^i(\d+)$/.exec(r.id || '');
    if (m) n = Math.max(n, +m[1]);
  }
  const seen = new Set();
  for (const r of rows) {
    if (!r.id || seen.has(r.id)) r.id = 'i' + ++n;
    seen.add(r.id);
  }
  let prevReal = null;
  for (const r of rows) {
    if (r._altPrev) {
      if (prevReal) r.alternativeTo = [prevReal.id];
      delete r._altPrev;
    }
    if (r._altTargetName) {
      r.alternativeTo = findRows(r._altTargetName, rows).map((x) => x.id);
      delete r._altTargetName;
    }
    if (!r.altKind) prevReal = r;
  }
  for (const r of rows) r.alternativeTo = (r.alternativeTo || []).filter((id) => seen.has(id) && id !== r.id);
  return rows;
}
