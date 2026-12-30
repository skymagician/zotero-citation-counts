import { cleanDOI, numberValue, normalize } from '../core/model.ts';
import type { Work, Candidate, Lookup } from '../core/model.ts';

export function searchURL(w: Work) {
  if (w.type === 'book') return 'https://cbad.cnki.net/';
  return (
    w.cnki || 'https://kns.cnki.net/kns8s/defaultresult/index?kw=' + encodeURIComponent(w.title || w.doi)
  );
}
function text(doc: Document, selector: string) {
  return doc.querySelector(selector)?.textContent?.trim() || '';
}
export function detail(doc: Document, work: Work): Candidate[] {
  if (
    /登录|验证|访问受限|验证码|安全检查|login|captcha/i.test(doc.title) ||
    doc.querySelector('#captcha-element, #slideVerify')
  )
    throw Error('access');
  const title =
    doc.querySelector('.wx-tit h1')?.firstChild?.textContent?.trim() ||
    text(doc, '.wx-tit h1, h1.title, h1#title') ||
    doc.querySelector('meta[name="citation_title"]')?.getAttribute('content') ||
    '';
  if (!title) throw Error('page');
  const doi = cleanDOI(doc.querySelector('meta[name="citation_doi"]')?.getAttribute('content') || '');
  const counts = new Set<number>();
  for (const el of doc.querySelectorAll(
    '#RefAuthorArea .num, #citations + span, #citedby-count, [data-cited-count]'
  )) {
    const raw = (el.getAttribute('data-cited-count') || el.textContent || '').normalize('NFKC');
    const count = numberValue(
      raw.replace(/^\s*(?:被引(?:频次|量|次数)?\s*:?\s*)?[[（(]?/, '').replace(/[\]）)]?\s*$/, '')
    );
    if (count !== undefined) counts.add(count);
  }
  if (counts.size !== 1) throw Error('page');
  const author = text(doc, '#authorpart a, .author a, .author span a').replace(/[0-9;\s]+$/, '');
  const year = doc
    .querySelector('meta[name="citation_publication_date"]')
    ?.getAttribute('content')
    ?.match(/\d{4}/)?.[0];
  // A saved CNKI identifier + exact title verifies the linked document even on
  // pages without authors or dates. Never use a bare title from a search list.
  return [{ source: 'CNKI', title, count: [...counts][0], doi, author, year, id: work.cnki }];
}
export function linked(work: Work, c: Candidate) {
  return (
    c.source === 'CNKI' &&
    !!work.cnki &&
    work.cnki === c.id &&
    !!normalize(work.title) &&
    normalize(work.title) === normalize(c.title) &&
    !(work.doi && c.doi && work.doi !== c.doi) &&
    !(work.year && c.year && work.year !== c.year) &&
    !(work.author && c.author && normalize(work.author) !== normalize(c.author))
  );
}
export function parseCNKI(doc: Document, w: Work): Candidate[] {
  if (
    /登录|验证|访问受限|安全检查|login|captcha/i.test(doc.title) ||
    doc.querySelector('#captcha-element, #slideVerify, .verify-wrapper')
  )
    throw Error('access');
  const rows: Candidate[] = [];
  for (const tr of doc.querySelectorAll('table tbody tr')) {
    const cell = (sel: string) => tr.querySelector(sel)?.textContent?.trim() || '';
    const title = cell('td.name a, td.title a');
    const count = numberValue(cell('td.quote, td.cited, td.cited-count'));
    if (!title || count === undefined) continue;
    const author = (cell('td.author a') || cell('td.author')).split(/[\s,;，；]+/)[0];
    const year = cell('td.date, td.year').match(/\d{4}/)?.[0];
    rows.push({ source: 'CNKI', title, count, author, year, venue: cell('td.source') });
  }
  return rows.length ? rows : detail(doc, w);
}
export async function cnki(work: Work, ctx: Lookup) {
  if (work.type === 'book' || work.type === 'bookSection') throw Error('bookAccess');
  if (!work.cnki && !(ctx.title && (work.title || work.doi))) throw Error('needLink');
  const html = await ctx.get('CNKI', searchURL(work));
  return html ? parseCNKI(ctx.parse(html), work) : [];
}
