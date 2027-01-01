import { normalize, cleanDOI, isbnList, numberValue } from '../core/model.ts';
import type { Candidate, Kind, Lookup, Work, Source } from '../core/model.ts';
import { uniqueMatch } from '../core/matcher.ts';

const types: Record<string, Kind> = {
  book: 'book',
  monograph: 'book',
  'edited-book': 'book',
  'reference-book': 'book',
  'book-chapter': 'bookSection',
  'book-part': 'bookSection',
  'book-section': 'bookSection',
  'journal-article': 'journalArticle',
  article: 'journalArticle',
  'conference-paper': 'conferencePaper',
  'proceedings-article': 'conferencePaper',
  dissertation: 'thesis',
  report: 'report',
  'posted-content': 'preprint',
  preprint: 'preprint',
};
const crossURL = 'https://api.crossref.org/works';
const alexURL = 'https://api.openalex.org/works';
const alexFields =
  'id,doi,display_name,type,publication_year,authorships,primary_location,cited_by_count';
const crossFields =
  'title,author,editor,publisher,published,DOI,is-referenced-by-count,type,ISBN,container-title';
const enc = encodeURIComponent;
const year = (value: unknown) => String(value || '').match(/^\d{4}/)?.[0];
// Normalize at the provider boundary; an absent metric must never become zero.
export function fromCrossref(row: any): Candidate[] {
  const count = numberValue(row?.['is-referenced-by-count']);
  if (count === undefined || !row?.title?.[0]) return [];
  return [
    {
      source: 'Crossref',
      title: row.title[0],
      count,
      doi: cleanDOI(row.DOI),
      type: types[row.type] || 'other',
      venue: row['container-title']?.at(-1) || row.publisher,
      year: year(row.published?.['date-parts']?.[0]?.[0]),
      author: (row.author?.[0] || row.editor?.[0])?.family,
      edition: String(row['edition-number'] || ''),
      isbns: isbnList((row.ISBN || []).join(';')),
    },
  ];
}
export function crossrefCandidate(w: Work, row: any): Candidate | undefined {
  const [c] = fromCrossref(row);
  if (!c || !w.doi || c.doi !== w.doi) return;
  const same = (x?: string, y?: string) => !!normalize(x) && normalize(x) === normalize(y);
  const titles = [c.title.replace(/&amp;/gi, '&')];
  const sameAuthor = same(c.author, w.author);
  const sameYear = !!w.year && w.year === c.year;
  const sameISBN = !!c.isbns?.some((i) => w.isbns.includes(i));
  if (row.subtitle?.[0]) titles.push(c.title + ' ' + row.subtitle[0]);
  // Crossref can prefix a chapter number and list a series, book and volume
  // separately. Only use the variant that matches the exact DOI's saved title.
  if (w.type === 'bookSection') {
    titles.push(...titles.map((t) => t.replace(/^chapter\s+\d+\b[.:\s–—-]*/i, '')));
    const venue = row['container-title']?.find((v: string) => same(v, w.venue));
    if (venue) c.venue = venue;
    if (sameYear && sameAuthor && sameISBN && same(c.venue, w.venue.split(':')[0])) c.venue = w.venue;
    if (venue && sameAuthor && sameYear) {
      const main = w.title.split(':')[0];
      if (normalize(main).length >= 12 && titles.some((t) => same(t, main))) titles.push(w.title);
    }
    if (row.type === 'reference-entry' && venue) c.type = 'bookSection';
  }
  c.title = titles.find((t) => same(t, w.title)) || c.title;
  if (
    w.type === 'report' &&
    row.type === 'monograph' &&
    sameISBN &&
    sameYear &&
    same(c.title, w.title) &&
    same(c.venue, w.venue)
  )
    c.type = 'report';
  if (sameAuthor && same(c.title, w.title)) {
    if (
      w.type === 'preprint' &&
      sameYear &&
      row.type === 'journal-article' &&
      c.venue === 'SSRN Electronic Journal'
    )
      c.type = 'preprint';
    if (w.type === 'preprint' && sameYear && row.type === 'report') c.type = 'preprint';
    if (
      w.type === 'conferencePaper' &&
      row.type === 'book-chapter' &&
      same(w.venue, c.venue) &&
      c.isbns?.some((i) => w.isbns.includes(i))
    )
      c.type = 'conferencePaper';
  }
  return c;
}

export function fromAlex(row: any): Candidate[] {
  const count = numberValue(row?.cited_by_count);
  if (count === undefined || !row?.display_name) return [];
  const name = row.authorships?.[0]?.author?.display_name || '';
  return [
    {
      source: 'OpenAlex',
      title: row.display_name,
      count,
      doi: cleanDOI(row.doi),
      id: row.id,
      type: types[row.type] || 'other',
      venue:
        row.primary_location?.source?.type === 'book series'
          ? ''
          : row.primary_location?.source?.display_name,
      year: year(row.publication_year),
      author: name.trim().split(/\s+/).at(-1),
    },
  ];
}
async function json(ctx: Lookup, source: Source, url: string, headers?: Record<string, string>) {
  const data = await ctx.get(source, url, headers);
  if (!data) return;
  try {
    return JSON.parse(data);
  } catch {
    throw Error('response');
  }
}
// Crossref cannot project edition-number via select. Read complete records
// for ISBN lookups and discard each page after extracting the candidates.
async function isbnMatches(w: Work, ctx: Lookup): Promise<Candidate[]> {
  try {
    return await collectISBN(w, ctx);
  } catch (err) {
    if ((err as Error)?.message === 'cancel') throw err;
    throw Error('isbnIncomplete');
  }
}
async function collectISBN(w: Work, ctx: Lookup): Promise<Candidate[]> {
  const results = new Map<string, Candidate>();
  const size = 100;
  if (w.isbns.length > 3) throw Error('isbnIncomplete');
  for (const isbn of w.isbns) {
    const base = crossURL + '?filter=isbn:' + isbn + '&rows=' + size + '&cursor=';
    let cursor = '*',
      total: number | undefined;
    const seen = new Set<string>();
    const cursors = new Set<string>();
    while (true) {
      if (cursors.has(cursor) || cursors.size >= 100) throw Error('isbnIncomplete');
      cursors.add(cursor);
      const data = await json(ctx, 'Crossref', base + enc(cursor));
      const page = data?.message;
      const rows = page?.items;
      const reported = page?.['total-results'];
      if (
        !Array.isArray(rows) ||
        rows.length > size ||
        !Number.isSafeInteger(reported) ||
        reported < 0 ||
        (total !== undefined && total !== reported)
      )
        throw Error('isbnIncomplete');
      total = reported;
      for (const row of rows) {
        const doi = cleanDOI(row?.DOI);
        if (!doi || seen.has(doi)) throw Error('isbnIncomplete');
        seen.add(doi);
        if (types[row.type] !== w.type) continue;
        const [c] = fromCrossref(row);
        if (!c || !c.isbns?.includes(isbn)) throw Error('isbnIncomplete');
        const existing = results.get(doi);
        if (existing && JSON.stringify(existing) !== JSON.stringify(c)) throw Error('isbnIncomplete');
        results.set(doi, c);
      }
      if (seen.size === reported) break;
      cursor = page['next-cursor'];
      if (!rows.length || seen.size > reported || typeof cursor !== 'string' || !cursor.trim())
        throw Error('isbnIncomplete');
    }
  }
  return [...results.values()];
}
export async function crossref(w: Work, ctx: Lookup): Promise<Candidate[]> {
  if (w.doi) {
    const data = await json(ctx, 'Crossref', crossURL + '/' + enc(w.doi));
    if (data) {
      const candidate = crossrefCandidate(w, data.message);
      return candidate ? [candidate] : fromCrossref(data.message);
    }
  }
  if (w.isbns.length && ['book', 'bookSection'].includes(w.type)) {
    const results = await isbnMatches(w, ctx);
    if (results.length) return results;
  }
  if (!w.title || !ctx.title) return [];
  const data = await json(
    ctx,
    'Crossref',
    crossURL +
      '?query.title=' +
      enc(w.title) +
      '&rows=8' +
      (w.type === 'book' || w.type === 'bookSection' ? '' : '&select=' + crossFields)
  );
  return (data?.message?.items || []).flatMap(fromCrossref);
}
export async function openalex(w: Work, ctx: Lookup, useCrossref = true): Promise<Candidate[]> {
  const headers = ctx.openalexKey ? { Authorization: 'Bearer ' + ctx.openalexKey } : undefined;
  // Resolve an ISBN to one verified DOI first. An ISBN usually returns many chapters.
  let bridge: Candidate | undefined;
  if (useCrossref && !w.doi && w.isbns.length && ['book', 'bookSection'].includes(w.type)) {
    bridge = uniqueMatch(w, await isbnMatches(w, ctx));
    // OpenAlex title results cannot independently substantiate the given ISBN.
    if (!bridge) return [];
  }
  const doi = w.doi || bridge?.doi;
  if (doi) {
    const data = await json(
      ctx,
      'OpenAlex',
      alexURL + '/doi:' + enc(doi) + '?select=' + alexFields,
      headers
    );
    if (data)
      return fromAlex(data)
        .filter(
          (c) =>
            !bridge ||
            (c.doi === doi &&
              (!c.author || !bridge.author || normalize(c.author) === normalize(bridge.author)) &&
              (!c.year ||
                !bridge.year ||
                Math.abs(Number(c.year) - Number(bridge.year)) <= (w.type === 'bookSection' ? 1 : 0)))
        )
        .map((c) =>
          bridge && c.doi === doi
            ? {
                ...c,
                isbns: bridge.isbns,
                venue: bridge.venue,
                edition: bridge.edition,
                author: bridge.author,
                year: bridge.year,
              }
            : c
        );
  }
  if (!w.title || !ctx.title) return [];
  const url =
    alexURL +
    '?filter=title.search:' +
    enc(w.title.replace(/[,:|+]/g, ' ')) +
    '&per_page=8&select=' +
    alexFields;
  const data = await json(ctx, 'OpenAlex', url, headers);
  return (data?.results || []).flatMap(fromAlex);
}
export async function byIdentifier(
  w: Work,
  ctx: Lookup,
  source: 'Semantic Scholar' | 'INSPIRE-HEP'
): Promise<Candidate[]> {
  if (w.type === 'book' || w.type === 'bookSection') return [];
  const semantic = source === 'Semantic Scholar';
  for (const [kind, id] of [
    ['doi', w.doi],
    ['arxiv', w.arxiv],
  ]) {
    if (!id) continue;
    const url = semantic
      ? 'https://api.semanticscholar.org/graph/v1/paper/' +
        kind.toUpperCase() +
        ':' +
        enc(id) +
        '?fields=title,year,citationCount,externalIds'
      : 'https://inspirehep.net/api/' + kind + '/' + enc(id);
    const data = await json(
      ctx,
      source,
      url,
      semantic && ctx.semanticKey ? { 'x-api-key': ctx.semanticKey } : undefined
    );
    const count = numberValue(semantic ? data?.citationCount : data?.metadata?.citation_count);
    if (count === undefined) continue;
    const title = semantic ? data.title : data.metadata.titles?.[0]?.title;
    const doi = cleanDOI(semantic ? data.externalIds?.DOI : data.metadata.dois?.[0]?.value);
    if (doi && w.doi && doi !== w.doi) continue;
    if (title)
      return [
        {
          source,
          title,
          count,
          doi: doi || w.doi,
          id: kind + ':' + id,
          year: year(data.year),
          type: w.type,
        },
      ];
  }
  return [];
}
