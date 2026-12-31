// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
// The build places the TypeScript bundle above these Zotero lifecycle hooks.
async function startup(data, reason) {
  await Zotero.initializationPromise;
  await CitationCountsPlus.start(data);
}
function shutdown(data, reason) {
  CitationCountsPlus.stop();
}
function install() {}
function uninstall() {}
function onMainWindowLoad({ window }) {
  CitationCountsPlus.setupWindow(window);
}
function onMainWindowUnload({ window }) {
  CitationCountsPlus.closeWindow(window);
}
