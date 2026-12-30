import test from 'node:test';
import assert from 'node:assert/strict';
import { crossrefBatch, crossrefRows, matchCrossrefDOI } from '../src/providers/crossrefBatch.ts';
import { book } from './fixture.ts';
const doi = '10.9999/alpha';
const section = {
  ...book,
  doi,
  type: 'bookSection' as const,
  venue: book.title,
  title: 'Introduction: modelling',
};
const row = {
  DOI: doi,
  type: 'book-chapter',
  title: ['Chapter 1 Introduction'],
  subtitle: ['Modelling'],
  author: [{ family: book.author }],
  published: { 'date-parts': [[2009]] },
  'container-title': [book.title, 'Volume II'],
  ISBN: book.isbns,
  'is-referenced-by-count': 0,
};
test('batch joins by DOI, ignores unrelated works, preserves zero and deduplicates requests', async () => {
  let calls = 0;
  const other = { ...row, DOI: '10.9999/beta', 'is-referenced-by-count': 21 };
  const index = await crossrefBatch([doi, doi, other.DOI], async (source, url) => {
    calls++;
    assert.equal(source, 'Crossref');
    assert.equal(new URL(url).searchParams.get('rows'), '2');
    assert.equal(new URL(url).searchParams.get('filter'), 'doi:' + doi + ',doi:' + other.DOI);
    return JSON.stringify({ message: { items: [other, { ...other, DOI: '10.9999/missing' }, row] } });
  });
  assert.equal(calls, 1);
  assert.equal(index.size, 2);
  assert.equal(matchCrossrefDOI(section, index)?.count, 0);
  assert.equal(matchCrossrefDOI({ ...section, doi: other.DOI }, index)?.count, 21);
  assert.equal(matchCrossrefDOI({ ...section, title: 'Chapter 2' }, index), undefined);
  assert.equal(matchCrossrefDOI({ ...section, venue: 'Other book' }, index), undefined);
  assert.equal(matchCrossrefDOI({ ...section, isbns: ['9780306406157'] }, index), undefined);
  assert.equal(matchCrossrefDOI(section, crossrefRows([row, row])), undefined);
});
test('reference entries require matching parent, whole books cannot receive a chapter count', () => {
  const index = crossrefRows([{ ...row, type: 'reference-entry' }]);
  assert.equal(matchCrossrefDOI(section, index)?.count, 0);
  assert.equal(matchCrossrefDOI({ ...section, type: 'book' }, index), undefined);
  assert.equal(matchCrossrefDOI({ ...section, venue: 'Other' }, index), undefined);
});
test('a report DOI must agree with a preprint on title, author and publication year', () => {
  const idx = crossrefRows([{ ...row, type: 'report', title: [section.title] }]);
  const preprint = { ...section, type: 'preprint' as const };
  assert.equal(matchCrossrefDOI(preprint, idx)?.count, 0);
  assert.equal(matchCrossrefDOI({ ...preprint, year: '2000' }, idx), undefined);
  assert.equal(matchCrossrefDOI({ ...preprint, author: 'Wang' }, idx), undefined);
});
test('offline matches respect a saved DOI and reject duplicate or ambiguous results', async () => {
  const { crossrefFileMatcher } = await import('../src/providers/crossrefBatch.ts');
  const record = { ...row, type: 'book', title: [book.title], subtitle: [] };
  const match = crossrefFileMatcher([record, null, { DOI: 'n/a' }]);
  assert.equal(match(book)?.count, 0);
  assert.equal(match({ ...book, doi: '10.9999/other' }), undefined);
  assert.equal(crossrefFileMatcher([record, { ...record, DOI: '10.9999/other' }])(book), undefined);
  assert.equal(crossrefFileMatcher([record, record])(book), undefined);
});
