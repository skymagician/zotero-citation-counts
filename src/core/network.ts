import { renderedPage, resultURL } from '../providers/rendered.ts';
import { cnkiOrigin } from '../providers/cnki.ts';
import { requestCNKI, ConfirmedCount } from './gate.ts';
import type { Access } from '../ui/verify.ts';
import type { Get, Source } from './model.ts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const delay: Record<Source, number> = {
  CNKI: 4000,
  Crossref: 1100,
  OpenAlex: 600,
  'Semantic Scholar': 1300,
  'INSPIRE-HEP': 1100,
};
const last = new Map<Source, number>();
export const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

async function renderCNKI(url: string, cancelled: () => boolean) {
  const { HiddenBrowser } = ChromeUtils.importESModule('chrome://zotero/content/HiddenBrowser.mjs');
  const browser = new HiddenBrowser({ allowJavaScript: true });
  try {
    if (!cnkiOrigin(url)) throw Error('access');
    if (!(await browser.load(url))) throw Error('network');
    const status = (await browser.getPageData(['channelInfo'], { timeout: 6000 })).channelInfo
      ?.responseStatus;
    if (status === 429) throw Object.assign(Error('throttle'), { status });
    if (status === 404) return '';
    if (status >= 500) throw Error('network');
    if (status === 401 || status === 403) throw Error('access');
    let html = '';
    for (let i = 0; i < 10 && !cancelled(); i++) {
      if (i) await pause(1000);
      if (!resultURL(browser.currentURI.spec)) throw Error('access');
      const current = browser.browsingContext?.currentWindowGlobal;
      const data = await browser.getPageData(['documentHTML', 'bodyText'], { timeout: 9000 });
      if (current && current !== browser.browsingContext.currentWindowGlobal) continue;
      try {
        const page = renderedPage(data.documentHTML, data.bodyText || '', browser.currentURI.spec);
        html = page.html;
        if (page.ready) break;
      } catch (error: any) {
        // The verification widget may mount before the citation network. Give
        // the current article time to finish rendering, without another GET.
        if (
          error.message === 'access' &&
          i < 9 &&
          /\/kcms2?\//i.test(browser.currentURI.spec) &&
          data.bodyText?.includes('引文网络')
        )
          continue;
        throw error;
      }
    }
    return html;
  } finally {
    browser.destroy();
  }
}
export function network(cancelled: () => boolean, verify?: Access, stop?: () => void): Get {
  // Short-lived per-batch cache avoids repeating the ISBN bridge. Never persist
  // API keys, responses or login pages in plugin storage.
  const cache = new Map<string, string>(),
    blocked = new Map<Source, string>();
  return async (source, url, headers) => {
    if (blocked.has(source)) throw Error(blocked.get(source));
    if (cache.has(url)) return cache.get(url)!;
    const remaining = delay[source] - (Date.now() - (last.get(source) || 0));
    if (remaining > 0) await pause(remaining);
    if (cancelled()) throw Error('cancel');
    if (source !== 'CNKI') last.set(source, Date.now());
    try {
      if (source === 'CNKI')
        return await requestCNKI(
          url,
          async () => {
            if (cancelled()) throw Error('cancel');
            const rest = delay.CNKI - (Date.now() - (last.get('CNKI') || 0));
            if (rest > 0) await pause(rest);
            if (cancelled()) throw Error('cancel');
            last.set('CNKI', Date.now());
            return renderCNKI(url, cancelled);
          },
          verify
        );
      const response = await Zotero.HTTP.request('GET', url, {
        headers: headers || {},
        timeout: 16000,
        responseType: 'text',
        anon: true,
        errorDelayIntervals: [1500, 3500],
        errorDelayMax: 5500,
        noRetryOnThrottle: true,
      });
      const text = response.responseText;
      if (cache.size >= 30) cache.delete(cache.keys().next().value!);
      if (text.length < 1_500_000) cache.set(url, text);
      return text;
    } catch (err: any) {
      if (err instanceof ConfirmedCount) throw err;
      if (source === 'CNKI' && (verify || stop) && (err.status === 429 || err.message === 'pause')) {
        stop?.();
        throw Error(err.status === 429 ? 'throttle' : 'pause');
      }
      if (err.message === 'cancel') throw err;
      if (source === 'CNKI' && err.message === 'ambiguous') throw err;
      if (err.status === 404) return '';
      const reason =
        err.status === 429
          ? 'throttle'
          : [401, 403].includes(err.status) || err.message === 'access'
            ? 'access'
            : 'network';
      if (reason !== 'network') blocked.set(source, reason);
      throw Error(reason);
    }
  };
}
