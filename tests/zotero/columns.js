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
    const label = head.querySelector('.label');
    const icon = label.querySelector('.ccp-cited-by');
    if (!icon) throw Error('Missing native @ icon');
    icon.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true }));
    cell.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true }));
    const mid = (rect) => rect.left + rect.width / 2;
    const textCenter = (e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return mid(range.getBoundingClientRect());
    };
    return {
      labels: header.map(
        (e) =>
          e.querySelector('.ccp-cited-by')?.title || e.querySelector('.label')?.title || e.textContent
      ),
      hover: icon.title,
      icon: icon.src.endsWith('icons/cited-by.svg'),
      iconWidth: icon.getBoundingClientRect().width,
      padding: win.getComputedStyle(cell).paddingInlineStart,
      countHover: cell.title,
      clipped: cell.scrollWidth > cell.clientWidth,
      cells: cells.length,
      width: h.width,
      offset: Math.abs(h.x - c.x),
      delta: Math.abs(h.width - c.width),
      iconOffset: Math.abs(mid(icon.getBoundingClientRect()) - mid(h)),
      textOffset: Math.abs(textCenter(cell) - mid(c)),
    };
  }
  await wait();
  const initial = measure();
  const image = new win.Image();
  image.src = document.querySelector('.ccp-cited-by').src;
  await image.decode();
  if (image.naturalWidth !== 16) throw Error('Failed to load @ asset');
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
  const view = win.ZoteroPane.itemsView;
  const samples = new Map([[row.id, 634]]);
  for (const n of [2, 10, 0, null, 1356]) {
    const item = new Zotero.Item('journalArticle');
    item.setField('title', 'Sort sample ' + samples.size);
    if (n !== null) item.setField('extra', 'Citation Count: ' + n + '\nCitation Source: Crossref');
    await item.saveTx();
    samples.set(item.id, n);
  }
  await wait();
  const headFor = (key) =>
    document.querySelector('.virtualized-table-header > .cell.' + win.CSS.escape(key));
  async function clickHeader(key) {
    const el = headFor(key).querySelector('.ccp-cited-by, .label');
    const rect = el.getBoundingClientRect();
    const coords = {
      bubbles: true,
      button: 0,
      clientX: rect.x + rect.width / 2,
      clientY: rect.y + rect.height / 2,
    };
    for (const type of ['mousedown', 'mouseup', 'click'])
      el.dispatchEvent(new win.MouseEvent(type, coords));
    await wait();
    const head = headFor(own.dataKey);
    const icon = head.querySelector('.ccp-cited-by').getBoundingClientRect();
    const header = head.getBoundingClientRect();
    const arrow = head.querySelector('.sort-indicator');
    const rectA = arrow?.getBoundingClientRect();
    const arrowStyle = arrow && win.getComputedStyle(arrow);
    const prefs = view.tree.props.getColumnPrefs();
    const inside = (r) =>
      r.width > 0 &&
      r.height > 0 &&
      r.left >= header.left &&
      r.right <= header.right &&
      r.top >= header.top &&
      r.bottom <= header.bottom;
    const order = [...samples.keys()]
      .sort((a, b) => view.getRowIndexByID(a) - view.getRowIndexByID(b))
      .map((k) => samples.get(k));
    const empty = [...samples.keys()].find((k) => samples.get(k) === null);
    return {
      sorted: view.getSortField() === key,
      direction: view.getSortDirection(),
      arrow: arrow?.classList.contains('ascending') ? 'up' : arrow ? 'down' : 'none',
      visible:
        inside(icon) &&
        (!arrow || (inside(rectA) && (icon.right <= rectA.left || icon.bottom <= rectA.top))),
      width: header.width,
      iconWidth: icon.width,
      stored: prefs[own.dataKey]?.sortDirection ?? null,
      rotated: !!arrowStyle && arrowStyle.transform !== 'none',
      painted: !!arrowStyle && arrowStyle.backgroundImage !== 'none',
      order,
      missing: own.renderCell(
        0,
        manager.getCustomCellData(Zotero.Items.get(empty), own.dataKey),
        { className: 'ccp' },
        false,
        document
      ).textContent,
    };
  }
  const descending = await clickHeader(own.dataKey);
  const ascending = await clickHeader(own.dataKey);
  const cleared = await clickHeader('title');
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
  // Exercise Zotero's actual drag clamp, which adds 16px for text headers.
  const index = tree._getVisibleColumns().findIndex((c) => c.dataKey === own.dataKey);
  const target = document.querySelector(
    '.virtualized-table-header .resizer.' + win.CSS.escape(own.dataKey)
  );
  const drag = { button: 0, target, stopPropagation() {}, clientX: 100000 };
  tree._handleResizerDragStart(index, drag);
  await wait();
  tree._handleResizerDrag(drag);
  tree._handleResizerDragStop(drag);
  await wait();
  const narrow = measure();
  // A real mouseup after a drag clears the table's click suppression flag.
  target.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true }));
  const narrowSort = await clickHeader(own.dataKey);
  const narrowAscending = await clickHeader(own.dataKey);
  await clickHeader('title');
  const resized = resize(own.dataKey, 30);
  const unrelated = resize('firstCreator', 10);
  const original = win.outerWidth;
  win.resizeBy(240, 0);
  await wait();
  const wider = measure();
  if (win.outerWidth === original) throw Error('Test window did not resize');
  win.resizeBy(original - win.outerWidth, 0);
  await wait();
  const restored = measure();
  return {
    initial,
    both,
    after,
    narrow,
    resized,
    unrelated,
    wider,
    restored,
    sorting: { descending, ascending, cleared, narrowSort, narrowAscending },
  };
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
      'Original Date: 1981\nCitation Count: 80\nCitation Source: OpenAlex\nCitation Updated: 2024-10-02\nOpenAlex Citations: 80\nCitation History: OpenAlex = 45\nPersonal note'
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
    for (const item of items) await item.reload(null, true);
    evidence.extra = items.map((x) => x.getField('extra'));
    return evidence;
  } finally {
    Zotero.HTTP.request = api;
  }
}
