// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { cleanDOI, normalize } from '../core/model.ts';
import type { Work, Get, Candidate } from '../core/model.ts';
import { crossrefCandidate, fromCrossref } from './international.ts';
import { uniqueMatch } from '../core/matcher.ts';

export function crossrefRows(rows: unknown[]) {
  const index = new Map<string, any[]>();
  for (const row of rows as any[]) {
    const doi = cleanDOI(row?.DOI);
    if (!doi) continue;
    const bucket = index.get(doi) || [];
    bucket.push(row);
    index.set(doi, bucket);
  }
  return index;
}

export function matchCrossrefDOI(w: Work, index: Map<string, any[]>) {
  const rows = index.get(w.doi);
  if (!rows || rows.length !== 1) return;
  const hit = crossrefCandidate(w, rows[0]);
  return hit && uniqueMatch(w, [hit]);
}

const select =
  'title,author,editor,publisher,published,DOI,is-referenced-by-count,type,ISBN,container-title,subtitle';
export async function crossrefBatch(dois: string[], get: Get) {
  const ids = new Set(dois.filter(Boolean));
  if (!ids.size) return new Map<string, any[]>();
  const filters = Array.from(ids, (id) => 'doi:' + encodeURIComponent(id)).join(',');
  if (ids.size > 40 || filters.length > 3500) throw Error('oversize');
  const text = await get(
    'Crossref',
    'https://api.crossref.org/works?rows=' + ids.size + '&filter=' + filters + '&select=' + select
  );
  const rows = JSON.parse(text)?.message?.items;
  if (!Array.isArray(rows)) throw Error('response');
  return crossrefRows(rows.filter((r) => ids.has(cleanDOI(r.DOI))));
}

// For an offline response, an identifier on the item always takes priority.
// Missing DOIs may be resolved using the same unique title/edition checks as
// the online search. Never pick a chapter by its parent ISBN alone.
export function crossrefFileMatcher(rows: unknown[]) {
  const byDOI = crossrefRows(rows);
  const byTitle = new Map<string, Candidate[]>();
  for (const [id, records] of byDOI) {
    if (records.length !== 1) continue;
    try {
      const [c] = fromCrossref(records[0]);
      if (!c || c.doi !== id) continue;
      const key = normalize(c.title);
      if (!key) continue;
      const bucket = byTitle.get(key) || [];
      bucket.push(c);
      byTitle.set(key, bucket);
    } catch {
      continue;
    }
  }
  return (w: Work) =>
    w.doi ? matchCrossrefDOI(w, byDOI) : uniqueMatch(w, byTitle.get(normalize(w.title)) || []);
}
