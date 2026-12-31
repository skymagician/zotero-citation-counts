import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { renderedPage, directCounts, viewerPage } from '../src/providers/rendered.ts';
import { requestCNKI } from '../src/core/gate.ts';
import { cnki } from '../src/providers/cnki.ts';
import { context, journal } from './fixture.ts';
import { lookup } from '../src/core/query.ts';
import { verification } from '../src/ui/verify.ts';
const url = 'https://kns.cnki.net/kcms2/article/abstract?demo=1';
const article =
  '<html><head></head><body><div class="wx-tit"><h1>' +
  journal.title +
  '</h1></div><div id="slideVerify" style="display:none">拖动下方拼图完成验证</div></body></html>';
const body =
  '引文网络\n参考文献(9)\n共引文献(800)\n同被引文献(901)\n引证文献\n（1,234）\n二级引证文献(5678)';
const work = { ...journal, cnki: url };
test('only direct citations, including explicit zero, grouped digits, and adjacent labels', () => {
  assert.deepEqual([...directCounts(body)], [1234]);
  assert.deepEqual([...directCounts('同被引文献(223)引证文献 (0)二级引证文献(18)')], [0]);
  assert.deepEqual([...directCounts('二级引证文献(11) 同被引文献(345) 引证文献()')], []);
});
test('active prompts stop processing, hidden templates with a rendered count do not', async () => {
  Object.assign(globalThis, { DOMParser });
  assert.throws(() => renderedPage(article, body + ' 拖动下方拼图完成验证', url), /access/);
  assert.throws(() => renderedPage(article, '', url), /access/);
  assert.throws(() => renderedPage(article, body + '\n引证文献(29)', url), /ambiguous/);
  assert.throws(() => renderedPage(article, body, 'https://passport.cnki.net/login'), /access/);
  const result = renderedPage(article, body, url);
  assert.ok(result.ready);
  assert.equal(
    (
      await cnki(
        work,
        context(async () => result.html)
      )
    )[0].count,
    1234
  );
  const conflict = renderedPage(
    article.replace('<body>', '<body><b data-cited-count="7"></b>'),
    body,
    url
  );
  await assert.rejects(
    cnki(
      work,
      context(async () => conflict.html)
    ),
    /page/
  );
});
function viewer() {
  const currentWindowGlobal = {
    documentURI: { spec: url },
    getActor: () => ({ sendQuery: (name: string) => (name === 'bodyText' ? body : article) }),
  };
  const browser = { currentURI: { spec: url }, browsingContext: { currentWindowGlobal } };
  return { closed: false, document: { querySelector: () => browser } };
}
test('verified viewer continues with the current page, with no repeat network request and no leftover UI', async () => {
  Object.assign(globalThis, {
    DOMParser,
    Zotero: {
      openInViewer: viewer,
      locale: 'en-US',
      Promise: { delay: (n: number) => (n > 3000 ? new Promise(() => {}) : Promise.resolve()) },
    },
  });
  const document = new DOMParser().parseFromString('<html><body></body></html>', 'text/html');
  const access = verification(
    { document } as any,
    () => false,
    () => assert.fail()
  );
  let calls = 0;
  try {
    const ctx = context(async () =>
      requestCNKI(
        url,
        async () => {
          calls++;
          throw Error('access');
        },
        access
      )
    );
    const result = await lookup(work, 'CNKI', ctx, '2026-01-01', () => false);
    assert.equal(result.entries[0]?.count, 1234);
    assert.equal(calls, 1);
    assert.equal(document.querySelector('#citation-plus-access'), null);
    const different = await lookup(
      { ...work, title: '其他题名' },
      'CNKI',
      ctx,
      '2026-01-01',
      () => false
    );
    assert.equal(different.entries.length, 0);
  } finally {
    delete (globalThis as any).Zotero;
  }
});
test('viewer rejects third-party pages and navigation during a read', async () => {
  const v = viewer();
  const browser = v.document.querySelector();
  browser.currentURI.spec = 'https://example.org/login';
  await assert.rejects(viewerPage(v), /access/);
  browser.currentURI.spec = url;
  const result = viewerPage(v);
  browser.browsingContext.currentWindowGlobal =
    viewer().document.querySelector().browsingContext.currentWindowGlobal;
  await assert.rejects(result, /access/);
});

test('resume uses only the matching viewer, never an unrelated CNKI page', async () => {
  const { resumedPage } = await import('../src/providers/rendered.ts');
  const other = {
    viewerOriginalURI: url + 'other',
    get document() {
      return assert.fail('unrelated document');
    },
  };
  const matched = { ...viewer(), viewerOriginalURI: url };
  Object.assign(globalThis, {
    DOMParser,
    Services: { wm: { getEnumerator: () => [other, matched] } },
    Zotero: { Promise: { delay: () => new Promise(() => {}) } },
  });
  try {
    assert.equal(await resumedPage(url + 'missing'), undefined);
    const html = await resumedPage(url);
    assert.ok(html?.includes('data-cited-count="1234"'));
  } finally {
    delete (globalThis as any).Services;
    delete (globalThis as any).Zotero;
  }
});
test('complete citation network with a stale slider in footer uses the direct total only', async () => {
  Object.assign(globalThis, { DOMParser });
  const real = article
    .replace('<head></head>', '<head><title>' + work.title + ' - 中国知网</title></head>')
    .replace(
      '<body>',
      '<body><div id="RefAuthorArea"><span class="num">1234</span><span class="num">3210</span></div>'
    );
  const text = work.title + '\nDOI： 10.1234/sample\n' + body + '\n服务条款\n拖动下方拼图完成验证';
  const r = renderedPage(real, text, url);
  assert.ok(r.ready);
  assert.ok(!r.html.includes('拖动'));
  const result = await lookup(
    { ...work, doi: '10.1234/sample' },
    'CNKI',
    context(async () => r.html),
    '2026-01-01',
    () => false
  );
  assert.deepEqual(result.entries, [{ source: 'CNKI', count: 1234, date: '2026-01-01' }]);
  assert.equal(
    (
      await lookup(
        { ...work, doi: '10.1234/other' },
        'CNKI',
        context(async () => r.html),
        '2026-01-01',
        () => false
      )
    ).entries.length,
    0
  );
  assert.throws(() => renderedPage(real, text.replace('（1,234）', ''), url), /access/);
  assert.throws(() => renderedPage(real, text.replace('引文网络', '访问过于频繁'), url), /access/);
  assert.throws(() => renderedPage(real.replace(work.title, '登录'), text, url), /access/);
});
test('manual entry during verification applies once and prevents international fallback', async () => {
  const seen: string[] = [];
  const ctx = context(async (s, u) => {
    seen.push(s);
    return requestCNKI(
      u,
      async () => {
        throw Error('access');
      },
      async () => ({ count: 0 })
    );
  });
  ctx.shareChinese = true;
  const result = await lookup(work, 'smart', ctx, '2026-01-01', () => false);
  assert.deepEqual(result.entries, [{ source: 'CNKI', count: 0, date: '2026-01-01' }]);
  assert.deepEqual(seen, ['CNKI']);
});

test('CNKI may put an automatic-login heading before the article heading and a hidden badge inside it', async () => {
  Object.assign(globalThis, { DOMParser });
  const html =
    '<html><head><title>' +
    work.title +
    ' - 中国知网</title></head><body><div style="display:none"><h1>自动登录</h1></div><div class="wx-tit"><h1> ' +
    work.title +
    '    <span hidden>附视频</span></h1></div><div id="captcha-element">拖动下方拼图完成验证</div><a id="citations">引证文献</a><span>(1,234)</span></body></html>';
  const footer = '\n拖动下方拼图完成验证\n安全验证';
  for (const text of [body + footer, '引文网络\n引证文献' + footer]) {
    const page = renderedPage(html, text, url);
    assert.equal(page.ready, true);
    const result = await lookup(
      work,
      'CNKI',
      context(async () => page.html),
      '2026-01-01',
      () => false
    );
    assert.deepEqual(result.entries, [{ source: 'CNKI', count: 1234, date: '2026-01-01' }]);
  }
  assert.throws(() => renderedPage(html.replace('(1,234)', ''), footer, url), /access/);
  assert.throws(() => renderedPage(html.replace('(1,234)', '(429)'), body + footer, url), /ambiguous/);
  assert.throws(() => renderedPage(html.replace(work.title, '其他作品'), body + footer, url), /access/);
});
