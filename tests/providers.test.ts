import test from 'node:test';
import assert from 'node:assert/strict';
import { book, journal, context, parse } from './fixture.ts';
import { cnki, parseCNKI } from '../src/providers/cnki.ts';
import { lookup, order } from '../src/core/query.ts';
import { network } from '../src/core/network.ts';

const now = '2026-12-30',
  active = () => false;
const DOI = '10.1007/978-0-387-84858-7';
const crBook = {
  DOI,
  ISBN: book.isbns,
  type: 'book',
  title: [book.title],
  author: [{ family: book.author }],
  'is-referenced-by-count': 199,
  published: { 'date-parts': [[2009]] },
};
const crChapter = {
  ...crBook,
  DOI: DOI + '_2',
  type: 'book-chapter',
  title: ['Overview of Supervised Learning'],
  'container-title': ['Springer Series in Statistics', book.title],
  published: { 'date-parts': [[2008, 12, 24]] },
  'is-referenced-by-count': 9,
};
const crossJSON = JSON.stringify({ message: { items: [crChapter, crBook] } });
test('Crossref ISBN results with chapter first resolve to book or chapter as appropriate', async () => {
  const ctx = context(async () => crossJSON);
  const result = await lookup(book, 'Crossref', ctx, now, active);
  assert.equal(result.entries[0]?.count, 199);
  const section = {
    ...book,
    type: 'bookSection' as const,
    venue: book.title,
    title: crChapter.title[0],
  };
  assert.equal((await lookup(section, 'Crossref', ctx, now, active)).entries[0]?.count, 9);
  assert.deepEqual(
    (await lookup({ ...section, title: 'Some other chapter' }, 'Crossref', ctx, now, active)).entries,
    []
  );
});
test('OpenAlex uses the DOI of the verified book and preserves true zeros', async () => {
  const calls: string[] = [];
  const ctx = context(async (s, url) => {
    calls.push(url);
    if (s === 'Crossref') return crossJSON;
    return JSON.stringify({
      type: 'book',
      display_name: book.title,
      doi: 'https://doi.org/' + DOI,
      cited_by_count: 0,
    });
  });
  const r = await lookup(book, 'smart', ctx, now, active);
  assert.deepEqual(r.entries, [{ source: 'OpenAlex', count: 0, date: now }]);
  assert.match(calls[0], /filter=isbn:9780387848587/);
  assert.ok(calls[1].includes(encodeURIComponent(DOI) + '?'));
});
test('an OpenAlex result with a null DOI still requires a unique bibliographic match', async () => {
  const row = {
    type: 'article',
    display_name: journal.title,
    doi: null,
    cited_by_count: 12,
    authorships: [{ author: { display_name: journal.author } }],
    publication_year: 2022,
  };
  const unrelated = { ...row, display_name: '文献计量研究', cited_by_count: 300 };
  const ctx = context(async () => JSON.stringify({ results: [unrelated, row] }));
  ctx.shareChinese = true;
  ctx.enabled = ['OpenAlex'];
  const r = await lookup(journal, 'smart', ctx, now, active);
  assert.deepEqual(r.entries, [{ source: 'OpenAlex', count: 12, date: now }]);
  assert.deepEqual(r.issues, []);
  const other = await lookup({ ...journal, year: '2017' }, 'smart', ctx, now, active);
  assert.deepEqual(other.entries, []);
});
test('ambiguous candidates never update a batch, disabled fallback sends no titles', async () => {
  const row = {
    type: 'article',
    display_name: journal.title,
    cited_by_count: 2,
    authorships: [{ author: { display_name: journal.author } }],
    publication_year: 2022,
  };
  const ctx = context(async () => JSON.stringify({ results: [row, { ...row, cited_by_count: 3 }] }));
  const r = await lookup(journal, 'OpenAlex', ctx, now, active);
  assert.deepEqual(r.entries, []);
  assert.equal(r.candidates.length, 2);
  let calls = 0;
  const restricted = context(async () => {
    calls++;
    return '';
  });
  restricted.title = false;
  await lookup(journal, 'OpenAlex', restricted, now, active);
  assert.equal(calls, 0);
});
test('CNKI detail, rendered result list, login and missing counters', async () => {
  const work = { ...journal, cnki: 'https://kns.cnki.net/KCMS/detail/detail.aspx?filename=TEST' };
  const detail =
    '<head><title>论文</title></head><body><div class="wx-tit"><h1>' +
    journal.title +
    '</h1></div><div id="citations"></div><span>（1,329）</span></body>';
  const r = await lookup(
    work,
    'smart',
    context(async () => detail),
    now,
    active
  );
  assert.equal(r.entries[0]?.count, 1329);
  const html =
    '<body><table><tbody><tr><td class="name"><a>空间统计与城市规划</a></td><td class="author">白雪</td><td class="date">2022</td><td class="quote">0</td></tr></tbody></table></body>';
  assert.equal(
    (
      await lookup(
        journal,
        'CNKI',
        context(async () => html),
        now,
        active
      )
    ).entries[0]?.count,
    0
  );
  for (const title of ['安全验证', '中国知网-登录']) {
    await assert.rejects(
      cnki(
        work,
        context(async () => '<head><title>' + title + '</title></head>')
      ),
      /access/
    );
  }
  assert.throws(() => parseCNKI(parse(detail.replace('（1,329）', '--')), work), /page/);
  assert.throws(
    () => parseCNKI(parse(detail.replace('</body>', '<div id="citedby-count">100</div></body>')), work),
    /page/
  );
  await assert.rejects(
    cnki(
      book,
      context(async () => '')
    ),
    /bookAccess/
  );
});
test('privacy settings, explicit selection, missing metrics and fallback', async () => {
  const ctx = context(async () => JSON.stringify({}));
  assert.deepEqual(order(journal, 'smart', ctx), ['CNKI']);
  assert.deepEqual(order(journal, 'Crossref', ctx), ['Crossref']);
  ctx.shareChinese = true;
  assert.equal(order(journal, 'smart', ctx).length, 5);
  assert.ok(!order(book, 'smart', ctx).includes('CNKI'));
  ctx.enabled = ['Crossref'];
  assert.deepEqual(order(book, 'smart', ctx), ['Crossref']);
  assert.deepEqual(
    (await lookup({ ...journal, doi: '10.1010/item' }, 'Semantic Scholar', ctx, now, active)).entries,
    []
  );
});
test('arXiv sources work independently', async () => {
  const ctx = context(async (s, url) => {
    assert.match(url, /1706\.03762/);
    return s === 'Semantic Scholar'
      ? JSON.stringify({ title: journal.title, citationCount: 7 })
      : JSON.stringify({ metadata: { titles: [{ title: journal.title }], citation_count: 4 } });
  });
  for (const src of ['Semantic Scholar', 'INSPIRE-HEP'] as const) {
    const r = await lookup({ ...journal, type: 'preprint', arxiv: '1706.03762' }, src, ctx, now, active);
    assert.equal(r.entries[0]?.count, src === 'Semantic Scholar' ? 7 : 4);
  }
});
test('throttling stops subsequent requests to the same source', async () => {
  let hits = 0;
  (globalThis as any).Zotero = {
    HTTP: {
      request: async () => {
        hits++;
        throw { status: 429 };
      },
    },
  };
  const get = network(active);
  for (let i = 0; i < 2; i++)
    await assert.rejects(get('Crossref', 'https://api.crossref.org/' + i), /throttle/);
  assert.equal(hits, 1);
});
