// Opt-in public samples only. Run with npm run smoke.
import { lookup } from '../src/core/query.ts';
import { book, context } from './fixture.ts';
import assert from 'node:assert/strict';

const cache = new Map<string, string>();
const ctx = context(async (src, url) => {
  if (cache.has(url)) return cache.get(url)!;
  const r = await fetch(url, { signal: AbortSignal.timeout(18000) });
  if (!r.ok) throw Error(src + ' HTTP ' + r.status);
  const body = await r.text();
  cache.set(url, body);
  return body;
});
ctx.enabled = ['Crossref', 'OpenAlex'];
for (const sample of [
  book,
  { ...book, type: 'bookSection' as const, venue: book.title, title: 'Overview of Supervised Learning' },
]) {
  for (const source of ['OpenAlex', 'Crossref'] as const) {
    const r = await lookup(sample, source, ctx, new Date().toISOString().slice(0, 10), () => false);
    console.log(sample.type, sample.title, r.entries, r.issues);
    assert.ok(r.entries.find((c) => c.source === source));
  }
}
