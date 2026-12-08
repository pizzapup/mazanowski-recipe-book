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

- `data/review.html` – open it in a browser. Flagged recipes are listed **worst first**, with the original OCR text on the left and the parsed result on the right: editable title, an **ingredient table** (qty, to, unit dropdown, package size, ingredient, prep, group, plus the original line for reference) and steps. Tick **Looks right**, or **click a line in the original text** to say "a new recipe starts here" (fixes merged recipes). Click **Download corrections.json** when done.
- `data/recipes.csv` – one row per recipe (`id, title, category, book_order, ingredients, steps, notes, tags, flags, review_score, raw_text`) for Excel/pandas.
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

Ingredients are structured rows: `quantity`, `quantityMax` (for ranges), `unit`, `size` (package size such as "8 oz", only when the book states it), `name`, `prep`, `group`. Units come from a fixed list (tsp, tbsp, cup, fl oz, pt, qt, gal, ml, l, oz, lb, g, kg, and count/package units package, can, jar, box, bottle, bag, carton, container, stick, clove, pinch, dash, bunch, slice, head, stalk, sprig, piece, drop); a blank unit means a plain count ("2 eggs"). `name` is lower-case and singular; descriptors like "large" and preparation like "chopped" go in `prep`. An edited recipe's ingredient rows replace the parsed ones (a list of plain text lines like `"1 cup flour"` is also accepted and re-parsed). `nameMerges` renames an ingredient everywhere. Ingredient and prep are separate columns so substitutions, allergen filters and "what can I make with…" search can match on `name` alone.

`splitBefore` lists exact original lines that start a new recipe. Recipe ids come from the parsed title and stay stable even after you edit a title. The parser also auto-splits recipes that were run together (e.g. "5 Bean Soup" inside "French Vegetable Soup") and flags the ones it is unsure about.

## Security note

The previous version of this repo tracked a `.env` containing an API key (`REACT_APP_XRAPID_API_KEY`) and Firebase config. The old app was removed and `.env` is now untracked and git-ignored, but **the key remains in git history — revoke/rotate it** at the provider. The new site uses no keys or backend.

## Planned later

Allergens/dietary filters, nutrition, servings/unit conversion, substitutions, search by available ingredients, and comments/remixes linked to the original recipe (by `id`).
