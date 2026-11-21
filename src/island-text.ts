interface TextRange {
  start: number;
  end: number;
}

export function islandTextTitle(text: string) {
  const first = /\S[^\r\n]*(?:\r\n|[\r\n]|$)/u.exec(text);
  if (!first) return { text: '未命名纸笺', start: 0, end: 0, bodyStart: text.length };

  const title = first[0].trimEnd();
  return { text: title, start: first.index, end: first.index + title.length, bodyStart: first.index + first[0].length };
}

export function islandTextExcerpt(text: string, bodyStart: number): TextRange[] {
  const excerpt: TextRange[] = [];
  for (const line of text.slice(bodyStart).matchAll(/\S[^\r\n]*/gu)) {
    const value = line[0].trimEnd();
    // 空模板字段留给完整正文。与文字写在同一行的字段仍参与摘要。
    if (/^[^:：]{1,24}[:：]$/u.test(value)) continue;
    const start = bodyStart + line.index;
    excerpt.push({ start, end: start + value.length });
    if (excerpt.length === 2) break;
  }
  return excerpt;
}
