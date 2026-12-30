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

// Use two synthetic records in an isolated profile. Hold the HTTP response
// until the native progress panel is measured, then test success and cancel.
async function inspectProgress(win, options) {
  const sub = options.find((o) => o.pluginID.includes('citation-counts-plus')).menus[0];
  const start = sub.menus[0].onCommand;
  const doc = win.document;
  const items = [];
  for (let i = 0; i < 2; i++) {
    const item = new Zotero.Item('journalArticle');
    item.setField('title', 'Integration article ' + i);
    item.setField(
      'extra',
      'Citation Count: 80\nCitation Source: OpenAlex\nCitation Updated: 2024-10-02\nOpenAlex Citations: 80\nCitation History: OpenAlex = 45'
    );
    item.setField('DOI', '10.9999/test' + i);
    await item.saveTx();
    items.push(item);
  }
  const api = Zotero.HTTP.request;
  const evidence = { calls: 0 };
  const pause = () => Zotero.Promise.delay(180);
  const sample = () => {
    const panel = doc.getElementById('citation-counts-plus-progress');
    if (!panel) throw Error('Missing progress panel');
    const rect = panel.getBoundingClientRect();
    return [
      panel.textContent,
      rect.width,
      rect.height,
      rect.x,
      rect.y,
      doc.elementFromPoint(rect.x + 5, rect.y + 20)?.closest('#citation-counts-plus-progress') === panel,
    ];
  };
  let resume;
  try {
    Zotero.HTTP.request = async (_, url) => {
      if (!url.startsWith('https://api.crossref.org/works?rows=2&')) throw Error('Unexpected source');
      evidence.calls++;
      await new Promise((r) => (resume = r));
      const rows = items.map((item, i) => ({
        DOI: item.getField('DOI'),
        title: [item.getField('title')],
        type: 'journal-article',
        'is-referenced-by-count': i + 10 * evidence.calls,
      }));
      return { responseText: JSON.stringify({ message: { items: rows.reverse() } }) };
    };
    const ctx = { items, menuElem: doc.createXULElement('menuitem') };
    start(null, ctx);
    await pause();
    evidence.running = sample();
    resume();
    await Zotero.Promise.delay(800);
    evidence.done = sample();
    start(null, ctx);
    await Zotero.Promise.delay(1300);
    doc.querySelector('#citation-counts-plus-progress button').click();
    resume();
    await pause();
    evidence.cancel = sample();
    evidence.values = items.map((x) => x.getField('extra').match(/Citation Count: (\d+)/)?.[1]);
    evidence.extra = items.map((x) => x.getField('extra'));
    return evidence;
  } finally {
    Zotero.HTTP.request = api;
  }
}
