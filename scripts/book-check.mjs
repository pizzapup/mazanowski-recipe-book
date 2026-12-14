// Builds the plain-language "Book check" question list from the parsed recipes.
// Nothing here changes a recipe. Each question has a stable id (hash of recipe + kind + the exact original line), so answers survive re-parsing.
import { createHash } from 'node:crypto';
import { rowHints, rowText } from './ingredients.mjs';

const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
export const PRIORITY = { 1: 'Important', 2: 'Please check', 3: 'If you have time' };
const NO_AMOUNT_OK = /\b(salt|pepper|water|ice|garnish|oil spray|cooking spray|flour for|sugar for|paprika|cinnamon|nutmeg|parsley|cilantro|basil|oregano|thyme|dill|chives|tabasco|cayenne|vanilla|lemon|lime|butter for|grease|ice cubes)\b/i;

export function buildBookCheck({ recipes, packageLines, answers = {} }) {
  const qs = [];
  const used = new Set();
  const add = (r, kind, key, priority, q) => {
    let id = 'BK-' + createHash('sha1').update(`${r.id}|${kind}|${norm(key)}`).digest('hex').slice(0, 6).toUpperCase();
    for (let n = 2; used.has(id); n++) id = 'BK-' + createHash('sha1').update(`${r.id}|${kind}|${norm(key)}|${n}`).digest('hex').slice(0, 6).toUpperCase();
    used.add(id);
    const a = answers[id];
    qs.push({
      id, recipeId: r.id, recipe: r.title, category: r.category, bookOrder: r.bookOrder, kind, priority,
      original: '', current: '', guess: '', confidence: '', question: '', ...q,
      answer: a?.answer || '', answered: !!a?.answer,
    });
  };
  const byRecipe = new Map(recipes.map((r) => [r.id, r]));
  const titles = new Set(recipes.map((r) => norm(r.title)));
  const lineCommented = new Set();

  for (const r of recipes) {
    // 1. the owner's own Word comments, verbatim
    for (const c of r.comments || []) {
      lineCommented.add(r.id + '|' + norm(c.line));
      add(r, 'comment', c.id + c.text, 1, {
        original: c.line, current: c.kind === 'title' ? r.title : (r.ingredients.find((i) => norm(i.original) === norm(c.line)) ? rowText(r.ingredients.find((i) => norm(i.original) === norm(c.line))) : ''),
        question: `Your Word comment: "${c.text}"`, source: 'Word comment',
      });
    }
    // 1b. questions the owner wrote into the Word file itself (free-text question paragraphs, flagged steps)
    for (const t of r.styleQuestions || []) add(r, 'comment', 'sq' + t, 1, { original: t, question: `Your note in the Word file: "${t}"`, source: 'Word question paragraph' });
    if (r.stepQuestions?.length) add(r, 'comment', 'steps-q', 2, { original: r.stepQuestions.join(' '), question: 'You marked these directions as a question in the Word file. Do they match the book (order and wording)?', source: 'Word question style' });
    // 2. recipe-level gaps
    if (!r.ingredients.length)
      add(r, 'missing-ingredients', 'none', 1, { original: r.title, question: 'No ingredient list was found for this recipe. What are the ingredients (with amounts)?' });
    if (!r.steps.length && r.ingredients.length)
      add(r, 'missing-steps', 'none', 2, { original: r.title, question: 'No directions were found. Does the book give any directions for this recipe? If so, what do they say?' });
    if (r.untagged && r.ingredients.length)
      add(r, 'untagged', 'untagged', 3, { original: r.title, current: `${r.ingredients.length} ingredients, ${r.steps.length} steps (guessed)`, confidence: 'medium', question: 'The ingredients were not marked in the Word file, so we guessed which lines are ingredients and which are directions. Do the lists look right? (Yes / No: what is wrong?)' });
    for (const f of r.reviewFlags || []) {
      const mm = f.match(/^(\d+) of (\d+) ingredients are never mentioned/);
      if (mm && +mm[2] >= 8 && r.steps.length >= 3)
        add(r, 'merged', 'merged', 3, { original: r.title, current: f, question: 'Many ingredients are never used in the directions. Is part of this recipe (or its directions) missing or filed under another recipe? Please check the book.' });
      if (/^Title looks/.test(f)) add(r, 'title', r.title, 2, { original: r.title, question: `Is the title "${r.title}" exactly as printed? If not, what should it be?` });
    }
    if (/\*\*|move to|\(see|\?$/i.test(r.title) && !qs.some((q) => q.recipeId === r.id && q.kind === 'title')) add(r, 'title', r.title, 2, { original: r.title, question: `The title has a note in it ("${r.title}"). What should the title be, and which chapter does it belong in?` });

    // 3. ingredient lines
    const seen = new Map();
    for (const row of r.ingredients) {
      const o = row.original || '';
      const commented = lineCommented.has(r.id + '|' + norm(o));
      const cur = rowText(row);
      const hints = rowHints(row);
      const hintTxt = hints.map((h) => h.label).join('  or  ');
      seen.set(norm(o), (seen.get(norm(o)) || 0) + 1);
      if (row.altKind) continue;
      if (row.notes.some((n) => /^Marked as a question in the Word file/.test(n))) {
        if (!commented) add(r, 'flagged', o, 1, { original: o, current: cur, question: `You marked this line as a question in the Word file. Does it match the book exactly (amount, unit, ingredient)? If not, how is it printed?`, source: 'Word question style' });
        continue;
      }
      const odd = !(row.fixes || []).length && /[«^_*]|\b\d{3,}\b/.test(o.replace(/\b\d+(\.\d+)?\s*(oz|g|ml|°)/gi, '').replace(/\d+°/g, ''));
      const unknownUnit = row.notes.find((n) => /^unknown unit/.test(n));
      const badQty = row.notes.find((n) => /probably an OCR error|range looks wrong/.test(n));
      if (commented) {
        /* the owner's own comment already asks about this line */
      } else if (badQty || odd) {
        add(r, 'quantity', o, 1, { original: o, current: cur, guess: hintTxt, confidence: hintTxt ? 'low' : '', question: hintTxt ? `Is the amount ${hintTxt.replace(/→ ?/g, '')}? Please write the line exactly as printed in the book.` : 'This line has a strange number or character in it. Please write the line exactly as printed in the book.' });
      } else if (unknownUnit) {
        add(r, 'unit', o, 2, { original: o, current: cur, guess: hintTxt, confidence: hintTxt ? 'medium' : 'low', question: `The unit ${unknownUnit.replace(/^unknown unit /, '')} is hard to read. Is it teaspoon, tablespoon, pound, or something else?` });
      } else if (row.notes.some((n) => /no ingredient name|long line without a quantity|very long ingredient name/.test(n))) {
        add(r, 'line', o, 2, { original: o, current: cur, question: 'Is this line one ingredient, a direction, or a note about the recipe? Where does it belong?' });
      } else if (!row.quantity && !row.unit && !row.amountMode && row.name && !NO_AMOUNT_OK.test(row.name) && !NO_AMOUNT_OK.test(o) && o.length < 70 && !/\b(taste|needed|optional|garnish|dash|pinch|handful|splash)\b/i.test(o) && !titles.has(norm(row.name)) && !(row.name.split(' ').length > 3)) {
        add(r, 'missing-amount', o, 2, { original: o, current: cur, question: `How much "${row.name}" is used? The line gives no amount.` });
      }
      for (const f of row.fixes || []) {
        if (f.confidence !== 'medium') continue;
        const m3 = o.match(/^\s*(\d)1(\d)\b/);
        const q = m3
          ? `The amount is printed like "${m3[0].trim()}". Is it ${m3[1]} 1/${m3[2]} or ${m3[1]}/${m3[2]}? (Tick one and correct if neither.)`
          : `We read this line as "${f.to}" (${f.why}). Is that right?`;
        add(r, 'fix', o + f.to, 2, { original: o, current: f.to, guess: m3 ? `${m3[1]} 1/${m3[2]}` : f.to, confidence: 'medium', question: q });
      }
    }
    for (const [k, n] of seen)
      if (n > 1 && k) {
        const same = r.ingredients.filter((x) => norm(x.original) === k && x.name);
        const row = same[0];
        if (row && same.length > 1 && new Set(same.map((x) => rowText(x) + '|' + (x.group || ''))).size === 1) add(r, 'duplicate', k, 3, { original: row.original, current: `appears ${n} times`, question: `This ingredient line appears ${n} times in the recipe. Is it listed twice in the book (for two parts of the recipe), or is one a mistake?` });
      }
    // 4. a direction that looks like an ingredient
    for (const s of r.steps)
      if (/^\s*(\d+(\s\d\/\d|\/\d)?)\s*(cups?|tsp|tbsp|teaspoons?|tablespoons?|oz|lb|cans?|packages?)\b/i.test(s) && s.length < 160)
        add(r, 'step-ingredient', s, 2, { original: s, current: 'listed under the directions', question: 'This looks like an ingredient but it sits in the directions. Is it an ingredient? Which part of the recipe does it belong to?' });
  }

  // 5. package sizes
  for (const l of packageLines) {
    if (l.basis !== 'LOOKUP' && !l.flags.length) continue;
    const r = byRecipe.get(l.recipeId);
    const word = l.container || 'package';
    const partial = l.flags.includes('partial container');
    const sizeWord = l.flags.includes('size word only');
    add(r, 'package', l.original, 3, {
      original: l.original, current: l.size ? `${l.size} ${word}` : '(size not known)', guess: l.suggest || (l.size ? `${l.size}` : ''), confidence: l.suggest ? 'low' : '',
      question: partial ? `How much of the ${word} is used, and how big is the ${word} (in oz)?` : sizeWord ? `The line says only a size word (large/small). How many ounces is the ${word}?` : `How many ounces (or what size) is the ${word} in this line?`,
    });
  }

  // yields stated in the text but not captured
  const inferred = [];
  for (const r of recipes) {
    if (r.yield) continue;
    for (const s of [...r.steps, ...(r.notes || [])]) {
      const m = String(s).match(/^(?:this\s+)?(makes?|yields?|serves?)\s+(?:about\s+)?([^.]{1,40})\.?$/i);
      if (m) { inferred.push({ recipeId: r.id, recipe: r.title, field: 'yield', value: `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2].trim()}`, from: s, confidence: 'high' }); break; }
    }
  }

  const order = (q) => q.bookOrder * 100 + q.priority * 10;
  qs.sort((a, b) => order(a) - order(b) || a.kind.localeCompare(b.kind));
  return { questions: qs, inferred };
}
