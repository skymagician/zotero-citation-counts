#!/bin/bash
# macOS integration test. Only use a fresh profile and data directory.
set -eu
cd "$(dirname "$0")/../.."
app="${ZOTERO_BIN:-/Applications/Zotero.app/Contents/MacOS/zotero}"
test -x "$app"
case "${CCP_NATURAL_SORT:-true}" in true|false) ;; *) echo "CCP_NATURAL_SORT must be true or false" >&2; exit 1 ;; esac
locale=zh-CN
if [ "${CCP_LAYOUT_ONLY:-}" = 1 ]; then locale=en-US; fi
P=$(mktemp -d /tmp/citation-plus.XXXXXX)
echo "Test directory $P"
mkdir -p "$P/profile/extensions" "$P/data" "$P/driver"
node --input-type=module - "$P" <<'NODE'
import {readFileSync,writeFileSync,copyFileSync} from 'node:fs';
const p=process.argv[2];
const manifest=JSON.parse(readFileSync('manifest.json','utf8'));
const app=manifest.applications.zotero;
copyFileSync('dist/citation-counts-plus-'+manifest.version+'.xpi',p+'/profile/extensions/'+app.id+'.xpi');
delete manifest.icons;
app.id='driver@ccp.test';
manifest.name='Integration Driver';
writeFileSync(p+'/driver/manifest.json',JSON.stringify(manifest));
const driver=readFileSync('tests/zotero/driver.js','utf8').replace('REPLACE_TMP',p);
const extra=process.env.CCP_CNKI_BATCH==='1' ? readFileSync('tests/zotero/cnki.js','utf8') : process.env.CCP_LAYOUT_ONLY==='1' ? readFileSync('tests/zotero/columns.js','utf8') : '';
writeFileSync(p+'/driver/bootstrap.js',driver+'\n'+extra);
writeFileSync(p+'/profile/extensions/'+app.id,p+'/driver');
NODE
cat > "$P/profile/user.js" <<EOF
user_pref("extensions.zotero.dataDir", "$P/data");
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.automaticScraperUpdates", false);
user_pref("extensions.zotero.firstRun2", false);
user_pref("extensions.zotero.firstRunGuidance", false);
user_pref("extensions.zotero.sync.autoSync", false);
user_pref("extensions.zotero.httpServer.enabled", false);
user_pref("extensions.zoteroMacWordIntegration.skipInstallation", true);
user_pref("extensions.zoteroOpenOfficeIntegration.skipInstallation", true);
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.update.enabled", false);
user_pref("extensions.startupScanScopes", 15);
user_pref("intl.locale.requested", "$locale");
user_pref("extensions.zotero.naturalSorting", ${CCP_NATURAL_SORT:-true});
EOF
"$app" -no-remote -profile "$P/profile" -datadir "$P/data" -skip-bundled-files -skip-feed-updates -debug-text > "$P/log" 2>&1 &
pid=$!
limit=65
if [ "${CCP_CNKI_BATCH:-}" = 1 ]; then limit=255; fi
for x in $(seq 1 "$limit"); do
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 1
done
if kill -0 "$pid" 2>/dev/null; then
  kill -TERM "$pid"
  echo "Integration test timed out. See $P/log"
  exit 1
fi
wait "$pid"
node --input-type=module - "$P" <<'NODE'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const r=JSON.parse(readFileSync(process.argv[2]+'/out'));
console.log(JSON.stringify(r.layout || r,null,2));
assert.equal(r.error,undefined);
if(r.cnkiBatch){
  assert.equal(r.cnkiBatch.checked,213);
  assert.equal(r.cnkiBatch.windows,1);
  assert.equal(r.cnkiBatch.requests,56);
  assert.equal(r.cnkiBatch.pending,false);
  assert.match(r.cnkiBatch.summary,/100%.*213 \/ 213/);
  process.exit(0);
}
assert.equal(r.columns.length,6);
if (process.env.CCP_LAYOUT_ONLY==='1') {
  assert.equal(r.naturalSorting,process.env.CCP_NATURAL_SORT !== 'false');
  const { sorting, ...layout } = r.layout;
  for (const [name, state] of Object.entries(layout)) {
    assert.equal(state.cells,state.labels.length);
    assert.equal(new Set(state.labels.filter(Boolean)).size,state.labels.filter(Boolean).length);
    assert.ok(state.offset<1 && state.delta<1 && state.iconOffset<1);
    assert.ok(state.icon && state.iconWidth === 16);
    assert.equal(state.hover,'Cited by');
    assert.equal(state.padding,'1px');
    if (name === 'narrow') {
      assert.equal(state.width,18);
      if (state.clipped) assert.equal(state.countHover,'634');
    } else {
      assert.ok(state.textOffset < 1 && !state.clipped);
      assert.equal(state.width,['resized','unrelated','wider','restored'].includes(name) ? 48 : 36);
    }
  }
  for (const [name, state] of Object.entries(sorting)) {
    assert.ok(state.sorted && state.visible, name);
    assert.equal(state.missing, '');
    const narrow = name.startsWith('narrow');
    assert.equal(state.width, narrow ? 18 : 36);
    assert.equal(state.iconWidth, narrow ? 14 : 16);
    if (name === 'cleared') {
      assert.equal(state.arrow, 'none');
      assert.equal(state.stored, null);
      continue;
    }
    const asc = name === 'ascending' || name === 'narrowAscending';
    assert.ok(state.painted);
    assert.equal(state.rotated, asc);
    assert.equal(state.stored, state.direction);
    assert.equal(state.direction, asc ? 1 : -1);
    assert.equal(state.arrow, asc ? 'up' : 'down');
    assert.deepEqual(state.order, asc ? [0, 2, 10, 634, 1356, null] : [1356, 634, 10, 2, 0, null]);
  }
  assert.equal(r.layout.after.labels.filter(s=>s==='Cited by').length,1);
  assert.ok(!r.layout.after.labels.includes('Citations'));
  console.log(r.progress);
  assert.equal(r.pref,'Crossref');
  assert.equal(r.progress.calls,2);
  assert.match(r.progress.running[0],/0 \/ 2.*Crossref.*Cancel/);
  assert.ok(r.progress.running[1] > 200 && r.progress.running[2] > 50 && r.progress.running[5]);
  assert.match(r.progress.done[0],/100%.*2 \/ 2.*Updated 2.*Skipped 0/);
  assert.match(r.progress.cancel[0],/Cancelled.*0 \/ 2/);
  assert.deepEqual(r.progress.values,['10','11']);
  for(const extra of r.progress.extra)assert.match(extra,/^Citation Count: 1[01]\nCitation Source: Crossref\nCitation Updated: \d{4}-\d\d-\d\d\nOriginal Date: 1981\nPersonal note$/);
  process.exit(0);
}
assert.equal(r.paneTest[0],'CNKI');
assert.ok(r.paneTest[1] && r.paneTest[2]);
assert.equal(r.label,'更新被引次数');
assert.ok(!r.commands.some(x=>x.includes('检查 DOI')));
assert.ok(r.commands.includes('继续上次的批量更新…'));
console.log('CNKI verification panel seen:', !!r.verification);
assert.match(r.result,/Original Date: 2001/);
assert.match(r.result,/Personal note/);
assert.ok(r.cell && r.result.includes('Citation Count: '+r.cell));
assert.equal(Number(r.existing),456);
assert.ok(r.cnkiExtra.includes('CNKICite: 456'));
assert.ok(r.cnkiStatus.includes('done'));
NODE
