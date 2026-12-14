// Allergen and diet rules for catalog ingredients (a curated keyword map; everything it decides is "suggested").
//   allergensFor(name, category) -> { tags, check }  tags: FDA big 9 (dairy = milk, eggs, fish, shellfish, tree nuts, peanuts, wheat, soy, sesame) + gluten
//   dietFor(entry)               -> { vegan, vegetarian, glutenFree, dairyFree, nutFree } booleans (true = fits the diet)
// "check" lists reasons a packaged product needs its label read (mixes, sauces, soups, chocolate...), because the
// base ingredient name alone cannot prove it is free of an allergen.

export const BIG_ALLERGENS = ['dairy', 'eggs', 'fish', 'shellfish', 'tree nuts', 'peanuts', 'wheat', 'soy', 'sesame', 'gluten'];
export const DIETS = ['vegan', 'vegetarian', 'gluten-free', 'dairy-free', 'nut-free'];

const R = (tag, inc, exc) => ({ tag, inc, exc });
const RULES = [
  R('dairy', /\b(milk|cream|butter|buttermilk|cheese|cheddar|parmesan|mozzarella|ricotta|cottage|yogurt|yoghurt|whey|half[ -]and[ -]half|ghee|custard|cool whip|whipped topping|whipping|eggnog|ice cream|sherbet|velveeta|feta|gouda|swiss|provolone|romano|colby|brie|havarti|asiago|muenster|gruyere|monterey|jack|mascarpone|casein|sour cream|pudding|caramel|butterscotch|marshmallow creme|condensed|evaporated|curd)\b/i,
    /\b(coconut|almond|soy|rice|oat|cashew|peanut) (milk|butter|cream)\b|cocoa butter|butter bean|butternut|cream of tartar|\bnut butter\b|apple butter|butter(?:ed)? (?:flavor|extract)|buttered|creamed corn|cream style corn|coconut cream|cream soda|root beer|margarine\b/i),
  R('eggs', /\b(eggs?|yolks?|egg whites?|mayonnaise|mayo|miracle whip|meringue|eggnog|egg noodles?|custard|hollandaise|marshmallow)\b/i, /\begg ?plant\b/i),
  R('fish', /\b(salmon|tuna|cod|haddock|tilapia|fish|anchov\w+|sardines?|trout|halibut|snapper|mahi|catfish|bass|herring|worcestershire|caesar)\b/i, /\bfish sauce substitute\b/i),
  R('shellfish', /\b(shrimp|crab|crabmeat|lobster|scallops?|clams?|clam juice|oysters?|prawns?|mussels?|crawfish|crayfish)\b/i),
  R('tree nuts', /\b(walnuts?|pecans?|almonds?|cashews?|pistachios?|hazelnuts?|filberts?|macadamia|pine nuts?|brazil nuts?|chestnuts?|praline|nutella|amaretto|marzipan|nuts?)\b/i,
    /\b(water chestnuts?|nutmeg|butternut|coconut|peanut|donut|doughnut|walnut oil substitute)\b/i),
  R('peanuts', /\bpeanuts?\b/i),
  R('wheat', /\b(wheat|flour|bread|breadcrumbs?|bread crumbs|crumbs|cracker|crackers|pasta|noodles?|macaroni|spaghetti|fettuccine|linguine|lasagna|manicotti|cannelloni|couscous|semolina|rotini|ziti|penne|tortillas?|rolls?|buns?|biscuits?|bisquick|graham|cookies?|oreo|pie crust|pastry|crust|cake mix|croutons?|stuffing|pretzel|ladyfingers?|croissant|dough|seitan|bran|cereal)\b/i,
    /\b(rice flour|corn ?meal|cornstarch|corn starch|potato flour|almond flour|coconut flour|buckwheat|rice noodles?|corn tortillas?|cream of tartar|gluten[- ]free)\b/i),
  R('soy', /\b(soy|soya|tofu|edamame|miso|tempeh|soybean|teriyaki|margarine)\b/i, /\bsoy[- ]free\b/i),
  R('sesame', /\b(sesame|tahini|hummus)\b/i),
];
// gluten: wheat, barley, rye, malt, soy sauce, beer
const GLUTEN = /\b(barley|rye|malt|beer|ale|soy sauce|teriyaki|worcestershire|seitan|oats?|oatmeal)\b/i;
const MEAT = /\b(chicken|beef|pork|lamb|turkey|veal|sausage|bacon|ham|chuck|steak|ribs?|roast|meatball|hot dog|frankfurter|pepperoni|salami|prosciutto|venison|hamburger|brisket|fryer|hen|drumstick|liver|lard|gelatin|jell-?o|bouillon|broth|stock|suet|tallow|anchov\w+|fish|salmon|tuna|shrimp|crab|lobster|scallops?|clam|oysters?|cod|haddock|tilapia|sardines?|mussels?|prawns?|worcestershire|pepperoni|mincemeat)\b/i;
const MEAT_OK = /\b(vegetable|veggie|mushroom|vegan|no[- ]chicken|beef[- ]style)\b.*\b(broth|stock|bouillon)\b|\b(vegetable|mushroom) (broth|stock|bouillon)\b|\bpeanut|\bcoconut\b|\bbutterfly|\bhamburger bun\b|\bham[- ]style\b|\bcod liver\b(?!x)|\bstock(?:pot)?\b(?=.*vegetable)|\broast(?:ed)? (?:garlic|pepper|red|vegetable|almond|peanut|tomato|nut)|\bsalmon pink\b|\begg ?plant\b|\bclam shell\b|\bcrab apple|\bchicken of the woods\b|\blamb'?s lettuce\b|\bturkey red\b/i;
const NONVEGAN = /\b(honey|gelatin|jell-?o|lard|marshmallow|worcestershire|caesar|ghee|casein|whey|carmine|mincemeat)\b/i;

// Packaged items whose label has to be read; the name alone does not settle allergens.
const CHECK = [
  [/\b(mix|bisquick|cake mix|pudding|jell-?o|gelatin|stuffing|seasoning mix|taco seasoning|onion soup|ranch|hidden valley|dressing|marinade)\b/i, 'a mix or dressing: ingredients vary by brand'],
  [/\b(soup|cream of|bouillon|broth|stock|gravy)\b/i, 'canned/packaged soup or broth: often contains wheat, milk or soy'],
  [/\b(sauce|ketchup|catsup|mustard|barbecue|bbq|salsa|worcestershire|teriyaki|hot sauce|tabasco|liquid smoke|relish)\b/i, 'a bottled sauce: may contain wheat, soy or fish'],
  [/\b(chocolate|chips|morsels|candy|cocoa|baking bar|caramel|marshmallow|sprinkles|frosting|icing|cool whip|whipped topping)\b/i, 'chocolate, candy or topping: usually soy lecithin, may contain milk or nuts'],
  [/\b(sausage|hot dog|pepperoni|salami|ham|bacon|lunch meat|deli|meatball|imitation)\b/i, 'processed meat: may contain wheat, milk or soy fillers'],
  [/\b(cereal|granola|oats?|oatmeal)\b/i, 'oats are often cross-contaminated with wheat'],
  [/\b(vanilla|extract|flavoring|food coloring)\b/i, 'flavorings: rarely a concern, check if strictly avoiding'],
  [/\b(margarine|shortening|oil spray|cooking spray)\b/i, 'margarine/spray: may contain milk or soy'],
  [/\b(curry|chili powder|seasoning|spice blend|italian seasoning|poultry seasoning|pickling spice)\b/i, 'spice blend: may contain wheat fillers'],
];

export function allergensFor(name, category = '') {
  const n = String(name || '').toLowerCase();
  const tags = new Set();
  for (const r of RULES) if (r.inc.test(n) && !(r.exc && r.exc.test(n))) tags.add(r.tag);
  if (/\bmargarine\b/.test(n)) { tags.delete('dairy'); tags.delete('soy'); }
  if (tags.has('wheat') || GLUTEN.test(n)) tags.add('gluten');
  if (/\bgluten[- ]free\b/.test(n)) { tags.delete('gluten'); tags.delete('wheat'); }
  // a few specifics
  if (/\bcoconut\b/.test(n) && !/\b(milk|cream)\b/.test(n)) tags.delete('tree nuts');
  if (/\bpeanut butter\b/.test(n)) tags.delete('tree nuts');
  if (/\b(egg ?noodles?)\b/.test(n)) { tags.add('eggs'); tags.add('wheat'); tags.add('gluten'); }
  if (/\bcornmeal|corn meal\b/.test(n)) { tags.delete('wheat'); tags.delete('gluten'); }
  const check = CHECK.filter(([re]) => re.test(n)).map(([, why]) => why);
  return { tags: [...tags].sort(), check };
}

export function dietFor(entry) {
  const n = String(entry.name || '').toLowerCase();
  const tags = new Set(entry.allergens || []);
  const meat = (entry.category === 'meat & seafood' || MEAT.test(n)) && !MEAT_OK.test(n);
  const animal = tags.has('dairy') || tags.has('eggs') || NONVEGAN.test(n);
  return {
    vegan: !meat && !animal,
    vegetarian: !meat,
    glutenFree: !tags.has('gluten') && !tags.has('wheat'),
    dairyFree: !tags.has('dairy'),
    nutFree: !tags.has('tree nuts') && !tags.has('peanuts'),
  };
}
