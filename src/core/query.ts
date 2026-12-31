import { ConfirmedCount } from './gate.ts';
import { sources, normalize } from './model.ts';
import type { Work, Source, Lookup, Candidate, RecordCount } from './model.ts';
import { compatible, uniqueMatch } from './matcher.ts';
import { cnki, linked } from '../providers/cnki.ts';
import { byIdentifier, crossref, openalex } from '../providers/international.ts';

export type Mode = Source | 'smart' | 'choose';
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
      const list = (await search(work, source, ctx)).filter((c) => compatible(work, c));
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
              mode === 'choose' ||
              (c.doi === work.doi && !!c.doi))
        );
        candidates.push(...choices);
        if (choices.length) issues.push('ambiguous');
      }
    } catch (e: any) {
      if (source === 'CNKI' && e instanceof ConfirmedCount) {
        entries.push({ source, count: e.count, date });
        break;
      }
      issues.push(e.message);
      // A provider outage is not a confirmed absence. Retry these entries
      // later rather than replacing good counts with a different metric.
      if (
        source === 'CNKI' &&
        ['cnkiAccess', 'cnkiThrottle', 'cnkiNetwork', 'cancel'].includes(e.message)
      )
        break;
    }
  }
  return { entries, candidates, issues };
}
export function validSource(value: string, fallback: Source) {
  return sources.find((source) => value === source) || fallback;
}
