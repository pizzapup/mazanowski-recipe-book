// Step markup: links steps to ingredients and records time / equipment / temperature.
// No DOM or Node APIs here: the review page inlines this file (see parse-cookbook.mjs).
import { parseIngredient, singular, fmtQty, rowLabel } from './ingredients.mjs';

/*
Markup inside a step (everything is optional; plain steps work and get auto-detected):
  {olive oil}                 ingredient, by name
  {butter: 3 tbsp}            ingredient with the part used in this step (shows "3 tbsp butter")
  {peppers = red pepper + yellow pepper}   a label covering several ingredients
  {{sauce}}                   a component (something made along the way) used here
  {{peppers + wine -> sauce}} this step turns those into "sauce"
  [d: 5 min]  [u: skillet]  [p: 350F]  [t: 400F]   duration, utensil/dish, preheat, temperature
*/

const norm = (s) =>
  String(s ?? '').toLowerCase().replace(/[“”"‘’]/g, '').replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => norm(s).split(' ').filter(Boolean).map(singular);
const phraseKey = (s) => words(s).join(' ');

// Rows a typed label can refer to: exact name/variant forms first, then word overlap.
export function findRows(label, rows) {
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
  return out.sort((a, b) => a.start - b.start);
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
      raw.push({ t: 'ing', label: (eq ? label : targets.join(' + ')).replace(/\s*\([^)]*$/, ''), ids: [...new Set(ids)], amount, auto: false });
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
      segments.push({ t: 'ing', label: hit.text, ids: hit.ids, amount: null, auto: true });
      pos = hit.end;
    }
    if (pos < seg.v.length) segments.push({ t: 'text', v: seg.v.slice(pos) });
  }
  const plainBits = segments.filter((s) => s.t === 'text').map((s) => s.v).join(' ');
  if (auto) {
    if (!explicit.d) {
      for (const m of plainBits.matchAll(DUR_RE)) durations.push({ ...parseDuration(m[0]), auto: true });
      if (/overnight/i.test(plainBits)) durations.push({ ...parseDuration('overnight'), auto: true });
    }
    if (!explicit.u) for (const m of plainBits.matchAll(UTENSIL_RE)) equipment.push(norm(m[0]));
    if (!explicit.t) {
      for (const m of plainBits.matchAll(TEMP_RE)) temps.push({ ...parseTemp(m[0], /preheat|heat (the )?oven/i.test(plainBits)), auto: true });
    }
  }
  // annotation: component tags after the last piece of prose are shown as small labels, not inline
  let lastTextIdx = -1;
  segments.forEach((s, i) => {
    if (s.t === 'text' && /\w/.test(s.v)) lastTextIdx = i;
    if (s.t === 'ing' && i > lastTextIdx) lastTextIdx = Math.max(lastTextIdx, i);
  });
  segments.forEach((s, i) => {
    if (s.t === 'comp') s.annotation = i > lastTextIdx || s.makes != null;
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
    durations, equipment: uniq(equipment), temps, warnings,
  };
}

// Compile every step and derive usage / equipment / components for a recipe.
export function analyzeSteps(markups, rows, opts) {
  const steps = markups.map((m) => compileStep(m, rows, opts));
  const usage = new Map(); // row id -> [{step, amount}]
  steps.forEach((s, i) =>
    s.refs.forEach((r) => r.ids.forEach((id) => usage.set(id, [...(usage.get(id) || []), { step: i + 1, amount: r.amount?.text || null }])))
  );
  const equipment = [...new Set(steps.flatMap((s) => s.equipment))];
  const comps = new Map();
  steps.forEach((s, i) => {
    for (const u of s.uses) comps.set(u.toLowerCase(), { name: u, madeIn: null, usedIn: [...(comps.get(u.toLowerCase())?.usedIn || []), i + 1], madeIn: comps.get(u.toLowerCase())?.madeIn ?? null });
    if (s.makes) comps.set(s.makes.toLowerCase(), { name: s.makes, usedIn: comps.get(s.makes.toLowerCase())?.usedIn || [], madeIn: i + 1 });
  });
  const preheat = steps.flatMap((s) => s.temps).find((t) => t.preheat && t.value) || null;
  const unused = rows.filter((r) => !r.altKind && r.name && !usage.has(r.id));
  return { steps, usage, equipment, components: [...comps.values()], preheat, unused };
}

// ---- combining the same ingredient used in several rows ----
const VOL = { tsp: 1, tbsp: 3, 'fl oz': 6, cup: 48, pt: 96, qt: 192, gal: 768, ml: 0.2029, l: 202.9 };
const WT = { g: 1, oz: 28.35, lb: 453.6, kg: 1000 };

export function aggregateIngredients(rows, usage = new Map()) {
  const groups = new Map();
  for (const r of rows) {
    if (r.altKind || !r.name) continue;
    const key = phraseKey(r.name) + '|' + phraseKey(r.variant || '');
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
