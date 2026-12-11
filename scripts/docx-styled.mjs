// Reads a Word document with its paragraph styles and comments.
// readStyled(path) -> { paragraphs: [{ i, style, text, comments: [id] }], comments: Map(id -> { id, text, author, anchor }) }
import JSZip from 'jszip';
import { readFileSync } from 'fs';

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const plain = (x) => unesc(x.replace(/<w:tab\/>/g, ' ').replace(/<w:br[^>]*\/>/g, ' ').replace(/<w:(?:delText|instrText)[^>]*>[^<]*<\/w:(?:delText|instrText)>/g, '').replace(/<[^>]+>/g, '')).replace(/[\u200b-\u200f\ufeff\u00a0]/g, ' ').replace(/\s+/g, ' ').trim();

export async function readStyled(path) {
  const zip = await JSZip.loadAsync(readFileSync(path));
  const xml = await zip.file('word/document.xml').async('string');
  const cxml = zip.file('word/comments.xml') ? await zip.file('word/comments.xml').async('string') : '';
  const comments = new Map();
  for (const m of cxml.matchAll(/<w:comment\b([^>]*)>([\s\S]*?)<\/w:comment>/g)) {
    const id = (m[1].match(/w:id="(\d+)"/) || [])[1];
    const author = unesc((m[1].match(/w:author="([^"]*)"/) || [])[1] || '');
    comments.set(id, { id, text: m[2].split('</w:p>').map(plain).filter(Boolean).join('\n'), author, anchor: '' });
  }
  const paragraphs = [];
  const open = new Set();
  for (const m of xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    const p = m[0];
    const style = (p.match(/<w:pStyle w:val="([^"]+)"/) || [])[1] || 'Normal';
    const ids = new Set(open);
    // walk markers in order so ranges that start/end mid-paragraph or span paragraphs are tracked
    for (const t of p.matchAll(/<w:commentRangeStart w:id="(\d+)"\/>|<w:commentRangeEnd w:id="(\d+)"\/>|<w:commentReference w:id="(\d+)"\/>/g)) {
      if (t[1] != null) { open.add(t[1]); ids.add(t[1]); }
      else if (t[2] != null) open.delete(t[2]);
      else ids.add(t[3]);
    }
    const text = plain(p);
    paragraphs.push({ i: paragraphs.length, style, text, comments: [...ids].filter((c) => comments.has(c)) });
  }
  // the anchor is the text of the first paragraph a comment touches
  for (const p of paragraphs) for (const id of p.comments) if (!comments.get(id).anchor) comments.get(id).anchor = p.text;
  return { paragraphs, comments };
}
