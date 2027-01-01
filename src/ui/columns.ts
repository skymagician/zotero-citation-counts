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

// Zotero suppresses its sort indicator for iconPath columns. Let Zotero own
// the sort state and arrow, and put the icon inside a regular header instead.
function header(rootURI: string) {
  const icons = (rootURI + 'icons/')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;');
  return (
    `<img xmlns="http://www.w3.org/1999/xhtml" class="ccp-cited-by" src="${icons}cited-by.svg" ` +
    'width="16" height="16" draggable="false" alt="Cited by" title="Cited by" />'
  );
}

const styleID = 'ccp-cited-by-style';

// On a fresh profile Zotero 11 only saves sortDirection if a settings
// entry already exists. Initialize just our key on the first header click.
function prepSort(event: MouseEvent) {
  if (event.button !== 0) return;
  const head = (event.target as Element)?.closest?.('.virtualized-table-header > .cell');
  if (!head?.querySelector('.ccp-cited-by')) return;
  const view = (head.ownerDocument.defaultView as any)?.ZoteroPane?.itemsView;
  const dataKey = Array.from(head.classList).find((key) => key.endsWith('-ccptotal'));
  if (!dataKey) return;
  try {
    const prefs = view?.tree?.props?.getColumnPrefs?.();
    if (prefs && Object.isExtensible(prefs)) prefs[dataKey] ??= { dataKey };
  } catch {
    // Newer Zotero builds may hide this API. Let the native click proceed.
  }
}

export function attachHeader(doc: Document, rootURI: string) {
  if (!rootURI || doc.getElementById(styleID)) return;
  const link = doc.createElementNS('http://www.w3.org/1999/xhtml', 'link');
  link.id = styleID;
  link.setAttribute('rel', 'stylesheet');
  link.setAttribute('href', rootURI + 'icons/cited-by.css');
  doc.documentElement.appendChild(link);
  doc.addEventListener('mousedown', prepSort, true);
}

export function detachHeader(doc: Document) {
  doc.getElementById(styleID)?.remove();
  doc.removeEventListener('mousedown', prepSort, true);
}

// Blank strings sort above all counts when Zotero reverses the comparison.
// Use a key below zero for that direction, without displaying or saving it.
const belowZero = '-';
function missingKey(dataKey?: string) {
  if (!dataKey) return '';
  const view = Zotero.getActiveZoteroPane?.()?.itemsView;
  return view?.getSortField?.() === dataKey && view.getSortDirection?.([dataKey]) === -1
    ? belowZero
    : '';
}

export function citationColumns(pluginID: string, locale: string, rootURI: string) {
  const zh = locale.startsWith('zh');
  return [undefined, ...sources].map((source) => ({
    pluginID,
    // Keep the existing data keys so users retain column order, visibility and sorting.
    dataKey: 'ccp' + (source || 'total').replace(/\W/g, ''),
    label: source === 'CNKI' ? (zh ? '知网被引' : 'CNKI cites') : source || 'Cited by',
    ...(!source && { htmlLabel: header(rootURI) }),
    sortReverse: true,
    // Zotero appends px internally. staticWidth reserves the chosen width but,
    // unlike fixedWidth, still lets the native divider resize it.
    width: source ? widths[source] : '36',
    flex: 0,
    staticWidth: true,
    fixedWidth: false,
    // The native drag clamp adds 16px to all ordinary headers.
    minWidth: source ? 32 : 18 - 16,
    hidden: !!source,
    columnPickerSubMenu: !!source,
    zoteroPersist: ['width', 'hidden', 'sortDirection'],
    dataProvider(item: Item, dataKey?: string) {
      const value = readCount(item.getField('extra') || '', source);
      if (value === undefined) return source ? '' : missingKey(dataKey);
      return String(value).padStart(16, '0');
    },
    renderCell(_: number, data: string, column: { className: string }, _first: boolean, doc: Document) {
      const cell = doc.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      cell.className = 'cell ' + column.className;
      cell.style.fontVariantNumeric = 'tabular-nums';
      if (!source) {
        cell.style.textAlign = 'center';
        cell.style.paddingInline = '1px';
      }
      cell.textContent = data && data !== belowZero ? String(Number(data)) : '';
      return cell;
    },
  }));
}
