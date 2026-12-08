// schema.org Recipe JSON-LD (HowToSection / HowToStep) built from a recipe in site/data/recipes.json.
// Shared by the site (download / embedded markup) and scripts/parse-cookbook.mjs (data/recipes.jsonld).

const iso = (min) => {
  if (!min) return undefined;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return 'PT' + (h ? h + 'H' : '') + (m ? m + 'M' : '') || undefined;
};

export function toJsonLd(r) {
  const step = (i) => ({ '@type': 'HowToStep', text: r.steps[i] });
  const secs = r.sections || [];
  const instructions = secs.length
    ? secs.map((s) => ({
        '@type': 'HowToSection',
        name: s.title || 'Steps',
        itemListElement: s.steps.map(step),
      }))
    : r.steps.map((_, i) => step(i));
  const real = r.ingredients.filter((i) => !i.altKind);
  const minutes = secs.reduce((n, s) => n + (s.minutes || 0), 0);
  const o = {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    '@id': r.id,
    name: r.title,
    recipeCategory: r.category,
    keywords: (r.tags || []).join(', ') || undefined,
    recipeYield: r.yield || undefined,
    author: r.source ? { '@type': 'Person', name: r.source } : undefined,
    recipeIngredient: real.map((i) => i.text),
    recipeInstructions: instructions,
    tool: (r.equipment || []).map((e) => ({ '@type': 'HowToTool', name: e })),
    totalTime: iso(minutes),
    // not schema.org, kept for round-tripping the book position and allergen tags
    'x-bookOrder': r.bookOrder,
    'x-allergens': r.allergens && r.allergens.length ? r.allergens : undefined,
  };
  return JSON.parse(JSON.stringify(o));
}
