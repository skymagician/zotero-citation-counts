#!/bin/bash
# macOS integration test. Only use a fresh profile and data directory.
set -eu
cd "$(dirname "$0")/../.."
app=/Applications/Zotero.app/Contents/MacOS/zotero
test -x "$app"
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
writeFileSync(p+'/driver/bootstrap.js',driver);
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
user_pref("intl.locale.requested", "zh-CN");
EOF
"$app" -no-remote -profile "$P/profile" -datadir "$P/data" -skip-bundled-files -skip-feed-updates -debug-text > "$P/log" 2>&1 &
pid=$!
for x in $(seq 1 65); do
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
console.log(r);
assert.equal(r.error,undefined);
assert.equal(r.columns.length,6);
assert.equal(r.paneTest[0],'CNKI');
assert.ok(r.paneTest[1] && r.paneTest[2]);
assert.equal(r.label,'更新被引次数');
assert.match(r.result,/Original Date: 2001/);
assert.match(r.result,/Personal note/);
assert.ok(r.cell && r.result.includes('Citation Count: '+r.cell));
assert.equal(Number(r.existing),456);
assert.ok(r.cnkiExtra.includes('CNKICite: 456'));
assert.ok(r.cnkiStatus.includes('done'));
NODE
