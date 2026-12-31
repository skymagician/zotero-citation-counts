import assert from 'node:assert/strict';
import test from 'node:test';
import { cnkiAddress, isbnList, numberValue, cleanDOI, keyValue, describe } from '../src/core/model.ts';
import type { Candidate, Item, RecordCount } from '../src/core/model.ts';
import { confident, uniqueMatch, compatible } from '../src/core/matcher.ts';
import { migrate, writeCounts, readCount, oldCount } from '../src/storage/extra.ts';
import { cnkiTable } from '../src/storage/import.ts';
import { save } from '../src/ui/dialogs.ts';
import { book, journal } from './fixture.ts';

test('ISBN-10, ISBN-13, checksum, deduplication and X', () => {
  assert.deepEqual(isbnList('0-387-84858-4; 978-0-387-84858-7'), ['9780387848587']);
  assert.deepEqual(isbnList('0-306-40615-2; 080442957X'), ['9780306406157', '9780804429573']);
  assert.deepEqual(isbnList('9780387848584'), []);
});
test('DOI, arXiv and CNKI origin handling', () => {
  assert.equal(cleanDOI(' https://doi.org/10.5555/TEST '), '10.5555/test');
  assert.equal(cnkiAddress('', 'http://evil.test/cnki.net/kcms2/article/abstract', ''), '');
  assert.equal(cnkiAddress('', 'https://kns.cnki.net@evil.test/kcms2/article/abstract', ''), '');
  assert.equal(
    cnkiAddress('dbcode: CJFD\ndbname: CJFD2020\nfilename: TEST20200801', '', ''),
    'https://kns.cnki.net/KCMS/detail/detail.aspx?dbcode=CJFD&dbname=CJFD2020&filename=TEST20200801'
  );
  const fields: Record<string, string> = {
    extra: 'arXiv: 1706.03762v7\nDOI: 10.5555/TEST',
    title: '城市研究',
    date: '2023年3月',
  };
  const w = describe({
    getCreators: () => [],
    getField: (k: string) => fields[k],
    itemType: 'preprint',
  } as unknown as Item);
  assert.equal(w.arxiv, '1706.03762');
  assert.equal(w.year, '2023');
  assert.equal(w.doi, '10.5555/test');
  assert.ok(w.chinese);
});
test('invalid counts, missing counts and zero are distinct', () => {
  for (const v of ['', null, true, undefined, '0.00', -1, '-', '3,42', '41次', '99+'])
    assert.equal(numberValue(v), undefined);
  assert.equal(numberValue('０'), 0);
  assert.equal(numberValue('1,234'), 1234);
});
const d = '2026-12-30';
const updates: RecordCount[] = [
  { source: 'OpenAlex', count: 23, date: d },
  { source: 'CNKI', count: 0, date: d },
];
test('Extra preserves repeated CSL fields, colons, blank lines, notes and CRLF', () => {
  const raw =
    'Original Author: Li\r\nOriginal Author: Han\r\nDOI: 10.1000/a:b\r\nCNKICite: 11\r\n\r\nnotes: private\r\nhello';
  const out = writeCounts(raw, updates);
  assert.equal(
    out,
    'Citation Count: 23\r\nCitation Source: OpenAlex\r\nCitation Updated: 2026-12-30\r\n' +
      raw.replace('CNKICite: 11\r\n', '')
  );
  assert.equal(keyValue(out, 'Citation Source'), 'OpenAlex');
  assert.equal(readCount(out), 23);
  assert.equal(readCount(out, 'CNKI'), undefined);
  assert.doesNotMatch(out, /Citations|CNKICite|Citation History/);
  assert.equal(writeCounts(out, updates), out);
  assert.equal(writeCounts(out, []), out);
  assert.equal(
    readCount(writeCounts(out, [{ source: 'Crossref', count: 1, date: d }]), 'OpenAlex'),
    undefined
  );
});
test('updates and cleanup put the current result first without moving unrelated lines', () => {
  const raw = [
    'Citation Key: Example2025',
    'Citation Updated: ' + d,
    'Original Date: 2021',
    'Citation Count: 23',
    '',
    'Personal note',
    'Citation Source: OpenAlex',
    'Altmetric: 5',
    '',
  ].join('\n');
  const rest = 'Citation Key: Example2025\nOriginal Date: 2021\n\nPersonal note\nAltmetric: 5\n';
  const first = 'Citation Count: 23\nCitation Source: OpenAlex\nCitation Updated: ' + d + '\n' + rest;
  assert.equal(migrate(raw), first);
  assert.equal(migrate(first), first);
  assert.equal(writeCounts(raw, updates), first);
  assert.equal(writeCounts(raw, []), raw);
  assert.equal(
    writeCounts(first, [{ source: 'Crossref', count: 0, date: d }]),
    'Citation Count: 0\nCitation Source: Crossref\nCitation Updated: ' + d + '\n' + rest
  );
  assert.equal(
    migrate(rest + 'CNKICite: 7'),
    'Citation Count: 7\nCitation Source: CNKI\n' + rest.slice(0, -1)
  );
});
test('migration picks one latest count and never reinterprets free text', () => {
  const raw =
    '65 citations (OpenAlex/DOI) [2024-02-01]\n90 citations (OpenAlex/title) [2025-02-01]\n1 citations (Crossref/DOI) [2025-01-01]\nDOI: 10.1111/z\n22 citations in my notes\nCitations: other things';
  const out = migrate(raw);
  assert.equal(readCount(out), 90);
  assert.equal(readCount(out, 'Crossref'), undefined);
  assert.doesNotMatch(out, /Citation History|citations \(/);
  assert.ok(out.endsWith('22 citations in my notes\nCitations: other things'));
  assert.equal(out, migrate(out));
  assert.equal(oldCount('5 citations (Crossref) [2026-02-30]'), undefined);
  assert.equal(readCount('CNKICite: 20'), 20);
  const oldCNKI = '640 citations(CNKI)[2024-1-13]<>\nCNKICite: 720';
  assert.equal(readCount(migrate(oldCNKI)), 640);
  assert.equal(migrate('Citation Count: 5\n' + raw).split('Citation Count: ').length, 2);
});
test('different types, editions, ISBNs and authors never auto-match', () => {
  const good: Candidate = { source: 'Crossref', count: 50, ...book };
  assert.ok(confident(book, good));
  assert.equal(uniqueMatch(book, [good, { ...good, count: 2 }]), undefined);
  for (const bad of [
    { type: 'bookSection' as const },
    { edition: '3' },
    { isbns: ['9780306406157'] },
    { author: 'Other' },
    { year: '1999' },
  ]) {
    assert.ok(!confident(book, { ...good, ...bad }));
  }
  assert.ok(!compatible({ ...book, type: 'bookSection' }, good));
  assert.ok(
    !confident({ ...book, doi: '10.2222/a' }, { ...good, doi: '10.2222/a', type: 'bookSection' })
  );
  assert.equal(
    uniqueMatch(journal, [{ ...journal, source: 'CNKI', count: 2, author: '刘冬' }]),
    undefined
  );
});
test('CNKI TSV, quoted CSV and zero imports require a unique match', () => {
  const rows = cnkiTable(
    '题名\t作者\t年份\t被引频次\r\n空间统计与城市规划\t白雪;李明\t2022\t0\r\n其他\t白雪\t2022\t9'
  );
  assert.equal(uniqueMatch(journal, rows)?.count, 0);
  assert.equal(uniqueMatch(journal, rows.concat(rows)), undefined);
  const csv = cnkiTable(
    '\uFEFF书名,ISBN,总被引频次\n"The Elements of Statistical Learning",9780387848587,"1,250"'
  );
  assert.equal(uniqueMatch(book, csv)?.count, 1250);
  assert.throws(() => cnkiTable('题名\t下载次数\n标题\t100'), /table/);
  assert.throws(() => cnkiTable('题名\t被引次数\n标题\t--'), /table/);
});
test('guard edits and revert failed saves in memory', async () => {
  let value = 'before';
  const item = {
    getField: () => value,
    isEditable: () => true,
    setField: (_: string, s: string) => {
      value = s;
    },
    saveTx: async () => {
      throw Error('fail');
    },
  } as unknown as Item;
  await assert.rejects(save(item, 'different', 'changed'), /stale/);
  await assert.rejects(save(item, 'before', 'changed'), /save/);
  assert.equal(value, 'before');
});

test('same date prefers the summary, a new hit replaces all sources and preserves zero', () => {
  const summary = 'Citation Count: 6\nCitation Source: Crossref\nCitation Updated: 2026-12-30';
  const raw = [
    summary,
    'OpenAlex Citations: 88',
    'OpenAlex Citations Updated: 2026-12-30',
    'Crossref Citations: 6',
    'Crossref Citations Updated: 2026-12-30',
    'Citation History: OpenAlex = 11 [2024-04-02]',
  ].join('\n');
  assert.equal(migrate(raw), summary);
  assert.equal(migrate(raw + '\n' + summary), summary);
  assert.equal(
    migrate(
      raw.replace('OpenAlex Citations Updated: 2026-12-30', 'OpenAlex Citations Updated: 2026-12-31')
    ),
    'Citation Count: 88\nCitation Source: OpenAlex\nCitation Updated: 2026-12-31'
  );
  const zero = writeCounts(raw, [{ source: 'CNKI', count: 0, date: d }]);
  assert.equal(zero, 'Citation Count: 0\nCitation Source: CNKI\nCitation Updated: 2026-12-30');
  assert.equal(readCount(zero, 'CNKI'), 0);
  assert.equal(readCount(zero, 'Crossref'), undefined);
  assert.equal(writeCounts(raw, []), raw);
  assert.throws(() => writeCounts(raw, [{ source: 'Crossref', count: -1 }]), /invalid-count/);
});
test('retain undated counts and only convert recognized GSCC data and broken placeholder', () => {
  assert.equal(migrate('CNKICite: 259'), 'Citation Count: 259\nCitation Source: CNKI');
  assert.equal(migrate('CNKICite: (\ndbcode: CJFQ'), 'dbcode: CJFQ');
  assert.equal(
    migrate('GSCC: 0000296 2026-01-31T16:41:11.966Z 0.39'),
    'Citation Count: 296\nCitation Source: Google Scholar\nCitation Updated: 2026-01-31'
  );
  assert.equal(migrate('GSCC: a note\nCitation Count: 9'), 'GSCC: a note\nCitation Count: 9');
  assert.equal(migrate('CNKICite: ?'), 'CNKICite: ?');
  assert.equal(
    migrate(
      'Citation Count: 2\nCitation Source: Crossref\nCitation Updated: 2026-05-03\nGSCC: 0000296 2026-01-31T16:41:11.966Z 0.39'
    ),
    'Citation Count: 2\nCitation Source: Crossref\nCitation Updated: 2026-05-03'
  );
});
