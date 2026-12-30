import { sources, keyValue, numberValue } from '../core/model.ts';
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
export function readCount(extra: string, source?: Source): number | undefined {
  const value = numberValue(keyValue(extra, source ? countKey(source) : 'Citation Count'));
  if (value !== undefined) return value;
  for (const line of extra.split(/\r?\n/)) {
    const entry = oldCount(line);
    if (entry && (!source || entry.source === source)) return entry.count;
  }
  if (!source) return numberValue(keyValue(extra, 'CNKICite'));
}
function dated(entry: RecordCount) {
  return entry.source + ' = ' + entry.count + (entry.date ? ' [' + entry.date + ']' : '');
}
function replace(extra: string, changes: Map<string, string>, removeOld: boolean) {
  const eol = extra.includes('\r\n') ? '\r\n' : '\n';
  const pending = new Map(changes);
  const owned = new Map([...changes.keys()].map((k) => [k.toLowerCase(), k]));
  const lines: string[] = [];
  let inMetadata = true;
  for (const line of extra ? extra.split(/\r?\n/) : []) {
    if (removeOld && oldCount(line)) continue;
    const idx = line.indexOf(':');
    const key = idx > 0 && owned.get(line.slice(0, idx).trim().toLowerCase());
    if (key) {
      if (inMetadata && pending.has(key)) {
        const value = pending.get(key);
        if (value) lines.push(key + ': ' + value);
        pending.delete(key);
      }
      continue;
    }
    if (idx <= 0) inMetadata = false;
    lines.push(line);
  }
  // Put our keys at the end of the leading metadata block. Never move free text
  // above CSL variables or serialize unrelated repeated keys through a Map.
  let i = 0;
  while (i < lines.length && /^[^:\n]+:/.test(lines[i])) i++;
  lines.splice(i, 0, ...[...pending].filter(([, v]) => v !== '').map(([k, v]) => k + ': ' + v));
  return lines.join(eol);
}
function summary(changes: Map<string, string>, entry: RecordCount) {
  changes.set('Citation Count', String(entry.count));
  changes.set('Citation Source', entry.source);
  changes.set('Citation Updated', entry.date || '');
}
function detail(changes: Map<string, string>, entry: RecordCount) {
  changes.set(countKey(entry.source), String(entry.count));
  changes.set(dateKey(entry.source), entry.date || '');
}
function archive(extra: string, changes: Map<string, string>, entries: RecordCount[]) {
  const old = keyValue(extra, 'Citation History');
  const values = new Set(old ? old.split(' | ') : []);
  for (const entry of entries) values.add(dated(entry));
  if (values.size) changes.set('Citation History', [...values].join(' | '));
}
export function writeCounts(extra: string, entries: RecordCount[], history = false) {
  if (!entries.length) return extra;
  const changes = new Map<string, string>();
  summary(changes, entries[0]);
  const previous: RecordCount[] = [];
  for (const entry of entries) {
    if (numberValue(entry.count) === undefined) throw Error('invalid-count');
    const count = numberValue(keyValue(extra, countKey(entry.source)));
    const date = keyValue(extra, dateKey(entry.source));
    if (history && count !== undefined && count !== entry.count)
      previous.push({ source: entry.source, count, date });
    detail(changes, entry);
  }
  if (previous.length) archive(extra, changes, previous);
  return replace(extra, changes, false);
}
export function migrate(extra: string) {
  const entries = extra
    .split(/\r?\n/)
    .map(oldCount)
    .filter((e): e is RecordCount => !!e)
    .sort((a, b) => b.date!.localeCompare(a.date!));
  if (!entries.length) return extra;
  const changes = new Map<string, string>();
  const older: RecordCount[] = [];
  for (const e of entries) {
    if (changes.has(countKey(e.source)) || keyValue(extra, countKey(e.source))) older.push(e);
    else detail(changes, e);
  }
  if (!['Citation Count', 'Citation Source', 'Citation Updated'].some((k) => keyValue(extra, k))) {
    const first = entries[0];
    const count = numberValue(keyValue(extra, countKey(first.source)));
    summary(
      changes,
      count === undefined
        ? first
        : { count, source: first.source, date: keyValue(extra, dateKey(first.source)) }
    );
  }
  if (older.length) archive(extra, changes, older);
  return replace(extra, changes, true);
}
