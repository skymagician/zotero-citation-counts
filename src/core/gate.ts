// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import type { Access } from '../ui/verify.ts';

// Never schedule another request while the user is signing in. After one
// verified retry, suspend on a repeated challenge rather than hammering CNKI.
export async function requestCNKI(url: string, fetchPage: () => Promise<string>, verify?: Access) {
  try {
    return await fetchPage();
  } catch (e: any) {
    if (!verify || !(e.message === 'access' || [401, 403].includes(e.status))) throw e;
    const action = await verify(url);
    if (typeof action === 'object') return action.html;
    if (action === 'stop') throw Error('cancel');
    if (action === 'skip') throw Error('access');
    try {
      return await fetchPage();
    } catch (retry: any) {
      if (retry.message === 'access' || [401, 403].includes(retry.status)) throw Error('pause');
      throw retry;
    }
  }
}
