import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/main.ts';
import type { Item } from '../src/core/model.ts';

function fake(fields: Record<string, string>, key = 'TEST1234'): Item {
  return {
    id: 2,
    key,
    libraryID: 1,
    itemType: 'journalArticle',
    getField: (k: string) => fields[k] || '',
    getCreators: () => [{ lastName: '王明', creatorTypeID: 1 }],
    isRegularItem: () => true,
    isEditable: () => true,
    setField: (key: string, value: string) => {
      fields[key] = value;
    },
    saveTx: async () => {},
  };
}
const files = new Map<string, string>();
let approval = false,
  preview = '',
  clipboard = '';
Object.assign(globalThis, {
  Services: {
    prompt: {
      confirm: (_win: unknown, _name: string, body: string) => {
        preview = body;
        return approval;
      },
      alert: () => {},
      prompt: () => false,
    },
  },
  Zotero: {
    locale: 'zh-CN',
    Prefs: { get: () => false },
    Utilities: { Internal: { getClipboard: () => clipboard } },
  },
  IOUtils: {
    makeDirectory: async () => {},
    writeUTF8: async (p: string, s: string) => files.set(p, s),
    readUTF8: async (p: string) => files.get(p),
  },
  PathUtils: {
    profileDir: 'test',
    parent: (s: string) => s.split('/').slice(0, -1).join('/'),
    join: (...parts: string[]) => parts.join('/'),
  },
});
test('preview, cancel, migrate, refuse stale restore, then restore exactly', async () => {
  const extra = '23 citations (Crossref/DOI) [2025-01-01]\nOriginal Date: 1981\nmy notes';
  const item = fake({ title: '城市空间', extra });
  const readonly = fake({ extra }, 'READONLY');
  readonly.isEditable = () => false;
  await run(null, [item, readonly], 'migrate');
  assert.equal(files.size, 0);
  assert.match(preview, /Citation Count: 23/);
  assert.equal(item.getField('extra'), extra);
  approval = true;
  await run(null, [item, readonly], 'migrate');
  assert.equal(files.size, 1);
  assert.equal(readonly.getField('extra'), extra);
  const after = item.getField('extra');
  assert.ok(after.includes('Citation Source: Crossref'));
  item.setField('extra', after + '\nuser edit');
  await run(null, [item], 'restore');
  assert.ok(item.getField('extra').includes('user edit'));
  item.setField('extra', after);
  await run(null, [item], 'restore');
  assert.equal(item.getField('extra'), extra);
});
test('import only matching selected items, after preview; preserve zero counts', async () => {
  const item = fake({ title: '城市空间', date: '2022', extra: 'CNKICite: 55\nOriginal Date: 1981' });
  const other = fake({ title: '乡村空间', date: '2022', extra: 'CNKICite: 33' }, 'OTHER');
  clipboard = '题名\t作者\t发表时间\t被引次数\n城市空间\t王明\t2022\t0';
  approval = false;
  await run(null, [item, other], 'import');
  assert.match(preview, /Citation Count: 0/);
  assert.match(item.getField('extra'), /CNKICite: 55/);
  approval = true;
  await run(null, [item, other], 'import');
  assert.equal(other.getField('extra'), 'CNKICite: 33');
  assert.match(
    item.getField('extra'),
    /^Citation Count: 0\nCitation Source: CNKI\nCitation Updated: \d{4}-\d\d-\d\d\nOriginal Date: 1981$/
  );
});
test('cleanup includes an editable dataset, preserves prior migration backups and keeps zero', async () => {
  const extra = 'Crossref Citations: 0\nCrossref Citations Updated: 2026-09-10\nNotes: stay';
  const item = fake({ extra }, 'DATASET');
  Object.assign(item, { itemType: 'dataset' });
  const old = 'test/citation-counts-plus/1-DATASET.json';
  files.set(old, 'previous backup');
  approval = true;
  await run(null, [item], 'migrate');
  assert.equal(files.get(old), 'previous backup');
  assert.ok(files.has('test/citation-counts-plus/cleanup-1-DATASET.json'));
  assert.equal(
    item.getField('extra'),
    'Citation Count: 0\nCitation Source: Crossref\nCitation Updated: 2026-09-10\nNotes: stay'
  );
  await run(null, [item], 'restore');
  assert.equal(item.getField('extra'), extra);
});
test('cleanup previews and backs up a position-only change and can restore the exact old order', async () => {
  const result = 'Citation Count: 19\nCitation Source: OpenAlex\nCitation Updated: 2025-01-01';
  const before = 'Original Date: 1981\n' + result + '\nPersonal note';
  const after = result + '\nOriginal Date: 1981\nPersonal note';
  const item = fake({ extra: before }, 'REORDER1');
  const backup = 'test/citation-counts-plus/cleanup-1-REORDER1.json';
  approval = false;
  await run(null, [item], 'migrate');
  assert.match(preview, /Citation Count: 19/);
  assert.equal(item.getField('extra'), before);
  assert.equal(files.has(backup), false);
  approval = true;
  await run(null, [item], 'migrate');
  assert.equal(item.getField('extra'), after);
  await run(null, [item], 'migrate');
  assert.deepEqual(JSON.parse(files.get(backup)!), { before, after });
  await run(null, [item], 'restore');
  assert.equal(item.getField('extra'), before);
});
