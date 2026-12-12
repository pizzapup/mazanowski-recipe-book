// Package/can/bottle/box sizing. Never changes `original`, `quantity`, `unit` or `size`; it only computes a separate `pkg`
// record per container line: { container, count, size, basis, note, flags }.
//   STATED  the line itself says the size ("1 (10.5 oz) can ...")
//   ANSWER  the owner looked it up in the physical book (corrections.packageSizes, saved from the review page)
//   BOOK    the book states this size elsewhere (rules in package-rules.mjs)
//   STD     a common store size, not from the book
//   LOOKUP  unknown/ambiguous: listed in "Package sizes to look up"; `suggest` holds a guess that is NOT applied
import { PACKAGE_RULES } from './package-rules.mjs';

const CONTAINER_RE = /\b(can|cans|package|packages|pkg|pkgs|pkg\.|jar|jars|box|boxes|bottle|bottles|bag|bags|sack|envelope|envelopes|container|containers|carton|cartons|tub)\b/i;
const NORM = (b) => b.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const SIZE_RE = /(\d+(?:\.\d+)?(?:\s*\d\/\d)?|\d\/\d)\s*[- ]?\s*(oz|ounce|ounces|lb|lbs|pound|pounds|ml|liter|litre|l|qt|quart|pt|pint|cup|cups)\b\.?/i;
const UNIT_NAME = { ounce: 'oz', ounces: 'oz', lbs: 'lb', pound: 'lb', pounds: 'lb', liter: 'L', litre: 'L', l: 'L', quart: 'qt', pint: 'pt', cups: 'cup' };

export const packageKey = (recipeId, original) => `${recipeId}#${NORM(original || '')}`;

export function isContainerLine(row) {
  return !row.altKind && !!(row.original && CONTAINER_RE.test(row.original));
}

function statedSize(original, row) {
  if (row.size) return String(row.size);
  // the owner's "(x2 14 oz cans)" / "(1 can = 16 oz)" parentheses state the container size
  const pm = original.match(/\((?:x\s*)?(?:\d+\s*(?:x\s*)?)?(\d+(?:\.\d+)?)\s*(oz|ounces?|lbs?|ml|l)\.?\s*(?:cans?|jars?|packages?|pkgs?|boxes|box|bottles?|bags?|containers?|cartons?)/i) || original.match(/\(\s*\d+\s*(?:large |small )?(?:cans?|jars?|packages?|pkgs?|boxes|box|bottles?|bags?|containers?|cartons?)\s*=\s*(\d+(?:\.\d+)?)\s*(?:to\s*\d+(?:\.\d+)?\s*)?(oz|ounces?|lbs?)/i);
  if (pm) return `${pm[1]} ${UNIT_NAME[pm[2].toLowerCase()] || pm[2].toLowerCase()}`;
  // "1 (10.5 oz) can", "12oz can", "1 10-oz. can", "2 15 oz. cans" - but not a leading plain quantity such as "2 lb. bag"
  const m = original.match(SIZE_RE);
  if (!m) return null;
  const unit = UNIT_NAME[m[2].toLowerCase()] || m[2].toLowerCase();
  return `${m[1].replace(/\s+/g, ' ')} ${unit}`;
}

export function computePackage(recipe, row, answers = {}) {
  if (!isContainerLine(row)) return null;
  const original = row.original;
  const cm = original.match(CONTAINER_RE);
  const normContainer = { cans: 'can', packages: 'package', pkg: 'package', pkgs: 'package', 'pkg.': 'package', jars: 'jar', boxes: 'box', bottles: 'bottle', bags: 'bag', envelopes: 'envelope', containers: 'container', cartons: 'carton' }[cm[1].toLowerCase()] || cm[1].toLowerCase();
  const out = { container: normContainer, count: row.quantity ?? null, size: '', basis: 'LOOKUP', note: '', suggest: '', flags: [] };
  const text = `${row.name || ''} ${original}`.toLowerCase();

  if (/\b(large|small|medium|big|family)\b/i.test(original)) out.flags.push('size word only');
  if (/\bpartial|\bpart of|\bhalf (a |of )?(a |the )?(can|package|box|bag|jar|bottle)|\b1\/[234] (of )?(a |the )?(can|package|box|bag|jar|bottle)|\bremaining\b/i.test(original)) out.flags.push('partial container');
  if (/[^\x00-\x7F]|\bcan-/.test(original) || /\b\d{3,}\b/.test(original.replace(SIZE_RE, ''))) out.flags.push('OCR?');

  const ans = answers[packageKey(recipe.id, original)];
  if (ans && ans.size) return { ...out, container: ans.container || out.container, size: ans.size, basis: 'ANSWER', note: ans.note || 'looked up in the book' };

  const st = statedSize(original, row);
  const rule = PACKAGE_RULES.find((r) => r.match.test(text));
  if (st) return { ...out, size: st, basis: 'STATED', note: rule ? rule.group : '' };
  if (rule) {
    if (rule.basis === 'LOOKUP' || out.flags.includes('size word only') || out.flags.includes('partial container'))
      return { ...out, basis: 'LOOKUP', suggest: rule.size, note: [rule.group, rule.note].filter(Boolean).join(': '), flags: out.flags };
    return { ...out, container: out.container, size: rule.size, basis: rule.basis, note: [rule.group, rule.note].filter(Boolean).join(': ') };
  }
  return { ...out, note: 'No rule for this item' };
}

export function applyPackages(recipes, answers = {}) {
  const lines = [];
  for (const r of recipes)
    for (const row of r.ingredients) {
      const pkg = computePackage(r, row, answers);
      if (pkg) {
        row.pkg = pkg;
        lines.push({ recipe: r.title, recipeId: r.id, rowId: row.id, original: row.original, ...pkg });
      } else delete row.pkg;
    }
  return lines;
}

export const lookupList = (lines) => lines.filter((l) => l.basis === 'LOOKUP' || l.flags.length);
