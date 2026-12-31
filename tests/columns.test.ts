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
    assert.equal(columns[0].iconPath, 'jar:file:///test.xpi!/icons/cited-by.svg');
    assert.equal(columns[0].width, '36');
    assert.equal(columns[0].minWidth, 18);
    assert.ok(columns.slice(1).every((c) => !c.iconPath && c.minWidth === 32));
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
