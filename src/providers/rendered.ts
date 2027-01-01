// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { cnkiOrigin, gate, hasCounters } from './cnki.ts';
import { numberValue, normalize, cleanDOI } from '../core/model.ts';

// CNKI leaves verification templates in the DOM after a successful check.
// Only trust a rendered direct-citation label. Co-citations, second-degree
// citations, downloads and reference totals are different statistics.
export function directCounts(text: string) {
  const normalized = text.normalize('NFKC');
  const results = new Set<number>();
  for (const match of normalized.matchAll(/(?:^|[\s)])引证文献\s*\(\s*([0-9,]+)\s*\)/gu)) {
    const n = numberValue(match[1]);
    if (n !== undefined) results.add(n);
  }
  return results;
}

export function resultURL(url: string) {
  return (
    cnkiOrigin(url) &&
    !/\b(?:login|passport|captcha|verify|checkcode)\b/i.test(
      new URL(url).hostname + new URL(url).pathname
    )
  );
}

// An article can finish loading while the accessibility tree still lists
// a dormant slider in the footer. Require a complete, labelled citation network,
// a matching article heading and an actual total; a prompt alone never qualifies.
function articleResult(doc: Document, text: string, url: string) {
  if (!/\/(kcms2?\/article\/abstract|kcms2?\/detail\/)/i.test(new URL(url).pathname)) return;
  // CNKI inserts a hidden sign-in heading before the paper, plus a video
  // badge inside the paper heading. Use only a title matching the browser tab.
  const heading =
    doc.querySelector('.wx-tit h1') ??
    doc.querySelector('h1.title, h1#title') ??
    doc.querySelector('h1');
  const title = doc.title.replace(/\s*[-–—]\s*中国知网\s*$/u, '').trim();
  if (!normalize(title) || !heading) return;
  const plain = Array.from(heading.childNodes)
    .filter((n) => n.nodeType === 3)
    .map((n) => n.textContent)
    .join('');
  if (![plain, heading.textContent || ''].some((x) => normalize(x) === normalize(title))) return;
  const values = directCounts(text);
  let labelled = false;
  for (const label of doc.querySelectorAll('a')) {
    if (label.textContent?.trim() !== '引证文献') continue;
    const raw = (label.nextElementSibling?.textContent || '').normalize('NFKC').trim();
    const total = numberValue(
      raw.match(/^\(\s*([0-9,]+)\s*\)$/)?.[1] ?? (label.id === 'citations' ? raw : '')
    );
    if (total === undefined) continue;
    if (label.id === 'citations') labelled = true;
    values.add(total);
  }
  const network =
    /引文网络/.test(text) &&
    /参考文献\s*\(\s*[0-9,]+\s*\)/.test(text) &&
    /二级引证文献\s*\(\s*[0-9,]+\s*\)/.test(text);
  if (!labelled && !network) return;
  if (values.size > 1) throw Error('ambiguous');
  if (!values.size) return;
  const count = [...values][0];
  for (const metric of doc.querySelectorAll('[data-cited-count], #citedby-count')) {
    const n = numberValue(metric.getAttribute('data-cited-count') || metric.textContent);
    if (n !== undefined && n !== count) throw Error('ambiguous');
  }
  // Keep only matching fields, never cache the contents of a viewer.
  const result = new DOMParser().parseFromString(
    '<html><head></head><body><h1 class="title"></h1></body></html>',
    'text/html'
  );
  const h = result.querySelector('h1')!;
  h.textContent = title;
  h.setAttribute('data-cited-count', String(count));
  const metaDOI = cleanDOI(doc.querySelector('meta[name="citation_doi"]')?.getAttribute('content'));
  const visibleDOI = cleanDOI(
    text.split('引文网络', 1)[0].match(/(?:^|\s)DOI\s*:\s*(10\.\d{4,9}\/[-a-z0-9._/]+)/im)?.[1]
  );
  if (visibleDOI && metaDOI && visibleDOI !== metaDOI) throw Error('ambiguous');
  for (const [name, value] of [
    ['citation_doi', metaDOI || visibleDOI],
    [
      'citation_publication_date',
      doc.querySelector('meta[name="citation_publication_date"]')?.getAttribute('content') || '',
    ],
  ]) {
    if (!value) continue;
    const meta = result.createElement('meta');
    meta.setAttribute('name', name);
    meta.setAttribute('content', value);
    result.head.appendChild(meta);
  }
  const author = doc.querySelector('#authorpart a, .author a')?.textContent;
  if (author) {
    const parent = result.createElement('div');
    parent.id = 'authorpart';
    const a = result.createElement('a');
    a.textContent = author;
    parent.appendChild(a);
    result.body.appendChild(parent);
  }
  return { html: result.documentElement.outerHTML, ready: true };
}

export function renderedPage(html: string, bodyText: string, url: string) {
  if (!resultURL(url)) throw Error('access');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const text = bodyText.normalize('NFKC');
  if (
    /访问受限|安全检查|captcha|访问异常|异常访问|安全检测|人机识别|访问过于频繁/i.test(doc.title) ||
    /请完成.{0,8}验证|请输入验证码|访问过于频繁|检测到.{0,8}异常访问/.test(text)
  )
    throw Error('access');
  const result = articleResult(doc, text, url);
  if (result) return result;
  if (/拖动.{0,24}(?:拼图|滑块)|完成安全验证/.test(text)) throw Error('access');
  const values = directCounts(text);
  if (values.size > 1) throw Error('ambiguous');
  // Some article templates use a plain heading and the site suffix in the tab.
  const heading = doc.querySelector('.wx-tit h1') ?? doc.querySelector('h1');
  if (
    values.size === 1 &&
    heading?.textContent?.trim() &&
    doc.title.replace(/\s*[-–—]\s*中国知网\s*$/u, '').trim() === heading.textContent.trim()
  )
    heading.classList.add('title');
  if (
    values.size === 1 &&
    doc.querySelector('.wx-tit h1,h1.title,h1#title,meta[name="citation_title"]')
  ) {
    // Use a detached copy. Never modify the live page or dismiss a challenge.
    // Ignore only idle widgets when the direct count is visible to the user.
    for (const el of doc.querySelectorAll(
      '#captcha-element,#slideVerify,.verify-wrapper,iframe[src*="captcha"]'
    ))
      el.remove();
    const metric = doc.createElement('span');
    metric.setAttribute('data-cited-count', String([...values][0]));
    doc.body.appendChild(metric);
    html = doc.documentElement.outerHTML;
  }
  if (gate(doc, url)) throw Error('access');
  return { html, ready: hasCounters(doc) };
}

// Centralize the optional Zotero viewer API. Never query a document outside
// the expected page, including redirects that happen between two reads.
export function viewerReader(viewer: any, allowed?: (url: string) => boolean) {
  const browser = viewer?.document?.querySelector('browser');
  const current = browser?.browsingContext?.currentWindowGlobal;
  const spec = browser?.currentURI?.spec;
  const uri =
    current?.documentURI?.spec ||
    (typeof current?.documentURI === 'string' ? current.documentURI : spec);
  const check = () => {
    if (
      !current ||
      viewer.closed ||
      !spec ||
      browser.currentURI?.spec !== spec ||
      browser.browsingContext?.currentWindowGlobal !== current ||
      !resultURL(spec) ||
      !resultURL(uri) ||
      (allowed && (!allowed(spec) || !allowed(uri)))
    )
      throw Error('access');
  };
  check();
  const actor = current.getActor?.('PageData');
  if (typeof actor?.sendQuery !== 'function') throw Error('cnkiLayout');
  return {
    uri,
    async read(name: string, args?: { selector: string }) {
      check();
      const result = await actor.sendQuery(name, args);
      check();
      return result;
    },
  };
}

export async function viewerPage(viewer: any) {
  const { uri, read } = viewerReader(viewer);
  const [html, body] = await Promise.all([read('documentHTML'), read('bodyText')]);
  return renderedPage(html, body, uri);
}

// A resumed task may still have its verified viewer open. Only use an exact
// original URL in the default session. Other tabs and login pages are ignored.
export async function resumedPage(url: string) {
  if (!resultURL(url)) return;
  try {
    for (const viewer of Services.wm.getEnumerator('zotero:basicViewer')) {
      if (viewer.closed || viewer.viewerOriginalURI !== url || viewer.viewerUserContextId !== undefined)
        continue;
      const page = await Promise.race([
        viewerPage(viewer),
        Zotero.Promise.delay(3500).then(() => undefined),
      ]);
      if (page?.ready) return page.html;
    }
  } catch {
    /* A closed or inaccessible viewer falls back to normal lookup. */
  }
}
