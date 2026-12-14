// Ingredient dictionary: name -> family / form / storage / category / allergen-relevant tags.
// data/ingredient-dictionary.json holds the entries. The parser fills in every new name with guessEntry()
// (marked "auto": true) and never overwrites an entry a person has edited (no "auto" flag).

export const STORAGE = ['spice cabinet', 'pantry', 'fridge', 'freezer', 'produce', 'counter'];
export const CATEGORIES = [
  'produce', 'meat & seafood', 'dairy & eggs', 'grains & baking', 'canned & jarred', 'oils & condiments',
  'spices & seasonings', 'nuts & seeds', 'sweeteners', 'beverages & alcohol', 'frozen', 'other',
];
export const ALLERGEN_TAGS = ['dairy', 'eggs', 'gluten', 'wheat', 'peanuts', 'tree nuts', 'soy', 'fish', 'shellfish', 'sesame'];

// Forms: the part after/before the core ingredient ("lemon juice" -> family lemon, form juice).
const SUFFIX_FORMS = [
  'juice', 'zest', 'peel', 'rind', 'flakes', 'powder', 'extract', 'paste', 'breast', 'breasts', 'thigh', 'thighs', 'wing', 'wings', 'leg', 'legs',
  'drumstick', 'fillet', 'fillets', 'broth', 'stock', 'bouillon', 'oil', 'seed', 'seeds', 'leaves', 'sauce', 'puree', 'chop', 'chops', 'loin', 'roast',
  'steak', 'tenderloin', 'sausage', 'bacon', 'ham', 'syrup', 'chips', 'crumbs', 'noodles', 'flour',
];
const PREFIX_FORMS = ['ground', 'dried', 'fresh', 'canned', 'frozen', 'smoked', 'crushed', 'whole', 'shredded', 'grated', 'powdered', 'minced', 'pickled', 'roasted', 'toasted', 'chopped'];

const T = (re, o) => ({ re, ...o });
// First match wins. storage/category/tags for a name; the order matters (specific before general).
const RULES = [
  T(/\b(bay leaf|bay leave)\b/i, { storage: 'spice cabinet', category: 'spices & seasonings' }),
  T(/\b(caper|kidney|lima|butterscotch|fat)\b/i, { storage: 'pantry', category: 'canned & jarred' }),
  T(/\b(currants?|mandarin|apples?)\b/i, { storage: 'pantry', category: 'produce' }),
  T(/\b(amaretto|kahlua|grand marnier|marnier|burgundy|champagne|7-?up|coke|cola|punch|creamer|eggnog|liqueur|schnapps)\b/i, { storage: 'pantry', category: 'beverages & alcohol' }),
  T(/\b(feta|gouda|monterey|jack|velveeta|swiss|provolone|romano|colby|brie|havarti|asiago|muenster|gruyere)\b/i, { storage: 'fridge', category: 'dairy & eggs' }),
  T(/\b(hamburger|stew meat|fryer|hen|brisket|tenderloin|ground chuck|flank|sirloin|drumstick)\b/i, { storage: 'fridge', category: 'meat & seafood' }),
  T(/\b(horseradish|tabasco|teriyaki|taco sauce|liquid smoke|miracle whip|ranch|catsup|cocktail sauce|rotel|pimento|hominy|lentil|tahini|crisco)\b/i, { storage: 'pantry', category: 'oils & condiments' }),
  T(/\b(oreo|ladyfinger|pretzel|popcorn|bisquick|cornbread|croissant|rotini|pie shell|pastry shell|crepe|baking bar|morsel|caramel|paraffin)\b/i, { storage: 'pantry', category: 'grains & baking' }),
  T(/\b(jalapeno|romaine|chiles?|chilis?|chill)\b/i, { storage: 'produce', category: 'produce' }),
  T(/\b(peanut|almond|apple|cashew|sunflower seed) butter\b/i, { storage: 'pantry', category: 'canned & jarred' }),
  T(/\b(lemon|lime|orange) (juice|zest|peel)\b|\b(juice|zest|peel)\b.*\b(lemon|lime|orange)\b/i, { storage: 'fridge', category: 'produce' }),
  T(/\b(salt|(?:^|(?:black|white|ground|cracked|lemon|cayenne) )pepper\b|peppercorn|paprika|cayenne|cinnamon|nutmeg|cloves?\b(?!\s+garlic)|ginger\s+(?:ground|powder)|allspice|cumin|coriander|turmeric|curry|chili powder|oregano|basil|thyme|rosemary|sage|marjoram|dill|tarragon|bay leaf|bay leaves|parsley flakes|garlic (?:powder|salt)|onion (?:powder|salt|flakes)|seasoning|seasoned|italian seasoning|mustard (?:powder|seed)|cardamom|saffron|fennel seed|poppy seed|celery (?:seed|salt)|red pepper flakes|spice|chives?)\b/i,
    { storage: 'spice cabinet', category: 'spices & seasonings', _fresh: /fresh/ }),
  T(/\b(vanilla|extract|baking (?:powder|soda)|cream of tartar|yeast|cornstarch|corn starch|gelatin|food coloring|cocoa)\b/i, { storage: 'pantry', category: 'grains & baking' }),
  T(/\b(chicken|beef|pork|lamb|turkey|veal|sausage|bacon|ham|chuck|steak|ribs?|roast|meatball|hot dog|frankfurter|pepperoni|salami|prosciutto|venison)\b(?!\s+(?:broth|stock|bouillon|soup))/i, { storage: 'fridge', category: 'meat & seafood' }),
  T(/\b(salmon|tuna|shrimp|crab|lobster|scallop|clam|oyster|cod|haddock|tilapia|fish|anchov\w+|sardine|prawn|mussel)\b/i, { storage: 'fridge', category: 'meat & seafood' }),
  T(/\b(milk|cream|half and half|half-and-half|butter|margarine|cheese|cheddar|parmesan|mozzarella|ricotta|cottage|yogurt|yoghurt|sour cream|cream cheese|buttermilk|whipped|cool whip|egg|eggs|yolks?|egg whites?)\b/i, { storage: 'fridge', category: 'dairy & eggs' }),
  T(/\b(oil|shortening|lard|cooking spray|dressing)\b/i, { storage: 'pantry', category: 'oils & condiments' }),
  T(/\b(broth|stock|bouillon|soup|tomato(?:es)?\s+(?:sauce|paste|puree)|tomato paste|canned|beans?|chili|salsa|pickles?|olives?|ketchup|mustard|mayonnaise|mayo|vinegar|worcestershire|soy sauce|hot sauce|jam|jelly|preserves|peanut butter|relish|capers)\b/i, { storage: 'pantry', category: 'canned & jarred' }),
  T(/\b(sugar|honey|molasses|syrup|maple|sweetener|corn syrup)\b/i, { storage: 'pantry', category: 'sweeteners' }),
  T(/\b(flour|bread|breadcrumb|crumbs|cracker|pasta|noodles?|macaroni|spaghetti|fettuccine|linguine|lasagna|manicotti|rice|oats?|oatmeal|cereal|cornmeal|tortillas?|rolls?|buns?|biscuit|graham|cookie|cookies|pie crust|crust|cake mix|pudding|chocolate|chips|marshmallow|sprinkles)\b/i, { storage: 'pantry', category: 'grains & baking' }),
  T(/\b(walnut|pecan|almond|cashew|peanut|pistachio|hazelnut|macadamia|sesame|sunflower|nuts?|seeds?|coconut)\b/i, { storage: 'pantry', category: 'nuts & seeds' }),
  T(/\b(wine|beer|rum|brandy|sherry|bourbon|vodka|liqueur|whiskey|coffee|tea|juice|cola|soda|water|lemonade|cider)\b/i, { storage: 'pantry', category: 'beverages & alcohol' }),
  T(/\b(frozen|ice cream|sherbet)\b/i, { storage: 'freezer', category: 'frozen' }),
  T(/\b(onion|garlic|shallot|leek|carrot|celery|potato|tomato|lettuce|spinach|cabbage|broccoli|cauliflower|pepper|zucchini|squash|cucumber|mushroom|corn|peas?|bean sprouts|asparagus|beets?|turnip|radish|eggplant|kale|apple|banana|lemon|lime|orange|grape|berry|berries|strawberr\w+|blueberr\w+|raspberr\w+|cherr\w+|peach|pear|plum|pineapple|melon|cranberr\w+|raisin|avocado|mango|herb|parsley|cilantro|mint|ginger|scallion|yam|pumpkin|rhubarb|fruit|vegetable|greens)\b/i, { storage: 'produce', category: 'produce' }),
];
const ALLERGENS = [
  ['dairy', /\b(milk|cream|butter(?!\s*(?:nut|scotch)\b)|buttermilk|cheese|cheddar|parmesan|mozzarella|ricotta|cottage|yogurt|yoghurt|whey|half and half|half-and-half|ghee|margarine|custard|cool whip|whipped topping|pudding)\b/i],
  ['eggs', /\b(eggs?|yolks?|egg whites?|mayonnaise|mayo|meringue)\b/i],
  ['gluten', /\b(flour|bread|breadcrumbs?|crumbs|cracker|pasta|noodles?|macaroni|spaghetti|fettuccine|linguine|lasagna|manicotti|cannelloni|couscous|barley|rye|wheat|semolina|tortillas?|rolls?|buns?|biscuit|graham|cookies?|pie crust|crust|cake mix|soy sauce|worcestershire|beer|oats?|oatmeal|pita|bagel)\b/i],
  ['peanuts', /\bpeanuts?\b/i],
  ['tree nuts', /\b(walnuts?|pecans?|almonds?|cashews?|pistachios?|hazelnuts?|macadamia|pine nuts?|nuts?)\b(?!\s*meg)/i],
  ['soy', /\b(soy|soya|tofu|edamame|miso|tempeh)\b/i],
  ['fish', /\b(salmon|tuna|cod|haddock|tilapia|fish|anchov\w+|sardines?)\b/i],
  ['shellfish', /\b(shrimp|crab|lobster|scallops?|clams?|oysters?|prawns?|mussels?)\b/i],
  ['sesame', /\b(sesame|tahini)\b/i],
];

const FORMS_RE = new RegExp(`^(.+?)\\s+(${SUFFIX_FORMS.join('|')})$`);
const PREFIX_RE = new RegExp(`^(${PREFIX_FORMS.join('|')})\\s+(.+)$`);
const NOT_A_FORM_SPLIT = new Set(['chicken broth', 'beef broth', 'vegetable broth', 'cream cheese', 'sour cream', 'ice cream', 'baking powder', 'baking soda', 'peanut butter', 'cream of tartar', 'soy sauce', 'hot sauce', 'fish sauce', 'worcestershire sauce', 'bbq sauce']);

// A heuristic entry for an ingredient name (with optional variant such as "breast" or "juice").
export function guessEntry(name, variant = '') {
  const n = String(name).toLowerCase();
  const full = `${variant} ${n}`.trim();
  let family = n;
  let form = variant || '';
  let m;
  if (!NOT_A_FORM_SPLIT.has(n) && (m = n.match(FORMS_RE))) {
    family = m[1];
    form = m[2];
  } else if ((m = n.match(PREFIX_RE))) {
    family = m[2];
    form = form || m[1];
  }
  const single = full.split(/\s+/).map((w) => (w.length > 3 ? w.replace(/ies$/, 'y').replace(/(ch|sh|x|ss)es$/, '$1').replace(/([^s])s$/, '$1').replace(/leave$/, 'leaf') : w)).join(' ');
  const rule = RULES.find((r) => r.re.test(full)) || RULES.find((r) => r.re.test(single)) || null;
  const tags = ALLERGENS.filter(([, re]) => re.test(full)).map(([t]) => t);
  // "peanut butter" is peanuts, not dairy; "coconut milk", "almond milk" etc. are not dairy
  const cleaned = tags.filter((t) => !(t === 'dairy' && /\b(peanut|almond|coconut|soy|rice|oat|cashew) (milk|butter|cream)\b|cocoa butter|butter bean|cream of tartar/i.test(full)));
  let storage = rule?.storage || 'pantry';
  if (/\bfresh\b/i.test(full) && rule?.storage === 'spice cabinet') storage = 'produce';
  if (/\b(frozen)\b/i.test(full)) storage = 'freezer';
  return { family, form, storage, category: rule?.category || 'other', tags: cleaned, auto: true };
}

// Entries are keyed by "name (variant)" first, then plain "name".
export function dictKey(name, variant) {
  return variant ? `${name} (${variant})` : name;
}
export function lookupEntry(dict, name, variant) {
  const e = (variant && dict[dictKey(name, variant)]) || dict[name];
  if (!e) return null;
  return { ...e, form: e.form || variant || '' };
}
