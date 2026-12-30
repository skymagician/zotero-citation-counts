// Run only inside the isolated Zotero test process. Reproduce a live transition
// from an existing "Citations" column to the Plus column, without network calls.
async function inspectColumns(win) {
  const manager = Zotero.ItemTreeManager;
  const row = new Zotero.Item('book');
  row.setField('title', 'Column layout sample');
  row.setField('extra', '634 citations (Crossref/DOI) [2024-09-13]');
  await row.saveTx();
  const wait = () => Zotero.Promise.delay(450);
  const own = manager.getCustomColumns().find((c) => c.dataKey.endsWith('ccptotal'));
  const document = win.document;
  function measure() {
    const cls = '.' + win.CSS.escape(own.dataKey);
    const head = document.querySelector('.virtualized-table-header > .cell' + cls);
    const cell = [...document.querySelectorAll('.row > .cell' + cls)].find(
      (el) => el.textContent === '634'
    );
    if (!head || !cell) throw Error('Missing citation header or sample row');
    const header = [...head.parentNode.children].filter((e) => e.classList.contains('cell'));
    const cells = [...cell.parentNode.children].filter((e) => e.classList.contains('cell'));
    const h = head.getBoundingClientRect(),
      c = cell.getBoundingClientRect();
    const start = (e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return range.getBoundingClientRect().left;
    };
    return {
      labels: header.map((e) => e.textContent),
      cells: cells.length,
      width: h.width,
      offset: Math.abs(h.x - c.x),
      delta: Math.abs(h.width - c.width),
      textOffset: Math.abs(start(head.querySelector('.label')) - start(cell)),
    };
  }
  await wait();
  const initial = measure();
  const old = manager.registerColumn({
    pluginID: 'driver@ccp.test',
    dataKey: 'oldCitations',
    label: 'Citations',
    hidden: false,
    flex: 0,
    dataProvider: () => '',
  });
  await wait();
  const both = measure();
  manager.unregisterColumn(old);
  await wait();
  const after = measure();
  // Exercise the native column model in this disposable profile. The attachment
  // icon between Creator and Cited by has a fixed width and must be skipped.
  const tree = win.ZoteroPane.itemsView.tree;
  function resize(key, amount) {
    const columns = tree._getVisibleColumns();
    const index = columns.findIndex((c) => c.dataKey === key);
    const [left, right] = tree._getResizeColumns(index);
    const width = (col) =>
      document
        .querySelector('.virtualized-table-header > .cell.' + win.CSS.escape(col.dataKey))
        .getBoundingClientRect().width;
    tree._columns.onResize(
      { [left.dataKey]: width(left) - amount, [right.dataKey]: width(right) + amount },
      true
    );
    return measure();
  }
  const resized = resize(own.dataKey, 12);
  const unrelated = resize('firstCreator', 10);
  return { initial, both, after, resized, unrelated };
}
