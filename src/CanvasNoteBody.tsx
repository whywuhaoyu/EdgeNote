import { Fragment } from 'react';
import { StyledText } from './TextFormatting';
import { PaperBody } from './PaperMarkdown';
import type { TextStyleSpan } from './text-styles';

type Line = { text: string; start: number };
type Block = { kind: 'text' | 'points' | 'quote' | 'code'; lines: Line[]; language?: string };

export function canvasBlocks(lines: string[], start = 0): Block[] {
  const content = lines.map(text => {
    const line = { text, start };
    start += text.length + 1;
    return line;
  });
  const blocks: Block[] = [];
  for (let i = 0; i < content.length;) {
    const line = content[i++];
    const fence = /^ {0,3}(\x60{3,}|~{3,})\s*([\w.+#-]*)\s*$/.exec(line.text);
    if (fence) {
      const code = [];
      while (i < content.length && !(content[i].text.trim().startsWith(fence[1]) && [...content[i].text.trim()].every(c => c === fence[1][0]))) code.push(content[i++]);
      if (i < content.length) i++;
      blocks.push({ kind: 'code', language: fence[2], lines: code });
      continue;
    }
    if (!line.text.trim()) {
      if (blocks.at(-1)?.kind === 'text') blocks[blocks.length - 1].lines.push(line);
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line.text);
    const point = /^\s*[-*•]\s+(.+)$/.exec(line.text);
    const kind = quote ? 'quote' : point ? 'points' : 'text';
    const previous = blocks.at(-1);
    const stripped = (quote ?? point)?.[1] ?? line.text;
    const display = { text: stripped, start: line.start + line.text.length - stripped.length };
    if (previous?.kind === kind) previous.lines.push(display);
    else blocks.push({ kind, lines: [display] });
  }
  return blocks;
}

export function CanvasNoteBody({ blocks, headerCode, text, textStyles, bodyFormat }: {
  blocks: Block[]; headerCode?: Block; text: string; textStyles?: TextStyleSpan[]; bodyFormat?: 'markdown';
}) {
  if (!blocks.length) return null;
  if (bodyFormat === 'markdown') return <PaperBody text={text} textStyles={textStyles} bodyFormat={bodyFormat} className="canvas-writing" />;
  const renderLine = (line: Line) => <StyledText text={text} textStyles={textStyles} start={line.start} end={line.start + line.text.length} />;
  const renderLines = (lines: Line[]) => lines.map((line, index) => <Fragment key={line.start}>{index > 0 && '\n'}{renderLine(line)}</Fragment>);
  return <div className="canvas-writing">{blocks.map((block, index) => {
    if (block.kind === 'points') return <ul className="canvas-points" key={index}>{block.lines.map(line => <li key={line.start}>{renderLine(line)}</li>)}</ul>;
    if (block.kind === 'quote') return <blockquote className="canvas-quote" key={index}>{renderLines(block.lines)}</blockquote>;
    if (block.kind === 'code') return <div key={index} className="canvas-code">
      {block.language && block !== headerCode && <small className="canvas-code-label">{block.language}</small>}
      <pre><code>{renderLines(block.lines)}</code></pre>
    </div>;
    return <p key={index}>{renderLines(block.lines)}</p>;
  })}</div>;
}
