// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { normalize, numberValue } from '../core/model.ts';
import type { Candidate, Work } from '../core/model.ts';

export type Row = Candidate & { filename: string; early: boolean };

// A blank or unreadable counter is different from a missing work. Keep the
// titles separate so a damaged row does not discard other hits on the page.
export type GridPage = { rows: Row[]; missing: Set<string> };
export const emptyGrid = (): GridPage => ({ rows: [], missing: new Set() });
const noResults = '.no-result,.no-result-box,.no-data';
const metricSelector = 'td.quote,td.cited,td.cited-count';
export const resultSelector =
  'table.result-table-list tbody tr td.name, table.result-table-list tbody tr td.title, ' + noResults;

export function parseGrid(doc: Document): GridPage | undefined {
  const table = doc.querySelector('table.result-table-list');
  if (!table && !doc.querySelector('table td.name,table td.title')) {
    return doc.querySelector(noResults) ? emptyGrid() : undefined;
  }
  const page = emptyGrid();
  let hasMetricColumn = false;
  const elements = table ? table.querySelectorAll('tbody tr') : doc.querySelectorAll('table tbody tr');
  if (!elements.length) return doc.querySelector(noResults) ? page : undefined;
  for (const tr of elements) {
    const val = (sel: string) => tr.querySelector(sel)?.textContent?.trim() || '';
    const title = val('td.name a,td.title a') || val('td.name,td.title');
    if (!title && tr.querySelector(noResults)) continue;
    const metrics = [...tr.querySelectorAll(metricSelector)];
    if (!normalize(title)) throw Error('cnkiLayout');
    if (metrics.length) hasMetricColumn = true;
    const counts = new Set(metrics.map((el) => numberValue(el.textContent || '')));
    const [count] = counts;
    if (counts.size !== 1 || count === undefined) {
      page.missing.add(normalize(title));
      continue;
    }
    const author = (val('td.author a') || val('td.author')).split(/[;,，；、]/)[0].trim();
    page.rows.push({
      title,
      author,
      count,
      source: 'CNKI',
      venue: val('td.source a') || val('td.source'),
      year: val('td.date,td.year').match(/(?:19|20)\d{2}/)?.[0],
      filename: tr.querySelector('[data-filename]')?.getAttribute('data-filename') || '',
      early: /首发|录用定稿|优先出版/.test(val('td.name,td.title')),
    });
  }
  // Missing metric columns across the entire table mean a layout change.
  if (page.missing.size && !hasMetricColumn) throw Error('cnkiLayout');
  return page;
}
export function gridMatch(w: Work, rows: Row[]) {
  let filename = '';
  try {
    filename = new URL(w.cnki).searchParams.get('filename') || '';
  } catch {}
  const list = rows
    .filter((r) => normalize(w.title) && normalize(w.title) === normalize(r.title))
    .filter((r) => {
      if (w.author && r.author && normalize(w.author) !== normalize(r.author)) return false;
      const sameJournal = !!normalize(w.venue) && normalize(w.venue) === normalize(r.venue);
      if (w.type === 'journalArticle' && w.venue && r.venue && !sameJournal) return false;
      if (filename && r.filename) return filename.toLowerCase() === r.filename.toLowerCase();
      if (!normalize(w.author) || normalize(w.author) !== normalize(r.author)) return false;
      if (w.year && r.year && w.year !== r.year) {
        // CNKI dates online-first papers before their print issue.
        return (
          sameJournal &&
          Math.abs(Number(w.year) - Number(r.year)) === 1 &&
          (r.early || /CAPJ/i.test(w.cnki))
        );
      }
      return sameJournal || !!(w.year && r.year && w.year === r.year);
    });
  return list.length === 1 ? list[0] : undefined;
}
