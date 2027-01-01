import { describe } from '../core/model.ts';
import type { Candidate, Item, Work } from '../core/model.ts';
import { migrate } from '../storage/extra.ts';

import { tr } from './locale.ts';
import { batchProgress } from './progress.ts';
export { tr };
export const name = 'Citation Counts Plus';
export const notify = (win: any, message: string) => Services.prompt.alert(win, name, message);
export const confirm = (win: any, message: string): boolean =>
  Services.prompt.confirm(win, name, message);
export function day() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function explain(key: string) {
  const labels: Record<string, [string, string]> = {
    cnkiAccess: ['知网需要重新验证，未查项已保留', 'CNKI verification needed. Unresolved items kept.'],
    cnkiNetwork: ['知网未正常响应，待重试', 'CNKI unavailable. Retry pending.'],
    cnkiThrottle: ['知网限流，待重试', 'CNKI rate limit. Retry pending.'],
    cnkiLayout: ['无法识别知网结果页，保留原值', 'Unrecognized CNKI results page. Previous count kept.'],
    cnkiMetric: [
      '无法确认知网被引数，保留原值',
      'CNKI count unavailable or inconsistent. Previous count kept.',
    ],
    isbnIncomplete: ['ISBN 检索结果不完整，保留原值', 'Incomplete ISBN results. Previous count kept.'],
    skipCNKI: ['已跳过本批知网查询', 'CNKI skipped for this batch'],
    resume: [
      '已保存进度，右键选择「继续上次的批量更新」',
      'Progress saved. Choose Resume interrupted batch.',
    ],
    pause: ['知网仍需验证，任务暂停', 'CNKI still requires verification. Batch paused.'],
    network: ['网络连接失败或超时', 'Network error or timeout'],
    access: [
      '需要登录或验证，已暂停该来源。知网可使用「打开知网页面」或导入表格。',
      'Login or verification required. Source paused. For CNKI, open the viewer or import a table.',
    ],
    throttle: ['达到请求限额，已暂停该来源', 'Rate limit reached. Source paused.'],
    response: ['来源响应格式异常', 'Unexpected API response'],
    page: ['未识别到知网被引字段，可导入表格', 'CNKI count unavailable. Try importing a table.'],
    bookAccess: ['知网图书需从引证库导入表格', 'Import a CNKI book citation table'],
    needLink: ['缺少知网链接或标识符', 'Missing CNKI link or identifiers'],
    ambiguous: ['匹配不确定，请单独手动匹配', 'Uncertain result. Match individually.'],
    disabled: ['没有启用适合的来源', 'No eligible index enabled'],
    crossrefFile: [
      '没有可匹配的 Crossref 结果，请选择含 DOI 的作品列表。',
      'No matching Crossref works. Choose a JSON list containing DOIs.',
    ],
    table: [
      '请先复制包含表头的知网表格，需要被引列和题名、ISBN 或 DOI 列。',
      'Copy a CNKI table including headers for the count and title, ISBN or DOI.',
    ],
    none: ['未找到可靠匹配，保留原值', 'No reliable match. Previous values kept.'],
    stale: ['条目已被编辑，已跳过', 'Item changed. Skipped.'],
    cancel: ['已取消', 'Cancelled'],
    save: ['无法保存，请检查编辑权限', 'Cannot save. Check permissions.'],
    backup: ['无可恢复的备份，或迁移后 Extra 有变动', 'No backup or Extra changed after migration'],
  };
  return tr(...(labels[key] || labels.none));
}

export function choose(win: any, item: Item, list: Candidate[]): Candidate | undefined {
  if (!list.length) return;
  const entries = list.slice(0, 12);
  const text = entries
    .map(
      (c, i) =>
        i +
        1 +
        '. ' +
        c.source +
        ' · ' +
        c.count +
        '   ' +
        c.title.slice(0, 84) +
        '\n    ' +
        [c.author, c.year, c.venue, c.edition, c.doi || c.isbns?.[0]]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 140)
    )
    .join('\n');
  const input = { value: '' };
  const ok = Services.prompt.prompt(
    win,
    name,
    tr(
      '请核对版本，输入序号写入被引数。取消可跳过。',
      'Check the edition and enter a number to save. Cancel to skip.'
    ) +
      '\n' +
      item.getField('title').slice(0, 100) +
      '\n\n' +
      text,
    input,
    null,
    {}
  );
  return ok && /^\d+$/.test(input.value.trim()) ? entries[Number(input.value) - 1] : undefined;
}

export async function save(item: Item, before: string, after: string) {
  if (before === after) return;
  if (item.deleted || !item.isEditable() || item.getField('extra') !== before) throw Error('stale');
  item.setField('extra', after);
  try {
    await item.saveTx();
  } catch {
    if (item.getField('extra') === after) item.setField('extra', before);
    throw Error('save');
  }
}

type Change = { item: Item; before: string; after: string; work?: Work };
export async function preview(
  win: any,
  changes: Change[],
  total: number,
  mode: 'migrate' | 'restore' | 'import' | 'Crossref',
  cancelled: () => boolean,
  stop?: () => void
) {
  if (!changes.length)
    return notify(
      win,
      mode === 'migrate'
        ? tr('没有需要清理的引用字段。', 'No citation fields need cleanup.')
        : explain(mode === 'restore' ? 'backup' : 'none')
    );
  const action =
    mode === 'migrate'
      ? tr('清理并备份引用字段', 'Clean up citations with backup')
      : mode === 'restore'
        ? tr('恢复', 'Restore')
        : mode === 'Crossref'
          ? tr('导入 Crossref 被引次数', 'Import Crossref counts')
          : tr('导入知网数据', 'Import CNKI counts');
  const lines = changes.slice(0, 6).map((c) => {
    const next = c.after
      .split(/\r?\n/)
      .filter((l) =>
        mode === 'migrate'
          ? /^Citation (Count|Source|Updated):/.test(l)
          : !c.before.split(/\r?\n/).includes(l)
      )
      .slice(0, 4)
      .join('\n');
    return (
      c.item.getField('title').slice(0, 60) +
      '\n' +
      (next.slice(0, 240) ||
        (mode === 'migrate'
          ? tr('删除无效的旧计数占位符', 'Remove malformed count placeholder')
          : tr('移除旧的引用字段', 'Remove previous citation fields')))
    );
  });
  const msg =
    action +
    '  ' +
    changes.length +
    ' / ' +
    total +
    '\n\n' +
    lines.join('\n\n') +
    (changes.length > 6 ? '\n…' : '') +
    (mode === 'migrate'
      ? tr(
          '\n\n仅保留最近一次计数、来源和已知的更新日期。Extra 将备份至本机配置目录。',
          '\n\nKeep only the latest count, source and known date. Back up Extra in the local Zotero profile.'
        )
      : '');
  if (!confirm(win, msg)) return;
  let done = 0,
    processed = 0;
  const meter =
    stop && changes.length > 1 && win?.document ? batchProgress(win, changes.length, stop) : null;
  for (const { item, before, after, work } of changes) {
    meter?.show(processed, done, action, tr('正在写入 Extra', 'Saving Extra'));
    if (cancelled()) break;
    try {
      if (work && JSON.stringify(work) !== JSON.stringify(describe(item))) throw Error('stale');
      if (mode === 'migrate') {
        const file = backupPath(item);
        await IOUtils.makeDirectory(PathUtils.parent(file), {
          permissions: 0o700,
          ignoreExisting: true,
        });
        await IOUtils.writeUTF8(file, JSON.stringify({ before, after }), { tmpPath: file + '.tmp' });
      }
      await save(item, before, after);
      done++;
    } catch {
      /* Report failures in the final tally, never overwrite concurrent edits. */
    }
    processed++;
    if (meter && processed % 10 === 0) await Zotero.Promise.delay(16);
  }
  if (meter) {
    meter.finish(processed, done, cancelled(), action);
    return;
  }
  notify(win, tr('已完成 ', 'Saved ') + done + ' / ' + changes.length);
}
const backupPath = (item: Item, legacy = false) =>
  PathUtils.join(
    PathUtils.profileDir,
    'citation-counts-plus',
    (legacy ? '' : 'cleanup-') + item.libraryID + '-' + item.key + '.json'
  );
export async function migrateSelected(
  win: any,
  items: Item[],
  restore: boolean,
  cancelled: () => boolean,
  stop?: () => void
) {
  const changes: Change[] = [];
  for (const item of items) {
    const before = item.getField('extra');
    let after: string;
    if (restore) {
      try {
        const contents = await IOUtils.readUTF8(backupPath(item)).catch(() =>
          IOUtils.readUTF8(backupPath(item, true))
        );
        const backup = JSON.parse(contents);
        if (backup.after !== before || typeof backup.before !== 'string') continue;
        after = backup.before;
      } catch {
        continue;
      }
    } else after = migrate(before);
    if (before !== after) changes.push({ item, before, after });
  }
  return preview(win, changes, items.length, restore ? 'restore' : 'migrate', cancelled, stop);
}
