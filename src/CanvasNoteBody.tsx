type Block = { kind: 'text' | 'points' | 'quote' | 'code'; lines: string[]; language?: string };

export function canvasBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i++];
    const fence = /^ {0,3}(\x60{3,}|~{3,})\s*([\w.+#-]*)\s*$/.exec(line);
    if (fence) {
      const code = [];
      while (i < lines.length && !(lines[i].trim().startsWith(fence[1]) && [...lines[i].trim()].every(c => c === fence[1][0]))) code.push(lines[i++]);
      if (i < lines.length) i++;
      blocks.push({ kind: 'code', language: fence[2], lines: code });
      continue;
    }
    if (!line.trim()) {
      if (blocks.at(-1)?.kind === 'text') blocks[blocks.length - 1].lines.push(line);
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    const point = /^\s*[-*•]\s+(.+)$/.exec(line);
    const kind = quote ? 'quote' : point ? 'points' : 'text';
    const previous = blocks.at(-1);
    const content = (quote ?? point)?.[1] ?? line;
    if (previous?.kind === kind) previous.lines.push(content);
    else blocks.push({ kind, lines: [content] });
  }
  return blocks;
}

export function CanvasNoteBody({ blocks, headerCode }: { blocks: Block[]; headerCode?: Block }) {
  if (!blocks.length) return null;
  return <div className="canvas-writing">{blocks.map((block, index) => {
    if (block.kind === 'points') return <ul className="canvas-points" key={index}>{block.lines.map((line, n) => <li key={n}>{line}</li>)}</ul>;
    if (block.kind === 'quote') return <blockquote className="canvas-quote" key={index}>{block.lines.join('\n')}</blockquote>;
    if (block.kind === 'code') return <div key={index} className="canvas-code">
      {block.language && block !== headerCode && <small className="canvas-code-label">{block.language}</small>}
      <pre><code>{block.lines.join('\n')}</code></pre>
    </div>;
    return <p key={index}>{block.lines.join('\n')}</p>;
  })}</div>;
}
