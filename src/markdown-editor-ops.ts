export type MarkdownFormatAction =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'codeblock'
  | 'list'
  | 'ordered'
  | 'task'
  | 'quote'
  | 'hr'
  | 'link'
  | 'table'
  | 'date';

export interface MarkdownEditResult {
  from: number;
  to: number;
  insert: string;
  selectionFrom: number;
  selectionTo: number;
}

export interface MarkdownHeading {
  level: number;
  text: string;
  line: number;
  offset: number;
}

export interface MarkdownDocumentStats {
  chars: number;
  words: number;
  tasksTotal: number;
  tasksDone: number;
}

export interface SlashCommandItem {
  id: MarkdownFormatAction | 'image';
  label: string;
  hint: string;
  keywords: readonly string[];
  badge: string;
}

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  { id: 'h1', label: '一级标题', hint: '大章节标题', keywords: ['h1', 'title', '标题', 'bt'], badge: 'H1' },
  { id: 'h2', label: '二级标题', hint: '常用小节标题', keywords: ['h2', 'heading', '标题', 'bt'], badge: 'H2' },
  { id: 'h3', label: '三级标题', hint: '细分段落标题', keywords: ['h3', 'sub', '标题', 'bt'], badge: 'H3' },
  { id: 'task', label: '任务清单', hint: '可勾选的待办子项', keywords: ['todo', 'task', 'check', '任务', '待办', 'qd'], badge: '☑' },
  { id: 'list', label: '项目列表', hint: '无序要点列表', keywords: ['ul', 'list', 'bullet', '列表', 'lb'], badge: '•' },
  { id: 'ordered', label: '编号列表', hint: '有序步骤清单', keywords: ['ol', 'num', '编号', '步骤'], badge: '1.' },
  { id: 'quote', label: '引用块', hint: '摘录或重点提示', keywords: ['quote', 'blockquote', '引用', 'yy'], badge: '❞' },
  { id: 'codeblock', label: '代码块', hint: '带语法高亮的代码片段', keywords: ['code', 'pre', 'snippet', '代码', 'dm'], badge: '</>' },
  { id: 'table', label: '表格', hint: '插入双列 Markdown 表格', keywords: ['table', 'grid', '表格', 'bg'], badge: '▦' },
  { id: 'hr', label: '分割线', hint: '分隔主题内容', keywords: ['hr', 'divider', 'line', '分割线', 'fg'], badge: '—' },
  { id: 'image', label: '插入图片', hint: '选择本地图片存为附件', keywords: ['img', 'image', 'pic', '图片', 'tp'], badge: '图' },
  { id: 'date', label: '今日日期', hint: '插入当前本地日期', keywords: ['date', 'today', '日期', '今天', 'rq'], badge: '日' },
];

export function filterSlashCommands(query: string): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SLASH_COMMANDS];
  return SLASH_COMMANDS.filter(item =>
    item.label.toLowerCase().includes(q)
    || item.hint.toLowerCase().includes(q)
    || item.keywords.some(kw => kw.includes(q)),
  );
}

/** 回车自动续行：识别任务清单、无序/有序列表与引用块；空项再回车时自动退出列表。 */
export function continueMarkdownLine(lineText: string): { kind: 'continue'; insert: string } | { kind: 'exit' } | null {
  const taskMatch = /^(\s*)([-*+])\s+\[([ xX])\]\s*(.*)$/.exec(lineText);
  if (taskMatch) {
    const [, indent, marker, , content] = taskMatch;
    if (!content.trim()) return { kind: 'exit' };
    return { kind: 'continue', insert: `\n${indent}${marker} [ ] ` };
  }
  const orderedMatch = /^(\s*)(\d+)([.)])\s+(.*)$/.exec(lineText);
  if (orderedMatch) {
    const [, indent, numStr, sep, content] = orderedMatch;
    if (!content.trim()) return { kind: 'exit' };
    return { kind: 'continue', insert: `\n${indent}${Number(numStr) + 1}${sep} ` };
  }
  const bulletMatch = /^(\s*)([-*+])\s+(.*)$/.exec(lineText);
  if (bulletMatch) {
    const [, indent, marker, content] = bulletMatch;
    if (!content.trim()) return { kind: 'exit' };
    return { kind: 'continue', insert: `\n${indent}${marker} ` };
  }
  const quoteMatch = /^(\s*(?:>\s*)+)(.*)$/.exec(lineText);
  if (quoteMatch) {
    const [, prefix, content] = quoteMatch;
    if (!content.trim()) return { kind: 'exit' };
    const normalized = prefix.endsWith(' ') ? prefix : `${prefix} `;
    return { kind: 'continue', insert: `\n${normalized}` };
  }
  return null;
}

/** 切换 Markdown 中第 taskIndex（0 基）个任务复选框的状态，忽略代码块内的文本。 */
export function toggleTaskCheckboxAtIndex(markdown: string, taskIndex: number): string | null {
  if (taskIndex < 0) return null;
  const lines = markdown.split('\n');
  let inFence = false;
  let fenceChar = '';
  let seen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const ch = fence[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    const match = /^(\s*[-*+]\s+\[)([ xX])(\](?:\s|$).*)$/.exec(line);
    if (!match) continue;
    if (seen === taskIndex) {
      const nextMark = match[2] === ' ' ? 'x' : ' ';
      lines[i] = `${match[1]}${nextMark}${match[3]}`;
      return lines.join('\n');
    }
    seen++;
  }
  return null;
}

/** 切换指定行号（0 基）的任务复选框状态。 */
export function toggleTaskCheckboxAtLine(markdown: string, lineIndex: number): string | null {
  const lines = markdown.split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return null;
  const match = /^(\s*[-*+]\s+\[)([ xX])(\](?:\s|$).*)$/.exec(lines[lineIndex]);
  if (!match) return null;
  const nextMark = match[2] === ' ' ? 'x' : ' ';
  lines[lineIndex] = `${match[1]}${nextMark}${match[3]}`;
  return lines.join('\n');
}

/** 提取文档标题大纲（自动跳过围栏代码块中的 # 注释）。 */
export function extractMarkdownOutline(markdown: string): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  const lines = markdown.split('\n');
  let inFence = false;
  let fenceChar = '';
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const ch = fence[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
      }
    } else if (!inFence) {
      const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (match) {
        const clean = match[2].replace(/[*_`~[\]]/g, '').trim();
        if (clean) {
          headings.push({ level: match[1].length, text: clean, line: i + 1, offset });
        }
      }
    }
    offset += line.length + 1;
  }
  return headings;
}

/** 统计字数与待办进度（中文字按字计，英文/数字按词计，跳过围栏标记）。 */
export function computeMarkdownStats(markdown: string): MarkdownDocumentStats {
  let tasksTotal = 0;
  let tasksDone = 0;
  let inFence = false;
  let fenceChar = '';

  for (const line of markdown.split('\n')) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const ch = fence[1][0];
      if (!inFence) { inFence = true; fenceChar = ch; }
      else if (ch === fenceChar) { inFence = false; }
      continue;
    }
    if (inFence) continue;
    const task = /^\s*[-*+]\s+\[([ xX])\](?:\s|$)/.exec(line);
    if (task) {
      tasksTotal++;
      if (task[1].toLowerCase() === 'x') tasksDone++;
    }
  }

  const stripped = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~>#]/g, ' ');
  const cjk = (stripped.match(/[\u4e00-\u9fff\u3400-\u4dbf]/gu) ?? []).length;
  const latinWords = (stripped.match(/[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*/g) ?? []).length;
  const chars = stripped.replace(/\s/g, '').length;
  return { chars, words: cjk + latinWords, tasksTotal, tasksDone };
}

export function isHttpUrl(raw: string): boolean {
  const value = raw.trim();
  if (!/^https?:\/\/\S+$/iu.test(value)) return false;
  try {
    const u = new URL(value);
    return Boolean(u.hostname);
  } catch {
    return false;
  }
}

export function buildMarkdownEdit(
  doc: string,
  from: number,
  to: number,
  action: MarkdownFormatAction,
  now = new Date(),
): MarkdownEditResult {
  const selection = doc.slice(from, to);

  if (action === 'date') {
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return { from, to, insert: stamp, selectionFrom: from + stamp.length, selectionTo: from + stamp.length };
  }

  if (action === 'hr') {
    const lineEnd = doc.indexOf('\n', to);
    const pos = lineEnd < 0 ? doc.length : lineEnd;
    const before = doc.slice(0, pos);
    const after = doc.slice(pos);
    const prefix = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const suffix = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const insert = `${prefix}---${suffix}`;
    const cursor = pos + insert.length;
    return { from: pos, to: pos, insert, selectionFrom: cursor, selectionTo: cursor };
  }

  if (action === 'table') {
    const lineEnd = doc.indexOf('\n', to > from && doc[to - 1] === '\n' ? to - 1 : to);
    const pos = lineEnd < 0 ? doc.length : lineEnd;
    const before = doc.slice(0, pos);
    const after = doc.slice(pos);
    const prefix = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const suffix = after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
    const table = '| 项目 | 说明 |\n| --- | --- |\n| 待填写 | 待填写 |';
    const headerStart = pos + prefix.length + 2;
    return {
      from: pos,
      to: pos,
      insert: prefix + table + suffix,
      selectionFrom: headerStart,
      selectionTo: headerStart + 2,
    };
  }

  if (action === 'link') {
    if (selection && isHttpUrl(selection)) {
      const insert = `[链接文字](${selection.trim()})`;
      return { from, to, insert, selectionFrom: from + 1, selectionTo: from + 5 };
    }
    const label = selection || '链接文字';
    const insert = `[${label}](https://)`;
    return {
      from,
      to,
      insert,
      selectionFrom: from + label.length + 3,
      selectionTo: from + insert.length - 1,
    };
  }

  if (action === 'bold' || action === 'italic' || action === 'strike' || (action === 'code' && !selection.includes('\n'))) {
    const mark = action === 'bold' ? '**' : action === 'italic' ? '*' : action === 'strike' ? '~~' : '`';
    if (selection && doc.slice(from - mark.length, from) === mark && doc.slice(to, to + mark.length) === mark) {
      return {
        from: from - mark.length,
        to: to + mark.length,
        insert: selection,
        selectionFrom: from - mark.length,
        selectionTo: to - mark.length,
      };
    }
    const middle = selection || (action === 'code' ? '代码' : '文字');
    return {
      from,
      to,
      insert: mark + middle + mark,
      selectionFrom: from + mark.length,
      selectionTo: from + mark.length + middle.length,
    };
  }

  const lineStart = from > 0 ? doc.lastIndexOf('\n', from - 1) + 1 : 0;
  const nextBreak = doc.indexOf('\n', Math.max(from, to - 1));
  const lineEnd = nextBreak < 0 ? doc.length : nextBreak;
  const lines = doc.slice(lineStart, lineEnd);

  if (action === 'codeblock' || action === 'code') {
    const longest = Math.max(2, ...Array.from(lines.matchAll(/`+/g), m => m[0].length));
    const fence = '`'.repeat(longest + 1);
    const body = lines || '';
    const insert = `${fence}\n${body}\n${fence}`;
    return {
      from: lineStart,
      to: lineEnd,
      insert,
      selectionFrom: lineStart + fence.length + 1,
      selectionTo: lineStart + fence.length + 1 + body.length,
    };
  }

  if (action === 'h1' || action === 'h2' || action === 'h3') {
    const hashes = action === 'h1' ? '# ' : action === 'h2' ? '## ' : '### ';
    const stripped = lines.replace(/^#{1,6}\s+/, '');
    const content = stripped || '小标题';
    const insert = lines.startsWith(hashes) ? stripped : `${hashes}${content}`;
    const startOffset = lines.startsWith(hashes) ? 0 : hashes.length;
    return {
      from: lineStart,
      to: lineEnd,
      insert,
      selectionFrom: lineStart + startOffset,
      selectionTo: lineStart + insert.length,
    };
  }

  const prefixes = { task: '- [ ] ', list: '- ', quote: '> ' } as const;
  const fallbackLabel = action === 'quote' ? '引用文字' : '列表项';
  const rows = (lines || fallbackLabel).split('\n');
  const output = rows.map((line, index) => {
    if (!line.trim()) return line;
    if (action === 'task') {
      if (/^\s*[-*+]\s+\[[ xX]\]\s*/.test(line)) {
        return line.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/, (_, a, mark, b) => `${a}${mark === ' ' ? 'x' : ' '}${b}`);
      }
      return `- [ ] ${line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')}`;
    }
    const prefix = action === 'ordered' ? `${index + 1}. ` : prefixes[action];
    return line.startsWith(prefix) ? line : prefix + line;
  });
  const insert = output.join('\n');
  const firstDelta = Math.max(0, output[0].length - rows[0].length);
  return {
    from: lineStart,
    to: lineEnd,
    insert,
    selectionFrom: lineStart + firstDelta,
    selectionTo: lineStart + insert.length,
  };
}
