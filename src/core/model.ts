export const sources = ['CNKI', 'OpenAlex', 'Crossref', 'Semantic Scholar', 'INSPIRE-HEP'] as const;
export type Source = (typeof sources)[number];
export const kinds = [
  'book',
  'bookSection',
  'journalArticle',
  'conferencePaper',
  'thesis',
  'report',
  'preprint',
] as const;
export type Kind = (typeof kinds)[number];
export type Work = {
  type: Kind;
  title: string;
  author: string;
  year: string;
  venue: string;
  edition: string;
  doi: string;
  isbns: string[];
  arxiv: string;
  cnki: string;
  chinese: boolean;
};
export type Candidate = {
  source: Source;
  title: string;
  count: number;
  year?: string;
  author?: string;
  doi?: string;
  type?: Kind | 'other';
  venue?: string;
  edition?: string;
  isbns?: string[];
  id?: string;
};
export type RecordCount = { source: Source; count: number; date?: string };
export type Get = (source: Source, url: string, headers?: Record<string, string>) => Promise<string>;
export type Lookup = {
  get: Get;
  title: boolean;
  openalexKey: string;
  semanticKey: string;
  parse: (html: string) => Document;
};
export function numberValue(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  if (typeof value !== 'string') return;
  const s = value.normalize('NFKC').trim();
  if (/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s)) return numberValue(Number(s.replaceAll(',', '')));
}
export function keyValue(text: string, key: string): string {
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0 && line.slice(0, i).trim().toLowerCase() === key.toLowerCase())
      return line.slice(i + 1).trim();
  }
  return '';
}
export function normalize(text = '') {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}
export function cleanDOI(text?: unknown): string {
  if (typeof text !== 'string') return '';
  const s = text.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
  return /^10\.\d{4,9}\/\S+$/i.test(s) ? s.toLowerCase() : '';
}
export function isbnList(text = '') {
  const vals =
    text
      .normalize('NFKC')
      .toUpperCase()
      .match(/(?<!\d)(?:97[89][\s-]*)?(?:\d[\s-]*){9}[\dX](?!\d)/g) ?? [];
  const ids = new Set<string>();
  for (const val of vals) {
    let id = val.replace(/[\s-]/g, '');
    const sum13 = (s: string) => [...s].reduce((sum, ch, i) => sum + Number(ch) * (i % 2 ? 3 : 1), 0);
    if (id.length === 10) {
      if ([...id].reduce((sum, ch, i) => sum + (ch === 'X' ? 10 : Number(ch)) * (10 - i), 0) % 11)
        continue;
      id = '978' + id.slice(0, -1);
      id += (10 - (sum13(id) % 10)) % 10;
    }
    if (sum13(id) % 10 === 0) ids.add(id);
  }
  return [...ids];
}
export function cnkiAddress(extra: string, url: string, doi: string): string {
  let uri: URL | undefined;
  try {
    const u = new URL(url);
    if (
      ['kns.cnki.net', 'kns8.cnki.net', 'link.cnki.net', 'kns.cnki.com.cn', 'kns.cnki.net.cn'].includes(
        u.hostname
      ) &&
      /^https?:$/.test(u.protocol) &&
      !u.username &&
      !u.password &&
      !u.port
    ) {
      u.protocol = 'https:';
      u.hash = '';
      uri = u;
    }
  } catch {
    /* Missing URL */
  }
  const params = new URLSearchParams();
  for (const name of ['dbcode', 'dbname', 'filename']) {
    const value =
      keyValue(extra, name) ||
      [...(uri?.searchParams || [])].find(([k]) => k.toLowerCase() === name)?.[1];
    if (value && /^[\w.-]{1,100}$/.test(value)) params.set(name, value);
  }
  if (params.has('filename') && params.has('dbname'))
    return 'https://kns.cnki.net/KCMS/detail/detail.aspx?' + params;
  if (uri && /^\/(?:kcms2?\/(?:article\/abstract|detail\/)|doi\/)/i.test(uri.pathname)) return uri.href;
  return doi.includes('.cnki.')
    ? 'https://link.cnki.net/doi/' + doi.split('/').map(encodeURIComponent).join('/')
    : '';
}
export interface Item {
  id: number;
  key: string;
  libraryID: number;
  itemType: Kind;
  isFeedItem?: boolean;
  deleted?: boolean;
  isRegularItem(): boolean;
  isEditable(): boolean;
  getField(key: string): string;
  getCreators(): { lastName: string; firstName?: string; creatorTypeID: number }[];
  setField(key: string, text: string): void;
  saveTx(): Promise<unknown>;
}
export function describe(item: Item): Work {
  const field = (name: string) => String(item.getField(name) || '').trim();
  const extra = field('extra'),
    url = field('url'),
    title = field('title');
  const doi =
    cleanDOI(field('DOI')) || cleanDOI(keyValue(extra, 'DOI')) || cleanDOI(url.replace(/[?#].*$/, ''));
  const ids = field('archiveID') + ' ' + url + ' ' + extra;
  const arxiv =
    ids.match(/(?:arxiv:\s*|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})/i)?.[1] ||
    (field('archive').toLowerCase() === 'arxiv'
      ? field('archiveID').match(/^(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})/i)?.[1]
      : '') ||
    '';
  const cnki = cnkiAddress(extra, url, doi);
  const creators = item.getCreators();
  const primary = creators.find((c) => c.creatorTypeID === 1) || creators[0];
  const last = primary?.lastName || '',
    first = primary?.firstName || '';
  const author = /\p{Script=Han}/u.test(last) && /\p{Script=Han}/u.test(first) ? last + first : last;
  const language = field('language');
  return {
    type: item.itemType,
    title,
    author,
    year: field('date').match(/\b(?:1[5-9]|20)\d{2}\b/)?.[0] || '',
    venue:
      item.itemType === 'bookSection'
        ? field('bookTitle')
        : field('publicationTitle') ||
          field('proceedingsTitle') ||
          field('university') ||
          field('publisher') ||
          field('institution'),
    edition: field('edition'),
    isbns: isbnList(field('ISBN') || keyValue(extra, 'ISBN')),
    doi,
    arxiv,
    cnki,
    chinese:
      !!cnki ||
      !!keyValue(extra, 'CNKICite') ||
      keyValue(extra, 'Citation Source') === 'CNKI' ||
      /^(zh|chi|zho|chinese|中文|汉语)/i.test(language) ||
      (!/^(ja|ko)/i.test(language) &&
        /\p{Script=Han}/u.test(title) &&
        !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(title)),
  };
}
