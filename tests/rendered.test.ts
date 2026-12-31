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
