import { sources, numberValue } from '../core/model.ts';
import type { Source, RecordCount } from '../core/model.ts';

export const countKey = (source: Source) => (source === 'CNKI' ? 'CNKICite' : source + ' Citations');
const dateKey = (source: Source) => source + ' Citations Updated';
const legacy =
  /^(\d+) citations\s*\((OpenAlex|Crossref|CNKI|INSPIRE-HEP|Semantic Scholar)(?:\/(?:DOI|title|arXiv))?\)\s*\[(\d{4})-(\d\d?)-(\d\d?)\](?:<>)?\s*$/i;
export function oldCount(line: string): RecordCount | undefined {
  const m = line.match(legacy);
  if (!m) return;
  const count = numberValue(m[1]);
  const source = sources.find((s) => s.toLowerCase() === m[2].toLowerCase());
  if (!source || count === undefined) return;
  const date = m[3] + '-' + m[4].padStart(2, '0') + '-' + m[5].padStart(2, '0');
  if (Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date))
    return { source, count, date };
}

type Stored = Omit<RecordCount, 'source'> & { source: Source | 'Google Scholar' };
const primary = ['Citation Count', 'Citation Source', 'Citation Updated'];
const owned = new Set(
  [
    ...primary,
    'Citation History',
    ...sources.flatMap((s) => [countKey(s), dateKey(s), s + ' Citations']),
  ].map((k) => k.toLowerCase())
);
function dateOnly(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value)
    ? value
    : undefined;
}
// Accept the timestamped Google Scholar plugin format only. An unrelated
// user field with the same acronym must survive both updates and cleanup.
function scholar(line: string): Stored | undefined {
  const m = line.match(
    /^\s*GSCC:\s*(\d+)\s+(\d{4}-\d\d-\d\d)T\d\d:\d\d:\d\d(?:\.\d+)?Z(?:\s+\d+(?:\.\d+)?)?\s*$/i
  );
  if (!m) return;
  const count = numberValue(m[1]),
    date = dateOnly(m[2]);
  if (count !== undefined && date) return { count, date, source: 'Google Scholar' };
}
function parseExtra(extra: string) {
  const eol = extra.includes('\r\n') ? '\r\n' : '\n';
  const lines: string[] = [],
    legacyEntries: Stored[] = [];
  const fields = new Map<string, string[]>();
  let malformedCNKI = false,
    position: number | undefined;
  for (const line of extra ? extra.split(/\r?\n/) : []) {
    const i = line.indexOf(':');
    const key = i > 0 ? line.slice(0, i).trim().toLowerCase() : '';
    if (owned.has(key)) {
      const value = line.slice(i + 1).trim();
      if (key === 'cnkicite' && value === '(') malformedCNKI = true;
      if (!fields.has(key)) fields.set(key, []);
      fields.get(key)!.push(value);
      if (key === 'citation count') position ??= lines.length;
    } else {
      const entry = oldCount(line) || scholar(line);
      if (entry) legacyEntries.push(entry);
      else lines.push(line);
    }
  }
  const values = (key: string) => fields.get(key.toLowerCase()) || [];
  const entries: Stored[] = [];
  const names: Stored['source'][] = [...sources, 'Google Scholar'];
  const counts = values(primary[0]);
  counts.forEach((raw, i) => {
    const count = numberValue(raw);
    const source = names.find((s) => s.toLowerCase() === values(primary[1])[i]?.toLowerCase());
    if (source && count !== undefined)
      entries.push({ source, count, date: dateOnly(values(primary[2])[i]) });
  });
  for (const source of sources) {
    const amounts = values(countKey(source));
    const details = source === 'CNKI' && !amounts.length ? values('CNKI Citations') : amounts;
    details.forEach((raw, i) => {
      const count = numberValue(raw);
      if (count !== undefined)
        entries.push({ source, count, date: dateOnly(values(dateKey(source))[i]) });
    });
  }
  // A same-day summary records which of the indexes actually won the last
  // refresh. A larger count alone never takes precedence.
  const latest = [...entries, ...legacyEntries].reduce<Stored | undefined>(
    (best, next) => (!best || (next.date || '') > (best.date || '') ? next : best),
    undefined
  );
  const render = (entry?: Stored) => {
    const result = lines.slice();
    if (entry) {
      let i = 0;
      while (i < (position ?? result.length) && /^[^:\n]+:/.test(result[i])) i++;
      const block = ['Citation Count: ' + entry.count, 'Citation Source: ' + entry.source];
      if (entry.date) block.push('Citation Updated: ' + entry.date);
      result.splice(i, 0, ...block);
    }
    return result.join(eol);
  };
  return {
    latest,
    render,
    standalone: numberValue(counts[0]),
    emptyPlaceholder: malformedCNKI && fields.size === 1 && values('CNKICite').length === 1,
  };
}
export function readCount(extra: string, source?: Source): number | undefined {
  const { latest, standalone } = parseExtra(extra);
  if (!source) return latest?.count ?? standalone;
  return latest?.source === source ? latest.count : undefined;
}

export function writeCounts(extra: string, entries: RecordCount[]) {
  const hit = entries[0];
  if (!hit) return extra;
  if (numberValue(hit.count) === undefined) throw Error('invalid-count');
  if (hit.date && !dateOnly(hit.date)) throw Error('invalid-date');
  return parseExtra(extra).render(hit);
}

export function migrate(extra: string) {
  const { latest, render, emptyPlaceholder } = parseExtra(extra);
  if (latest) return render(latest);
  // A broken CNKI translator placeholder carries no count. Never turn it
  // into zero or fabricate a retrieval date for an undated count.
  return emptyPlaceholder ? render() : extra;
}
