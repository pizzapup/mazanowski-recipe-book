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

## Security note

The previous version of this repo tracked a `.env` containing an API key (`REACT_APP_XRAPID_API_KEY`) and Firebase config. The old app was removed and `.env` is now untracked and git-ignored, but **the key remains in git history — revoke/rotate it** at the provider. The new site uses no keys or backend.

## Planned later

Allergens/dietary filters, nutrition, servings/unit conversion, substitutions, search by available ingredients, and comments/remixes linked to the original recipe (by `id`).
