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
const crossJSON = JSON.stringify({ message: { 'total-results': 2, items: [crChapter, crBook] } });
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
const isbnPage = (items: unknown[], total = items.length, next?: string) =>
  JSON.stringify({ message: { items, 'total-results': total, 'next-cursor': next } });
test('ISBN matches consider late hits and late ambiguity, including an opaque cursor', async () => {
  const chapters = Array.from({ length: 100 }, (_, i) => ({ ...crChapter, DOI: DOI + '_' + i }));
  for (const duplicate of [false, true]) {
    const cursors: string[] = [];
    const ctx = context(async (_s, url) => {
      const params = new URL(url).searchParams;
      cursors.push(params.get('cursor')!);
      if (params.has('select')) return '';
      if (cursors.length === 1)
        return isbnPage(duplicate ? [...chapters.slice(1), crBook] : chapters, 101, 'a+b/==');
      return isbnPage([{ ...crBook, DOI: DOI + '-late', 'is-referenced-by-count': 125 }], 101);
    });
    const r = await lookup(book, 'Crossref', ctx, now, active);
    assert.deepEqual(cursors, ['*', 'a+b/==']);
    assert.equal(r.entries[0]?.count, duplicate ? undefined : 125);
    assert.equal(r.candidates.length, duplicate ? 2 : 0);
  }
});
test('never authorize an ISBN match from incomplete, inconsistent or cancelled pages', async () => {
  for (const failure of [
    'no cursor',
    'loop',
    'inconsistent',
    'duplicate',
    'network',
    'cancel',
    'missing count',
    'empty',
  ]) {
    let calls = 0;
    const ctx = context(async () => {
      if (++calls === 1)
        return isbnPage(
          [crBook],
          2,
          failure === 'no cursor' ? undefined : failure === 'loop' ? '*' : 'next'
        );
      if (failure === 'network' || failure === 'cancel') throw Error(failure);
      if (failure === 'inconsistent') return isbnPage([crChapter], 3);
      if (failure === 'duplicate') return isbnPage([crBook], 2);
      if (failure === 'missing count')
        return isbnPage([{ ...crBook, DOI: DOI + '-2', 'is-referenced-by-count': null }], 2);
      return isbnPage([], 2);
    });
    ctx.preferred = 'Crossref';
    const r = await lookup(book, 'smart', ctx, now, active);
    assert.deepEqual(r.entries, [], failure);
    assert.deepEqual(r.issues, [failure === 'cancel' ? 'cancel' : 'isbnIncomplete'], failure);
    assert.equal(calls, ['no cursor', 'loop'].includes(failure) ? 1 : 2);
  }
});
test('shared ISBN requires a title, matching edition and identifiable chapter author and parent', async () => {
  const ctx = context(async () => isbnPage([{ ...crBook, 'edition-number': '2nd ed.' }, crChapter]));
  const noTitle = await lookup({ ...book, title: '' }, 'Crossref', ctx, now, active);
  assert.deepEqual(noTitle.entries, []);
  assert.equal(noTitle.candidates[0]?.doi, DOI);
  assert.equal(
    (await lookup({ ...book, edition: '第2版' }, 'Crossref', ctx, now, active)).entries[0]?.count,
    199
  );
  assert.deepEqual((await lookup({ ...book, edition: '3' }, 'Crossref', ctx, now, active)).entries, []);
  const chapter = {
    ...book,
    type: 'bookSection' as const,
    title: crChapter.title[0],
    venue: book.title,
    year: '2008',
  };
  for (const change of [
    { author: '' },
    { venue: '' },
    { venue: 'Different volume' },
    { author: 'Other' },
    { year: '2010' },
  ]) {
    assert.deepEqual(
      (await lookup({ ...chapter, ...change }, 'Crossref', ctx, now, active)).entries,
      []
    );
  }
  const direct = await lookup(
    { ...chapter, doi: crChapter.DOI, author: '' },
    'Crossref',
    context(async () => JSON.stringify({ message: crChapter })),
    now,
    active
  );
  assert.equal(direct.entries[0]?.count, 9);
});
test('the same DOI across print and electronic ISBNs is one work', async () => {
  const isbns = [...book.isbns, '9780306406157'];
  const r = await lookup(
    { ...book, isbns },
    'Crossref',
    context(async () => isbnPage([{ ...crBook, ISBN: isbns }])),
    now,
    active
  );
  assert.equal(r.entries[0]?.count, 199);
});
test('a conflicting edition on a DOI is not rescued by a sparse record in another index', async () => {
  const sources: string[] = [];
  const ctx = context(async (source) => {
    sources.push(source);
    return JSON.stringify(
      source === 'Crossref'
        ? { message: { ...crBook, 'edition-number': '1' } }
        : {
            doi: DOI,
            type: 'book',
            display_name: book.title,
            cited_by_count: 999,
          }
    );
  });
  ctx.preferred = 'Crossref';
  const r = await lookup({ ...book, doi: DOI }, 'smart', ctx, now, active);
  assert.deepEqual(r.entries, []);
  assert.deepEqual(sources, ['Crossref']);
});
test('OpenAlex cannot contradict its Crossref ISBN bridge', async () => {
  for (const change of [
    { doi: '10.1000/wrong' },
    { publication_year: 2011 },
    { authorships: [{ author: { display_name: 'Other' } }] },
  ]) {
    const ctx = context(async (source) =>
      source === 'Crossref'
        ? crossJSON
        : JSON.stringify({
            display_name: book.title,
            type: 'book',
            doi: DOI,
            cited_by_count: 80,
            ...change,
          })
    );
    assert.deepEqual((await lookup(book, 'OpenAlex', ctx, now, active)).entries, []);
  }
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
