import test from 'node:test';
import assert from 'node:assert/strict';
import { citationColumns } from '../src/ui/columns.ts';
import type { Item } from '../src/core/model.ts';

for (const [locale, upstreamLabel] of [
  ['en-US', 'Citations'],
  ['zh-CN', '引用数'],
]) {
  test(locale + ' has unique header keys and one visible citation column', () => {
    const columns = citationColumns(
      'citation-counts-plus@zotero-tools.local',
      locale,
      'jar:file:///test.xpi!/'
    );
    assert.equal(columns.filter((c) => !c.hidden).length, 1);
    assert.equal(new Set([upstreamLabel, ...columns.map((c) => c.label)]).size, columns.length + 1);
    assert.equal(columns[0].dataKey, 'ccptotal');
    assert.equal(columns[0].label, 'Cited by');
    assert.ok(!('iconPath' in columns[0]));
    assert.ok(columns[0].htmlLabel?.includes('src="jar:file:///test.xpi!/icons/cited-by.svg"'));
    assert.ok(columns[0].htmlLabel?.includes('title="Cited by"'));
    assert.equal(columns[0].sortReverse, true);
    assert.equal(columns[0].width, '36');
    assert.equal(columns[0].minWidth + 16, 18);
    assert.ok(columns.slice(1).every((c) => !c.htmlLabel && c.minWidth === 32));
    assert.equal(new Set(columns.map((c) => c.dataKey)).size, columns.length);
    for (const column of columns) {
      assert.ok(column.staticWidth && !column.fixedWidth && column.flex === 0);
      assert.match(column.width, /^\d+$/);
      assert.ok(column.zoteroPersist.includes('width'));
    }
  });
}
test('column widths do not change the numeric sort key or legacy data', () => {
  const total = citationColumns('plus', 'en-US', 'file:///test/')[0];
  const read = (extra: string) => total.dataProvider({ getField: () => extra } as unknown as Item);
  assert.ok(read('CNKICite: 90') < read('634 citations (Crossref/DOI) [2024-09-13]'));
  assert.ok(read('Citation Count: 0') > read(''));
});

test('the native header never interprets special characters in the local XPI path as HTML', () => {
  const [main] = citationColumns('plus', 'en-US', 'jar:file:///A&B/<a>"b"/plugin.xpi!/');
  assert.ok(main.htmlLabel?.includes('A&amp;B/&lt;a>&quot;b&quot;/plugin.xpi!/icons/cited-by.svg'));
});

test('the numeric keys keep zero, single digits and multi-digit counts in order', () => {
  const [main] = citationColumns('plus', 'en-US', 'file:///test/');
  const keys = [634, 2, 10, 0, 1356].map((n) =>
    main.dataProvider({ getField: () => 'Citation Count: ' + n } as unknown as Item)
  );
  assert.deepEqual(keys.sort().map(Number), [0, 2, 10, 634, 1356]);
});
