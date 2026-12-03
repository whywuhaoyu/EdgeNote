import type { Nodes, PhrasingContent } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';
import type { TextStyleSpan } from './text-styles';
import { sourceOffsets } from './markdown-colors';

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkStringify);

// 旧正文的特殊字符原来只是文字。按原有行和样式生成 Markdown，保留空行并正确转义分隔符。
export function legacyBodyToMarkdown(body: string, styles: TextStyleSpan[]) {
  const lines: PhrasingContent[][] = [[]];
  const append = (value: string, style?: TextStyleSpan) => {
    for (const [index, line] of value.split('\n').entries()) {
      if (index) lines.push([]);
      if (!line) continue;
      let part: PhrasingContent = { type: 'text', value: line };
      if (style?.italic) part = { type: 'emphasis', children: [part] };
      if (style?.bold) part = { type: 'strong', children: [part] };
      lines[lines.length - 1].push(part);
    }
  };
  let cursor = 0;
  for (const span of styles) {
    append(body.slice(cursor, span.start));
    append(body.slice(span.start, span.end), span);
    cursor = span.end;
  }
  append(body.slice(cursor));
  return lines.map(children => markdown.stringify({
    type: 'root', children: [{ type: 'paragraph', children }],
  }).replace(/\n$/, '')).join('\n');
}

// 序列化会插入加粗符号或转义符。只把旧字色带到解析出的对应文字位置。
export function coloredMarkdownCopy(body: string, styles: TextStyleSpan[]) {
  const text = legacyBodyToMarkdown(body, styles);
  const colors = styles.filter(span => span.color);
  const textStyles: TextStyleSpan[] = [];
  if (!colors.length) return { text, textStyles };
  let cursor = 0, index = 0;
  function visit(node: Nodes) {
    if ('children' in node) node.children.forEach(visit);
    if (node.type !== 'text' || node.position?.start.offset === undefined) return;
    const original = body.indexOf(node.value, cursor);
    if (original < 0) return;
    cursor = original + node.value.length;
    const start = node.position.start.offset;
    const offsets = sourceOffsets(text.slice(start, node.position.end.offset), node.value, start);
    for (let i = 0; i < offsets.length; i++) {
      while (colors[index]?.end <= original + i) index++;
      const span = colors[index];
      if (!span || original + i < span.start) continue;
      const previous = textStyles.at(-1);
      if (previous?.color === span.color && previous && previous.end === offsets[i]) previous.end++;
      else textStyles.push({start: offsets[i], end: offsets[i] + 1, color: span.color});
    }
  }
  visit(markdown.parse(text));
  return { text, textStyles };
}

// 已有旧格式正文无法渲染 Markdown。用与预览一致的解析器读取结构，保留代码内容、网址、清单层级和表格数据。
export function readableMarkdown(source: string) {
  const tree = markdown.parse(source);
  const definitions = new Map(tree.children.flatMap(node => node.type === 'definition' ? [[node.identifier, node.url] as const] : []));
  const link = (label: string, url?: string) => !url || url === label ? label : label ? `${label}（${url}）` : url;
  function read(node: Nodes): string {
    switch (node.type) {
      case 'definition': return '';
      case 'root': case 'blockquote': case 'listItem':
        return node.children.map(read).filter(Boolean).join('\n\n');
      case 'list':
        return node.children.map((item, index) => {
          const marker = typeof item.checked === 'boolean' ? (item.checked ? '☑' : '☐')
            : node.ordered ? `${(node.start ?? 1) + index}.` : '•';
          return marker + ' ' + read(item).replace(/\n(?=.)/g, '\n  ');
        }).join('\n');
      case 'table': {
        const [header, ...rows] = node.children;
        const names = header.children.map(read);
        if (!rows.length) return names.join('　');
        return rows.map(row => Array.from({ length: Math.max(row.children.length, names.length) }, (_, index) => {
          const value = row.children[index];
          return `${names[index] || `第 ${index + 1} 列`}：${value ? read(value) : ''}`;
        }).join('；')).join('\n');
      }
      case 'tableRow': return node.children.map(read).join('\t');
      case 'break': return '\n';
      case 'thematicBreak': return '────────';
      case 'link': return link(node.children.map(read).join(''), node.url);
      case 'linkReference': return link(node.children.map(read).join(''), definitions.get(node.identifier));
      case 'image': return link(node.alt || '图片', node.url);
      case 'imageReference': return link(node.alt || '图片', definitions.get(node.identifier));
      case 'footnoteReference': return `[${node.label ?? node.identifier}]`;
      case 'footnoteDefinition': return `[${node.label ?? node.identifier}] ${node.children.map(read).join('\n\n')}`;
      default: return 'value' in node ? node.value : node.children.map(read).join('');
    }
  }
  return read(tree);
}
