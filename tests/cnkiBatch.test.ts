import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser, parseHTML } from 'linkedom';
import { gridMatch, parseGrid } from '../src/providers/cnkiGrid.ts';
import { gridBatch, gridForm, readReply } from '../src/providers/cnkiBatch.ts';
import { checkpoint, decode } from '../src/core/resume.ts';
import { context, journal, parse } from './fixture.ts';
import { lookup } from '../src/core/query.ts';
import { searchReady, batchVerification } from '../src/ui/batchVerify.ts';
import type { Work } from '../src/core/model.ts';
const paper = (n: number) => ({
  ...journal,
  title: '研究样本' + n,
  cnki: 'https://kns.cnki.net/KCMS/detail/detail.aspx?dbname=CAPJLAST&filename=TEST' + n,
});
const sample = (w: Work, metric: string, author = w.author) =>
  '<tr><td class="name"><a><em>' +
  w.title +
  '</em></a><b class="marktip">网络首发</b></td><td class="author"><a>' +
  author +
  '</a>；其他作者</td><td class="source"><a>' +
  w.venue +
  '</a></td><td class="date">2021-11-30</td><td class="quote"><a>' +
  metric +
  '</a></td></tr>';
const table = (s: string) =>
  '<body><table class="result-table-list"><tbody>' +
  s +
  '</tbody></table><div id="captcha-element" hidden></div></body>';
const reply = (works: Work[]) => ({
  status: 200,
  html: table(
    works
      .map((w) => sample(w, w.title.slice(4)))
      .reverse()
      .join('')
  ),
});
const denied = { status: 403, html: '{"message":"https://kns.cnki.net/verify/home"}' };
const options = {
  parse,
  upcoming: () => [],
  cancelled: () => false,
  status: () => {},
  delay: async () => {},
};
test('list responses use direct citation totals, distinct titles and author, including online-first and zero', () => {
  const w = paper(0),
    row = sample(w, '0');
  const { rows } = readReply(
    { status: 200, html: table(sample(w, '999', '其他人') + row + sample(paper(1), '23')) },
    parse
  );
  assert.equal(gridMatch(w, rows)?.count, 0);
  assert.equal(gridMatch(w, rows.concat(rows)), undefined);
  assert.equal(gridMatch({ ...w, venue: '其他刊物' }, rows), undefined);
  assert.equal(gridMatch({ ...w, year: '2017' }, rows), undefined);
  assert.equal(parseGrid(parse(table(sample(w, ''))))!.rows.length, 0);
  assert.equal(parseGrid(parse(table(sample(w, '1,219'))))!.rows[0].count, 1219);
  assert.throws(() => readReply(denied, parse), /access/);
  assert.throws(
    () => readReply({ status: 200, html: '<head><title>安全验证</title></head>' }, parse),
    /access/
  );
  assert.throws(() => readReply({ status: 200, html: table('') }, parse), /cnkiLayout/);
  assert.deepEqual(
    readReply({ status: 200, html: '<body><div class="no-result">未找到</div></body>' }, parse).rows,
    []
  );
  const form = new URLSearchParams(gridForm([{ ...w, title: "有'符号的标题" }]));
  assert.equal(form.get('pageSize'), '20');
  assert.ok(!form.toString().includes('CAPJ'));
});
test('213 works, a real challenge signal, out-of-order search results and mid-batch 429 use one viewer and complete', async () => {
  const all = Array.from({ length: 213 }, (_, i) => paper(i));
  let i = 0,
    calls = 0,
    prompts = 0;
  const waits: number[] = [];
  const search = gridBatch({
    ...options,
    upcoming: () => all.slice(i + 1, i + 4),
    post: async (works) => {
      calls++;
      if (calls === 1) return denied;
      if (calls === 23) return { status: 429, html: '', retryAfter: '19' };
      return reply(works);
    },
    verify: async (url) => {
      prompts++;
      assert.ok(url.startsWith('https://kns.cnki.net/kns8s/defaultresult/index?'));
      return 'retry';
    },
    delay: async (ms) => {
      waits.push(ms);
    },
  });
  for (; i < all.length; i++) assert.equal((await search(all[i]))[0]?.count, i);
  assert.equal(prompts, 1);
  assert.equal(calls, 56);
  assert.ok(waits.includes(19000));
});
test('unsupported multi-search falls back to single lookups, failed transport does not poison next work', async () => {
  let calls = 0;
  const search = gridBatch({
    ...options,
    upcoming: () => [paper(2), paper(3)],
    post: async (w) => {
      calls++;
      if (w.length > 1) return { status: 200, html: table('') };
      if (w[0].title === paper(2).title) throw Error('network');
      return reply(w);
    },
  });
  assert.equal((await search(paper(1)))[0].count, 1);
  await assert.rejects(search(paper(2)), /cnkiNetwork/);
  assert.equal((await search(paper(3)))[0].count, 3);
  assert.equal(calls, 5);
});
test('renewed challenge and lengthy Retry-After keep pending work, never spam dialogs or overwrite with other counts', async () => {
  for (const throttled of [false, true]) {
    let calls = 0,
      prompts = 0;
    const search = gridBatch({
      ...options,
      post: async () => {
        calls++;
        if (calls === 2) return reply([paper(2)]);
        return throttled ? { status: 429, retryAfter: '3600', html: '' } : denied;
      },
      verify: async () => {
        prompts++;
        return 'retry';
      },
    });
    const ctx = {
      ...context(async () => assert.fail('outage is not a missing record')),
      batchCNKI: search,
      shareChinese: true,
    };
    for (let i = 2; i <= 9; i++) {
      const result = await lookup(paper(i), 'smart', ctx, '2026-01-01', () => false);
      if (!throttled && i === 2) assert.equal(result.entries[0]?.count, 2);
      else {
        assert.equal(result.entries.length, 0);
        assert.ok(result.issues.includes(throttled ? 'cnkiThrottle' : 'cnkiAccess'));
      }
    }
    assert.equal(prompts, throttled ? 0 : 1);
    assert.equal(calls, throttled ? 1 : 3);
  }
});
test('unreadable metrics never overwrite counts, including mixed pages with valid zeroes', async () => {
  const all = [0, 1, 2, 3].map(paper);
  const html = table(
    sample(all[0], '0') +
      sample(all[1], '') +
      sample(all[2], '98').replace('class="quote"', 'class="downloads"') +
      sample(all[3], '33').replace('</tr>', '<td class="cited">12</td></tr>')
  );
  let posted = 0,
    international = 0;
  const batchCNKI = gridBatch({
    ...options,
    upcoming: () => all.slice(1),
    post: async () => {
      posted++;
      return { status: 200, html };
    },
  });
  const ctx = {
    ...context(async () => {
      international++;
      return '';
    }),
    shareChinese: true,
    batchCNKI,
  };
  for (const [i, w] of all.entries()) {
    const r = await lookup(w, 'smart', ctx, '2027-01-01', () => false);
    assert.deepEqual(r.issues, i ? ['cnkiMetric'] : []);
    assert.equal(r.entries[0]?.count, i ? undefined : 0);
  }
  assert.equal(posted, 1);
  assert.equal(international, 0);
});
test('hidden prompts and empty-state templates cannot turn an unknown layout into a miss', () => {
  const html =
    '<body><script>if (empty) show("未找到")</script><div hidden class="no-result">暂无数据</div>' +
    '<div aria-hidden="true"><div id="slideVerify">拖动拼图</div></div></body>';
  assert.throws(() => readReply({ status: 200, html }, parse), /cnkiLayout/);
  assert.throws(
    () => readReply({ status: 200, html: html.replace('aria-hidden="true"', '') }, parse),
    /access/
  );
});
test('unsupported layouts stop CNKI after three failures and recover in a fresh batch', async () => {
  let posted = 0,
    prompts = 0;
  const broken = gridBatch({
    ...options,
    verify: async () => {
      prompts++;
      return 'retry';
    },
    post: async ([w]) => {
      posted++;
      return { status: 200, html: table(sample(w, '99').replace('class="quote"', 'class="downloads"')) };
    },
  });
  for (let i = 0; i < 8; i++) await assert.rejects(broken(paper(i)), /cnkiLayout/);
  assert.equal(posted, 3);
  assert.equal(prompts, 0);
  const retry = gridBatch({ ...options, post: async (works) => reply(works) });
  assert.equal((await retry(paper(7)))[0]?.count, 7);
});
test('mismatched CNKI identifiers and duplicate matches are not ordinary misses', async () => {
  const w = paper(1);
  const row = sample(w, '20');
  for (const html of [table(row.replace('<a>', '<a data-filename="OTHER">')), table(row + row)]) {
    const find = gridBatch({ ...options, post: async () => ({ status: 200, html }) });
    await assert.rejects(find(w), /ambiguous/);
  }
});
test('confirmed misses can still use the configured international fallback', async () => {
  const batchCNKI = gridBatch({
    ...options,
    post: async () => ({ status: 200, html: '<body><div class="no-data">未找到</div></body>' }),
  });
  const w = paper(1);
  const ctx = context(async () =>
    JSON.stringify({
      results: [
        {
          type: 'article',
          display_name: w.title,
          cited_by_count: 24,
          publication_year: 2022,
          authorships: [{ author: { display_name: w.author } }],
        },
      ],
    })
  );
  const r = await lookup(
    w,
    'smart',
    { ...ctx, batchCNKI, shareChinese: true },
    '2027-01-01',
    () => false
  );
  assert.deepEqual(r.entries, [{ source: 'OpenAlex', count: 24, date: '2027-01-01' }]);
});
test('search verification does not read a redirected document or continue after navigation', async () => {
  const spec = 'https://kns.cnki.net/kns8s/defaultresult/index';
  let reads = 0;
  const page = {
    documentURI: { spec: 'https://example.com/' },
    getActor: () => ({
      sendQuery: () => {
        reads++;
        browser.currentURI.spec = 'https://example.com/';
        return '检索结果';
      },
    }),
  };
  const browser = { currentURI: { spec }, browsingContext: { currentWindowGlobal: page } };
  const viewer = { document: { querySelector: () => browser } };
  assert.equal(await searchReady(viewer), false);
  assert.equal(reads, 0);
  page.documentURI.spec = spec;
  assert.equal(await searchReady(viewer), false);
  assert.equal(reads, 1);
  assert.equal(
    await searchReady({ document: { querySelector: () => ({ currentURI: { spec } }) } }),
    false
  );
});
test('checkpoints include only the failed items and yet-to-run tail', () => {
  let raw = '';
  (globalThis as any).Zotero = { Prefs: { set: (_: string, s: string) => (raw = s) } };
  try {
    const save = checkpoint(
      'smart',
      Array.from({ length: 5 }, (_, i) => ({ key: 'ABCDEF2' + i, libraryID: 4 })) as any
    );
    save(3, [1]);
    assert.deepEqual(decode(raw)?.keys, [
      [4, 'ABCDEF21'],
      [4, 'ABCDEF23'],
      [4, 'ABCDEF24'],
    ]);
    save(5, [1, 4]);
    assert.deepEqual(decode(raw)?.keys, [
      [4, 'ABCDEF21'],
      [4, 'ABCDEF24'],
    ]);
    save(5, []);
    assert.equal(raw, '');
  } finally {
    delete (globalThis as any).Zotero;
  }
});
test('closing verification retries the current work without cancelling the batch; only search result pages count', async () => {
  const win = parseHTML(
    '<html><body><section id="citation-counts-plus-progress"></section></body></html>'
  ).window;
  const page = { closed: true, document: win.document };
  const g = globalThis as any;
  g.Zotero = { openInViewer: () => page, locale: 'zh-CN', Promise: { delay: async () => {} } };
  try {
    assert.equal(
      await batchVerification(
        win as any,
        () => false
      )('https://kns.cnki.net/kns8s/defaultresult/index?kw=x'),
      'retry'
    );
    assert.equal(win.document.querySelector('#citation-plus-access'), null);
    const tab = (spec: string, title: string) => ({
      document: {
        querySelector: () => ({
          currentURI: { spec },
          browsingContext: {
            currentWindowGlobal: {
              getActor: () => ({ sendQuery: (q: string) => (q === 'title' ? title : true) }),
            },
          },
        }),
      },
    });
    assert.equal(
      await searchReady(tab('https://kns.cnki.net/kns8s/defaultresult/index', '安全验证')),
      false
    );
    assert.equal(await searchReady(tab('https://example.org/kns8s/defaultresult/index', 'ok')), false);
    assert.equal(
      await searchReady(tab('https://kns.cnki.net/kns8s/defaultresult/index', '检索结果')),
      true
    );
  } finally {
    delete g.Zotero;
  }
});
