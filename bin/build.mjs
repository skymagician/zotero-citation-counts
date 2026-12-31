import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
const { version } = JSON.parse(readFileSync('manifest.json'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid manifest version');
const out = resolve('dist/citation-counts-plus-' + version + '.xpi');
mkdirSync('dist', { recursive: true });
rmSync('build', { recursive: true, force: true });
mkdirSync('build');
for (const entry of [
  'manifest.json',
  'prefs.js',
  'preferences.xhtml',
  'icons',
  'locale',
  'LICENSE',
  'UPSTREAM.md',
  'README.md',
  'README.zh-CN.md',
  'docs/library-en.png',
  'docs/progress-en.png',
  'docs/settings-en.png',
]) {
  cpSync(entry, 'build/' + entry, { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });
}
await build({
  entryPoints: ['src/main.ts'],
  format: 'iife',
  globalName: 'CitationCountsPlus',
  bundle: true,
  target: 'firefox128',
  outfile: 'build/bootstrap.js',
  charset: 'utf8',
  footer: { js: readFileSync('bootstrap.js', 'utf8') },
});
rmSync(out, { force: true });
execFileSync('zip', ['-Xqr', out, '.'], { cwd: 'build' });
console.log(out);
