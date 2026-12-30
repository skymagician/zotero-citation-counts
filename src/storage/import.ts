import { cleanDOI, isbnList, normalize, numberValue } from '../core/model.ts';
import type { Candidate } from '../core/model.ts';

// Spreadsheet copy supplies TSV. Quoted fields, escaped quotes and newlines are
// also supported for text copied from CSV exports. Treat every cell as data.
function table(raw: string) {
  const input = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const delim = input.split('\n', 1)[0].includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let s = '',
    quote = false,
    row: string[] = [];
  for (let i = 0; i <= input.length; i++) {
    const c = input[i] || '\n';
    if (quote) {
      if (c !== '"') s += c;
      else if (input[i + 1] === '"') {
        s += '"';
        i++;
      } else quote = false;
    } else if (c === '"' && !s) quote = true;
    else if (c === delim || c === '\n') {
      row.push(s.trim());
      s = '';
      if (c === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else s += c;
  }
  if (quote) throw Error('table');
  return rows;
}
export function cnkiTable(raw: string): Candidate[] {
  if (!raw || raw.length > 5_000_000) throw Error('table');
  const [heads, ...rows] = table(raw);
  const keys = heads?.map(normalize) || [];
  const find = (...names: string[]) => keys.findIndex((k) => names.map(normalize).includes(k));
  const title = find('题名', '标题', '篇名', '书名', '图书名称', '文献题名', 'Title');
  const count = find(
    '被引',
    '被引次数',
    '被引频次',
    '总被引频次',
    '被引量',
    '引证次数',
    '被引频次合计',
    'CNKICite',
    'Citations'
  );
  const isbn = find('ISBN', 'ISBN号', '国际标准书号'),
    doi = find('DOI');
  const by = find('作者', '第一作者', '著者', '责任者', 'Author'),
    when = find('发表时间', '年', '年度', '年份', '出版年', '出版时间', 'Year', '日期');
  const venue = find('来源', '来源期刊', '学位授予单位', '出版社', '出版单位', 'Source');
  if (count < 0 || (title < 0 && doi < 0 && isbn < 0)) throw Error('table');
  const results: Candidate[] = [];
  for (const row of rows) {
    const n = numberValue(row[count]);
    if (row.length !== heads.length || n === undefined) continue;
    const isbns = isbnList(row[isbn]);
    const book = keys[title] === '书名' || keys[title] === '图书名称' || isbns.length > 0;
    const t = row[title] || '',
      d = cleanDOI(row[doi]);
    if (!t && !d && !isbns.length) continue;
    results.push({
      source: 'CNKI',
      title: t,
      count: n,
      doi: d,
      isbns,
      type: book ? 'book' : undefined,
      author: row[by]?.split(/[;,，；、]/)[0],
      year: row[when]?.match(/\d{4}/)?.[0],
      venue: row[venue],
    });
  }
  if (!results.length) throw Error('table');
  return results;
}
