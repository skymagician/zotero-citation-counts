import test from 'node:test';
import assert from 'node:assert/strict';
import { requestCNKI } from '../src/core/gate.ts';
import { decode, checkpoint, remaining } from '../src/core/resume.ts';
import { cnkiOrigin, gate, cnki } from '../src/providers/cnki.ts';
import { parse, context, journal } from './fixture.ts';
const url = 'https://kns.cnki.net/kcms/detail';
test('only read CNKI viewers, including a redirect to its login screen', () => {
  assert.equal(cnkiOrigin(url), true);
  for (const target of [
    'https://cnki.net.evil.org',
    'http://kns.cnki.net',
    'https://cnki.net@evil.net',
    'https://evil.org@cnki.net',
    'file:///tmp/',
  ])
    assert.equal(cnkiOrigin(target), false);
  assert.ok(gate(parse('<body></body>'), 'https://login.cnki.net/'));
  assert.ok(gate(parse('<body><div id="slideVerify"></div></body>')));
});
test('login waits for verification, then retries the same entry once', async () => {
  let calls = 0;
  const result = await requestCNKI(
    url,
    async () => {
      if (!calls++) throw Error('access');
      return 'results';
    },
    async (u) => {
      assert.equal(u, url);
      assert.equal(calls, 1);
      return 'retry';
    }
  );
  assert.equal(calls, 2);
  assert.equal(result, 'results');
});
test('no retry loop on renewed challenge, cancellation, or throttling', async () => {
  for (const action of ['retry', 'stop', 'skip'] as const) {
    let calls = 0;
    await assert.rejects(
      requestCNKI(
        url,
        async () => {
          calls++;
          throw Error('access');
        },
        async () => action
      ),
      { message: { retry: 'pause', stop: 'cancel', skip: 'access' }[action] }
    );
    assert.equal(calls, action === 'retry' ? 2 : 1);
  }
  await assert.rejects(
    requestCNKI(
      url,
      async () => {
        throw Object.assign(Error('throttle'), { status: 429 });
      },
      async () => assert.fail()
    ),
    /throttle/
  );
  await assert.rejects(
    requestCNKI(url, async () => {
      throw Error('access');
    }),
    /access/
  );
});
test('detail without a count can fall back to a verified zero in search', async () => {
  const seen: string[] = [];
  const rows = await cnki(
    { ...journal, cnki: url },
    context(async (_, u) => {
      seen.push(u);
      return u === url
        ? '<body></body>'
        : '<body><table><tbody><tr><td class="name">空间统计与城市规划</td><td class="author">白雪</td><td class="date">2022</td><td class="quote">0</td></tr></tbody></table></body>';
    })
  );
  assert.equal(rows[0].count, 0);
  assert.equal(seen.length, 2);
});
test('a paused batch resumes from the interrupted item in its original library; private fields are not stored', async () => {
  let value = '';
  const keys = ['ABCDEFGH', 'ABCDEFGJ', 'ABCDEFGK', 'ABCDEFGM'];
  const items = keys.map((key, i) => ({
    key,
    libraryID: 1,
    title: 'private',
    deleted: i === 2,
    isRegularItem: () => true,
    isEditable: () => i !== 3,
  }));
  (globalThis as any).Zotero = {
    Prefs: {
      set: (_: string, v: string) => {
        value = v;
      },
    },
    Libraries: { exists: () => true },
    Items: {
      getByLibraryAndKeyAsync: (id: number, k: string) =>
        items.find((x) => x.key === k && x.libraryID === id),
    },
  };
  try {
    const write = checkpoint('CNKI', items as any);
    write(1);
    assert.ok(!value.includes('private'));
    assert.deepEqual(await remaining(decode(value)!), [items[1]]);
    write(4);
    assert.equal(value, '');
    assert.equal(decode(value), undefined);
    for (const v of [
      '{}',
      'bad',
      JSON.stringify({ mode: 'smart', keys: [[1, 'ABCDEFGH']], cursor: -1 }),
    ])
      assert.equal(decode(v), undefined);
  } finally {
    delete (globalThis as any).Zotero;
  }
});

test('a 429 in the middle of a batch preserves the current key and the tail, then resumes without repeating the first entry', async () => {
  const { run } = await import('../src/main.ts');
  const { parseHTML, DOMParser } = await import('linkedom');
  const win = parseHTML('<!doctype html><html><head></head><body></body></html>').window;
  const values = new Map<string, string>();
  const make = (key: string, id: number) => {
    const data: Record<string, string> = {
      title: '测试论文' + id,
      date: '2022',
      language: 'zh',
      url: 'https://kns.cnki.net/KCMS/detail/detail.aspx?filename=TEST' + id,
    };
    return {
      id,
      key,
      data,
      libraryID: 1,
      itemType: 'journalArticle',
      getField: (f: string) => data[f] || '',
      getCreators: () => [{ lastName: '白雪', creatorTypeID: 1 }],
      isRegularItem: () => true,
      isEditable: () => true,
      setField: (f: string, v: string) => {
        data[f] = v;
      },
      saveTx: async () => {},
    };
  };
  const items = ['ABCDEF23', 'ABCDEF24', 'ABCDEF25'].map(make);
  const calls: number[] = [];
  class HiddenBrowser {
    id = 0;
    currentURI = { spec: '' };
    async load(url: string) {
      this.currentURI.spec = url;
      this.id = Number(url.slice(-1));
      calls.push(this.id);
      return true;
    }
    async getPageData() {
      return {
        channelInfo: { responseStatus: calls.length === 2 ? 429 : 200 },
        documentHTML:
          '<html><head><title>论文</title></head><body><div class="wx-tit"><h1>测试论文' +
          this.id +
          '</h1></div><span data-cited-count="' +
          this.id +
          '"></span></body></html>',
      };
    }
    destroy() {}
  }
  const g: any = globalThis,
    now = Date.now;
  const savedTimeout = g.setTimeout;
  try {
    let t = now();
    Date.now = () => (t += 5000);
    Object.assign(g, {
      DOMParser,
      ChromeUtils: { importESModule: () => ({ HiddenBrowser }) },
      Services: {
        prompt: { confirm: () => true, alert: (_: unknown, msg: string) => assert.fail(msg) },
      },
      Zotero: {
        locale: 'zh-CN',
        Prefs: {
          set: (k: string, v: string) => values.set(k, v),
          get: (k: string) => values.get(k) || false,
        },
        Libraries: { exists: () => true },
        Items: { getByLibraryAndKeyAsync: (_: number, k: string) => items.find((d) => d.key === k) },
      },
    });
    const ui = { document: win.document, setTimeout: () => 0 };
    await run(ui, items as any, 'CNKI');
    const state = decode(values.get('extensions.citationplus.unfinished'));
    assert.equal(state?.cursor, 1);
    assert.deepEqual(calls, [0, 1]);
    assert.equal(items[1].data.extra, undefined);
    assert.match(items[0].data.extra, /Citation Count: 0/);
    await run(ui, items as any, 'resume');
    assert.deepEqual(calls, [0, 1, 1, 2]);
    assert.equal(values.get('extensions.citationplus.unfinished'), '');
    for (const i of items) assert.match(i.data.extra, new RegExp('Citation Count: ' + i.id));
  } finally {
    Date.now = now;
    g.setTimeout = savedTimeout;
    for (const k of ['DOMParser', 'Services', 'Zotero', 'ChromeUtils']) delete g[k];
  }
});
