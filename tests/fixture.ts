import { parseHTML } from 'linkedom';
import type { Settings } from '../src/core/query.ts';
import type { Work, Get } from '../src/core/model.ts';
import { sources } from '../src/core/model.ts';
export const book: Work = {
  type: 'book',
  title: 'The Elements of Statistical Learning',
  year: '2009',
  author: 'Hastie',
  cnki: '',
  doi: '',
  arxiv: '',
  isbns: ['9780387848587'],
  edition: '2',
  venue: 'Springer',
  chinese: false,
};
export const journal: Work = {
  ...book,
  type: 'journalArticle',
  author: '白雪',
  title: '空间统计与城市规划',
  chinese: true,
  year: '2022',
  edition: '',
  isbns: [],
  venue: '城市规划',
};
export const parse = (s: string) =>
  parseHTML('<!doctype html><html>' + s + '</html>').document as unknown as Document;
export function context(get: Get): Settings {
  return {
    get,
    parse,
    title: true,
    openalexKey: '',
    semanticKey: '',
    preferred: 'OpenAlex',
    chinese: 'CNKI',
    shareChinese: false,
    enabled: [...sources],
  };
}
