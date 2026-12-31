// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { cnkiOrigin, gate, hasCounters } from './cnki.ts';
import { numberValue } from '../core/model.ts';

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

export function renderedPage(html: string, bodyText: string, url: string) {
  if (!resultURL(url)) throw Error('access');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  if (
    /拖动.{0,24}(?:拼图|滑块)|完成安全验证|请完成.{0,8}验证|请输入验证码|访问过于频繁|检测到.{0,8}异常访问/.test(
      bodyText
    )
  )
    throw Error('access');
  const values = directCounts(bodyText);
  if (values.size > 1) throw Error('ambiguous');
  // Some article templates use a plain heading and the site suffix in the tab.
  const heading = doc.querySelector('h1');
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

export async function viewerPage(viewer: any) {
  const browser = viewer.document.querySelector('browser');
  if (!browser || !resultURL(browser.currentURI.spec)) throw Error('access');
  const current = browser.browsingContext.currentWindowGlobal;
  const uri = current?.documentURI?.spec || current?.documentURI;
  if (!resultURL(uri)) throw Error('access');
  const actor = current.getActor('PageData');
  const [html, body] = await Promise.all([actor.sendQuery('documentHTML'), actor.sendQuery('bodyText')]);
  if (
    viewer.closed ||
    current !== browser.browsingContext.currentWindowGlobal ||
    !resultURL(browser.currentURI.spec)
  )
    throw Error('access');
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
