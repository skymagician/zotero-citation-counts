// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { keyValue } from '../core/model.ts';
import type { Item } from '../core/model.ts';
import { checkDOIs } from '../core/doi.ts';
import type { DOIStatus } from '../core/doi.ts';
import { batchProgress } from './progress.ts';
import { confirm, notify, tr } from './dialogs.ts';
export async function auditDOIs(win: any, items: Item[], cancelled: () => boolean, stop: () => void) {
  const label = tr('检查 DOI 注册状态', 'Check DOI registration');
  const ids = items.map((x) => x.getField('DOI') || keyValue(x.getField('extra') || '', 'DOI'));
  const meter = batchProgress(win, items.length, stop, true);
  let checked = 0,
    registered = 0;
  let last = 0;
  const results = await checkDOIs(
    ids,
    async (url) => {
      const wait = 1050 - (Date.now() - last);
      if (wait > 0) await Zotero.Promise.delay(wait);
      if (cancelled()) throw Error('cancel');
      last = Date.now();
      const response = await Zotero.HTTP.request('GET', url, {
        anon: true,
        timeout: 20000,
        responseType: 'text',
        successCodes: [200, 404],
        errorDelayIntervals: [],
        noRetryOnThrottle: true,
      }).catch((e: any) => {
        if ([401, 403, 429].includes(e.status)) throw Error('throttle');
        throw e;
      });
      return response.responseText;
    },
    cancelled,
    (done, n) => {
      checked = done;
      registered = n;
      meter.show(done, n, label, 'DOI.org');
    }
  );
  meter.finish(checked, registered, cancelled(), 'DOI.org');
  if (cancelled()) return;
  const count = (status: DOIStatus) => results.filter((r) => r.status === status).length;
  const suspect = items.filter((_, i) => ['missing', 'format'].includes(results[i].status));
  const summary = [
    tr('已注册 ', 'Registered ') + count('registered'),
    tr('未查到注册记录 ', 'No registration found ') + count('missing'),
    tr('需核对格式 ', 'Check format ') + count('format'),
    tr('无法核验 ', 'Unverified ') + count('unknown'),
    tr('未填写 ', 'Blank ') + count('absent'),
    '',
    tr('未修改 DOI、标签或 Extra。', 'No changes to DOIs, tags or Extra.'),
  ].join('\n');
  if (!suspect.length) return notify(win, summary);
  const list = suspect
    .slice(0, 8)
    .map((x) => x.getField('title').slice(0, 60))
    .join('\n');
  const message = summary + '\n\n' + list + (suspect.length > 8 ? '\n…' : '');
  if (!win.ZoteroPane?.selectItems) return notify(win, message);
  if (
    confirm(
      win,
      message +
        '\n\n' +
        tr('选中未查到或格式异常的条目？', 'Select entries with missing registrations or format issues?')
    )
  )
    await win.ZoteroPane.selectItems(suspect.map((x) => x.id));
}
