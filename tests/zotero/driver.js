function install() {}
function uninstall() {}
function shutdown() {}
async function startup() {
  setTimeout(async () => {
    const p = 'REPLACE_TMP',
      info = {};
    try {
      if (
        !Zotero.DataDirectory.dir.endsWith(p + '/data') ||
        !PathUtils.profileDir.endsWith(p + '/profile')
      )
        throw Error('wrong datadir or profile');
      info.version = Zotero.version;
      info.naturalSorting = Zotero.Prefs.get('naturalSorting');
      info.locale = Zotero.locale;
      info.columns = Zotero.ItemTreeManager.getCustomColumns().map((c) => [c.label, c.hidden]);
      info.panes = Zotero.PreferencePanes.pluginPanes.map((p) => p.rawLabel);
      const options = Zotero.MenuManager._menuManager.getCustomMenuOptions('main/library/item');
      info.menus = options.map((x) => x.menuID);
      info.pref = Zotero.Prefs.get('extensions.citationplus.preferred', true);
      if (typeof inspectCNKIBatch === 'function') {
        info.cnkiBatch = await inspectCNKIBatch(Zotero.getMainWindow(), options);
      } else if (typeof inspectColumns === 'function') {
        info.layout = await inspectColumns(Zotero.getMainWindow());
        info.progress = await inspectProgress(Zotero.getMainWindow(), options);
      } else {
        const prefs = Zotero.Utilities.Internal.openPreferences(
          Zotero.PreferencePanes.pluginPanes[0].id
        );
        await Zotero.Promise.delay(1600);
        const el = prefs.document.querySelector('[preference="extensions.citationplus.chinese"]');
        info.paneTest = [
          el?.value,
          prefs.document.querySelector('[data-l10n-id="ccp-title"]')?.label,
          prefs.document.querySelector('[data-l10n-id="ccp-sources"]')?.textContent,
        ];
        prefs.close();
        const book = new Zotero.Item('book');
        book.setField('title', 'The Elements of Statistical Learning');
        book.setField('date', '2009');
        book.setField('ISBN', '9780387848587');
        book.setField('extra', 'Original Date: 2001\nPersonal note');
        await book.saveTx();
        const win = Zotero.getMainWindow();
        const sub = options.find((o) => o.pluginID.includes('citation-counts-plus')).menus[0];
        const menuElem = win.document.createXULElement('menuitem');
        const ctx = { items: [book], menuElem, setEnabled: (b) => {}, setVisible: (b) => {} };
        sub.onShowing(null, ctx);
        info.label = menuElem.getAttribute('label');
        const entries = sub.menus.filter((m) => m.menuType === 'menuitem');
        info.commands = entries.map((m) => {
          m.onShowing(null, ctx);
          return menuElem.getAttribute('label');
        });
        entries[0].onCommand(null, ctx);
        for (let i = 0; i < 34; i++) {
          await Zotero.Promise.delay(800);
          if (book.getField('extra').includes('Citation Count:')) break;
        }
        info.result = book.getField('extra');
        const col = Zotero.ItemTreeManager.getCustomColumns().find((c) =>
          c.pluginID.includes('citation-counts-plus')
        );
        const val = col.dataProvider(book);
        info.cell = col.renderCell(0, val, { className: 'ccp' }, false, win.document).textContent;
        const cn = new Zotero.Item('journalArticle');
        cn.setField('title', '中国城市发展研究');
        cn.setField('language', 'zh-CN');
        cn.setField(
          'extra',
          'CNKICite: 456\ndbcode: CJFQ\ndbname: CJFD2012\nfilename: KXTB201234003\nOriginal Title: Test'
        );
        await cn.saveTx();
        info.existing = col.dataProvider(cn);
        const issue = [];
        const show = Zotero.ProgressWindow;
        Zotero.ProgressWindow = function () {
          this.show = () => {};
          this.changeHeadline = (x) => issue.push(x);
          this.addDescription = (x) => issue.push(x);
          this.startCloseTimer = () => issue.push('done');
        };
        entries[info.commands.indexOf('中国知网 CNKI')].onCommand(null, { ...ctx, items: [cn] });
        for (let n = 0; n < 49 && !issue.includes('done'); n++) {
          await Zotero.Promise.delay(600);
          const panel=win.document.getElementById('citation-plus-access');
          if(panel){
            info.verification=true;
            panel.querySelector('button:last-child').click();
          }
        }
        info.cnkiStatus = issue;
        info.cnkiExtra = cn.getField('extra');
        Zotero.ProgressWindow = show;
      }
    } catch (e) {
      info.error = String(e) + ' ' + e.stack;
    }
    await IOUtils.writeUTF8(p + '/out', JSON.stringify(info, null, 2));
    if (Zotero.DataDirectory.dir.endsWith(p + '/data'))
      Services.startup.quit(Services.startup.eAttemptQuit);
  }, 4200);
}
