const app = document.getElementById('app');
let data = null;

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) =>
  String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

async function load() {
  const res = await fetch('data/recipes.json');
  data = await res.json();
  for (const r of data.recipes) {
    r._search = norm(
      [r.title, r.category, r.source, r.tags.join(' '), r.ingredients.map((i) => i.text).join(' '), r.steps.join(' ')].join(' ')
    );
  }
  data.byId = new Map(data.recipes.map((r) => [r.id, r]));
  data.allTags = [...new Set(data.recipes.flatMap((r) => r.tags))].sort();
}

// ---- routing: #/ (list, with ?q=&cat=&tag=&view=) and #/recipe/<id> ----
function parseHash() {
  const [path, query = ''] = location.hash.replace(/^#/, '').split('?');
  return { path: path || '/', params: new URLSearchParams(query) };
}
function setParams(updates) {
  const { params } = parseHash();
  for (const [k, v] of Object.entries(updates)) {
    if (v === '' || v == null) params.delete(k);
    else params.set(k, v);
  }
  const q = params.toString();
  history.replaceState(null, '', '#/' + (q ? '?' + q : ''));
}

function formatQty(ing) {
  return ing.text;
}

const byRowId = (r) => new Map(r.ingredients.map((i) => [i.id, i]));
function ingredientItems(r, items) {
  const rows = byRowId(r);
  const altsOf = new Map();
  for (const i of r.ingredients) if (i.altKind && i.alternativeTo?.length) altsOf.set(i.alternativeTo[0], [...(altsOf.get(i.alternativeTo[0]) || []), i]);
  return items
    .filter((i) => !(i.altKind && i.alternativeTo?.length && rows.has(i.alternativeTo[0])))
    .map((i) => {
      const alts = (altsOf.get(i.id) || [])
        .map((a) => {
          const targets = a.alternativeTo.map((t) => rows.get(t)).filter(Boolean);
          const forWhat = targets.length > 1 ? ` (for ${targets.map((t) => t.name).join(' or ')})` : '';
          return `<span class="alt">${a.altKind === 'or' ? 'or' : 'can substitute'}: ${esc(a.text)}${esc(forWhat)}</span>`;
        })
        .join('');
      return `<li>${esc(formatQty(i))}${alts ? '<br>' + alts : ''}</li>`;
    })
    .join('');
}
function stepHtml(r, n) {
  const d = r.stepDetails?.[n];
  if (!d) return esc(r.steps[n]);
  const body = d.segments
    .map((g) =>
      g.t === 'text' ? esc(g.v)
      : g.t === 'ing' ? `<strong class="ref">${esc(g.amount ? g.amount.text + ' ' + g.label : g.label)}</strong>`
      : g.annotation ? '' : esc(g.uses[0] || g.makes || '')
    )
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
  const tags = [
    ...d.durations.map((x) => `<span class="tag time">${esc(x.text)}</span>`),
    ...d.temps.filter((t) => t.value).map((t) => `<span class="tag temp">${t.preheat ? 'preheat ' : ''}${esc(t.text)}</span>`),
    ...(d.makes ? [`<span class="tag made">makes ${esc(d.makes)}</span>`] : []),
  ].join('');
  return body + (tags ? ' ' + tags : '');
}
function combinedHtml(r) {
  const rows = (r.ingredientTotals || []).filter((t) => t.combined);
  if (!rows.length) return '';
  return `<details class="combined no-print"><summary>Shopping list: same ingredient added up</summary><ul>${rows
    .map((t) => `<li>${esc(t.amounts.join(' + ') || '')} ${esc(t.label)}${t.modes.length ? ', ' + esc(t.modes.join(', ')) : ''} <span class="meta">(used in ${esc(t.sections.join(', ') || 'several places')}${t.usedInSteps.length ? '; steps ' + t.usedInSteps.join(', ') : ''})</span></li>`)
    .join('')}</ul></details>`;
}

function renderRecipe(id) {
  const r = data.byId.get(id);
  if (!r) {
    app.innerHTML = `<p class="empty">Recipe not found. <a href="#/">Back to all recipes</a></p>`;
    return;
  }
  document.title = `${r.title} – Mazanowski Family Recipes`;
  const idx = data.recipes.indexOf(r);
  const prev = data.recipes[idx - 1];
  const next = data.recipes[idx + 1];

  const groups = [];
  for (const ing of r.ingredients) {
    let g = groups[groups.length - 1];
    if (!g || g.name !== ing.group) groups.push((g = { name: ing.group, items: [] }));
    g.items.push(ing);
  }
  const ingHtml = groups
    .map(
      (g) =>
        (g.name ? `<h3>${esc(g.name)}</h3>` : '') +
        `<ul class="ingredients">${ingredientItems(r, g.items)}</ul>`
    )
    .join('');

  app.innerHTML = `
    <p class="no-print"><a href="#/${esc(lastListQuery())}">&larr; All recipes</a></p>
    <article class="recipe">
      <div class="meta">${esc(r.category)} &middot; Book recipe #${r.bookOrder}</div>
      <h1>${esc(r.title)}</h1>
      <div class="meta">
        ${r.source ? `From: ${esc(r.source)}<br>` : ''}
        ${r.yield ? esc(r.yield) + '<br>' : ''}
        ${r.notes.map(esc).join(' &middot; ')}
      </div>
      <div class="chips tag-list" style="margin-top:.5rem">${r.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>
      <div class="actions no-print"><button class="btn" onclick="window.print()">Print</button></div>
      ${r.needsReview ? `<p class="notice no-print">This recipe was typed up automatically and may contain small mistakes. Check the original text at the bottom if something looks off.</p>` : ''}
      <h2>Ingredients</h2>
      ${ingHtml || '<p class="meta">No ingredients were detected.</p>'}
      ${combinedHtml(r)}
      ${r.equipment?.length ? `<p class="meta equipment"><strong>You'll need:</strong> ${r.equipment.map(esc).join(', ')}${r.preheat ? ` &middot; preheat ${esc(r.preheat)}` : ''}</p>` : ''}
      <h2>Steps</h2>
      ${r.steps.length ? `<ol class="steps">${r.steps.map((s, n) => `<li>${stepHtml(r, n)}</li>`).join('')}</ol>` : '<p class="meta">No separate steps were written for this one.</p>'}
      <details class="raw"><summary>Original text from the book</summary><pre>${esc(r.rawText)}</pre></details>
    </article>
    <nav class="pager no-print">
      ${prev ? `<a href="#/recipe/${esc(prev.id)}">&larr; ${esc(prev.title)}</a>` : '<span></span>'}
      ${next ? `<a href="#/recipe/${esc(next.id)}">${esc(next.title)} &rarr;</a>` : ''}
    </nav>`;
  window.scrollTo(0, 0);
}

let listQuery = '';
const lastListQuery = () => (listQuery ? '?' + listQuery : '');

function renderList(params) {
  document.title = 'Mazanowski Family Recipes';
  listQuery = params.toString();
  const q = params.get('q') || '';
  const cat = params.get('cat') || '';
  const tags = params.getAll('tag');
  const view = params.get('view') || 'category'; // category | book | az

  const tokens = norm(q).split(/\s+/).filter(Boolean);
  let list = data.recipes.filter(
    (r) =>
      tokens.every((t) => r._search.includes(t)) &&
      (!cat || r.categorySlug === cat) &&
      tags.every((t) => r.tags.includes(t))
  );
  if (view === 'az') list = [...list].sort((a, b) => a.title.localeCompare(b.title));
  if (view === 'book') list = [...list].sort((a, b) => a.bookOrder - b.bookOrder);

  const card = (r, showNum) => `<li><a class="card" href="#/recipe/${esc(r.id)}">
      <div class="t">${showNum ? `<span class="num">${r.bookOrder}.</span>` : ''}${esc(r.title)}</div>
      <div class="m">${esc(r.category)}${r.tags.length ? ' &middot; ' + esc(r.tags.slice(0, 4).join(', ')) : ''}</div></a></li>`;

  let body = '';
  if (!list.length) body = '<p class="empty">No recipes match. Try fewer words or clear the filters.</p>';
  else if (view === 'category') {
    for (const c of data.categories) {
      const items = list.filter((r) => r.categorySlug === c.slug);
      if (items.length)
        body += `<h2 class="group-heading">${esc(c.name)}</h2><ul class="results">${items.map((r) => card(r, false)).join('')}</ul>`;
    }
  } else body = `<ul class="results">${list.map((r) => card(r, view === 'book')).join('')}</ul>`;

  const filtersActive = q || cat || tags.length;
  app.innerHTML = `
    <div class="controls no-print">
      <input type="search" id="q" placeholder="Search recipes, ingredients, or tags…" value="${esc(q)}" aria-label="Search recipes" />
      <div class="row">
        <select id="cat" aria-label="Category">
          <option value="">All categories</option>
          ${data.categories.map((c) => `<option value="${esc(c.slug)}" ${c.slug === cat ? 'selected' : ''}>${esc(c.name)} (${c.count})</option>`).join('')}
        </select>
        <select id="view" aria-label="Browse order">
          <option value="category" ${view === 'category' ? 'selected' : ''}>Group by book category</option>
          <option value="book" ${view === 'book' ? 'selected' : ''}>Original book order</option>
          <option value="az" ${view === 'az' ? 'selected' : ''}>A–Z</option>
        </select>
      </div>
      <details ${tags.length ? 'open' : ''}><summary>Filter by tag</summary>
        <div class="chips" style="margin-top:.5rem">
          ${data.allTags.map((t) => `<button class="chip" data-tag="${esc(t)}" aria-pressed="${tags.includes(t)}">${esc(t)}</button>`).join('')}
        </div>
      </details>
      <div class="count">${list.length} of ${data.recipes.length} recipes
        ${filtersActive ? '<button class="clear" id="clear">Clear filters</button>' : ''}</div>
    </div>
    <div id="results">${body}</div>`;

  const qEl = document.getElementById('q');
  let timer;
  qEl.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      setParams({ q: qEl.value.trim() });
      renderList(parseHash().params);
      const el = document.getElementById('q');
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 150);
  });
  document.getElementById('cat').addEventListener('change', (e) => {
    setParams({ cat: e.target.value });
    renderList(parseHash().params);
  });
  document.getElementById('view').addEventListener('change', (e) => {
    setParams({ view: e.target.value === 'category' ? '' : e.target.value });
    renderList(parseHash().params);
  });
  app.querySelectorAll('[data-tag]').forEach((b) =>
    b.addEventListener('click', () => {
      const p = parseHash().params;
      const cur = p.getAll('tag');
      const t = b.dataset.tag;
      p.delete('tag');
      (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]).forEach((x) => p.append('tag', x));
      history.replaceState(null, '', '#/' + (p.toString() ? '?' + p : ''));
      renderList(parseHash().params);
    })
  );
  const clear = document.getElementById('clear');
  if (clear)
    clear.addEventListener('click', () => {
      const v = params.get('view');
      history.replaceState(null, '', '#/' + (v ? '?view=' + v : ''));
      renderList(parseHash().params);
    });
}

function route() {
  const { path, params } = parseHash();
  const m = path.match(/^\/recipe\/(.+)$/);
  if (m) renderRecipe(decodeURIComponent(m[1]));
  else renderList(params);
}

load()
  .then(() => {
    window.addEventListener('hashchange', route);
    route();
  })
  .catch((e) => {
    app.innerHTML = `<p class="empty">Could not load recipes (${esc(e.message)}). If you opened this file directly, serve it with <code>npm start</code>.</p>`;
  });
