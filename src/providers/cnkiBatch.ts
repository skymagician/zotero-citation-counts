// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { normalize, numberValue } from '../core/model.ts';
import type { Candidate, Work } from '../core/model.ts';

const origin = 'https://kns.cnki.net';
const grid = origin + '/kns8s/brief/grid';
const home = origin + '/kns8s/defaultresult/index';
const databases =
  'YSTT4HG0,LSTPFY1C,JUP3MUPD,MPMFIG1A,WQ0UVIAA,BLZOG7CK,PWFIRAGL,EMRPGLPA,NLBO1Z6R,NN3FJMUV';
export const landing = (w: Work) =>
  home + '?crossids=' + encodeURIComponent(databases) + '&korder=TI&kw=' + encodeURIComponent(w.title);
const literal = (v: string) =>
  v
    .replace(/[\s\u0000-\u001f]+/g, ' ')
    .replace(/['\\]/g, ' ')
    .trim();
export function gridForm(works: Work[]) {
  const clauses = works.map((w) => {
    const author = literal(w.author);
    const title = literal(w.title);
    if (!title || title.length > 480 || author.length > 160) throw Error('needLink');
    return "(TI %= '" + title + "'" + (author ? " AND AU='" + author + "'" : '') + ')';
  });
  const expression = clauses.join(' OR ');
  const group = (Key: string, Items: unknown[]) => ({ Key, Logic: 0, Title: '', Items, ChildItems: [] });
  const condition = {
    Key: 'Expert',
    Title: '',
    Field: 'EXPERT',
    Value: expression,
    Value2: '',
    Logic: 0,
    Operator: 0,
  };
  const query = {
    Resource: 'CROSSDB',
    Classid: 'WD0FTY92',
    Products: '',
    Platform: '',
    SearchType: 4,
    SearchFrom: 1,
    ExScope: '1',
    Rlang: 'CHINESE',
    KuaKuCode: databases,
    QNode: { QGroup: [group('Subject', [condition]), group('ControlGroup', [])] },
  };
  return new URLSearchParams({
    QueryJson: JSON.stringify(query),
    boolSearch: 'true',
    pageNum: '1',
    pageSize: '20',
    dstyle: 'listmode',
    CurPage: '1',
    sortField: '',
    sortType: '',
    productStr: databases + ',',
    aside: '(' + expression.replaceAll("'", '&#39;') + ')',
  }).toString();
}

export type Row = Candidate & { filename: string; early: boolean };
export function gridRows(doc: Document): Row[] {
  const rows: Row[] = [];
  for (const tr of doc.querySelectorAll('table tbody tr')) {
    const val = (sel: string) => tr.querySelector(sel)?.textContent?.trim() || '';
    const title = val('td.name a,td.title a') || val('td.name,td.title');
    const author = (val('td.author a') || val('td.author')).split(/[;,，；、]/)[0].trim();
    const count = numberValue(val('td.quote,td.cited,td.cited-count'));
    if (!title || count === undefined) continue;
    rows.push({
      title,
      author,
      count,
      source: 'CNKI',
      venue: val('td.source a') || val('td.source'),
      year: val('td.date,td.year').match(/(?:19|20)\d{2}/)?.[0],
      filename: tr.querySelector('[data-filename]')?.getAttribute('data-filename') || '',
      early: /首发|录用定稿|优先出版/.test(val('td.name,td.title')),
    });
  }
  return rows;
}

export function gridMatch(w: Work, rows: Row[]) {
  let filename = '';
  try {
    filename = new URL(w.cnki).searchParams.get('filename') || '';
  } catch {}
  const list = rows
    .filter((r) => normalize(w.title) && normalize(w.title) === normalize(r.title))
    .filter((r) => {
      if (w.author && r.author && normalize(w.author) !== normalize(r.author)) return false;
      const sameJournal = !!normalize(w.venue) && normalize(w.venue) === normalize(r.venue);
      if (w.type === 'journalArticle' && w.venue && r.venue && !sameJournal) return false;
      if (filename && r.filename && filename.toLowerCase() === r.filename.toLowerCase()) return true;
      if (!normalize(w.author) || normalize(w.author) !== normalize(r.author)) return false;
      if (w.year && r.year && w.year !== r.year) {
        // CNKI dates online-first papers before their print issue.
        return (
          sameJournal &&
          Math.abs(Number(w.year) - Number(r.year)) === 1 &&
          (r.early || /CAPJ/i.test(w.cnki))
        );
      }
      return sameJournal || !!(w.year && r.year && w.year === r.year);
    });
  return list.length === 1 ? list[0] : undefined;
}

export type GridReply = { status: number; html: string; retryAfter?: string; url?: string };
export async function postGrid(works: Work[]): Promise<GridReply> {
  // Same Zotero session as the verification window. No credentials are copied.
  const r = await Zotero.HTTP.request('POST', grid, {
    body: gridForm(works),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Origin: origin,
      Referer: home,
    },
    timeout: 16000,
    successCodes: false,
    responseType: 'text',
    noRetryOnThrottle: true,
    errorDelayMax: 0,
  });
  return {
    status: r.status,
    html: r.responseText,
    url: r.responseURL,
    retryAfter: r.getResponseHeader?.('Retry-After') || '',
  };
}
export function readReply(reply: GridReply, parse: (html: string) => Document) {
  const { status, html } = reply;
  if (status === 429) throw Error('throttle');
  if (status === 403 || status === 401) throw Error('access');
  if (status >= 500 || !status) throw Error('network');
  if (status !== 200) throw Error('response');
  if (reply.url) {
    const uri = new URL(reply.url);
    if (uri.origin !== origin || /^\/(?:verify|login|passport|captcha)\b/i.test(uri.pathname))
      throw Error('access');
  }
  if (/^\s*\{/.test(html)) {
    let body;
    try {
      body = JSON.parse(html);
    } catch {
      throw Error('response');
    }
    if (
      [401, 403].includes(Number(body?.code)) ||
      /\bverify\b|请登录|安全验证/.test(body?.message || '')
    )
      throw Error('access');
    if (Number(body?.code) === 429) throw Error('throttle');
    throw Error('response');
  }
  const doc = parse(html);
  // A dormant captcha or login template after the result table is not a challenge.
  if (doc.querySelector('td.name,td.title')) return gridRows(doc);
  if (/安全验证|验证码|访问异常|请登录|登录|captcha/i.test(doc.title)) throw Error('access');
  if (doc.querySelector('table.result-table-list,.no-result,.no-result-box,.no-data')) return [];
  if (
    doc.querySelector(
      '#captcha-element:not([hidden]), #slideVerify:not([hidden]), #loginForm input[type=password]'
    ) ||
    /请完成.{0,6}验证|拖动.{0,12}拼图/.test(doc.body?.textContent || '')
  )
    throw Error('access');
  if (/没有找到|未找到|暂无数据|没有检索|没有符合|未检索到|暂无相关/.test(doc.body?.textContent || ''))
    return [];
  throw Error('response');
}

type Options = {
  parse: (html: string) => Document;
  cancelled: () => boolean;
  verify?: (url: string) => Promise<'retry' | 'skip' | 'cancel' | 'timeout'>;
  status: (stage: 'lookup' | 'verify' | 'backoff', seconds?: number) => void;
  upcoming: () => Work[];
  post?: (works: Work[]) => Promise<GridReply>;
  delay?: (ms: number) => Promise<void>;
};
const key = (w: Work) => JSON.stringify([w.title, w.author]);
export function gridBatch(opts: Options) {
  let prompted = false,
    blocked = '',
    next = 0,
    failures = 0,
    groupSize = 4;
  const prefetched = new Map<string, Row[]>();
  const wait = async (ms: number) => {
    if (ms <= 0) return;
    if (opts.delay) await opts.delay(ms);
    else {
      const until = Date.now() + ms;
      while (!opts.cancelled() && Date.now() < until)
        await Zotero.Promise.delay(Math.min(350, until - Date.now()));
    }
  };
  const query = async (works: Work[]) => {
    let retried = false;
    for (;;) {
      if (blocked) throw Error(blocked);
      await wait(next - Date.now());
      if (opts.cancelled()) throw Error('cancel');
      opts.status('lookup');
      next = Date.now() + 2500;
      let reply: GridReply | undefined;
      try {
        reply = await (opts.post || postGrid)(works);
        if (opts.cancelled()) throw Error('cancel');
        const rows = readReply(reply, opts.parse);
        failures = 0;
        return rows;
      } catch (e: any) {
        if (opts.cancelled() || e.message === 'cancel') throw Error('cancel');
        if (e.message === 'access') {
          if (!prompted && opts.verify) {
            prompted = true;
            opts.status('verify');
            let decision;
            try {
              decision = await opts.verify(landing(works[0]));
            } catch {
              decision = 'timeout';
            }
            if (decision === 'cancel' || opts.cancelled()) throw Error('cancel');
            if (decision === 'retry') continue;
            if (decision === 'skip') {
              blocked = 'skipCNKI';
              throw Error(blocked);
            }
          }
          blocked = 'cnkiAccess';
          throw Error(blocked);
        }
        if (e.message === 'throttle') {
          const header = reply?.retryAfter?.trim();
          const ms = header
            ? /^\d+$/.test(header)
              ? Number(header) * 1000
              : Date.parse(header) - Date.now()
            : 30000;
          if (!retried && Number.isFinite(ms) && ms <= 90000) {
            retried = true;
            const backoff = Math.max(ms, 15000);
            opts.status('backoff', Math.ceil(backoff / 1000));
            await wait(backoff);
            continue;
          }
          blocked = 'cnkiThrottle';
          throw Error(blocked);
        }
        if (e.message === 'needLink') throw e;
        if (e.message === 'response' && works.length > 1) return [];
        if (!retried && e.message !== 'response') {
          retried = true;
          opts.status('backoff', 5);
          await wait(5000);
          continue;
        }
        if (++failures >= 3) {
          // Give intermittent failures time to recover without losing the tail.
          failures = 0;
          next = Date.now() + 15000;
        }
        throw Error('cnkiNetwork');
      }
    }
  };
  return async (work: Work) => {
    if (work.type === 'book' || work.type === 'bookSection') throw Error('bookAccess');
    if (!normalize(work.title) || work.title.length > 480 || work.author.length > 160)
      throw Error('needLink');
    const id = key(work);
    let list = prefetched.get(id);
    prefetched.delete(id);
    if (!list) {
      const works = [work];
      if (groupSize > 1 && !blocked) {
        for (const w of opts.upcoming()) {
          if (works.length >= groupSize) break;
          if (
            !w.title ||
            w.title.length > 240 ||
            w.author.length > 100 ||
            works.some((v) => key(v) === key(w))
          )
            continue;
          works.push(w);
        }
      }
      list = await query(works);
      if (works.length > 1) {
        let hits = 0;
        for (const w of works) {
          if (list.some((r) => normalize(r.title) === normalize(w.title))) {
            hits++;
            if (w !== work) prefetched.set(key(w), list);
          }
        }
        // Some index configurations do not support disjunctions. Fall
        // back to individual searches instead of treating a miss as zero.
        if (hits <= 1) groupSize = 1;
        if (!list.some((r) => normalize(r.title) === normalize(work.title))) list = await query([work]);
      }
    }
    const match = gridMatch(work, list);
    return match ? [{ source: 'CNKI' as const, count: match.count }] : [];
  };
}
