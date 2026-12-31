// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { tr } from './locale.ts';

// The list service and this window share Zotero's default session. Never
// read cookies, credentials, form contents, or a third-party login page.
export async function searchReady(viewer: any) {
  const browser = viewer.document.querySelector('browser');
  if (!browser) return false;
  const uri = new URL(browser.currentURI.spec);
  if (uri.origin !== 'https://kns.cnki.net' || !uri.pathname.startsWith('/kns8s/')) return false;
  const current = browser.browsingContext.currentWindowGlobal;
  const actor = current.getActor('PageData');
  const title = await actor.sendQuery('title');
  if (!title || /验证|登录|登入|captcha|login|安全检查|异常|访问受限/i.test(title)) return false;
  const results = await actor.sendQuery('querySelectorMatches', {
    selector: 'table.result-table-list tbody tr td.name, .no-result, .no-data, .no-result-box',
  });
  return !viewer.closed && current === browser.browsingContext.currentWindowGlobal && !!results;
}

type Result = 'retry' | 'skip' | 'timeout' | 'cancel';
export function batchVerification(win: Window, cancelled: () => boolean) {
  return async (url: string): Promise<Result> => {
    if (cancelled()) return 'cancel';
    const uri = new URL(url);
    if (uri.origin !== 'https://kns.cnki.net' || uri.pathname !== '/kns8s/defaultresult/index')
      return 'timeout';
    const viewer = Zotero.openInViewer(url);
    const doc = win.document;
    const host = doc.getElementById('citation-counts-plus-progress') || doc.body || doc.documentElement;
    const row = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div') as HTMLDivElement;
    row.id = 'citation-plus-access';
    row.style.cssText =
      'margin-top:10px;padding-top:8px;border-top:1px solid #8886;line-height:1.5;white-space:normal';
    row.textContent = tr(
      '知网要求验证。请在知网完成操作，出现检索结果后自动继续。关窗会重试一次。',
      'CNKI requested verification. Complete it in the viewer. Results resume automatically. Closing the viewer retries once.'
    );
    const actions = doc.createElementNS(row.namespaceURI, 'div');
    let result: Result | undefined;
    const add = (label: string, action: () => void) => {
      const b = doc.createElementNS(row.namespaceURI, 'button') as HTMLButtonElement;
      b.style.cssText = 'margin:7px 5px 0 0;padding:3px 7px;cursor:pointer';
      b.type = 'button';
      b.textContent = label;
      b.onclick = action;
      actions.append(b);
    };
    add(tr('显示页面', 'Show page'), () => viewer.focus());
    add(tr('已验证，继续', 'Continue'), () => {
      result = 'retry';
    });
    add(tr('本批跳过知网', 'Skip CNKI'), () => {
      result = 'skip';
    });
    row.append(actions);
    host.append(row);
    const end = Date.now() + 120000;
    try {
      while (!result && !cancelled() && !win.closed && Date.now() < end) {
        if (viewer.closed) return 'retry';
        await Zotero.Promise.delay(900);
        if (result || cancelled() || win.closed) break;
        if (viewer.closed) return 'retry';
        try {
          if (await Promise.race([searchReady(viewer), Zotero.Promise.delay(2500).then(() => false)]))
            return result || 'retry';
        } catch {
          /* The search page may be navigating. */
        }
      }
      return cancelled() || win.closed ? 'cancel' : result || 'timeout';
    } finally {
      row.remove();
    }
  };
}
