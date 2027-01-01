import { ConfirmedCount } from './gate.ts';
import { sources, normalize } from './model.ts';
import type { Work, Source, Lookup, Candidate, RecordCount } from './model.ts';
import { compatible, uniqueMatch } from './matcher.ts';
import { cnki, linked } from '../providers/cnki.ts';
import { byIdentifier, crossref, openalex } from '../providers/international.ts';

export type Mode = Source | 'smart' | 'choose';
const retryable = new Set(['cnkiAccess', 'cnkiThrottle', 'cnkiNetwork', 'cnkiLayout', 'cnkiMetric']);
export const retryableCNKI = (code: string) => retryable.has(code);
const cnkiErrors: Record<string, string> = {
  access: 'cnkiAccess',
  network: 'cnkiNetwork',
  throttle: 'cnkiThrottle',
  response: 'cnkiLayout',
  page: 'cnkiMetric',
};
export type Settings = Lookup & {
  preferred: Source;
  chinese: Source;
  enabled: Source[];
  shareChinese: boolean;
  batchCNKI?: (work: Work) => Promise<Pick<RecordCount, 'count' | 'source'>[]>;
};
export function order(work: Work, mode: Mode, ctx: Settings): Source[] {
  if (mode !== 'smart' && mode !== 'choose') return [mode];
  const intl: Source[] = [ctx.preferred, 'OpenAlex', 'Crossref', 'Semantic Scholar', 'INSPIRE-HEP'];
  const list: Source[] = work.chinese ? [ctx.chinese, 'CNKI', ...intl] : intl;
  return [...new Set(list)].filter(
    (s) =>
      ctx.enabled.includes(s) && (!work.chinese || ctx.shareChinese || s === 'CNKI' || s === ctx.chinese)
  );
}
async function search(w: Work, source: Source, ctx: Settings) {
  switch (source) {
    case 'CNKI':
      return cnki(w, ctx);
    case 'Crossref':
      return crossref(w, ctx);
    case 'OpenAlex':
      return openalex(w, ctx, ctx.enabled.includes('Crossref'));
    default:
      return byIdentifier(w, ctx, source);
  }
}
export async function lookup(
  work: Work,
  mode: Mode,
  ctx: Settings,
  date: string,
  cancelled: () => boolean
) {
  const entries: RecordCount[] = [],
    candidates: Candidate[] = [],
    issues: string[] = [];
  const sequence = order(work, mode, ctx);
  const book = work.type === 'book' || work.type === 'bookSection';
  if (!sequence.length) issues.push('disabled');
  for (const source of sequence) {
    if (cancelled()) break;
    try {
      if (source === 'CNKI' && ctx.batchCNKI) {
        const [hit] = await ctx.batchCNKI(work);
        if (hit) {
          entries.push({ ...hit, date });
          break;
        }
        issues.push('none');
        continue;
      }
      const found = await search(work, source, ctx);
      const list = found.filter((c) => compatible(work, c));
      // A second index may lack the ISBN or edition that ruled out this DOI.
      // Do not let sparse metadata turn that conflict into an automatic match.
      if (
        book &&
        work.doi &&
        mode !== 'choose' &&
        !list.length &&
        found.some((c) => c.doi === work.doi)
      ) {
        issues.push('ambiguous');
        break;
      }
      const matches = list.filter((c) => linked(work, c));
      const best = matches.length === 1 ? matches[0] : uniqueMatch(work, list);
      if (best && mode !== 'choose') {
        entries.push({ source, count: best.count, date });
        break;
      } else {
        const choices = list.filter(
          (c) =>
            c.title &&
            (normalize(c.title) === normalize(work.title) ||
              (book && !work.title && c.isbns?.some((isbn) => work.isbns.includes(isbn))) ||
              mode === 'choose' ||
              (c.doi === work.doi && !!c.doi))
        );
        candidates.push(...choices);
        if (choices.length) {
          issues.push('ambiguous');
          if (mode !== 'choose' && (source === 'CNKI' || book)) break;
        }
      }
    } catch (e: any) {
      if (source === 'CNKI' && e instanceof ConfirmedCount) {
        entries.push({ source, count: e.count, date });
        break;
      }
      const code =
        source === 'CNKI'
          ? cnkiErrors[e?.message] || e?.message || 'cnkiLayout'
          : e?.message || 'response';
      issues.push(code);
      // A provider outage is not a confirmed absence. Retry these entries
      // later rather than replacing good counts with a different metric.
      if (
        code === 'cancel' ||
        code === 'isbnIncomplete' ||
        (source === 'CNKI' && !['skipCNKI', 'bookAccess', 'needLink'].includes(code))
      )
        break;
    }
  }
  return { entries, candidates, issues };
}
export function validSource(value: string, fallback: Source) {
  return sources.find((source) => value === source) || fallback;
}
