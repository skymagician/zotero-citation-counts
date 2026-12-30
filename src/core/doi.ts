// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import { cleanDOI } from './model.ts';

export type DOIStatus = 'registered' | 'missing' | 'format' | 'absent' | 'unknown';
export interface DOIResult {
  status: DOIStatus;
  agency?: string;
}

// DOI.org supports comma-delimited RA lookup. A literal comma within a
// suffix is ambiguous in this interface, so resolve such names separately.
export async function checkDOIs(
  input: string[],
  request: (url: string) => Promise<string>,
  cancelled: () => boolean,
  show: (done: number, registered: number) => void
) {
  const result: DOIResult[] = [];
  const positions = new Map<string, number[]>();
  let done = 0,
    registered = 0;
  for (const [index, raw] of input.entries()) {
    const id = cleanDOI(raw);
    if (!id) {
      result[index] = { status: raw.trim() ? 'format' : 'absent' };
      done++;
    } else {
      if (!positions.has(id)) positions.set(id, []);
      positions.get(id)!.push(index);
      result[index] = { status: 'unknown' };
    }
  }
  const encode = (id: string) => id.split('/').map(encodeURIComponent).join('/');
  const unsafePath = /\/(?:\.|\.\.)(?:\/|$)/;
  const groups: string[][] = [];
  let block: string[] = [],
    size = 0;
  for (const id of positions.keys()) {
    const length = encode(id).length + 1;
    if (unsafePath.test(id) || length > 1700) {
      done += positions.get(id)!.length;
      continue;
    }
    if (id.includes(',')) {
      groups.push([id]);
      continue;
    }
    if (block.length >= 30 || size + length > 1700) {
      if (block.length) groups.push(block);
      block = [];
      size = 0;
    }
    block.push(id);
    size += length;
  }
  if (block.length) groups.push(block);
  show(done, registered);
  for (const group of groups) {
    if (cancelled()) break;
    const found = new Map<string, DOIResult>();
    try {
      if (group.length === 1 && group[0].includes(',')) {
        const row = JSON.parse(await request('https://doi.org/api/handles/' + encode(group[0])));
        if (cleanDOI(row.handle) === group[0]) {
          if (row.responseCode === 1) found.set(group[0], { status: 'registered' });
          if (row.responseCode === 100) found.set(group[0], { status: 'missing' });
        }
      } else {
        const reply = JSON.parse(await request('https://doi.org/doiRA/' + group.map(encode).join(',')));
        if (Array.isArray(reply))
          for (const row of reply) {
            const id = cleanDOI(row?.DOI);
            if (!group.includes(id)) continue;
            if (typeof row.RA === 'string' && row.RA.trim())
              found.set(id, { status: 'registered', agency: row.RA });
            else if (row.status === 'DOI does not exist') found.set(id, { status: 'missing' });
            else if (row.status === 'Invalid DOI') found.set(id, { status: 'format' });
          }
      }
    } catch (e: any) {
      if (e.message === 'throttle' || e.message === 'access') break;
      // A network error is not evidence that a DOI is unregistered.
    }
    if (cancelled()) break;
    for (const id of group)
      for (const index of positions.get(id)!) {
        result[index] = found.get(id) || { status: 'unknown' };
        if (result[index].status === 'registered') registered++;
        done++;
      }
    show(done, registered);
  }
  if (!cancelled() && done < input.length) show(input.length, registered);
  return result;
}
