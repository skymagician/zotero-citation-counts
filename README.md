# Citation Counts Plus

[Download the latest release](https://github.com/skymagician/zotero-citation-counts/releases/latest) · [中文说明](README.zh-CN.md) · [MPL 2.0](LICENSE)

Look up citation counts for articles, books and individual chapters in **Zotero**. Sort your library by the `@` column and check the source and date of each count in **Extra**.

<img src="docs/library-en.png" width="683" alt="Zotero sorted by Cited by, with counts descending from 128 to zero and an unknown count last">

*The screenshots use a sample library and illustrative counts.*

## Get started

1. Download the **`.xpi`** file from [Releases](https://github.com/skymagician/zotero-citation-counts/releases/latest). In Zotero, open **Tools → Plugins**, click the gear and choose **Install Plugin From File…**.
2. If you use the [original plugin](https://github.com/tangzhao20/zotero-citation-counts), disable it to avoid duplicate columns and competing updates to Extra. Plus has its own plugin ID and settings.
3. Select one or more items, right-click and choose **Update citation counts → Smart update**. For a first try, pick an article with a DOI or a book with an ISBN.
4. Hover over `@` to see **Cited by**. If the column is hidden, right-click a column header and enable **Cited by**.

**Compatibility** — Zotero 10 and 11 desktop. Tested on macOS with Zotero 10.0.12 and Zotero 11.0.1 Beta in English and Chinese. Windows and Linux have yet to be tested.

### Read and sort counts

Click `@` once for highest first (⌄) and again for lowest first (⌃). The arrow follows the active sort column. A **zero** means the index reported zero citations. A **blank** means the count is unknown. Blanks stay at the bottom in either direction.

The column starts at 36 pixels and can shrink to 18. Drag its divider to resize it. At narrow widths, hover over a clipped count to read the full number. Upgrades preserve your saved width. Optional columns for each source show a value only when that source supplied the current count.

### Update a selection

**Smart update** starts with CNKI for Chinese works and Crossref for other works by default. It stops at the first reliable match. You can also choose a specific index from **Update citation counts**. Indexes cover different publications, so the plugin keeps one result and never adds counts together.

For a batch, the progress panel shows the current source, how many items have been processed and how many were updated or skipped. **Cancel** stops further work and keeps saved results.

<img src="docs/progress-en.png" width="392" alt="Crossref batch at 65 percent with 25 updates and one skipped item out of 40">

## Sources and matching

Open **Settings → Citation Counts Plus** to choose preferred sources, enable title searches or schedule automatic checks. By default, Chinese works stay on CNKI. To try other indexes after a normal search finds no match, enable **Include other international indexes for Chinese works**.

<img src="docs/settings-en.png" width="587" alt="Search source settings with CNKI for Chinese works, Crossref for other works and automatic updates off">

| Item type | How the plugin checks a match |
| --- | --- |
| Book | Uses a DOI, a matching title and ISBN, or title and author with publication details. Checks ISBN-10 digits and converts valid numbers to ISBN-13. |
| Book chapter | Uses a chapter DOI or checks the chapter title, author and book title against results for the ISBN. A whole-book count stays with the book. |
| Journal article, conference paper, thesis, preprint or report | Uses a DOI, arXiv ID, CNKI identifier or a combination of title, author, year and publication details, depending on the index. |

- **Crossref** groups up to 40 DOIs per request when it is the first source. Books and chapters with a saved edition use the full DOI record. ISBN lookups check all pages for up to three ISBNs per item, with a limit of 100 pages of 100 records per ISBN. If a search exceeds these limits, a page is missing or editions conflict, the existing count stays in place.
- **OpenAlex** can use Crossref, when enabled, to find a matching DOI from an ISBN.
- **Semantic Scholar** and **INSPIRE-HEP** work primarily with DOI and arXiv identifiers.
- **CNKI** supports background searches for Chinese papers and table imports for papers and books.

If several works look alike, select one item and choose **Update citation counts → Choose a match…** to review candidates. Batch and automatic checks skip ambiguous results.

## CNKI batches

Select the items and choose **Update citation counts → CNKI** or **Smart update**. With title searches enabled, the plugin uses one Zotero browser session to search in the background for up to four works at a time. It checks each result against the item metadata and retries missing titles individually. With title searches off, it uses available item links.

- **Verification.** If CNKI asks you to sign in or verify, the plugin opens at most one verification window per manual batch. Complete the prompt there. The batch continues when results appear. **Continue** or closing the window retries the request. **Skip CNKI** skips the remaining CNKI lookups in this batch. Automatic checks never open verification windows.
- **Rate limits.** The plugin retries once if the server asks it to wait up to 90 seconds. A longer wait, another rate limit, a second verification request or a two-minute verification timeout leaves affected items pending. Other eligible work can continue.
- **Missing counts.** A blank, unreadable or contradictory count leaves the item pending and preserves its old value. An explicit zero is valid. After three consecutive unreadable single search pages, the plugin stops querying CNKI for this batch. Smart update can still try other enabled indexes when a normal CNKI search finds no match.
- **Resume.** Choose **Update citation counts → Resume interrupted batch…** to retry deferred and unfinished items, even after restarting Zotero. For manual CNKI and Smart batches involving CNKI, the plugin records the mode, library IDs, item keys and position in local preferences. It clears the checkpoint on completion and asks before replacing a pending batch.

### Check one item or a Chinese book

Choose **Open CNKI page…** for one item. Find the correct record, leave the viewer open and choose **Read open CNKI page…** on that same item. Review the candidates. If the page layout is unsupported, use **Enter CNKI count…** to record a number you verified yourself.

For books, **Open CNKI page…** links to [CNKI's book citation database](https://cbad.cnki.net/). Access depends on your subscription. Use a table import or manual entry for this database. You can also try Crossref or OpenAlex for books they index.

## Import counts

Imports update only selected, editable items. Review the preview before confirming. The plugin records the import date, so use recent data.

**CNKI table.** Copy a table including the header, then choose **Import CNKI table from clipboard…**. The plugin accepts tab-separated cells and CSV. It reads the clipboard only when you run this command. These examples show two supported layouts.

```csv
Title,Author,Year,Citations
Urban trees and summer temperatures,Morgan,2018,128
```

```csv
Title,ISBN,Citations
The Atlas of Coastal Cities,9780306406157,95
```

Rows match by DOI, book title and ISBN, or title with first author and year. The importer skips ambiguous matches, invalid counts and incomplete rows. It never creates new items or applies a book total to a chapter.

**Crossref JSON.** Choose **Import Crossref JSON…** and open a trusted array of works or a response containing `message.items`. An existing DOI must match. For items without a DOI, the plugin checks titles and supporting author, publication or ISBN data.

## What gets saved

A successful lookup or import puts the latest result at the **top of Extra** using three custom fields in [Zotero's colon-separated format](https://www.zotero.org/support/kb/item_types_and_fields#citing_fields_from_extra). The fields are specific to this plugin.

```text
Citation Count: 128
Citation Source: Crossref
Citation Updated: 2026-12-30
Original Date: 1981
Personal note
```

Switching sources replaces all three lines, including when the new count is zero. A failed or ambiguous lookup leaves the old result in place. Other fields and notes keep their relative order below the citation fields.

### Clean up older formats

To move an existing result to the top without a new lookup, select the items and choose **Update citation counts → Preview citation cleanup…**. Review the proposed changes before confirming. Cleanup runs locally. It recognizes older counts with dates, per-source fields, `CNKICite` and timestamped `GSCC` entries. It keeps the most recent dated result, preferring the main count in a tie, and leaves an unknown date unset. Cleanup removes obsolete source details, `Citation History` and invalid placeholders while preserving other notes and repeated CSL author fields.

Before cleanup the plugin saves one plain-text backup per item under `citation-counts-plus/cleanup-<libraryID>-<itemKey>.json` in the Zotero profile. **Restore citation backup…** restores the last cleanup only if Extra has stayed unchanged since then. Regular lookups and imports do not create cleanup backups.

## Automatic checks and privacy

- New-item checks and periodic refreshes are off by default. Both apply only to **My Library**. At startup and daily thereafter, the plugin checks which items with a `Citation Updated` date are due under the selected 7, 30 or 90 day interval.
- Manual updates also work in editable group libraries. Extra follows your Zotero sync settings.
- Searches can send identifiers, links, titles and first authors to the selected indexes. Attachments and the full Extra field stay local during lookups. Optional API keys are stored unencrypted in local preferences.
- CNKI uses Zotero's own browser session. You handle sign-in and verification. The plugin neither saves passwords nor copies cookies from other browsers.

### Plugin updates

Starting with v0.2.1, Zotero checks the [update feed](https://github.com/skymagician/zotero-citation-counts/releases/latest/download/updates.json) according to your plugin update settings. Each entry points to a versioned XPI and includes its SHA-256 digest. You can also check for updates from the gear menu in **Tools → Plugins**.

For v0.2.0 or earlier, install the latest XPI over the existing copy once. Your settings are preserved. Upgrading the plugin leaves automatic citation checks off unless you enabled them.

## Build and test

Use Node.js 22.18 or later, npm and the `zip` command.

```sh
npm ci
npm test
npm run build
```

The XPI is written to `dist/`. The desktop tests use isolated profiles and data directories on macOS.

Set `ZOTERO_BIN` to the Zotero executable to test another installation. Run `CCP_NATURAL_SORT=false npm run test:columns` to repeat the column checks with natural sorting disabled.

| Command | Coverage |
| --- | --- |
| `npm run test:columns` | Header alignment, resizing, tooltips and both sort directions in Zotero |
| `npm run test:cnki` | A 213-item batch with simulated CNKI responses and a verification prompt |
| `npm run test:zotero` | Plugin loading, Chinese settings, item menus, columns, ISBN lookup and restricted CNKI access. Requires a network connection. |
| `npm run smoke` | Live Crossref and OpenAlex book and chapter lookups |

<details>
<summary>Prepare a release</summary>

Update the version in `manifest.json`, `package.json` and `package-lock.json`. Commit the changes and run `npm run release:prepare` from a clean working tree. Tag the same commit as `v<version>`. Attach the XPI, corresponding source ZIP, `updates.json` and `SHA256SUMS` from `dist/stable-<version>/` to the GitHub release.

Mark only stable releases as latest. Verify the public update feed and the SHA-256 of the downloaded XPI. Repacking the XPI changes its digest. For an independent fork, change the plugin ID, update URL and repository references in the release script first.

</details>

## Credits and license

Citation Counts Plus is a fork of [tangzhao20/zotero-citation-counts](https://github.com/tangzhao20/zotero-citation-counts/tree/28b2e05373d8a34d27586b1141c3927e1a609451). It retains the original icons and [upstream acknowledgements](UPSTREAM.md). [Jasminum](https://github.com/l0o0/jasminum) informed the CNKI search workflow and [CNKI.js](https://github.com/l0o0/translators_CN/blob/master/CNKI.js) provided a field reference. The plugin implements its own search, matching and resume logic.

Released under the [Mozilla Public License 2.0](LICENSE), the same license as the upstream project. Each [release](https://github.com/skymagician/zotero-citation-counts/releases) includes the corresponding source archive alongside the XPI.
