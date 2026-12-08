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

- `data/review.html` – open it in a browser. Flagged recipes are listed **worst first**, with the original OCR text on the left and the parsed result (editable title/ingredients/steps) on the right. Tick **Looks right**, or **click a line in the original text** to say "a new recipe starts here" (fixes merged recipes). Click **Download corrections.json** when done.
- `data/recipes.csv` – one row per recipe (`id, title, category, book_order, ingredients, steps, notes, tags, flags, review_score, raw_text`) for Excel/pandas.
- `data/review-report.md` – the same flagged list as plain text.

Save the downloaded file as `data/corrections.json` and run `npm run parse` again: corrections are re-applied on every run, so they survive re-parsing. Format:

```json
{
  "splitBefore": ["Dill Dip"],
  "recipes": {
    "some-recipe-id": { "title": "...", "ingredients": ["1 cup flour", "Filling: 2 eggs"], "steps": ["..."], "tags": ["..."], "reviewed": true },
    "other-id": { "delete": true }
  }
}
```

`splitBefore` lists exact original lines that start a new recipe. Recipe ids come from the parsed title and stay stable even after you edit a title. The parser also auto-splits recipes that were run together (e.g. "5 Bean Soup" inside "French Vegetable Soup") and flags the ones it is unsure about.

## Security note

The previous version of this repo tracked a `.env` containing an API key (`REACT_APP_XRAPID_API_KEY`) and Firebase config. The old app was removed and `.env` is now untracked and git-ignored, but **the key remains in git history — revoke/rotate it** at the provider. The new site uses no keys or backend.

## Planned later

Allergens/dietary filters, nutrition, servings/unit conversion, substitutions, search by available ingredients, and comments/remixes linked to the original recipe (by `id`).
