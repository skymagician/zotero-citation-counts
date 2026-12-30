import { sources } from '../core/model.ts';
import type { Item, Source } from '../core/model.ts';
import { readCount } from '../storage/extra.ts';

const widths: Record<Source, string> = {
  CNKI: '96',
  OpenAlex: '92',
  Crossref: '86',
  'Semantic Scholar': '145',
  'INSPIRE-HEP': '120',
};

export function citationColumns(pluginID: string, locale: string) {
  const zh = locale.startsWith('zh');
  return [undefined, ...sources].map((source) => ({
    pluginID,
    // Keep the existing data keys so users retain column order, visibility and sorting.
    dataKey: 'ccp' + (source || 'total').replace(/\W/g, ''),
    // Zotero uses the displayed label as a React key. Sharing "Citations" with
    // the original extension can leave a stale header after a hot disable.
    label:
      source === 'CNKI' ? (zh ? '知网被引' : 'CNKI cites') : source || (zh ? '被引次数' : 'Cited by'),
    sortReverse: true,
    // Zotero appends px internally. staticWidth reserves the chosen width but,
    // unlike fixedWidth, still lets the native divider resize it.
    width: source ? widths[source] : '88',
    flex: 0,
    staticWidth: true,
    fixedWidth: false,
    minWidth: 32,
    hidden: !!source,
    columnPickerSubMenu: !!source,
    zoteroPersist: ['width', 'hidden', 'sortDirection'],
    dataProvider(item: Item) {
      const value = readCount(item.getField('extra') || '', source);
      return value === undefined ? '' : String(value).padStart(16, '0');
    },
    renderCell(_: number, data: string, column: { className: string }, _first: boolean, doc: Document) {
      const cell = doc.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      cell.className = 'cell ' + column.className;
      cell.style.fontVariantNumeric = 'tabular-nums';
      // Use the same logical start edge and padding as native text headers.
      cell.textContent = data ? String(Number(data)) : '';
      return cell;
    },
  }));
}
