// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { cnkiOrigin, gate, hasCounters } from '../providers/cnki.ts';
import { tr } from './locale.ts';
type Decision = 'retry' | 'skip' | 'stop';
export type Access = (url: string) => Promise<Decision>;
export function verification(win: Window, cancelled: () => boolean, stop: () => void): Access {
  return async (url) => {
    if (cancelled() || !cnkiOrigin(url)) return 'stop';
    const viewer = Zotero.openInViewer(url);
    const doc = win.document;
    const row = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div') as HTMLDivElement;
    row.id = 'citation-plus-access';
    row.style.cssText =
      'position:fixed;top:48px;right:18px;z-index:2147483645;padding:14px;border-radius:10px;background:Canvas;color:CanvasText;font:menu;max-width:380px;box-shadow:0 2px 20px #0004;border:1px solid GrayText;line-height:1.65';
    row.setAttribute('role', 'status');
    row.textContent = tr(
      '知网等待验证。请在弹窗中登录或完成验证。出现被引数后自动继续，也可回到这里重试。关闭弹窗会暂停任务。',
      'CNKI is waiting. Sign in or verify in the viewer. Results resume automatically, or retry here. Closing the viewer pauses the batch.'
    );
    const actions = doc.createElementNS(row.namespaceURI, 'div');
    row.append(actions);
    let decision: Decision | undefined;
    function button(label: string, fn: () => void) {
      const b = doc.createElementNS('http://www.w3.org/1999/xhtml', 'button') as HTMLButtonElement;
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = 'cursor:pointer;margin:8px 5px 0 0;padding:4px 8px';
      b.onclick = fn;
      actions.append(b);
    }
    button(tr('显示页面', 'Show page'), () => viewer.focus());
    button(tr('已验证，重试', 'Retry'), () => (decision = 'retry'));
    button(tr('本批跳过知网', 'Skip CNKI'), () => (decision = 'skip'));
    button(tr('暂停', 'Pause'), () => (decision = 'stop'));
    (doc.body || doc.documentElement).append(row);
    try {
      while (!decision && !cancelled() && !win.closed && !viewer.closed) {
        await Zotero.Promise.delay(1100);
        if (decision || cancelled() || viewer.closed) break;
        try {
          const browser = viewer.document.querySelector('browser');
          if (!browser || !cnkiOrigin(browser.currentURI.spec)) continue;
          const global = browser.browsingContext.currentWindowGlobal;
          // Read only the rendered CNKI result, never a third-party sign-in page.
          if (
            !cnkiOrigin(global.documentURI.spec) ||
            /login|passport|captcha|verify/i.test(global.documentURI.spec)
          )
            continue;
          const result = await Promise.race([
            global.getActor('PageData').sendQuery('documentHTML'),
            Zotero.Promise.delay(3000),
          ]);
          if (!result || global !== browser.browsingContext.currentWindowGlobal || decision) continue;
          const page = new DOMParser().parseFromString(result, 'text/html');
          if (!gate(page) && hasCounters(page)) decision = 'retry';
        } catch {
          /* Navigation can destroy a window actor. Keep user controls available. */
        }
      }
      if (!decision || decision === 'stop' || cancelled()) {
        stop();
        return 'stop';
      }
      return decision;
    } finally {
      row.remove();
    }
  };
}
