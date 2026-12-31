// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import type { Item } from './model.ts';

export type Batch = { mode: 'CNKI' | 'smart'; keys: [number, string][]; cursor: number };
const pref = 'extensions.citationplus.unfinished';
export function decode(raw: unknown): Batch | undefined {
  if (typeof raw !== 'string' || !raw) return;
  try {
    const b = JSON.parse(raw);
    if (
      !['CNKI', 'smart'].includes(b.mode) ||
      !Array.isArray(b.keys) ||
      !Number.isInteger(b.cursor) ||
      b.cursor < 0 ||
      b.cursor >= b.keys.length
    )
      return;
    if (
      !b.keys.every(
        (k: unknown) =>
          Array.isArray(k) &&
          k.length === 2 &&
          Number.isSafeInteger(k[0]) &&
          k[0] > 0 &&
          typeof k[1] === 'string' &&
          /^[A-Z0-9]{8}$/.test(k[1])
      )
    )
      return;
    return b;
  } catch {
    return;
  }
}
export const pending = () => decode(Zotero.Prefs.get(pref, true));
export function checkpoint(mode: Batch['mode'], items: Item[]) {
  const keys = items.map((i) => [i.libraryID, i.key]);
  return (cursor: number, deferred: number[] = []) => {
    const remainingKeys = deferred.length
      ? [...deferred.map((i) => keys[i]), ...keys.slice(cursor)]
      : keys;
    const position = deferred.length ? 0 : cursor;
    Zotero.Prefs.set(
      pref,
      position >= remainingKeys.length
        ? ''
        : JSON.stringify({ mode, keys: remainingKeys, cursor: position }),
      true
    );
  };
}
export async function remaining(batch: Batch) {
  const items: Item[] = [];
  for (const [lib, key] of batch.keys.slice(batch.cursor)) {
    if (!Zotero.Libraries.exists(lib)) continue;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(lib, key);
    if (item && !item.deleted && item.isEditable() && item.isRegularItem()) items.push(item);
  }
  return items;
}
