// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const releases = 'https://github.com/skymagician/zotero-citation-counts/releases';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const manifest = json('manifest.json');
const { version } = manifest;
const { id, update_url, strict_min_version, strict_max_version } = manifest.applications.zotero;
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(id, 'citation-counts-plus@zotero-tools.local');
assert.equal(update_url, releases + '/latest/download/updates.json');
assert.ok(strict_min_version && strict_max_version);
const lock = json('package-lock.json');
for (const obj of [json('package.json'), lock, lock.packages['']]) assert.equal(obj.version, version);
assert.equal(git('status', '--porcelain'), '', 'Commit the release sources before packaging');

const name = 'citation-counts-plus-' + version;
const xpi = name + '.xpi';
const source = name + '-source.zip';
const dir = join('dist', 'stable-' + version);
const asset = (file) => join(dir, file);
const input = join('dist', xpi);
for (const file of [
  'LICENSE',
  'UPSTREAM.md',
  'README.md',
  'README.zh-CN.md',
  ...git('ls-files', 'docs/*.png').split('\n'),
]) {
  const packaged = execFileSync('unzip', ['-p', input, file]);
  assert.ok(packaged.equals(readFileSync(file)), 'Missing or stale release file: ' + file);
}
assert.deepEqual(
  JSON.parse(execFileSync('unzip', ['-p', input, 'manifest.json'], { encoding: 'utf8' })),
  manifest
);
mkdirSync(dir, { recursive: true });
copyFileSync(input, asset(xpi));
git('archive', '--format=zip', '--prefix=' + name + '/', '-o', asset(source), 'HEAD');

const update = {
  version,
  update_link: releases + '/download/v' + version + '/' + xpi,
  update_hash: 'sha256:' + sha256(asset(xpi)),
  applications: { zotero: { strict_min_version, strict_max_version } },
};
const feed = { addons: { [id]: { updates: [update] } } };
writeFileSync(asset('updates.json'), JSON.stringify(feed, null, 2) + '\n');
const checksums = [xpi, source, 'updates.json'].map((file) => sha256(asset(file)) + '  ' + file);
writeFileSync(asset('SHA256SUMS'), checksums.join('\n') + '\n');
console.log('Prepared v' + version, git('rev-parse', 'HEAD'), dir);
