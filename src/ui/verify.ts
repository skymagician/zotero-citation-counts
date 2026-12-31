// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { viewerPage } from '../providers/rendered.ts';
import { cnkiOrigin } from '../providers/cnki.ts';
import { numberValue } from '../core/model.ts';
import { tr } from './locale.ts';
type Decision = 'retry' | 'skip' | 'stop' | { html: string } | { count: number };
export type Access = (url: string) => Promise<Decision>;
export function verification(
  win: Window,
  cancelled: () => boolean,
  stop: () => void,
  title?: () => string
): Access {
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
      '等待知网显示被引数。仅在页面明确要求时登录或验证。读到数字后自动继续，也可核对题名后录入。关闭弹窗会暂停任务。',
      'Waiting for the CNKI count. Sign in or verify only if prompted on the page. The batch resumes automatically when a count is found. You can also enter it here. Closing the viewer pauses the batch.'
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
    if (title)
      button(tr('录入本条…', 'Enter count…'), () => {
        const value = { value: '' };
        if (
          !Services.prompt.prompt(
            win,
            'CNKI',
            tr(
              '核对下列题名，输入知网直接引证数。取消将继续等待。',
              'Confirm the title and enter its direct citation count from CNKI. Cancel to keep waiting.'
            ) +
              '\n' +
              title(),
            value,
            null,
            {}
          )
        )
          return;
        const count = numberValue(value.value);
        if (count !== undefined) decision = { count };
        else Services.prompt.alert(win, 'CNKI', tr('请输入非负整数', 'Enter a non-negative integer'));
      });
    button(tr('本批跳过知网', 'Skip CNKI'), () => (decision = 'skip'));
    button(tr('暂停', 'Pause'), () => (decision = 'stop'));
    (doc.body || doc.documentElement).append(row);
    try {
      while (!decision && !cancelled() && !win.closed && !viewer.closed) {
        await Zotero.Promise.delay(1100);
        if (decision || cancelled() || viewer.closed) break;
        try {
          const page = await Promise.race([
            viewerPage(viewer),
            Zotero.Promise.delay(3500).then(() => undefined),
          ]);
          if (page?.ready && !decision && !cancelled() && !viewer.closed) decision = { html: page.html };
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
