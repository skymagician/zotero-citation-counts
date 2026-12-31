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

export function citationColumns(pluginID: string, locale: string, rootURI: string) {
  const zh = locale.startsWith('zh');
  return [undefined, ...sources].map((source) => ({
    pluginID,
    // Keep the existing data keys so users retain column order, visibility and sorting.
    dataKey: 'ccp' + (source || 'total').replace(/\W/g, ''),
    // Native icon columns use the label in the picker and as the hover title.
    // Keeping iconPath off the provider columns preserves their text headers.
    label: source === 'CNKI' ? (zh ? '知网被引' : 'CNKI cites') : source || 'Cited by',
    ...(!source && { iconPath: rootURI + 'icons/cited-by.svg' }),
    sortReverse: true,
    // Zotero appends px internally. staticWidth reserves the chosen width but,
    // unlike fixedWidth, still lets the native divider resize it.
    width: source ? widths[source] : '36',
    flex: 0,
    staticWidth: true,
    fixedWidth: false,
    minWidth: source ? 32 : 18,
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
      if (!source) {
        cell.style.textAlign = 'center';
        cell.style.paddingInline = '1px';
      }
      cell.textContent = data ? String(Number(data)) : '';
      return cell;
    },
  }));
}
