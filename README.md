# Mazanowski Family Recipes

A simple, static, **no-login** website for the recipes in Grandma's recipe book. Anyone with the link can open it.

- Full-text search (titles, ingredients, steps, tags)
- Filter by category and tags
- Browse grouped by original book category, in original book order, or A–Z
- Clear ingredient lists and numbered steps; mobile friendly and printable
- Every recipe keeps its original OCR text (collapsed at the bottom of the page)

## Run locally

Requires Node 18+ (no dependencies to install).

```sh
npm start        # http://localhost:8080
npm run build    # validates data and writes dist/ (what gets deployed)
```

## Deploy (GitHub Pages, free)

`.github/workflows/pages.yml` deploys `dist/` on every push to `master`/`main`.
One-time setup: in the GitHub repo go to **Settings → Pages → Build and deployment → Source: GitHub Actions**.
The site will be at `https://<owner>.github.io/mazanowski-recipe-book/` (all paths are relative, so it works under that sub-path). Any other static host (Netlify, Cloudflare Pages, Firebase Hosting) works by publishing the `dist/` folder.

## Re-running the data cleanup

The source is `src/assets/cookbook.docx` (2020 OCR text). To regenerate the data:

```sh
npm run parse                      # uses src/assets/cookbook.docx
node scripts/parse-cookbook.mjs path/to/other.docx
```

Needs Node 18+ and the `unzip` command. It writes:

- `site/data/recipes.json` – structured recipes (stable `id`, `title`, `category`, `bookOrder`, `ingredients` with `quantity`/`unit`/`name`, `steps`, `tags`, `notes`, `source`, `rawText`, plus empty placeholders for later features: `servings`, `nutrition`, `allergens`, `substitutions`, `remixOf`)
- `data/review-report.md` – recipes with uncertain or flagged text for a human to check

The parser only applies conservative OCR fixes (e.g. `Ib.`→`lb.`, `com`→`corn`, run-together fractions/units) and never invents content. Tags are auto-suggested from the category and ingredient keywords.
Note: re-running overwrites `recipes.json`, so any hand edits should be made to the parser rules or applied afterwards.

## Reviewing and correcting the data

You don't have to go through every recipe by hand. `npm run parse` also writes:

- `data/review.html` – open it in a browser. Flagged recipes are listed **worst first**, with the original OCR text on the left and the parsed result on the right: editable title, an **ingredient table** (qty, to, unit dropdown, package size, ingredient, prep, group, variant, prep, amount mode, alternatives, group, plus the original line for reference) and a step editor. Tick **Looks right**, or **click a line in the original text** to say "a new recipe starts here" (fixes merged recipes). Click **Download corrections.json** when done.
- `data/recipes.csv` – one row per recipe (`id, title, category, book_order, ingredients, steps, notes, tags, equipment, flags, review_score, raw_text`) for Excel/pandas.
- `data/ingredients.csv` – one row per ingredient: `recipe_id, recipe_title, row, group, quantity, quantity_max, unit, size, ingredient, prep, original_line, confidence, notes`.
- `data/ingredient-audit.md` – every unit in use, suggested ingredient-name merges, the most common names, and ingredient lines the parser wasn't confident about.
- `data/review-report.md` – the same flagged list as plain text.

Save the downloaded file as `data/corrections.json` and run `npm run parse` again: corrections are re-applied on every run, so they survive re-parsing. Format:

```json
{
  "splitBefore": ["Dill Dip"],
  "nameMerges": { "powder sugar": "powdered sugar" },
  "recipes": {
    "some-recipe-id": { "title": "...", "ingredients": [{ "quantity": 1, "unit": "cup", "name": "flour", "prep": "sifted", "original": "1 c. flour sifted" }], "steps": ["..."], "tags": ["..."], "reviewed": true },
    "other-id": { "delete": true }
  }
}
```

Ingredients are structured rows: `quantity`, `quantityMax` (for ranges), `unit`, `size` (package size such as "8 oz", only when the book states it), `name`, `prep`, `group`. Units come from a fixed list (tsp, tbsp, cup, fl oz, pt, qt, gal, ml, l, oz, lb, g, kg, and count/package units package, can, jar, box, bottle, bag, carton, container, stick, clove, pinch, dash, bunch, slice, head, stalk, sprig, piece, drop); a blank unit means a plain count ("2 eggs"). `name` is lower-case and singular; size words like "large" go in `variant`, preparation like "chopped" in `prep`. An edited recipe's ingredient rows replace the parsed ones (a list of plain text lines like `"1 cup flour"` is also accepted and re-parsed). `nameMerges` renames an ingredient everywhere. Ingredient and prep are separate columns so substitutions, allergen filters and "what can I make with…" search can match on `name` alone.

`splitBefore` lists exact original lines that start a new recipe. Recipe ids come from the parsed title and stay stable even after you edit a title. The parser also auto-splits recipes that were run together (e.g. "5 Bean Soup" inside "French Vegetable Soup") and flags the ones it is unsure about.

### Ingredient rows (schema v3)

Each ingredient is a row with a stable per-recipe `id` (`i1`, `i2`…, never reused) and these fields (empty ones are omitted in `corrections.json`):

| Field | Meaning |
|---|---|
| `quantity`, `quantityMax` | amount, and the top of a range ("2-3") |
| `unit` | from the controlled list; blank = plain count |
| `amountMode` | instead of a quantity: `to taste`, `as needed`, `optional`, `for garnish`, `for serving` (salt, pepper, spices) |
| `size` | package size only when the book states it ("2-14oz cans" → qty 2, unit can, size "14 oz") |
| `name` | lower-case singular ingredient ("broth") |
| `variant` | the specification that used to sit in parentheses: broth **(chicken)**, chicken **(breast)**, red pepper **(medium)**. Keeping it out of `name` lets "broth" match across recipes |
| `prep` | "minced", "divided" |
| `tags`, `note` | free labels (the old `[[pepper]]` convention) and free notes |
| `alternativeTo`, `altKind` | makes this row an alternative to one **or several** other rows (by `id`). `altKind` is `substitute` ("can substitute…") or `or` (either works) |
| `group` | section heading in the recipe ("Sauce") |

Older corrections still work: rows with parentheses in `name`, `(substitute for x) name`, `!! x`/`[[tag]]` in `size`, and plain-text lines are migrated automatically when the parser runs and when review.html loads them.

### Step markup (optional)

Plain steps work as-is and ingredients, times, temperatures and utensils are **detected automatically** (shown dotted in the review page). To be explicit, write markup in a step; the site shows clean text:

| Write | Meaning |
|---|---|
| `{butter}` | links to the ingredient row(s) named butter |
| `{butter: 3 tbsp}` | only part is used here (site shows "3 tbsp butter") |
| `{peppers = red pepper + yellow pepper}` | a label covering several rows |
| `{{sauce}}` | a made component is used here |
| `{{peppers + wine -> sauce}}` | this step makes "sauce" from those (`->`, `→`, `—>` all work) |
| `[d: 5 min]` / `[u: skillet, lid]` / `[p: 350F]` / `[t: 400F]` | duration / utensil, dish / preheat / temperature |

Typos (unbalanced braces, unknown tags) never break the build; they show as warnings and add a "Step markup problems" flag. Each recipe in `recipes.json` gets `stepDetails` (per-step segments, `durations`, `equipment`, `temps`, `makes`), `stepMarkup`, `equipment`, `preheat`, `components`, and `ingredientTotals` (the same ingredient used several times added up when units are compatible, e.g. "1 cup + 1 tsp", otherwise listed separately, with "used in" sections and steps). The site shows these under "Shopping list" and "You'll need".

### Editing in review.html

- **Unit hints**: yellow pills offer likely OCR fixes ("bs." → lb or tbsp, "112." → 1/2, "3-1lb cans" → 3 cans of 1 lb). One click applies it.
- **Split ✂**: "salt and pepper" → two rows; otherwise copies the row so a lumped ingredient can be separated.
- **Alternative to**: choose one or more rows; pick `substitute` or `or`.
- **Used in steps** column; an orange bar marks ingredients no step uses (often a sign of a merged recipe).
- **Tag steps automatically** writes the detected links, times and utensils into the steps as markup.
- **Move selected**: tick rows/steps, type an existing recipe title or a new name, and click Move. New recipes are saved as `"new-id": {"new": true, "after": "parent-id", "title": "...", "ingredients": [...], "steps": [...]}`.
- Edits autosave in the browser; **Undo** reverts the last change; **Load corrections.json…** reloads a downloaded file; **Discard browser edits** starts again from `data/corrections.json`.

## Security note

The previous version of this repo tracked a `.env` containing an API key (`REACT_APP_XRAPID_API_KEY`) and Firebase config. The old app was removed and `.env` is now untracked and git-ignored, but **the key remains in git history — revoke/rotate it** at the provider. The new site uses no keys or backend.

## Planned later

Allergens/dietary filters, nutrition, servings/unit conversion, substitutions, search by available ingredients, and comments/remixes linked to the original recipe (by `id`).
