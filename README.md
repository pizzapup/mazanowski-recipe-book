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

The source is `src/assets/cookbook.docx`: the owner's hand-cleaned copy using Word paragraph styles (original OCR text from 2020). To regenerate the data:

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

### Step sections (how steps are organised)

Following the usual cookbook practice (prep/mise en place first, then cook; sub-recipes or "components" such as a sauce or filling that are made separately and combined later; schema.org's `HowToSection` / `HowToStep`), steps can be grouped into sections.

- A step whose text starts with `## ` is a section heading, e.g. `## Cream sauce`. Headings are not numbered; steps keep counting across sections.
- `{i7}` refers to ingredient row `i7` exactly (handy when two rows share a name). Components: `{{-> sauce}}` makes it, `{{sauce}}` uses it.
- Each section in `recipes.json` (`sections`) lists its steps, the ingredients it uses (with the portion named in the step, e.g. "3 tbsp" of the butter), what it `produces`/`needs`, equipment and minutes. The recipe page's **By section** view shows each section's ingredients right above its steps.
- **Suggest structure** in review.html proposes headings and merges fragment steps ("Sauté…" + "Remove and set aside" become one). It shows a preview first and can be undone. It never changes recipes that already have headings.
- `data/recipes.jsonld` (and the "Download as schema.org JSON-LD" button on each recipe) is the same data as schema.org `Recipe` with `HowToSection`, `HowToStep`, `HowToTool`, `recipeIngredient`.

### Ingredient dictionary

`data/ingredient-dictionary.json` maps each ingredient name (or `"name (variant)"`) to `family` (core ingredient, e.g. lemon for lemon juice, chicken for breast), `form` (juice, flakes, breast…), `storage` (produce, fridge, freezer, pantry, spice cabinet, counter), `category` (food category) and `tags` (allergens: dairy, eggs, gluten, peanuts, tree nuts, soy, fish, shellfish, sesame). The parser guesses missing entries (marked `"auto": true`) and keeps any entry you edit (no `auto`). Edit them in the "Ingredient dictionary" panel of review.html, download `ingredient-dictionary.json`, replace the file in `data/`, and re-run the parser. These feed the recipe page's **By storage** / **By category** views, the guessed allergen line, and later allergen filters. Ingredients with no amount ("salt, to taste") show as one compact "Seasonings" line.

### Automatic OCR fixes

The parser repairs clear OCR damage in ingredient quantities (`112 cup` → 1 1/2, `314 tsp` → 3 1/4, `14 cup` → 1/4, `14 « oz can` → 1 can (14.5 oz), `bs.` → lb for meat/solid foods, otherwise tbsp). Each fix is stored on the row (`fixes`), shown as a blue pill in review.html, and listed in `data/ingredient-audit.md`. Rows you have edited by hand are never auto-fixed.

### Editing in review.html

- **Unit hints**: yellow pills offer likely OCR fixes ("bs." → lb or tbsp, "112." → 1/2, "3-1lb cans" → 3 cans of 1 lb). One click applies it.
- **Split ✂**: "salt and pepper" → two rows; otherwise copies the row so a lumped ingredient can be separated.
- **Alternative to**: choose one or more rows; pick `substitute` or `or`.
- **Used in steps** column; an orange bar marks ingredients no step uses (often a sign of a merged recipe).
- **Tag steps automatically** writes the detected links, times and utensils into the steps as markup.
- **Move selected**: tick rows/steps, type an existing recipe title or a new name, and click Move. New recipes are saved as `"new-id": {"new": true, "after": "parent-id", "title": "...", "ingredients": [...], "steps": [...]}`.
- Edits autosave in the browser; **Undo** reverts the last change; **Load corrections.json…** reloads a downloaded file; **Discard browser edits** starts again from `data/corrections.json`.

## Two-pass cleanup (recommended): structure first, then detail

**Pass 1: structure only.** Decide what is a recipe and which lines belong to it.

1. `npm run export-structure` writes `data/structure.xlsx` (and `.csv`): every original line in book order, with the proposed LABEL (title / section / ingredient / step / note / ignore / cont), the recipe it belongs to, and a "check this" column highlighting low-confidence boundaries.
2. Edit only the LABEL column (drop-down): make a line `title` to start a recipe, change a `title` to `cont`/`ingredient`/`step` to merge it into the previous recipe, relabel mis-typed lines, mark page headers `ignore`. Insert a row (blank line number) to add a line; edit the text cell to fix a title.
3. `npm run import-structure -- --dry-run` previews (`data/structure-report.md`); without `--dry-run` it saves your decisions in `data/structure.json` and re-parses every recipe from the corrected lines (your line labels decide ingredient vs step vs note). Earlier hand edits stay attached to unchanged recipes; if a recipe's lines changed, its old ingredient/step edits are kept under `archived` in `corrections.json`.

**Pass 2: detail, in Word.** Always generate it after pass 1.

4. `npm run export-doc` writes `data/recipes-detail.docx` (all recipes). Subsets: `npm run export-doc -- --from 1 --to 20`, `--category appetizers-and-dips`, `--ids a,b`, `--flagged`, `--out file.docx`. Each recipe has the grey ORIGINAL text and a CLEANED block (Title/Category/Yield/Source/Tags/Note lines, `qty | unit | ingredient | notes` ingredient lines using the notes syntax above, numbered steps with `##` section headings). Edit the cleaned block only; keep the grey `[[i3]]` tags when moving lines; a second `Title:` line starts a new recipe; a block whose Title matches another recipe merges into it.
5. `npm run import-doc -- --dry-run` previews, `npm run import-doc` applies (same importer as the spreadsheet, so `--dry-run` and the review page work as before). Recipes you left unchanged are untouched, so a partial document is fine.

## Spreadsheet cleanup (export and re-import)

For bulk cleanup in Excel/Sheets: `npm install` once, then

```
npm run parse && npm run export-sheet     # writes data/recipes-cleanup.xlsx (+ .csv)
npm run import-sheet -- data/recipes-cleanup.xlsx [--dry-run] [--accept-suggested]
```

The sheet has one row per ingredient line and per step, with recipe id/title on every row, and ORIGINAL columns (raw OCR text) beside SUGGESTED ones (OCR fixes, unit/name standardisation, fragment-step merges; hand edits such as recipe #109 are included). Yellow = suggested differs from original; "flag" explains low-confidence guesses. Edit only the SUGGESTED columns and `recipe_title` (change the title on rows to split a recipe or move rows into another one; the Instructions sheet explains the formats, e.g. `cream cheese [8 oz], softened`).

The importer compares each cell with a hidden snapshot, so only cells you changed override anything; older corrections and later review-page edits are kept. It writes `data/corrections.json` (backup in `data/corrections.backup.json`), re-parses, and you continue in `data/review.html`. Unedited sheet = "No changes". Step merges in untouched recipes are adopted only with `--accept-suggested`. `.csv` files can be imported too.

### Notes column, ingredient-sorted sheet and bulk editor

The cleanup sheet has an `id` column and a **SUGGESTED notes** column. Write specs there as `key: value` parts separated by `;`:

| Key | Meaning |
|---|---|
| `prep:` | how it is prepared (`chopped`, `finely chopped`) |
| `variant:` | the kind/form (`white`, `canned, whole`; `White \|\| Yellow` = either) |
| `brand:` (or `pref:`) | brand preference |
| `size:` / `1 can = 7 oz` | package size |
| `range: 1/4 to 1/2 cup` | amount range |
| `note:` | anything else |
| `split: salt` | adds a separate row (e.g. from "salt and pepper") |
| `sub: pizza dough` / `or: x` | adds a substitute / "or" alternative row |
| `sub-for:` / `or-for:` | names the ingredient this row replaces |

Parentheses in the name cell (`Beef (type: ground)`) are also understood. Names are stored lowercase; capitalization changes are ignored.

- `npm run export-sheet -- --by-ingredient` writes `data/recipes-cleanup-by-ingredient.xlsx/.csv`, ingredient rows sorted by name so identical ingredients sit together (rows are matched by the hidden `ref`, so sort freely).
- `npm run import-sheet -- <file.xlsx> --dry-run` shows what would change; it also writes `data/import-changes.md` (git-ignored) listing every changed row. Rows with no `recipe_id` are reported and skipped. Drop `--dry-run` to apply (a backup goes to `data/corrections.backup.json`).
- Consistent renames in an imported sheet are saved in `data/learned-aliases.json`; the parser applies them (and rule-based variant/prep extraction) only to rows you have not edited, marked "learned" in the review page and the sheet flag column.
- In `review.html`, **Ingredients (bulk)** groups every row by ingredient (search, sort, "unsure" / "learned" filters, duplicate-merge suggestions). Rename or set unit/variant/prep for a whole group or ticked rows; each row shows its original OCR line and recipe.

## Styled Word source, Word comments, package sizes

**Styles drive segmentation.** `scripts/docx-styled.mjs` reads the paragraph styles: `Category` = category, `Recipe` = recipe title, `Ingredients` = ingredient line, `RecipeSubsection` and `Frosting` = sub-group labels (Filling, Topping, ...; the `Frosting` style actually holds labels such as "Topping | Apple Cake"), everything else (`Normal`) = steps/notes. Recipes with no `Ingredients`-styled paragraph (41; listed in `data/import-report.md`) fall back to the older heuristics and are flagged. Category names are repaired (Cyrillic look-alikes, OCR typos) against a known list.

**Word comments** (27) are attached to the recipe/line they anchor on: `comments` on the recipe and rows in `recipes.json`, a "Book check" review flag, a yellow note in `data/review.html`, a section in `data/review-report.md`, and `word_comments` columns in `recipes.csv`/`ingredients.csv`. They are never dropped.

**Reports** written on every parse: `data/import-report.md` (recipe count, per-category counts, untagged recipes, unmapped items, archived corrections) and `data/diff-previous-parse.md` (vs the old 245-recipe parse stored in `data/previous-parse.json`).

**Earlier corrections** are matched by recipe id (from title). If a recipe's Word text changed since the correction was made, the correction is moved to `corrections.json` > `archived` (not applied, not lost; the pre-change file is `data/corrections.pre-styled-docx.json`). To reuse one, move it back under `recipes`.

**Package sizes** (`scripts/package-sizes.mjs`, rules in `scripts/package-rules.mjs`): for every can/package/jar/box/bottle/bag line, the parser adds a separate `pkg` record `{container, count, size, basis, note, suggest, flags}` to the row; `original`, `quantity`, `unit` and `size` are untouched. `basis`: `STATED` (line says the size), `ANSWER` (you entered it), `BOOK` (book states it elsewhere), `STD` (common store size), `LOOKUP` (needs the physical book; any guess is in `suggest` and not applied). The review page has a "Package sizes to look up" panel where answers are typed and saved in `corrections.json` > `packageSizes` (keyed by recipe id + original line). `npm run package-sizes` writes `data/package-sizes.xlsx` (Lines / By ingredient / Need lookup) and `data/package-sizes-lookup.md`.

## Security note

The previous version of this repo tracked a `.env` containing an API key (`REACT_APP_XRAPID_API_KEY`) and Firebase config. The old app was removed and `.env` is now untracked and git-ignored, but **the key remains in git history — revoke/rotate it** at the provider. The new site uses no keys or backend.

## Planned later

Allergens/dietary filters, nutrition, servings/unit conversion, substitutions, search by available ingredients, and comments/remixes linked to the original recipe (by `id`).

## Book check (questions for someone with the physical book)

`npm run parse` also writes `data/book-check.json`: plain-language questions about everything the parser could not settle (the owner's 36 Word comments verbatim, odd amounts/units, missing amounts, missing directions, package sizes to look up, suspect titles, misplaced or repeated lines, untagged recipes). Nothing is changed silently; each question shows the printed line, what we have, our guess and a confidence level.

- `npm run book-check` writes `data/book-check.docx` (printable, book order, one table per recipe, answer boxes), `data/book-check.xlsx` and `data/book-check.csv`. Every question has a stable id (`BK-XXXXXX`, a hash of recipe + kind + original line) so ids survive re-parsing. Files are also copied to the session `files/` folder if it exists (override with `BOOK_CHECK_COPY_DIR`).
- Answers: `node scripts/import-book-answers.mjs <filled .docx|.xlsx|.csv>` is a dry run; add `--apply` to save `data/book-answers.json` and update `data/corrections.json` (`lineAnswers` replace the text of one line while the original is kept; `packageSizes` hold looked-up sizes). Then run `npm run parse && npm run package-sizes && npm run book-check`; answered questions are marked and no longer open.
- Earlier hand corrections that no longer match the text stay archived; where the same original line still exists, only unsure fields (quantity, unit, size) are restored and marked `restored` in the row's fixes.
- Inferred values (e.g. a yield stated in the directions) go to `recipe.inferred` with source text and confidence; they are not applied.
- `data/diff-previous-parse-263.md` compares with the previous 263-recipe parse (now 261).

## Instructions after ingredients, inline notes, step tidy-up

- The Word style `Recipe-Instructions` marks steps; they come *after* the ingredient block under each Recipe heading. One paragraph may hold several sentences, which are split into steps (RecipeSubsection/Frosting headings still start sections). Normal paragraphs in a recipe with Ingredients-styled lines are still steps/notes (ingredient-looking ones are flagged in the Book check); recipes with no Ingredients style fall back to the old heuristics and are flagged. `data/import-report.md` counts recipes with Recipe-Instructions, Normal-only steps and no steps.
- Inline ingredient notes are read as fields, original text kept: `- prep: grated`, `– preference: Hellmann's` (brand), `specification:`/`type:`/`flavor:` (variant), `(brand preference: X)`, `size:`, `note:`, several joined with `;`, a leading `?` (low confidence) and `Optional/to-taste:`. Unknown keywords are kept as a note and listed in the import report.
- Step text is normalised (`@350°` -> `at 350°F`, `400° degrees` -> `400°F`, `1hour` -> `1 hour`); each change is recorded in the recipe's `stepFixes` with the original and a confidence. Temperatures, durations and equipment come from the existing step analysis.
- `node scripts/diff-parses.mjs <old recipes.json> <new recipes.json> <out.md>` compares two parses (see `data/diff-previous-parse-261.md`).

## Second Word style scheme (current source) and the friendly editor

`src/assets/cookbook.docx` is now the re-cleaned "Draft Recipe Book" using these styles (the older Category/Recipe/Ingredients/Recipe-Instructions scheme still parses):

| Style | Meaning |
|---|---|
| CookbookSection | chapter |
| RecipeTitle | recipe title |
| Ingredient | ingredient line |
| Ingredient-Q, Ingredient-QS | ingredient line flagged as a question (low confidence + a Book check question) |
| IngredientAlt | "or ..." alternative to the previous ingredient |
| Component | ingredient group inside a recipe (e.g. "Gravy") |
| Step | one step per paragraph; the typed "1." prefix is stripped |
| Other-Q | free-text question (becomes a Book check question); numbered ones are kept as flagged steps |
| Variation | variation heading inside its parent recipe (its ingredients get that group, its steps get a `##` section heading); not a separate recipe |
| RecipeNote | note; "Serves 6" / "Makes 12" become the yield |
| RecipeInfo | "Makes 1 cup" (yield) or "Oven 375°F" |

The parser maps these onto the old labels (`SCHEME2` in `scripts/parse-cookbook.mjs`).

### data/editor.html (for non-technical corrections)

Generated by `npm run parse`; open it in a browser (no server, no login). Pick a recipe on the left (search, or filter by "Needs a look", "Has a book question", "I changed these"). Edit the title, chapter, ingredient amount/unit/name/notes (⋯ for kind, brand, package size, section...), and steps. Times, tools, preheat and temperature are plain boxes under each step; ingredients are picked from a list (no `{}` / `[d:]` syntax). ▲▼ reorder, 🗑 deletes, **Undo** reverts, **Discard my changes** resets, **+ New recipe** adds one. The "As it was imported" column shows the original. Edits autosave in the browser (same store as review.html); **Save my changes** downloads `corrections.json` to put in `data/` before re-running `npm run parse`. `review.html` remains for power users (bulk ingredient editing, dictionary, moves).

### Editor layout, keyboard and look (compact)

The editor is a dense data-entry tool: neutral light/dark theme (follows the OS), ingredients as one-line rows (amount, unit, ingredient, notes, the imported original in grey, ⋯ more, ↺ back to original, ✕ delete) beside the steps, each column scrolling on its own. Toolbar: ☰ hides the recipe list, **Compact/Comfortable** switches spacing, ⌨ lists shortcuts, "Original" shows the full imported text as a third column. Shortcuts: Tab across fields, Enter adds an ingredient/step below, Ctrl/⌘+Z undo, Ctrl/⌘+S save, Alt+, / Alt+. previous/next recipe, / search. Settings are remembered in the browser.

In the editor, anything the pipeline detects in plain step text (ingredients, times, tools, preheat/cook temperatures) appears under the step as dashed grey chips. Click a chip to accept it (it is written into the step as markup and moves into the Time / Dish / Preheat / Cook-at boxes); "✓ accept all" does a whole step, and **Accept all detected** / **Detect again** (under Steps) work on the whole recipe. Detection updates live while you type; nothing is saved until you accept.

## Auto-apply detection and preparation model

- **Auto-apply:** every step's ingredient links, durations, tools, preheat and cook temps are applied automatically on load and live while typing in the editor. Auto values are shown in italic grey (fields) or dotted chips. Explicit `[d:] [u:] [p:] [t:]` markup always wins.
- **Dismiss:** ✕ on a chip, or emptying an auto field, adds a `[x: g:sausage]` / `[x: d:20 min]` tag to the step so it is not re-added. `↺ N removed` restores them; "Detect again" clears all dismissals in the recipe.
- **Coverage:** steps with at least one ingredient link rose 896 → 1015 of 2052 (category words like cheese/meat/seasonings, head-word and singular/plural matching; ambiguous words stay unlinked).
- **Preparation model:** ingredient = base item (`cheddar`), `prep` = shredded/grated/sliced…. `boughtAs` is an optional hint ("pre-shredded (bagged)") that never changes the canonical ingredient, so shopping, scaling and search treat shredded and block cheddar as the same. `prepNote` flags (never converts) that a cup of shredded cheese differs from a block by weight. Changes are recorded in `fixes` (kind `prep`) with the original line kept. Both appear in the ingredients CSV (`bought_as`, `prep_measure_note`).

## Ingredient catalog (standard ingredient list)

Every ingredient row points to one standard entry (`ingredientId`): the base item, e.g. "cheddar", "beef". Variant (ground), prep (shredded) and the original text stay on the recipe row, so "shredded cheddar" and "cheddar block" are the same ingredient for shopping, scaling, substitution and search.

- Built by `scripts/catalog.mjs` during `npm run parse`; outputs `data/ingredient-catalog.{json,csv,md}` and `site/data/ingredients.json`.
- Entry fields: name, category, storage, allergens, aliases, forms seen, substitutes, nutrition (per 100 g: calories, protein, fat, carbs, fiber, sugar, sodium), notes, status (`auto` guessed, `confirmed` edited by a person, `custom` created by a person).
- Name cleanup (`standardizeRows`): "butter or margarine" becomes butter + an "or" alternative row, "plus 1 tbsp" and "(9 in.)" move to notes, "to 16 oz" becomes a range, stray `?` and cut-off parentheses are removed, singular/plural pairs merge. Each change is recorded in the row's `fixes` (kind `name`, with original, reason, confidence). Names that still look wrong are flagged "Ingredient check".
- Substitutes: a small seed list (medium confidence) plus the book's own "or" pairs (high confidence).
- Editor: the **Ingredients** button opens the manager (search, filters for no category / not confirmed / no nutrition / added by me, edit, add). Ingredient name boxes autocomplete from the list (including aliases); a name not in the list shows "not in ingredient list · + add". New ingredients work immediately in rows and step detection. Recipe headers show "Contains: …" from the list.
- Edits are saved in `corrections.json` under `ingredients` and applied on the next parse (category, storage and allergens flow to every recipe).
- Allergens are guesses from the name until an entry is confirmed; nutrition is empty until entered.

## Markup-first step editor

Each step in `data/editor.html` is a plain text box showing the step markup; the original wording is kept. Tokens are colour-highlighted and a rendered preview sits under each step.

- `{olive oil}` ingredient; `{butter: 3 tbsp}` part used in this step; `{peppers = red pepper + yellow pepper}` a label covering several rows; `{{sauce}}` component used; `{{peppers + wine -> sauce}}` this step makes a component.
- `[d: 5 min]` duration; `[u: skillet]` utensil / dish / appliance; `[p: 350F]` preheat; `[t: 400F]` cooking temperature. Recipe-level equipment and preheat derive from these.
- Autocomplete: typing `{` offers the recipe's ingredients and catalog aliases (`{{` offers components); typing `[` offers d / u / p / t and common values. Enter, Tab or a click accepts.
- Auto-apply: detected ingredients, times, tools and temperatures are written into the text as real markup on load and ~1 s after typing stops. To remove one, delete the token; the editor appends `[x: g:sausage]` / `[x: d:20 min]` so it is not re-added. The "Detect again" action clears these.
- The old chips/fields remain behind the **Details** toggle and stay in sync with the text. Exports store the markup text, and the parser reads it back (round trip tested).
- Exports stamp each edited recipe with `src` (fingerprint of its Word text) so edits are archived only when the Word text changes after they were made.

## Variations, inferred steps, ingredient enrichment (one-time build)

- **Variations** are separate recipes (`variantOf` on the child, `variations[{id,title}]` on the parent), linked both ways in the site and the editor.
- **Q styles** (`Ingredient-Q`, `Ingredient-QS`, `Other-Q`) are ignored: Q-ingredients are ordinary ingredients, Other-Q free text is dropped.
- **Recipes with no steps** get simple inferred steps (`inferredSteps`, low confidence), shown with a badge.
- **Enrichment** (one-time, offline): `node scripts/enrich.mjs --usda <FoodData_Central_sr_legacy_food_csv dir>` matches each catalog ingredient to a USDA SR Legacy food (`scripts/enrich-overrides.mjs` holds manual picks) and writes `data/ingredient-enrichment.json`, which `npm run parse` bakes into the catalog. No runtime API calls. Each match has a confidence and reason.
- **Allergens / diets** come from keyword rules in `scripts/allergens.mjs` (FDA big 9 + gluten; vegan, vegetarian, gluten-free, dairy-free, nut-free) with "read the label" notes. Recipe `allergens`, `diets`, `labelCheck` are derived from ingredients.
- **Nutrition** (`scripts/nutrition.mjs`): per-recipe *estimate* of whole-recipe totals (per serving only when yield states a count), with `coverage.pct` of ingredient lines converted to grams (oz/lb, cups/spoons via USDA portions, package sizes, each). Lines that cannot be converted are listed in `missing`.
- **Substitutions** (`scripts/substitutions.mjs`) add typed swaps (`availability`, `preference`, `dietary:*`) with ratio and note, marked "suggested, unreviewed" until saved in the editor.
- `npm run review-list` writes `data/enrichment-review.csv` (low-confidence matches, label checks, low-coverage recipes). Editor: Ingredients manager shows nutrition/diet columns and filters.
