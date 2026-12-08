export type ChangeKind = 'feat' | 'improve' | 'fix' | 'other';

export interface ChangeEntry {
  kind: ChangeKind;
  text: string;
}

export interface ChangelogTopic {
  title: string;
  entries: ChangeEntry[];
}

export interface ChangelogRelease {
  title: string;
  versionToken?: string;
  date?: string;
  tag?: string;
  summary?: string;
  entries: ChangeEntry[];
  topics: ChangelogTopic[];
}

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; value: string };

export const CHANGE_KIND_META: Record<ChangeKind, { label: string; badge: string }> = {
  feat: { label: '新增', badge: '新增' },
  improve: { label: '优化', badge: '优化' },
  fix: { label: '修复', badge: '修复' },
  other: { label: '变更', badge: '变更' },
};

export function extractVersionToken(title: string): string | undefined {
  return /^v?(\d+\.\d+\.\d+(?:-[\w.]+)?)\b/.exec(title.trim())?.[1];
}

function compareReleaseTitles(a: string, b: string): number {
  const parse = (title: string) => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)\b/.exec(title.trim());
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  };
  const va = parse(a);
  const vb = parse(b);
  if (!va || !vb) return 0;
  return vb[0] - va[0] || vb[1] - va[1] || vb[2] - va[2];
}

export function classifyChangeLine(raw: string): ChangeEntry {
  const trimmed = raw.trim();
  const explicit = /^(新增|新功能|优化|改进|完善|升级|修复|修正|问题修复|安全)\s*[：:]\s*(.+)$/.exec(trimmed);
  if (explicit) {
    const label = explicit[1];
    const body = explicit[2].trim();
    const kind: ChangeKind =
      label === '新增' || label === '新功能' ? 'feat'
      : label === '修复' || label === '修正' || label === '问题修复' ? 'fix'
      : 'improve';
    return { kind, text: body };
  }
  if (/^(?:修复|解决|改正|修正|防止)/.test(trimmed)) {
    return { kind: 'fix', text: trimmed };
  }
  if (/^(?:新增|支持|加入|内置|首版|首次)/.test(trimmed)) {
    return { kind: 'feat', text: trimmed };
  }
  if (/^(?:优化|完善|升级|重设计|重构|重绘|重画|重排|增强|统一|改用|调整|补齐|细化|拆分|精简|更新)/.test(trimmed)) {
    return { kind: 'improve', text: trimmed };
  }
  return { kind: 'other', text: trimmed };
}

export function tokenizeInlineMarkdown(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > cursor) {
      tokens.push({ type: 'text', value: text.slice(cursor, match.index) });
    }
    const hit = match[0];
    if (hit.startsWith('`') && hit.endsWith('`') && hit.length > 2) {
      tokens.push({ type: 'code', value: hit.slice(1, -1) });
    } else if (hit.startsWith('**') && hit.endsWith('**') && hit.length > 4) {
      tokens.push({ type: 'strong', value: hit.slice(2, -2) });
    } else {
      tokens.push({ type: 'text', value: hit });
    }
    cursor = match.index + hit.length;
  }
  if (cursor < text.length) {
    tokens.push({ type: 'text', value: text.slice(cursor) });
  }
  return tokens;
}

export function parseChangelog(markdown: string): ChangelogRelease[] {
  return markdown
    .split(/^## /m)
    .slice(1)
    .map(section => {
      const [headerBlock, ...topicBlocks] = section.split(/^### /m);
      const headerLines = headerBlock.trim().split(/\r?\n/);
      const rawTitle = (headerLines[0] ?? '').trim();
      const versionToken = extractVersionToken(rawTitle);
      const dateMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(rawTitle);
      const date = dateMatch?.[1];
      let tag: string | undefined;
      if (dateMatch) {
        const tail = rawTitle.slice(dateMatch.index + dateMatch[0].length).replace(/^[\s·\-—]+/, '').trim();
        if (tail) tag = tail;
      }
      const summaryLine = headerLines.slice(1).find(line => line.trim().startsWith('> '));
      const summary = summaryLine ? summaryLine.trim().slice(2).trim() : undefined;
      const entries = headerLines
        .slice(1)
        .filter(line => line.startsWith('- '))
        .map(line => classifyChangeLine(line.slice(2)));
      const topics: ChangelogTopic[] = topicBlocks
        .map(block => {
          const lines = block.trim().split(/\r?\n/);
          const title = (lines[0] ?? '').trim();
          const items = lines.slice(1).filter(l => l.startsWith('- ')).map(l => classifyChangeLine(l.slice(2)));
          return { title, entries: items };
        })
        .filter(topic => topic.entries.length > 0);
      return { title: rawTitle, versionToken, date, tag, summary, entries, topics };
    })
    .filter(release => release.entries.length > 0 || release.topics.length > 0)
    .sort((a, b) => compareReleaseTitles(a.title, b.title));
}

export function filterChangelogReleases(
  releases: readonly ChangelogRelease[],
  query: string,
  kind: ChangeKind | 'all',
): ChangelogRelease[] {
  const q = query.trim().toLowerCase();
  const matchEntry = (entry: ChangeEntry) => {
    if (kind !== 'all' && entry.kind !== kind) return false;
    if (!q) return true;
    return entry.text.toLowerCase().includes(q);
  };
  return releases
    .map(release => {
      const titleHit = Boolean(q) && (
        release.title.toLowerCase().includes(q)
        || (release.summary?.toLowerCase().includes(q) ?? false)
      );
      const entries = titleHit && kind === 'all' ? release.entries : release.entries.filter(matchEntry);
      const topics = release.topics
        .map(topic => ({ ...topic, entries: titleHit && kind === 'all' ? topic.entries : topic.entries.filter(matchEntry) }))
        .filter(topic => topic.entries.length > 0);
      return { ...release, entries, topics };
    })
    .filter(release => release.entries.length > 0 || release.topics.length > 0);
}
