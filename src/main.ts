// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { sources, kinds, describe, keyValue, numberValue } from './core/model.ts';
import type { Item, Source, Candidate } from './core/model.ts';
import { uniqueMatch } from './core/matcher.ts';
import { network, parse } from './core/network.ts';
import { lookup, validSource, order, retryableCNKI } from './core/query.ts';
import type { Settings, Mode } from './core/query.ts';
import { attachHeader, citationColumns, detachHeader } from './ui/columns.ts';
import { viewerPage, resumedPage } from './providers/rendered.ts';
import { gridBatch } from './providers/cnkiBatch.ts';
import { batchVerification } from './ui/batchVerify.ts';
import { verification } from './ui/verify.ts';
import { checkpoint, pending, remaining } from './core/resume.ts';
import { writeCounts } from './storage/extra.ts';
import { cnkiTable } from './storage/import.ts';
import { searchURL, parseCNKI } from './providers/cnki.ts';
import { choose, day, explain, migrateSelected, notify, preview, save, tr } from './ui/dialogs.ts';

import { batchProgress, removeProgress } from './ui/progress.ts';
import { crossrefBatch, crossrefFileMatcher, matchCrossrefDOI } from './providers/crossrefBatch.ts';

type Action =
  | Mode
  | 'resume'
  | 'crossrefFile'
  | 'migrate'
  | 'restore'
  | 'import'
  | 'viewer'
  | 'page'
  | 'manual'
  | 'cancel';
let running = false,
  stopped = false,
  cancel = false;
let menuID: string, paneID: string, observer: string;
let timer: ReturnType<typeof setInterval>, deferred: ReturnType<typeof setTimeout>;
const columnKeys: string[] = [];
let pluginRoot = '';
let viewer: any;
let viewerItem: number | undefined;
const cancelled = () => stopped || cancel;
const requestStop = () => {
  cancel = true;
};
const pref = (key: string) => Zotero.Prefs.get('extensions.citationplus.' + key, true);
const regular = (item: Item) => item && item.isRegularItem() && !item.deleted && !item.isFeedItem;
const editable = (item: Item) => regular(item) && item.isEditable();
const valid = (item: Item) => editable(item) && kinds.includes(item.itemType);

function settings(): Settings {
  const toggle = ['cnki', 'openalex', 'crossref', 'semantic', 'inspire'];
  return {
    get: network(cancelled),
    parse,
    title: !!pref('title'),
    openalexKey: pref('openalexKey'),
    semanticKey: pref('semanticKey'),
    enabled: sources.filter((s, i) => pref(toggle[i])),
    shareChinese: !!pref('shareChinese'),
    preferred: validSource(pref('preferred'), 'Crossref'),
    chinese: validSource(pref('chinese'), 'CNKI'),
  };
}

async function fromPage(win: any, item: Item, manual: boolean) {
  const work = describe(item);
  const before = item.getField('extra');
  let candidate: Candidate | undefined;
  if (manual) {
    const input = { value: '' };
    if (
      !Services.prompt.prompt(
        win,
        'CNKI',
        tr('输入知网页面显示的被引次数', 'Enter the cited-by count shown by CNKI') + '\n' + work.title,
        input,
        null,
        {}
      )
    )
      return;
    const n = numberValue(input.value);
    if (n === undefined) return notify(win, tr('请输入非负整数', 'Enter a non-negative integer'));
    candidate = { source: 'CNKI', title: work.title, count: n };
  } else {
    if (viewer?.closed || !viewer || viewerItem !== item.id)
      return notify(win, tr('请先为此条目打开知网页面', 'Open the CNKI page for this item first'));
    const { html } = await viewerPage(viewer);
    const rows = parseCNKI(parse(html), work);
    candidate = choose(win, item, rows);
  }
  if (candidate && !cancelled())
    await save(item, before, writeCounts(before, [{ ...candidate, date: day() }]));
}

async function importTable(win: any, items: Item[]) {
  const rows = cnkiTable(Zotero.Utilities.Internal.getClipboard('text/plain'));
  const changes = [];
  for (const item of items) {
    const work = describe(item);
    if (work.type === 'bookSection') continue;
    const hit = uniqueMatch(work, rows);
    if (!hit) continue;
    const before = item.getField('extra');
    const after = writeCounts(before, [{ source: 'CNKI', count: hit.count, date: day() }]);
    if (before !== after) changes.push({ item, before, after });
  }
  return preview(win, changes, items.length, 'import', cancelled, requestStop);
}

async function importCrossref(win: any, items: Item[]) {
  const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
  const fp = new FilePicker();
  fp.init(win, tr('选择 Crossref JSON 文件', 'Choose a Crossref JSON file'), fp.modeOpen);
  fp.appendFilter('Crossref JSON', '*.json');
  if ((await fp.show()) !== fp.returnOK || cancelled()) return;
  let doc;
  try {
    if ((await IOUtils.stat(fp.file)).size > 40_000_000) throw Error();
    doc = JSON.parse(await IOUtils.readUTF8(fp.file));
  } catch {
    throw Error('crossrefFile');
  }
  const rows = Array.isArray(doc) ? doc : doc?.message?.items;
  if (!Array.isArray(rows) || rows.length > 50000) throw Error('crossrefFile');
  const match = crossrefFileMatcher(rows),
    changes = [];
  for (const item of items) {
    let hit;
    try {
      hit = match(describe(item));
    } catch {
      continue;
    }
    if (!hit) continue;
    const before = item.getField('extra');
    const after = writeCounts(before, [{ source: 'Crossref', count: hit.count, date: day() }]);
    if (before !== after) changes.push({ item, before, after, work: describe(item) });
  }
  if (!changes.length) throw Error('crossrefFile');
  if (!cancelled()) await preview(win, changes, items.length, 'Crossref', cancelled, requestStop);
}

// Projected Crossref DOI batches omit the edition. Fetch the full record
// when an item has an edition, even if another item shares its DOI.
function batchDOI(w: ReturnType<typeof describe>) {
  return w.edition && (w.type === 'book' || w.type === 'bookSection') ? '' : w.doi;
}

async function update(win: any, items: Item[], mode: Mode, automatic: boolean, resumed = false) {
  const ctx = settings();
  const interactive = !automatic && (mode === 'CNKI' || mode === 'smart' || mode === 'choose');
  const batchMode = (items.length > 1 || resumed) && (mode === 'CNKI' || mode === 'smart');
  const deferredItems: number[] = [];
  let checkpointAt: ReturnType<typeof checkpoint> | undefined;
  if (interactive) {
    ctx.get = network(
      cancelled,
      batchMode
        ? undefined
        : verification(win, cancelled, requestStop, () => items[completed].getField('title')),
      batchMode && mode === 'smart' ? undefined : requestStop
    );
    if (
      (resumed || items.length > 1) &&
      (mode === 'smart' || mode === 'CNKI') &&
      (resumed ||
        mode === 'CNKI' ||
        items.some((item) => order(describe(item), mode, ctx).includes('CNKI')))
    ) {
      if (
        !resumed &&
        pending() &&
        !Services.prompt.confirm(
          win,
          'Citation Counts Plus',
          tr(
            '开始新批次将替换上次未完成的进度。继续吗？',
            'Replace the previous unfinished batch with this one?'
          )
        )
      )
        return;
      checkpointAt = checkpoint(mode, items);
      checkpointAt(0);
    }
  }
  const meter =
    !automatic && (items.length > 1 || resumed) ? batchProgress(win, items.length, requestStop) : null;
  const progress = automatic || meter ? null : new Zotero.ProgressWindow({ window: win });
  const get = ctx.get;
  if (batchMode && ctx.title) {
    ctx.batchCNKI = gridBatch({
      parse,
      cancelled,
      verify: interactive ? batchVerification(win, cancelled) : undefined,
      upcoming: () =>
        items
          .slice(completed + 1, completed + 4)
          .filter(valid)
          .map(describe)
          .filter((w) => !['book', 'bookSection'].includes(w.type) && order(w, mode, ctx)[0] === 'CNKI'),
      status: (stage, seconds) => {
        currentSource = 'CNKI';
        const step =
          stage === 'lookup'
            ? tr('后台检索', 'Searching')
            : stage === 'verify'
              ? tr('等待验证', 'Verification')
              : tr('稍后重试', 'Retry in') + ' ' + seconds + 's';
        meter?.show(completed, matched, title, 'CNKI · ' + step, deferredItems.length);
      },
    });
  }
  let currentSource = '';
  ctx.get = async (source, url, headers) => {
    currentSource = source;
    meter?.show(completed, matched, title, source, deferredItems.length);
    if (resumed && source === 'CNKI' && completed === 0) {
      const open = await resumedPage(url);
      if (open && !cancelled()) return open;
    }
    return get(source, url, headers);
  };
  const issues = new Set<string>();
  let completed = 0,
    matched = 0,
    single = '';
  const title = tr('更新被引次数', 'Update citations');
  progress?.show();
  try {
    const block = 40;
    let batch = new Map<string, any[]>();
    for (const item of items) {
      if (cancelled()) break;
      if (items.length > 1 && completed % block === 0 && (mode === 'smart' || mode === 'Crossref')) {
        batch = new Map();
        try {
          const dois = items
            .slice(completed, completed + block)
            .map(describe)
            .filter((w) => order(w, mode, ctx)[0] === 'Crossref')
            .map(batchDOI)
            .filter(Boolean);
          if (dois.length >= 2) batch = await crossrefBatch(dois, ctx.get);
        } catch (err: any) {
          if (err.message === 'throttle' || err.message === 'access') issues.add(err.message);
        }
        if (cancelled()) break;
      }
      progress?.changeHeadline(title + '  ' + (completed + 1) + ' / ' + items.length);
      try {
        const work = describe(item);
        currentSource = order(work, mode, ctx)[0] || '';
        meter?.show(completed, matched, title, currentSource, deferredItems.length);
        const cached =
          currentSource === 'Crossref' && batchDOI(work) ? matchCrossrefDOI(work, batch) : undefined;
        const result = cached
          ? {
              entries: [{ source: cached.source, count: cached.count, date: day() }],
              candidates: [],
              issues: [],
            }
          : await lookup(work, mode, ctx, day(), cancelled);
        if (cancelled()) {
          for (const problem of result.issues) issues.add(problem);
          break;
        }
        let entries = result.entries;
        if (
          !entries.length &&
          result.candidates.length &&
          items.length === 1 &&
          !automatic &&
          !resumed
        ) {
          const selected = choose(win, item, result.candidates);
          if (selected) entries = [{ source: selected.source, count: selected.count, date: day() }];
        }
        if (!entries.length) {
          if (checkpointAt && result.issues.some(retryableCNKI)) deferredItems.push(completed);
          for (const problem of result.issues) issues.add(problem);
        }
        if (entries.length && !cancelled()) {
          if (!valid(item) || JSON.stringify(work) !== JSON.stringify(describe(item)))
            throw Error('stale');
          const before = item.getField('extra');
          await save(item, before, writeCounts(before, entries));
          matched++;
          if (items.length === 1) single = entries.map((e) => e.source + ' ' + e.count).join(' · ');
        } else if (!result.issues.length) issues.add('none');
      } catch (err: any) {
        issues.add(err.message);
        if (checkpointAt && err.message === 'save') deferredItems.push(completed);
      }
      completed++;
      checkpointAt?.(completed, deferredItems);
      meter?.show(completed, matched, title, currentSource, deferredItems.length);
      if (meter && completed % 10 === 0) await Zotero.Promise.delay(16);
    }
  } finally {
    const resumable = !!checkpointAt && completed < items.length;
    if (resumable || deferredItems.length) issues.add('resume');
    const warnings = [...issues]
      .sort((a, b) => Number(b.startsWith('cnki')) - Number(a.startsWith('cnki')))
      .map(explain)
      .join(' · ');
    meter?.finish(
      completed,
      matched,
      cancelled(),
      warnings || currentSource,
      resumable,
      deferredItems.length
    );
    if (progress) {
      progress.changeHeadline(
        (resumable
          ? tr('已暂停，可继续', 'Paused · resume available')
          : cancelled()
            ? explain('cancel')
            : tr('已匹配', 'Matched')) +
          '  ' +
          matched +
          ' / ' +
          items.length
      );
      if (single) progress.addDescription(single);
      for (const issue of [...issues].slice(0, 3)) progress.addDescription(explain(issue));
      progress.startCloseTimer(issues.size ? 9000 : 4500);
    }
  }
}

export async function run(win: any, selection: Item[], action: Action, automatic = false) {
  if (action === 'cancel') {
    cancel = true;
    return;
  }
  if (running || stopped) return;
  const items = selection.filter(action === 'migrate' || action === 'restore' ? editable : valid);
  if (!items.length && action !== 'resume') return;
  running = true;
  cancel = false;
  try {
    switch (action) {
      case 'resume': {
        const batch = pending();
        if (!batch) return;
        const rest = (await remaining(batch)).filter(valid);
        if (!rest.length) {
          checkpoint(batch.mode, [])(0);
          return;
        }
        const label = batch.mode === 'smart' ? tr('智能更新', 'Smart update') : 'CNKI';
        if (
          Services.prompt.confirm(
            win,
            'Citation Counts Plus',
            tr('继续上次任务中的剩余条目？', 'Resume the remaining items from the previous batch?') +
              ' ' +
              label +
              ' · ' +
              rest.length
          )
        )
          return await update(win, rest, batch.mode, false, true);
        return;
      }
      case 'restore':
      case 'migrate':
        return await migrateSelected(win, items, action === 'restore', cancelled, requestStop);
      case 'crossrefFile':
        return await importCrossref(win, items);
      case 'import':
        return await importTable(win, items);
      case 'viewer':
        viewer = Zotero.openInViewer(searchURL(describe(items[0])));
        viewerItem = items[0].id;
        return;
      case 'page':
      case 'manual':
        return await fromPage(win, items[0], action === 'manual');
      default:
        return await update(win, items, action, automatic);
    }
  } catch (err: any) {
    if (!automatic) notify(win, explain(err.message));
  } finally {
    running = false;
  }
}

function registerMenu(id: string) {
  function command(label: string, action: Action, single = false) {
    return {
      menuType: 'menuitem',
      onShowing: (_: unknown, ctx: any) => {
        ctx.menuElem.setAttribute('label', label);
        ctx.setEnabled(action === 'cancel' ? running : !running && (!single || ctx.items.length === 1));
        if (action === 'cancel') ctx.setVisible(running);
        else if (action === 'resume') ctx.setVisible(!running && !!pending());
        else
          ctx.setVisible(
            ctx.items.some(action === 'migrate' || action === 'restore' ? editable : valid)
          );
      },
      onCommand: (_: unknown, ctx: any) =>
        void run(ctx.menuElem.ownerDocument?.defaultView || Zotero.getMainWindow(), ctx.items, action),
    };
  }
  return Zotero.MenuManager.registerMenu({
    menuID: 'citationplus',
    pluginID: id,
    target: 'main/library/item',
    menus: [
      {
        menuType: 'submenu',
        onShowing: (_: unknown, ctx: any) => {
          ctx.menuElem.setAttribute('label', tr('更新被引次数', 'Update citation counts'));
          ctx.setVisible(ctx.items.some(regular));
        },
        menus: [
          command(tr('智能更新', 'Smart update'), 'smart'),
          command(tr('手动匹配文献…', 'Choose a match…'), 'choose', true),
          command(tr('继续上次的批量更新…', 'Resume interrupted batch…'), 'resume'),
          command(tr('取消当前任务', 'Cancel current batch'), 'cancel'),
          { menuType: 'separator' },
          ...sources.map((s) => command(s === 'CNKI' ? tr('中国知网 CNKI', 'CNKI') : s, s)),
          { menuType: 'separator' },
          command(tr('打开知网页面…', 'Open CNKI page…'), 'viewer', true),
          command(tr('读取已打开的知网页面…', 'Read open CNKI page…'), 'page', true),
          command(tr('录入知网被引次数…', 'Enter CNKI count…'), 'manual', true),
          command(tr('导入剪贴板中的知网表格…', 'Import CNKI table from clipboard…'), 'import'),
          { menuType: 'separator' },
          command(tr('导入 Crossref JSON…', 'Import Crossref JSON…'), 'crossrefFile'),
          command(tr('预览并清理引用字段…', 'Preview citation cleanup…'), 'migrate'),
          command(tr('恢复引用字段备份…', 'Restore citation backup…'), 'restore'),
        ],
      },
    ],
  });
}

export function setupWindow(win: Window) {
  attachHeader(win.document, pluginRoot);
}
export function closeWindow(win: Window) {
  detachHeader(win.document);
}

function registerColumns(id: string, rootURI: string) {
  for (const options of citationColumns(id, Zotero.locale, rootURI)) {
    const key = Zotero.ItemTreeManager.registerColumn(options);
    if (!key) throw Error('Column registration failed');
    columnKeys.push(key);
  }
}

const queue = new Set<number>();
function schedule(ms = 3000) {
  clearTimeout(deferred);
  deferred = setTimeout(async () => {
    if (stopped || !queue.size) return;
    if (running) return schedule();
    const ids = [...queue];
    queue.clear();
    const items: Item[] = Zotero.Items.get(ids);
    const mine = items.filter((item) => item?.libraryID === Zotero.Libraries.userLibraryID);
    await run(null, mine, 'smart', true);
    if (queue.size) schedule();
  }, ms);
}
async function periodic() {
  const days = Number(pref('interval'));
  if (stopped || ![7, 30, 90].includes(days)) return;
  const search = new Zotero.Search();
  search.libraryID = Zotero.Libraries.userLibraryID;
  search.addCondition('extra', 'contains', 'Citation Updated:');
  const ids = await search.search();
  const items: Item[] = await Zotero.Items.getAsync(ids);
  for (const item of items) {
    if (!valid(item)) continue;
    const date = keyValue(item.getField('extra'), 'Citation Updated');
    if (Date.parse(date) <= Date.now() - days * 86400000) queue.add(item.id);
  }
  if (queue.size) schedule();
}
export async function start({ id, rootURI }: { id: string; rootURI: string }) {
  stopped = false;
  menuID = registerMenu(id);
  if (!menuID) throw Error('Menu registration failed');
  pluginRoot = rootURI;
  for (const win of Zotero.getMainWindows()) setupWindow(win);
  registerColumns(id, rootURI);
  paneID = await Zotero.PreferencePanes.register({
    pluginID: id,
    src: 'preferences.xhtml',
    image: 'icons/icon.png',
    label: tr('被引次数 Plus', 'Citation Counts Plus'),
  });
  observer = Zotero.Notifier.registerObserver(
    {
      notify(event: string, _type: string, ids: number[]) {
        if (event !== 'add' || !pref('auto')) return;
        for (const id of ids) queue.add(id);
        schedule();
      },
    },
    ['item']
  );
  timer = setInterval(
    () => void periodic().catch(() => Zotero.debug('Citation Counts Plus: scheduled check failed')),
    86400000
  );
  void periodic().catch(() => Zotero.debug('Citation Counts Plus: startup check failed'));
}
export function stop() {
  stopped = true;
  removeProgress();
  Zotero.getMainWindow()?.document?.getElementById('citation-plus-access')?.remove();
  clearInterval(timer);
  clearTimeout(deferred);
  queue.clear();
  if (observer) Zotero.Notifier.unregisterObserver(observer);
  if (menuID) Zotero.MenuManager.unregisterMenu(menuID);
  pluginRoot = '';
  for (const win of Zotero.getMainWindows()) closeWindow(win);
  for (const key of columnKeys.splice(0)) Zotero.ItemTreeManager.unregisterColumn(key);
  if (paneID) Zotero.PreferencePanes.unregister(paneID);
  viewer = undefined;
}
