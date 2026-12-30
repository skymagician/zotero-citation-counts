import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDOIs } from '../src/core/doi.ts';
test('DOI audit deduplicates, matches by identifier and never treats missing responses as invalid', async () => {
  const progress: number[][] = [],
    urls: string[] = [];
  const result = await checkDOIs(
    ['doi:10.1111/A', '10.1111/a', '10.2222/B', '', 'abc', '10.3333/c', '10.4444/d', '10.5555/e,x'],
    async (url) => {
      urls.push(url);
      if (url.includes('api/handles')) return JSON.stringify({ handle: '10.5555/e,x', responseCode: 1 });
      return JSON.stringify([
        { DOI: '10.2222/B', status: 'DOI does not exist' },
        { DOI: '10.1111/a', RA: 'CNKI' },
        { DOI: '10.3333/c', status: 'Unknown' },
        { DOI: '10.9999/x', RA: 'Crossref' },
      ]);
    },
    () => false,
    (n, r) => progress.push([n, r])
  );
  assert.equal(urls.length, 2);
  assert.ok(urls.includes('https://doi.org/doiRA/10.1111/a,10.2222/b,10.3333/c,10.4444/d'));
  assert.deepEqual(
    result.map((r) => r.status),
    ['registered', 'registered', 'missing', 'absent', 'format', 'unknown', 'unknown', 'registered']
  );
  assert.equal(result[1].agency, 'CNKI');
  assert.deepEqual(progress.at(-1), [8, 3]);
});
test('errors, rate limiting and cancellation stay unverified', async () => {
  const ids = Array.from({ length: 72 }, (_, i) => '10.1111/foo' + i);
  let calls = 0;
  for (const reason of ['throttle', 'network', 'cancel']) {
    calls = 0;
    const results = await checkDOIs(
      ids,
      async () => {
        calls++;
        throw Error(reason);
      },
      () => reason === 'cancel',
      () => {}
    );
    assert.equal(calls, reason === 'throttle' ? 1 : reason === 'network' ? 3 : 0);
    assert.ok(results.every((x) => x.status === 'unknown'));
  }
});
