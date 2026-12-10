// Pass 2 Word document: one section per recipe with the ORIGINAL text and a CLEANED block to edit.
// writeDoc() builds the .docx; readDoc() turns an edited .docx into the same row records the spreadsheet importer uses.
import JSZip from 'jszip';
import { readFileSync, writeFileSync } from 'fs';
import { suggestSteps, qtyCell, notesCell, nameCell } from './sheet.mjs';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const run = (t, o = {}) => `<w:r><w:rPr>${o.bold ? '<w:b/>' : ''}${o.italic ? '<w:i/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}${o.size ? `<w:sz w:val="${o.size}"/>` : ''}</w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (runs, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${runs}</w:p>`;
const tok = (t) => run(` [[${t}]]`, { color: 'AAAAAA', size: 14 });

export const GUIDE = [
  'Pass 2: detailed cleanup. For each recipe the ORIGINAL text is shown in grey (do not edit it) and the CLEANED version below it is what gets imported. Edit only the cleaned part.',
  'Title / Category / Yield / Source / Tags / Note: one per line. A second "Title:" line inside a cleaned block splits the lines after it into a new recipe; deleting the Title: line of a split-off block is not needed — just move its lines up.',
  'INGREDIENTS: one per line as   qty | unit | ingredient | notes   (leave a part empty, keep the bars). qty: 1, 1/2, 1 1/2, 1-2 or to taste / as needed / optional / for garnish. unit: tsp tbsp cup fl oz oz lb pt qt gal g ml package can jar box stick clove pinch dash bunch slice … (blank for plain counts).',
  'notes use  prep: chopped; variant: white || yellow; brand: Jiffy; size: 8 oz; note: …; split: salt; sub: x; or: x; range: 1/4 to 1/2 cup.',
  'STEPS: one per line, in order. A line starting with ## is a section heading (## Sauce). Inline markup {ingredient}, [d: 10 min], [t: 350F], [u: skillet] is kept as is.',
  'The grey [[i3]] / [[s2]] tags at the end of lines let the importer recognise lines; keep them when you move a line to another recipe, delete the whole line to delete it, and leave them off new lines.',
  'To move a line to another recipe, cut and paste it into that recipe\'s cleaned block. To make a new recipe, add a Title: line before the lines that belong to it.',
  'Word may turn 1/2 into ½ or straight quotes into curly ones; that is fine, the importer reads both.',
];

export async function writeDoc(recipes, path, sourceTag = '') {
  const body = [];
  body.push(para(run('Grandma\u2019s recipe book: pass 2 detail cleanup' + sourceTag, { bold: true, size: 36 })));
  GUIDE.forEach((g) => body.push(para(run(g, { size: 20 }))));
  recipes.forEach((r) => {
    body.push(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`);
    body.push(para(run(`RECIPE ${r.bookOrder} \u2014 ${r.title}`, { bold: true, size: 30 }) + run(` {{${r.id}}}`, { color: '999999', size: 18 }), 'Heading1'));
    if (r.reviewFlags?.length) body.push(para(run('Check: ' + r.reviewFlags.join(' \u00b7 '), { color: 'B45F06', size: 18 })));
    body.push(para(run('ORIGINAL (reference only, do not edit)', { bold: true, color: '777777', size: 20 })));
    r.rawText.split('\n').forEach((l) => body.push(para(run(l, { color: '777777', size: 19 }))));
    body.push(para(run('CLEANED (edit below this line)', { bold: true, color: '2D6A4F', size: 22 })));
    const f = (k, v) => body.push(para(run(`${k}: `, { bold: true }) + run(v ?? '')));
    f('Title', r.title); f('Category', r.category); f('Yield', r.yield || ''); f('Source', r.source || ''); f('Tags', (r.tags || []).join(', '));
    (r.notes || []).forEach((n) => f('Note', n));
    body.push(para(run('INGREDIENTS', { bold: true })));
    const nameOf = (id) => r.ingredients.find((x) => x.id === id)?.name || '';
    for (const i of r.ingredients) {
      body.push(para(run([qtyCell(i), i.unit || '', nameCell(i), notesCell(i, nameOf)].join(' | ')) + tok(i.id)));
    }
    body.push(para(run('STEPS', { bold: true })));
    let n = 0;
    for (const s of suggestSteps(r)) body.push(para(run(s.header ? s.cell : `${++n}. ${s.cell}`) + tok(s.ref.split(':')[1])));
  });
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="60"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body></w:document>`);
  writeFileSync(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
export async function paragraphs(path) {
  const zip = await JSZip.loadAsync(readFileSync(path));
  const xml = await zip.file('word/document.xml').async('string');
  return xml.split('</w:p>').map((p) => unesc(p.replace(/<w:tab\/>/g, ' ').replace(/<w:br[^>]*\/>/g, '\n').replace(/<[^>]+>/g, '')).replace(/\u00a0/g, ' ').replace(/\s+$/, '').replace(/^\s+/, ''));
}
const FR = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8' };
const fold = (s) => String(s ?? '').replace(/[½¼¾⅓⅔⅛]/g, (c) => ' ' + FR[c]).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\s+/g, ' ').trim();
// keeps the current value when the edited one only differs by Word's autocorrect
const keep = (edited, current) => (fold(edited) === fold(current) ? current : edited);

// -> { rows: sheet-style records, meta: Map(recipeId -> {category,yield,source,tags,note[]}) , warnings }
export async function readDoc(path, currentRows) {
  const paras = await paragraphs(path);
  const snapOf = new Map(currentRows.map((r) => [r.ref, r]));
  const rows = [], meta = new Map(), warnings = [];
  let rid = null, title = null, mode = null, titles = 0, n = 0, order = 0, curMeta = null, section = null;
  for (const raw of paras) {
    const line = raw.trim();
    let m = line.match(/^RECIPE\s+\d+.*\{\{([^}]+)\}\}/);
    if (m) { rid = m[1]; mode = 'orig'; titles = 0; curMeta = null; title = null; order = 0; section = null; continue; }
    if (!rid) continue;
    if (/^CLEANED\b/.test(line)) { mode = 'clean'; continue; }
    if (mode !== 'clean' || !line) continue;
    if ((m = line.match(/^(Title|Category|Yield|Source|Tags|Notes?)\s*:\s*(.*)$/i))) {
      const k = m[1].toLowerCase().replace(/^notes$/, 'note'), v = m[2].trim();
      if (k === 'title') {
        // the first Title: is the recipe itself; any later one starts a new (split-off) recipe
        if (titles++) order = 0;
        else { curMeta = { note: [] }; meta.set(rid, curMeta); }
        title = v;
        continue;
      }
      if (curMeta && titles === 1) { if (k === 'note') curMeta.note.push(v); else curMeta[k] = v; }
      continue;
    }
    if (/^INGREDIENTS$/i.test(line)) { section = 'ingredient'; continue; }
    if (/^STEPS$/i.test(line)) { section = 'step'; continue; }
    if (!title) { warnings.push(`${rid}: line before "Title:" ignored: ${line.slice(0, 50)}`); continue; }
    const t = line.match(/\s*\[\[([is]\d+)\]\]\s*$/);
    const id = t ? t[1] : '';
    const text = line.replace(/\s*\[\[([is]\d+)\]\]\s*$/, '').trim();
    const base = { recipe_id: rid, recipe_title: title, pos: n++, order: ++order };
    if (section === 'ingredient') {
      if (!text) continue;
      const parts = text.split(/(?<!\|)\|(?!\|)/).map((x) => x.trim());
      while (parts.length < 4) parts.push('');
      if (parts.length > 4) parts.splice(3, parts.length - 3, parts.slice(3).join(' | '));
      const ref = id ? `${rid}:${id}` : '';
      const cur = snapOf.get(ref);
      let snap = [];
      try { snap = JSON.parse(cur?.snap || '[]'); } catch { /* new */ }
      const [qty, unit, ing, notes] = parts.map((p, i) => keep(p, cur ? snap[i] ?? '' : p));
      rows.push({ ...base, type: 'ingredient', ref, snap: cur?.snap || '', qty: fold(qty), unit, ingredient: ing, notes, orig_qty: '', orig_unit: '', orig_ingredient: '', step: '', orig_step: '' });
    } else if (section === 'step') {
      const stepText = text.replace(/^\d+[.)]\s+/, '');
      if (!stepText) continue;
      const ref = id ? `${rid}:${id}` : '';
      const cur = snapOf.get(ref);
      rows.push({ ...base, type: 'step', ref, snap: cur?.snap ?? '', step: keep(stepText, cur?.snap ?? ''), qty: '', unit: '', ingredient: '', notes: '' });
    } else warnings.push(`${rid}: line outside INGREDIENTS/STEPS ignored: ${line.slice(0, 50)}`);
  }
  return { rows, meta, warnings };
}
