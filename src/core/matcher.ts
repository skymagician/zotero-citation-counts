import { normalize } from './model.ts';
import type { Candidate, Work } from './model.ts';

function same(a?: string, b?: string) {
  return !!normalize(a) && normalize(a) === normalize(b);
}

function edition(value: string) {
  // Compare standard edition labels without conflating revisions or translations.
  const s = normalize(value);
  return s.match(/^(?:第)?(\d+)(?:(?:st|nd|rd|th)?(?:edition|ed)?|版)$/)?.[1] || s;
}

function matchesType(work: Work, c: Candidate) {
  if (c.type === work.type) return true;
  // Some indexes group conference and journal papers under "article".
  return (
    work.type === 'conferencePaper' && c.type === 'journalArticle' && !!work.doi && work.doi === c.doi
  );
}

export function compatible(work: Work, c: Candidate) {
  if (c.type && !matchesType(work, c)) return false;
  if (c.doi && work.doi && c.doi !== work.doi) return false;
  if (work.type === 'book' || work.type === 'bookSection') {
    if (c.edition && work.edition && edition(c.edition) !== edition(work.edition)) return false;
    if (work.isbns.length && c.isbns?.length && !c.isbns.some((id) => work.isbns.includes(id)))
      return false;
    if (work.type === 'bookSection' && c.venue && work.venue && !same(c.venue, work.venue)) return false;
  }
  return true;
}

export function confident(work: Work, c: Candidate): boolean {
  if (!compatible(work, c)) return false;
  const book = work.type === 'book' || work.type === 'bookSection';
  if (work.doi && work.doi === c.doi) {
    if (book && (!matchesType(work, c) || (work.title && !same(c.title, work.title)))) return false;
    return true;
  }
  if (c.id === 'arxiv:' + work.arxiv && work.arxiv && same(work.title, c.title)) return true;
  // ISBN identifies a publication, not the individual work within it.
  if (book && !matchesType(work, c)) return false;
  if (!same(work.title, c.title)) return false;

  const author = same(work.author, c.author);
  if (work.author && c.author && !author) return false;
  const isbn = c.isbns?.some((id) => work.isbns.includes(id));
  if (book && work.isbns.length && !isbn) return false;
  if (work.type === 'bookSection' && (!author || !same(work.venue, c.venue))) return false;
  if (work.year && c.year && work.year !== c.year) {
    // A chapter can appear online the year before the printed volume. Only
    // allow that difference when every other independent identifier agrees.
    return work.type === 'bookSection' && !!isbn && Math.abs(Number(work.year) - Number(c.year)) === 1;
  }
  if (work.type === 'book' && isbn) return true;
  if (book && work.edition && !isbn && !c.edition) return false;
  if (
    ['thesis', 'conferencePaper', 'journalArticle'].includes(work.type) &&
    work.venue &&
    c.venue &&
    !same(work.venue, c.venue)
  )
    return false;
  return author && !!work.year && work.year === c.year;
}
export function uniqueMatch(work: Work, results: Candidate[]) {
  const valid = results.filter((c) => confident(work, c));
  return valid.length === 1 ? valid[0] : undefined;
}
