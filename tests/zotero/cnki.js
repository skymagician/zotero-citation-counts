// A real, isolated Zotero library with a deterministic search service.
// Neither article metadata nor a live verification session is required.
async function inspectCNKIBatch(win, options) {
  const items = [],
    total = 213;
  const evidence = { requests: 0, windows: 0, checked: 0 };
  const doc = win.document,
    sub = options.find((o) => o.pluginID.includes('citation-counts-plus')).menus[0];
  const original = Zotero.HTTP.request,
    originalViewer = Zotero.openInViewer;
  for (let i = 0; i < total; i++) {
    const item = new Zotero.Item('journalArticle');
    item.setField('title', '长批量检索测试' + i);
    item.setField('language', 'zh-CN');
    item.setField('date', '2025');
    item.setField('publicationTitle', '测试期刊');
    item.setField('extra', 'Original Title: Example\nCNKICite: 9999');
    item.setCreators([{ creatorType: 'author', lastName: '张三', firstName: '', fieldMode: 1 }]);
    await item.saveTx();
    items.push(item);
  }
  const ctx = { items, menuElem: doc.createXULElement('menuitem'), setEnabled() {}, setVisible() {} };
  const smart = sub.menus.find((m) => m.menuType === 'menuitem');
  try {
    Zotero.openInViewer = () => {
      evidence.windows++;
      const currentWindowGlobal = {
        getActor: () => ({ sendQuery: async (name) => (name === 'title' ? '中国知网检索结果' : true) }),
      };
      const browser = {
        currentURI: { spec: 'https://kns.cnki.net/kns8s/defaultresult/index' },
        browsingContext: { currentWindowGlobal },
      };
      return { closed: false, document: { querySelector: () => browser } };
    };
    Zotero.HTTP.request = async (method, url, opts) => {
      evidence.requests++;
      if (method !== 'POST' || !url.endsWith('/kns8s/brief/grid')) throw Error('Unexpected request');
      if (evidence.requests === 1) return { status: 403, responseText: '{}' };
      if (evidence.requests === 26)
        return { status: 429, responseText: '', getResponseHeader: () => '15' };
      const search = JSON.parse(new URLSearchParams(opts.body).get('QueryJson')).QNode.QGroup[0].Items[0]
        .Value;
      const rows = Array.from(search.matchAll(/长批量检索测试(\d+)/g))
        .reverse()
        .map(
          ([title, n]) =>
            '<tr><td class="name"><a>' +
            title +
            '</a></td><td class="author"><a>张三</a></td><td class="date">2025</td><td class="source">测试期刊</td><td class="quote">' +
            n +
            '</td></tr>'
        )
        .join('');
      return {
        status: 200,
        responseText: '<table class="result-table-list"><tbody>' + rows + '</tbody></table>',
      };
    };
    smart.onCommand(null, ctx);
    for (let i = 0; i < 410; i++) {
      await Zotero.Promise.delay(500);
      const panel = doc.getElementById('citation-counts-plus-progress');
      if (!panel) throw Error('Missing progress');
      evidence.summary = panel.textContent;
      if (/213 \/ 213/.test(evidence.summary)) break;
    }
    evidence.pending = !!Zotero.Prefs.get('extensions.citationplus.unfinished', true);
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      await item.reload(null, true);
      const extra = item.getField('extra');
      if (
        extra.includes('Citation Count: ' + i + '\n') &&
        extra.includes('Citation Source: CNKI') &&
        extra.includes('Original Title: Example') &&
        !extra.includes('CNKICite:')
      )
        evidence.checked++;
    }
    return evidence;
  } finally {
    Zotero.HTTP.request = original;
    Zotero.openInViewer = originalViewer;
  }
}
