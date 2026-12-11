import type { Element, Root, RootContent, Text } from 'hast';
import { decodeString } from 'micromark-util-decode-string';
import { isHexColor, type TextBackground, type TextColor, type TextStyleSpan } from './text-styles';

// Markdown stores styles against the editable UTF-16 source. Use the parser's
// source positions so identical words inside links, emphasis and tables stay distinct.
export function sourceOffsets(raw: string, rendered: string, start: number, literal = false) {
  const offsets: number[] = [];
  for (let source = 0, shown = 0; source < raw.length && shown < rendered.length;) {
    const first = source;
    let token = raw[source++];
    if (!literal && token === '\\' && /^[!-/:-@[-`{-~]$/.test(raw[source] ?? '')) token = raw[source++];
    else if (!literal && token === '&') {
      const entity = /^&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][\da-z]{0,31});/i.exec(raw.slice(first, first + 34))?.[0];
      if (entity && decodeString(entity) !== entity) { token = decodeString(entity); source = first + entity.length; }
    }
    if (token === '\r') { if (raw[source] === '\n') source++; token = '\n'; }
    if (literal && token === '\n' && rendered[shown] === ' ') token = ' ';
    if (!rendered.startsWith(token, shown)) continue;
    for (let i = 0; i < token.length; i++) offsets.push(start + (source - first === token.length ? first + i : source - 1));
    shown += token.length;
  }
  return offsets;
}

export function markPaperColors(styles: readonly TextStyleSpan[], documentStart: number) {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    function visit(parent: Element | Root, preformatted = false) {
      const children: RootContent[] = [];
      for (const node of parent.children) {
        if (node.type === 'element') visit(node, parent.type === 'element' && parent.tagName === 'pre');
        const code = parent.type === 'element' && parent.tagName === 'code';
        const position = node.position ?? (code ? parent.position : undefined);
        if (node.type !== 'text' || !position || position.start.offset === undefined || position.end.offset === undefined) {
          children.push(node);
          continue;
        }
        let start = position.start.offset;
        let raw = source.slice(start, position.end.offset);
        if (code) {
          const delimiter = preformatted ? /^(?: {0,3})(?:`{3,}|~{3,})[^\n]*\n/.exec(raw) : /^`+/.exec(raw);
          if (delimiter) {
            start += delimiter[0].length;
            raw = raw.slice(delimiter[0].length);
            if (!preformatted) {
              raw = raw.slice(0, -delimiter[0].length);
              if (/^[ \r\n][\s\S]*[ \r\n]$/.test(raw) && /[^ \r\n]/.test(raw)) { start++; raw = raw.slice(1, -1); }
            }
          }
        }
        const low = documentStart + start;
        const high = documentStart + position.end.offset;
        let left = 0, right = styles.length;
        while (left < right) {
          const mid = (left + right) >>> 1;
          if (styles[mid].end <= low) left = mid + 1; else right = mid;
        }
        if (left === styles.length || styles[left].start >= high) { children.push(node); continue; }
        const mapping = raw === node.value ? undefined : sourceOffsets(raw, node.value, low, code);
        let begin = 0;
        let activeColor: TextColor | undefined;
        let activeBg: TextBackground | undefined;
        function append(end: number) {
          if (begin === end) return;
          const text: Text = { type: 'text', value: (node as Text).value.slice(begin, end) };
          if (!activeColor && !activeBg) {
            children.push(text);
            return;
          }
          const properties: Record<string, string> = {};
          const inlineStyle: string[] = [];
          if (activeColor) {
            if (isHexColor(activeColor)) inlineStyle.push(`color:${activeColor}`);
            else properties['data-text-color'] = activeColor;
          }
          if (activeBg) {
            if (isHexColor(activeBg)) {
              properties['data-text-bg'] = 'custom';
              inlineStyle.push(`background:color-mix(in srgb, ${activeBg} 34%, transparent)`);
            } else {
              properties['data-text-bg'] = activeBg;
            }
          }
          if (inlineStyle.length > 0) properties.style = inlineStyle.join(';');
          children.push({ type: 'element', tagName: 'span', properties, children: [text] });
        }
        for (let i = 0; i < node.value.length; i++) {
          const offset = mapping ? mapping[i] : low + i;
          while (left < styles.length && styles[left].end <= offset) left++;
          const span = styles[left];
          const color = span && span.start <= offset ? span.color : undefined;
          const bg = span && span.start <= offset ? span.background : undefined;
          if (color !== activeColor || bg !== activeBg) {
            append(i);
            begin = i;
            activeColor = color;
            activeBg = bg;
          }
        }
        append(node.value.length);
      }
      parent.children = children as typeof parent.children;
    }
    visit(tree);
  };
}
