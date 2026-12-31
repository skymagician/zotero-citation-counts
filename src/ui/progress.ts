// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { tr } from './locale.ts';

let current: HTMLElement | undefined;
export const removeProgress = () => {
  current?.remove();
  current = undefined;
};

// A non-modal panel stays with the library instead of relying on transient
// OS notifications. The close timer of an old batch never touches a new one.
export function batchProgress(win: Window, total: number, stop: () => void) {
  removeProgress();
  const doc = win.document;
  const html = (tag: string, css = '') => {
    const el = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElement;
    el.style.cssText = css;
    return el;
  };
  const panel = html(
    'section',
    `
    position: fixed; bottom: 18px; right: 20px; z-index: 2147483640;
    box-sizing: border-box; width: min(370px, calc(100vw - 40px));
    color: var(--fill-primary, CanvasText); background: var(--material-background, Canvas);
    background-color: var(--material-background, Canvas); border: 1px solid var(--fill-quaternary, GrayText);
    box-shadow: 0 5px 22px rgba(0,0,0,.18); border-radius: 12px; padding: 15px 17px;
    font: menu; line-height: 1.5; font-variant-numeric: tabular-nums; pointer-events: auto;`
  );
  panel.id = 'citation-counts-plus-progress';
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', 'Citation Counts Plus');
  const row = 'display:flex;align-items:center;justify-content:space-between;gap:12px;';
  const heading = html('div', row);
  const label = html('strong', 'font-size: 1.06em');
  const percent = html('strong');
  const track = html(
    'div',
    'margin: 11px 0 8px;height:6px;border-radius:6px;overflow:hidden;background:rgba(128,128,128,.23)'
  );
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-label', tr('被引更新进度', 'Citation update progress'));
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', String(total));
  const bar = html(
    'div',
    'height:100%;width:0;background:var(--accent-blue, #2878cd);border-radius:6px'
  );
  const numbers = html('div', 'display:block');
  const detail = html(
    'div',
    'opacity:.82;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0'
  );
  const footer = html('div', row + 'margin-top:7px');
  const action = html(
    'button',
    'min-width: 58px; margin:0; cursor:pointer; padding:3px 9px;'
  ) as HTMLButtonElement;
  const cancelText = tr('取消', 'Cancel');
  action.type = 'button';
  action.textContent = cancelText;
  action.onclick = () => {
    action.disabled = true;
    action.textContent = tr('取消中…', 'Stopping…');
    stop();
  };
  heading.append(label, percent);
  track.append(bar);
  footer.append(detail, action);
  panel.append(heading, track, numbers, footer);
  (doc.body || doc.documentElement).appendChild(panel);
  current = panel;
  const show = (done: number, saved: number, stage: string, source = '', pending = 0) => {
    const pct = Math.floor((100 * done) / total);
    label.textContent = stage;
    percent.textContent = pct + '%';
    bar.style.width = pct + '%';
    track.setAttribute('aria-valuenow', String(done));
    numbers.textContent =
      done +
      ' / ' +
      total +
      '　·　' +
      tr('成功 ', 'Updated ') +
      saved +
      '　·　' +
      tr('跳过 ', 'Skipped ') +
      Math.max(0, done - saved - pending) +
      (pending ? '　·　' + tr('待重试 ', 'Retry ') + pending : '');
    detail.textContent = source || 'Citation Counts Plus';
    detail.title = detail.textContent;
  };
  show(0, 0, tr('准备查询', 'Preparing batch'));
  return {
    show,
    finish(
      done: number,
      saved: number,
      aborted: boolean,
      summary: string,
      resumable = false,
      pending = 0
    ) {
      if (current !== panel) return;
      show(
        done,
        saved,
        resumable
          ? tr('已暂停，可继续', 'Paused · resume available')
          : aborted
            ? tr('已取消', 'Cancelled')
            : pending
              ? tr('有待重试项', 'Retry available')
              : tr('处理完成', 'Batch complete'),
        summary,
        pending
      );
      if (pending || resumable) {
        detail.style.whiteSpace = 'normal';
        detail.textContent = tr(
          '右键 → 更新被引次数 → 继续上次的批量更新',
          'Update citation counts → Resume interrupted batch'
        );
        if (summary) detail.textContent = summary.split(' · ')[0] + ' · ' + detail.textContent;
      }
      action.disabled = false;
      action.textContent = tr('关闭', 'Close');
      action.onclick = () => panel.remove();
      win.setTimeout(() => panel.remove(), 30000);
    },
  };
}
