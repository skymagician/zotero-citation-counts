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
    if (!(await browser.load(url, { requireSuccessfulStatus: true }))) throw Error('network');
    let html = '';
    // Let a permitted search page finish rendering. A verification screen ends
    // the source's batch immediately. No login, cookie extraction or reloading.
    for (let i = 0; i < 4 && !cancelled(); i++) {
      if (i) await pause(950);
      const data = await browser.getPageData(['documentHTML'], { timeout: 9000 });
      if (
        !/^https:\/\/(?:[\w-]+\.)*cnki\.(?:net|com\.cn|net\.cn)(?=\/|$)/i.test(browser.currentURI.spec)
      )
        throw Error('access');
      html = data.documentHTML;
      const doc = parse(html);
      if (
        /登录|安全验证|验证码|访问受限|login|captcha/i.test(doc.title) ||
        doc.querySelector('#captcha-element, #slideVerify, .verify-wrapper')
      )
        throw Error('access');
      const counters = doc.querySelectorAll(
        '#RefAuthorArea .num, #citations + span, #citedby-count, [data-cited-count], td.quote, td.cited'
      );
      if (
        [...counters].some((el) =>
          /\d/.test(el.getAttribute('data-cited-count') || el.textContent || '')
        )
      )
        break;
    }
    return html;
  } finally {
    browser.destroy();
  }
}
export function network(cancelled: () => boolean): Get {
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
    last.set(source, Date.now());
    try {
      if (source === 'CNKI') return await renderCNKI(url, cancelled);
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
