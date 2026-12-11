import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { Compartment, EditorSelection, EditorState, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  drawSelection,
  highlightActiveLine,
  keymap,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from '@codemirror/commands';
import { HighlightStyle, LanguageDescription, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { tags } from '@lezer/highlight';
import * as api from './api';
import { Icon } from './icons';
import { useAppConfirmation } from './AppConfirmation';
import { ImageLightbox, type LightboxImageItem } from './ImageLightbox';
import { TextColorPicker } from './TextFormatting';
import { isHexColor, remapTextStyles, styleSelection, type TextBackground, type TextColor, type TextStyle, type TextStyleSpan } from './text-styles';
import {
  buildMarkdownEdit,
  computeMarkdownStats,
  continueMarkdownLine,
  extractMarkdownOutline,
  filterSlashCommands,
  isHttpUrl,
  toggleTaskCheckboxAtIndex,
  type MarkdownFormatAction,
  type SlashCommandItem,
} from './markdown-editor-ops';
import './codemirror-markdown.css';

export type MarkdownEditorMode = 'live' | 'split' | 'source';

export interface CodeMirrorMarkdownProps {
  id?: string;
  className?: string;
  'aria-label'?: string;
  placeholder?: string;
  value: string;
  text: string;
  textStyles?: TextStyleSpan[];
  start?: number;
  maxLength?: number;
  disabled?: boolean;
  readOnly?: boolean;
  writeText?: (value: string) => string;
  onEdit: (text: string, styles: TextStyleSpan[]) => void;
  toolbarActions?: ReactNode;
  wikiTargets?: readonly { id: string; title: string }[];
  onOpenWikiLink?: (targetTitle: string) => void;
  renderPreview?: (value: string, onToggleTask: (taskIndex: number) => void) => ReactNode;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  onCompositionStart?: () => void;
  onCompositionEnd?: () => void;
  onBlur?: () => void;
  onFocus?: () => void;
}

const codeLanguages: LanguageDescription[] = [
  LanguageDescription.of({
    name: 'JavaScript',
    alias: ['js', 'jsx', 'ts', 'tsx', 'typescript'],
    load: () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true, jsx: true })),
  }),
  LanguageDescription.of({
    name: 'JSON',
    alias: ['json', 'jsonc'],
    load: () => import('@codemirror/lang-json').then(m => m.json()),
  }),
  LanguageDescription.of({
    name: 'Python',
    alias: ['py', 'python'],
    load: () => import('@codemirror/lang-python').then(m => m.python()),
  }),
  LanguageDescription.of({
    name: 'Java',
    alias: ['java'],
    load: () => import('@codemirror/lang-java').then(m => m.java()),
  }),
  LanguageDescription.of({
    name: 'SQL',
    alias: ['sql', 'mysql', 'postgres', 'sqlite'],
    load: () => import('@codemirror/lang-sql').then(m => m.sql()),
  }),
  LanguageDescription.of({
    name: 'Rust',
    alias: ['rs', 'rust'],
    load: () => import('@codemirror/lang-rust').then(m => m.rust()),
  }),
  LanguageDescription.of({
    name: 'CSS',
    alias: ['css', 'scss'],
    load: () => import('@codemirror/lang-css').then(m => m.css()),
  }),
  LanguageDescription.of({
    name: 'HTML',
    alias: ['html', 'xml', 'svg'],
    load: () => import('@codemirror/lang-html').then(m => m.html()),
  }),
];

const edgeNoteHighlightStyle = HighlightStyle.define([
  { tag: tags.heading1, class: 'cm-tok-h1' },
  { tag: tags.heading2, class: 'cm-tok-h2' },
  { tag: tags.heading3, class: 'cm-tok-h3' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], class: 'cm-tok-h4' },
  { tag: tags.strong, class: 'cm-tok-strong' },
  { tag: tags.emphasis, class: 'cm-tok-em' },
  { tag: tags.strikethrough, class: 'cm-tok-strike' },
  { tag: tags.link, class: 'cm-tok-link' },
  { tag: tags.url, class: 'cm-tok-url' },
  { tag: tags.monospace, class: 'cm-tok-code' },
  { tag: tags.quote, class: 'cm-tok-quote' },
  { tag: [tags.processingInstruction, tags.contentSeparator], class: 'cm-tok-meta' },
  { tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword], class: 'cm-tok-kw' },
  { tag: [tags.string, tags.special(tags.string)], class: 'cm-tok-str' },
  { tag: [tags.number, tags.bool, tags.null], class: 'cm-tok-num' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], class: 'cm-tok-comment' },
  { tag: [tags.function(tags.variableName), tags.propertyName, tags.attributeName], class: 'cm-tok-fn' },
  { tag: [tags.typeName, tags.className, tags.tagName], class: 'cm-tok-type' },
]);

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly pos: number, readonly readOnly: boolean) {
    super();
  }
  eq(other: CheckboxWidget) {
    return this.checked === other.checked && this.pos === other.pos && this.readOnly === other.readOnly;
  }
  toDOM(view: EditorView) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'cm-md-checkbox';
    input.checked = this.checked;
    input.disabled = this.readOnly;
    input.setAttribute('aria-label', this.checked ? '取消勾选此任务' : '完成此任务');
    input.addEventListener('mousedown', ev => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    input.addEventListener('click', ev => {
      ev.stopPropagation();
      if (this.readOnly) return;
      const cur = view.state.doc.sliceString(this.pos, this.pos + 3);
      if (cur === '[ ]' || cur === '[x]' || cur === '[X]') {
        view.dispatch({
          changes: { from: this.pos, to: this.pos + 3, insert: cur === '[ ]' ? '[x]' : '[ ]' },
        });
      }
    });
    return input;
  }
  ignoreEvent() {
    return true;
  }
}

interface ImageWidgetCallbacks {
  onPreview: (item: LightboxImageItem) => void;
  onDelete: (from: number, to: number) => void;
  onEditSource: (from: number, to: number) => void;
}

class InlineImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly from: number,
    readonly to: number,
    readonly readOnly: boolean,
    readonly callbacks: ImageWidgetCallbacks,
  ) {
    super();
  }
  eq(other: InlineImageWidget) {
    return this.src === other.src && this.alt === other.alt && this.from === other.from && this.to === other.to && this.readOnly === other.readOnly;
  }
  toDOM() {
    const wrap = document.createElement('span');
    wrap.className = 'cm-md-inline-image';
    wrap.contentEditable = 'false';

    const card = document.createElement('span');
    card.className = 'cm-md-inline-image-card';
    wrap.appendChild(card);

    const img = document.createElement('img');
    img.alt = this.alt || '纸笺图片';
    img.loading = 'lazy';
    img.title = '点击放大查看高清原图';

    const caption = document.createElement('span');
    caption.className = 'cm-md-inline-image-status';
    caption.textContent = '载入图片…';

    const actions = document.createElement('span');
    actions.className = 'cm-md-inline-image-actions';

    let resolvedUrl = this.src.startsWith('data:image/') ? this.src : (api.peekMarkdownImage(this.src) ?? '');

    const makeBtn = (label: string, title: string, danger: boolean, onClick: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = danger ? 'cm-md-img-action is-danger' : 'cm-md-img-action';
      btn.textContent = label;
      btn.title = title;
      btn.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
      btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); onClick(); });
      return btn;
    };

    const zoomBtn = makeBtn('查看大图', '放大查看高清原图', false, () => {
      if (resolvedUrl) this.callbacks.onPreview({ src: resolvedUrl, alt: this.alt || '纸笺图片' });
    });
    actions.appendChild(zoomBtn);

    if (!this.readOnly) {
      actions.appendChild(makeBtn('源码', '定位到图片 Markdown 源码', false, () => {
        this.callbacks.onEditSource(this.from, this.to);
      }));
      actions.appendChild(makeBtn('删除', '删除这张图片', true, () => {
        this.callbacks.onDelete(this.from, this.to);
      }));
    }

    const showBroken = (msg: string) => {
      img.remove();
      caption.textContent = msg;
      if (!caption.isConnected) card.prepend(caption);
    };

    const applySrc = (url: string) => {
      resolvedUrl = url;
      img.src = url;
      caption.remove();
      if (!img.isConnected) card.prepend(img);
    };

    img.addEventListener('error', () => showBroken(`[图片损坏或不可读：${this.alt || '附件'}]`));
    img.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
    img.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (resolvedUrl) this.callbacks.onPreview({ src: resolvedUrl, alt: this.alt || '纸笺图片' });
    });

    if (resolvedUrl) {
      applySrc(resolvedUrl);
    } else if (this.src.startsWith('edgenote-asset://')) {
      card.appendChild(caption);
      void api.readMarkdownImage(this.src).then(applySrc).catch(() => {
        showBroken(`[图片不可用：${this.alt || '附件'}]`);
      });
    } else {
      card.appendChild(caption);
      caption.textContent = `[图片：${this.alt || '外链'}]`;
    }

    card.appendChild(actions);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

function selectionTouchesRange(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) return true;
  }
  return false;
}

function selectionTouchesLine(state: EditorState, lineNumber: number): boolean {
  const line = state.doc.line(lineNumber);
  return selectionTouchesRange(state, line.from, line.to);
}

function buildLiveDecorations(view: EditorView, readOnly: boolean, imageCallbacks: ImageWidgetCallbacks): DecorationSet {
  const specs: Array<{ from: number; to: number; deco: Decoration }> = [];
  const state = view.state;
  const hidden = Decoration.replace({});

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        const name = node.name;
        const nFrom = node.from;
        const nTo = node.to;

        if (name === 'TaskMarker' && nTo - nFrom === 3) {
          const text = state.doc.sliceString(nFrom, nTo);
          const checked = text.toLowerCase() === '[x]';
          specs.push({
            from: nFrom,
            to: nTo,
            deco: Decoration.replace({ widget: new CheckboxWidget(checked, nFrom, readOnly) }),
          });
          if (checked) {
            const line = state.doc.lineAt(nFrom);
            if (line.to > nTo + 1) {
              specs.push({ from: nTo + 1, to: line.to, deco: Decoration.mark({ class: 'cm-md-task-done' }) });
            }
          }
          return;
        }

        if (name === 'Image') {
          const raw = state.doc.sliceString(nFrom, nTo);
          const match = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)$/.exec(raw);
          if (match && (match[2].startsWith('edgenote-asset://') || match[2].startsWith('data:image/'))) {
            const widget = new InlineImageWidget(match[2], match[1], nFrom, nTo, readOnly, imageCallbacks);
            // 仅当显式框选图片源码（例如点击「源码」按钮）或光标严格处于源码内部时展开源码，
            // 避免打开编辑器光标停在 0 或行末时把长 URL 源码炸出来干扰阅读。
            const editingImageSource = state.selection.ranges.some(r =>
              (!r.empty && r.from <= nTo && r.to >= nFrom)
              || (r.empty && r.head > nFrom && r.head < nTo),
            );
            if (!editingImageSource) {
              specs.push({
                from: nFrom,
                to: nTo,
                deco: Decoration.replace({ widget }),
              });
              return false;
            }
            specs.push({
              from: nTo,
              to: nTo,
              deco: Decoration.widget({ widget, side: 1 }),
            });
          }
        }

        if (name === 'ATXHeading1' || name === 'ATXHeading2' || name === 'ATXHeading3'
          || name === 'ATXHeading4' || name === 'ATXHeading5' || name === 'ATXHeading6') {
          const level = Number(name.slice(-1));
          const line = state.doc.lineAt(nFrom);
          specs.push({ from: line.from, to: line.from, deco: Decoration.line({ class: `cm-md-line-h${Math.min(level, 4)}` }) });
          if (!selectionTouchesLine(state, line.number)) {
            const m = /^(#{1,6}\s+)/.exec(line.text);
            if (m) {
              specs.push({ from: line.from, to: line.from + m[1].length, deco: hidden });
            }
          }
          return;
        }

        if (name === 'HorizontalRule') {
          const line = state.doc.lineAt(nFrom);
          if (!selectionTouchesLine(state, line.number)) {
            specs.push({ from: line.from, to: line.from, deco: Decoration.line({ class: 'cm-md-hr-line' }) });
            specs.push({ from: nFrom, to: nTo, deco: Decoration.mark({ class: 'cm-md-hr-token' }) });
          }
          return;
        }

        if (name === 'Blockquote') {
          const startLine = state.doc.lineAt(nFrom).number;
          const endLine = state.doc.lineAt(nTo).number;
          for (let ln = startLine; ln <= endLine; ln++) {
            const line = state.doc.line(ln);
            specs.push({ from: line.from, to: line.from, deco: Decoration.line({ class: 'cm-md-quote-line' }) });
            if (!selectionTouchesLine(state, ln)) {
              const qm = /^(\s*>\s?)/.exec(line.text);
              if (qm) {
                specs.push({ from: line.from, to: line.from + qm[1].length, deco: hidden });
              }
            }
          }
          return;
        }

        if (name === 'FencedCode') {
          const startLine = state.doc.lineAt(nFrom).number;
          const endLine = state.doc.lineAt(nTo).number;
          for (let ln = startLine; ln <= endLine; ln++) {
            const line = state.doc.line(ln);
            specs.push({ from: line.from, to: line.from, deco: Decoration.line({ class: 'cm-md-codeblock-line' }) });
          }
          return;
        }

        if (name === 'EmphasisMark' || name === 'CodeMark' || name === 'StrikethroughMark') {
          const parent = node.node.parent;
          if (parent && parent.name !== 'FencedCode' && !selectionTouchesRange(state, parent.from, parent.to)) {
            specs.push({ from: nFrom, to: nTo, deco: hidden });
          }
          return;
        }

        if (name === 'InlineCode') {
          specs.push({ from: nFrom, to: nTo, deco: Decoration.mark({ class: 'cm-md-inline-code' }) });
        }
      },
    });

    // [[双链]] 实时排版修饰：光标离开时隐藏括号并以双链高亮呈现
    const slice = state.doc.sliceString(from, to);
    const wikiRe = /\[\[([^\[\]\r\n|]+?)(?:\|([^\[\]\r\n]+?))?\]\]/g;
    let wm: RegExpExecArray | null;
    while ((wm = wikiRe.exec(slice)) !== null) {
      const wFrom = from + wm.index;
      const wTo = wFrom + wm[0].length;
      const treeNode = syntaxTree(state).resolveInner(wFrom, 1);
      if (treeNode.name === 'FencedCode' || treeNode.name === 'CodeText' || treeNode.name === 'InlineCode') {
        continue;
      }
      if (!selectionTouchesRange(state, wFrom, wTo)) {
        const pipeIdx = wm[0].indexOf('|');
        if (pipeIdx > 2) {
          specs.push({ from: wFrom, to: wFrom + pipeIdx + 1, deco: hidden });
          specs.push({ from: wFrom + pipeIdx + 1, to: wTo - 2, deco: Decoration.mark({ class: 'cm-md-wikilink' }) });
          specs.push({ from: wTo - 2, to: wTo, deco: hidden });
        } else {
          specs.push({ from: wFrom, to: wFrom + 2, deco: hidden });
          specs.push({ from: wFrom + 2, to: wTo - 2, deco: Decoration.mark({ class: 'cm-md-wikilink' }) });
          specs.push({ from: wTo - 2, to: wTo, deco: hidden });
        }
      } else {
        specs.push({ from: wFrom, to: wTo, deco: Decoration.mark({ class: 'cm-md-wikilink-raw' }) });
      }
    }
  }

  specs.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  let lastReplaceEnd = -1;
  for (const item of specs) {
    // 跳过与已有 replace 区间重叠的同起点修饰，确保 RangeSetBuilder 严格递增。
    if (item.from < lastReplaceEnd && item.from !== item.to) continue;
    builder.add(item.from, item.to, item.deco);
    if (item.to > item.from && item.deco.spec.inclusive === undefined && item.deco.spec.widget !== undefined) {
      lastReplaceEnd = Math.max(lastReplaceEnd, item.to);
    }
  }
  return builder.finish();
}

function createLivePreviewPlugin(enabled: boolean, readOnly: boolean, imageCallbacks: ImageWidgetCallbacks) {
  if (!enabled) return [];
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildLiveDecorations(view, readOnly, imageCallbacks);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = buildLiveDecorations(update.view, readOnly, imageCallbacks);
        }
      }
    },
    { decorations: v => v.decorations },
  );
}

function createTextColorPlugin(textStyles: readonly TextStyleSpan[], start: number) {
  const styled = textStyles.filter(span => Boolean(span.color || span.background) && span.end > start);
  if (!styled.length) return [];
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.build(update.view);
        }
      }
      build(view: EditorView) {
        const builder = new RangeSetBuilder<Decoration>();
        const len = view.state.doc.length;
        for (const span of styled) {
          const from = Math.max(0, Math.min(len, span.start - start));
          const to = Math.max(from, Math.min(len, span.end - start));
          if (to > from && (span.color || span.background)) {
            const attributes: Record<string, string> = {};
            const styles: string[] = [];
            if (span.color) {
              if (isHexColor(span.color)) styles.push(`color:${span.color}`);
              else attributes['data-text-color'] = span.color;
            }
            if (span.background) {
              if (isHexColor(span.background)) {
                attributes['data-text-bg'] = 'custom';
                styles.push(`background:color-mix(in srgb, ${span.background} 34%, transparent)`);
              } else {
                attributes['data-text-bg'] = span.background;
              }
            }
            if (styles.length > 0) attributes.style = styles.join(';');
            builder.add(from, to, Decoration.mark({
              class: 'cm-md-ink-span',
              attributes,
            }));
          }
        }
        return builder.finish();
      }
    },
    { decorations: v => v.decorations },
  );
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const SUPPORTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);

async function normalizeImageBlobToDataUrl(file: Blob): Promise<string> {
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('单张图片不能超过 8 MB，请压缩后再上传。');
  }
  if (file.type && !SUPPORTED_IMAGE_TYPES.has(file.type)) {
    throw new Error(`暂不支持该图片格式（${file.type}），请使用 PNG/JPG/WebP/GIF。`);
  }
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('无法读取所选图片。'));
    reader.readAsDataURL(file);
  });
  if (file.type !== 'image/bmp') return rawUrl;
  // Windows 截图工具/Office 剪贴板可能输出 BMP，前端转 PNG 供桌面端统一保存
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('无法转换 BMP 截图。')); return; }
      ctx.drawImage(img, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('无法解析剪贴板图片。'));
    img.src = rawUrl;
  });
}

function ToolbarGlyph({ kind }: {
  kind: 'heading' | 'bold' | 'italic' | 'strike' | 'inlineCode' | 'codeBlock' | 'task' | 'bullet' | 'ordered' | 'quote' | 'table' | 'link' | 'image' | 'hr' | 'more' | 'outline';
}) {
  const common = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const };
  switch (kind) {
    case 'heading':
      return <svg {...common}><path d="M3.5 3.5v9M11.5 3.5v9M3.5 8h8" /></svg>;
    case 'bold':
      return <svg {...common} strokeWidth={1.85}><path d="M4.5 3.25h4a2.25 2.25 0 0 1 0 4.5h-4zM4.5 7.75h4.6a2.35 2.35 0 0 1 0 4.7H4.5z" /></svg>;
    case 'italic':
      return <svg {...common}><path d="M9.8 3.25H6.8M9.2 12.75H6.2M8.8 3.25 7.2 12.75" /></svg>;
    case 'strike':
      return <svg {...common}><path d="M11.6 5.2c-.35-1.2-1.6-2-3.5-2-1.85 0-3.1.85-3.1 2.1 0 1 .7 1.6 2.1 2M4.3 10.9c.45 1.15 1.75 1.85 3.7 1.85 2 0 3.3-.9 3.3-2.25 0-.8-.45-1.45-1.4-1.85M2.5 8h11" /></svg>;
    case 'inlineCode':
      return <svg {...common}><path d="M5.6 4.6 2.4 8l3.2 3.4M10.4 4.6 13.6 8l-3.2 3.4M9 3.5 7 12.5" /></svg>;
    case 'codeBlock':
      return <svg {...common}><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" /><path d="M6.4 6.2 4.6 8l1.8 1.8M9.6 6.2 11.4 8 9.6 9.8" /></svg>;
    case 'task':
      return <svg {...common}><rect x="2.4" y="2.8" width="11.2" height="10.4" rx="2" /><path d="M5.4 8.2 7.2 10l3.6-3.8" /></svg>;
    case 'bullet':
      return <svg {...common}><circle cx="3.3" cy="4.4" r="0.9" fill="currentColor" stroke="none" /><circle cx="3.3" cy="8" r="0.9" fill="currentColor" stroke="none" /><circle cx="3.3" cy="11.6" r="0.9" fill="currentColor" stroke="none" /><path d="M6.2 4.4h7.3M6.2 8h7.3M6.2 11.6h7.3" /></svg>;
    case 'ordered':
      return <svg {...common}><path d="M2.6 4.1h1.2v2.4M2.5 6.5h1.5M2.4 9.7c.2-.5.7-.7 1.2-.6.5.1.8.5.7 1-.1.5-.7.9-1.9 1.7h2" strokeWidth={1.35} /><path d="M6.8 4.6h6.7M6.8 8h6.7M6.8 11.4h6.7" /></svg>;
    case 'quote':
      return <svg {...common}><path d="M3.2 3.6v8.8M6.6 5.2h6.2M6.6 8.2h5.2M6.6 11.2h3.8" /></svg>;
    case 'table':
      return <svg {...common}><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6" /><path d="M2.2 6.4h11.6M2.2 9.8h11.6M6.8 2.8v10.4" /></svg>;
    case 'link':
      return <svg {...common}><path d="M6.6 9.4 9.4 6.6M5.2 7.4 3.8 8.8a2.3 2.3 0 0 0 3.3 3.3l1.4-1.4M10.8 8.6l1.4-1.4a2.3 2.3 0 0 0-3.3-3.3L7.5 5.3" /></svg>;
    case 'image':
      return <svg {...common}><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.8" /><circle cx="5.6" cy="5.8" r="1" fill="currentColor" stroke="none" /><path d="m2.8 11.4 3.1-3.1 2.4 2.2 2.1-2.1 2.8 3" /></svg>;
    case 'hr':
      return <svg {...common}><path d="M2.4 8h11.2" /><path d="M5.2 4.6h5.6M5.2 11.4h5.6" strokeWidth={1.2} opacity={0.45} /></svg>;
    case 'outline':
      return <svg {...common}><path d="M2.8 4.2h10.4M4.8 8h8.4M6.8 11.8h6.4" /></svg>;
    case 'more':
      return <svg {...common}><circle cx="3.8" cy="8" r="1.15" fill="currentColor" stroke="none" /><circle cx="8" cy="8" r="1.15" fill="currentColor" stroke="none" /><circle cx="12.2" cy="8" r="1.15" fill="currentColor" stroke="none" /></svg>;
  }
}

const MODE_OPTIONS: readonly { id: MarkdownEditorMode; label: string; title: string }[] = [
  { id: 'live', label: '实时', title: '所见即所得实时排版（光标落入显示源码）' },
  { id: 'split', label: '分栏', title: '左侧源码与右侧实时渲染并排对照' },
  { id: 'source', label: '源码', title: '纯净 Markdown 语法高亮源码模式' },
];

const CodeMirrorMarkdown = forwardRef<HTMLTextAreaElement, CodeMirrorMarkdownProps>(function CodeMirrorMarkdown({
  id,
  className,
  'aria-label': ariaLabel = '纸笺正文',
  placeholder = '写下正文… 输入 / 打开快捷插入菜单，支持 Ctrl+V 粘贴截图',
  value,
  text,
  textStyles = [],
  start = 0,
  maxLength,
  disabled = false,
  readOnly = false,
  writeText,
  onEdit,
  toolbarActions,
  wikiTargets = [],
  onOpenWikiLink,
  renderPreview,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  onBlur,
  onFocus,
}, externalRef) {
  const { showToast } = useAppConfirmation();
  const editorRootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [editorWidth, setEditorWidth] = useState(640);
  const [lightboxImage, setLightboxImage] = useState<LightboxImageItem | null>(null);
  const [activeSelection, setActiveSelection] = useState<{ from: number; to: number }>({ from: 0, to: 0 });
  const [mode, setMode] = useState<MarkdownEditorMode>(() => {
    try {
      const saved = localStorage.getItem('edgenote-md-editor-mode');
      if (saved === 'live' || saved === 'source' || saved === 'split') return saved;
    } catch { /* ignore */ }
    return 'live';
  });
  useEffect(() => {
    try { localStorage.setItem('edgenote-md-editor-mode', mode); } catch { /* ignore */ }
  }, [mode]);
  useLayoutEffect(() => {
    const el = editorRootRef.current;
    if (!el) return;
    const sync = () => setEditorWidth(el.clientWidth || 640);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // 双重防线：阻止文件选择器取消时的原生 cancel 事件冒泡到外层 <dialog>
  useEffect(() => {
    const input = fileInputRef.current;
    if (!input) return;
    const stopCancel = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    input.addEventListener('cancel', stopCancel);
    return () => input.removeEventListener('cancel', stopCancel);
  }, []);
  const canSplit = editorWidth >= 600;
  const effectiveMode: MarkdownEditorMode = mode === 'split' && !canSplit ? 'live' : mode;
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [headingMenuOpen, setHeadingMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [slashMenu, setSlashMenu] = useState<{ from: number; query: string; index: number; top: number; left: number } | null>(null);
  const [wikiMenu, setWikiMenu] = useState<{ from: number; query: string; index: number; top: number; left: number } | null>(null);

  useEffect(() => {
    if (!headingMenuOpen && !moreMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.cm-md-dropdown')) return;
      setHeadingMenuOpen(false);
      setMoreMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setHeadingMenuOpen(false);
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [headingMenuOpen, moreMenuOpen]);

  const imageCallbacksRef = useRef<ImageWidgetCallbacks>({
    onPreview: item => setLightboxImage(item),
    onDelete: (from, to) => {
      const view = viewRef.current;
      if (!view || latestProps.current.disabled || latestProps.current.readOnly) return;
      const doc = view.state.doc;
      const safeFrom = Math.max(0, Math.min(doc.length, from));
      const safeTo = Math.max(safeFrom, Math.min(doc.length, to));
      let delFrom = safeFrom;
      let delTo = safeTo;
      const line = doc.lineAt(safeFrom);
      if (line.text.slice(0, safeFrom - line.from).trim() === '' && line.text.slice(safeTo - line.from).trim() === '') {
        delFrom = line.from;
        delTo = line.to < doc.length ? line.to + 1 : (line.from > 0 ? line.from - 1 : line.to);
        if (delTo < delFrom) {
          delFrom = Math.max(0, line.from - 1);
          delTo = line.to;
        }
      }
      view.focus();
      view.dispatch({
        changes: { from: delFrom, to: delTo, insert: '' },
        selection: EditorSelection.cursor(Math.min(delFrom, doc.length - (delTo - delFrom))),
      });
    },
    onEditSource: (from, to) => {
      const view = viewRef.current;
      if (!view) return;
      const len = view.state.doc.length;
      const safeFrom = Math.max(0, Math.min(len, from));
      const safeTo = Math.max(safeFrom, Math.min(len, to));
      view.focus();
      view.dispatch({
        selection: EditorSelection.range(safeFrom, safeTo),
        scrollIntoView: true,
      });
    },
  });

  const modeCompartment = useRef(new Compartment()).current;
  const editableCompartment = useRef(new Compartment()).current;
  const colorCompartment = useRef(new Compartment()).current;
  const placeholderCompartment = useRef(new Compartment()).current;

  const latestProps = useRef({ value, text, textStyles, start, maxLength, disabled, readOnly, writeText, onEdit, wikiTargets, onOpenWikiLink, onKeyDown, onCompositionStart, onCompositionEnd, onBlur, onFocus });
  latestProps.current = { value, text, textStyles, start, maxLength, disabled, readOnly, writeText, onEdit, wikiTargets, onOpenWikiLink, onKeyDown, onCompositionStart, onCompositionEnd, onBlur, onFocus };

  const slashRef = useRef(slashMenu);
  slashRef.current = slashMenu;
  const wikiRef = useRef(wikiMenu);
  wikiRef.current = wikiMenu;

  const isLocked = disabled || readOnly;
  const outline = useMemo(() => extractMarkdownOutline(value), [value]);
  const stats = useMemo(() => computeMarkdownStats(value), [value]);
  const slashItems = useMemo(() => slashMenu ? filterSlashCommands(slashMenu.query) : [], [slashMenu]);
  const wikiItems = useMemo(() => {
    if (!wikiMenu) return [];
    const needle = wikiMenu.query.normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
    return wikiTargets
      .filter(item => !needle || item.title.normalize('NFKC').toLocaleLowerCase('zh-CN').includes(needle))
      .slice(0, 8);
  }, [wikiMenu, wikiTargets]);

  const applyWikiTarget = useCallback((targetTitle: string) => {
    const view = viewRef.current;
    const menu = wikiRef.current;
    if (!view || !menu) return;
    const sel = view.state.selection.main;
    const insert = `[[${targetTitle}]]`;
    const maxLen = latestProps.current.maxLength;
    if (maxLen !== undefined && view.state.doc.length - (sel.head - menu.from) + insert.length > maxLen) return;
    setWikiMenu(null);
    view.focus();
    view.dispatch({
      changes: { from: menu.from, to: sel.head, insert },
      selection: EditorSelection.cursor(menu.from + insert.length),
      scrollIntoView: true,
    });
  }, []);

  const emitBodyChange = useCallback((nextBody: string) => {
    const p = latestProps.current;
    const full = p.writeText ? p.writeText(nextBody) : nextBody;
    p.onEdit(full, remapTextStyles(p.text, full, p.textStyles));
  }, []);

  const applyFormat = useCallback((action: MarkdownFormatAction) => {
    const view = viewRef.current;
    const p = latestProps.current;
    if (!view || p.disabled || p.readOnly || view.composing) return;
    const doc = view.state.doc.toString();
    const sel = view.state.selection.main;
    const edit = buildMarkdownEdit(doc, sel.from, sel.to, action);
    const nextLen = doc.length - (edit.to - edit.from) + edit.insert.length;
    if (p.maxLength !== undefined && nextLen > p.maxLength) return;
    view.focus();
    view.dispatch({
      changes: { from: edit.from, to: edit.to, insert: edit.insert },
      selection: EditorSelection.range(edit.selectionFrom, edit.selectionTo),
      scrollIntoView: true,
    });
  }, []);

  const insertImageFile = useCallback(async (file: Blob, altName = '截图') => {
    const view = viewRef.current;
    const p = latestProps.current;
    if (!view || p.disabled || p.readOnly) return;
    try {
      const dataUrl = await normalizeImageBlobToDataUrl(file);
      const assetUrl = await api.saveMarkdownImage(dataUrl);
      if (viewRef.current !== view) return;
      const safeAlt = altName.replace(/[\[\]()\r\n]/g, '').trim().slice(0, 32) || '图片';
      const sel = view.state.selection.main;
      const doc = view.state.doc;
      const needLeadBreak = sel.from > 0 && doc.sliceString(sel.from - 1, sel.from) !== '\n';
      const nextChar = sel.to < doc.length ? doc.sliceString(sel.to, sel.to + 1) : '';
      const lead = needLeadBreak ? '\n' : '';
      const trail = nextChar === '\n' ? '\n' : '\n\n';
      const snippet = `${lead}![${safeAlt}](${assetUrl})${trail}`;
      if (p.maxLength !== undefined && doc.length - (sel.to - sel.from) + snippet.length > p.maxLength) {
        showToast({ message: '正文长度已达上限，无法插入图片。', tone: 'warning' });
        return;
      }
      view.focus();
      // 光标自动落到图片下方新行，实时模式立刻隐藏源码呈现干净图片
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: snippet },
        selection: EditorSelection.cursor(sel.from + snippet.length),
        scrollIntoView: true,
      });
    } catch (reason) {
      showToast({ message: reason instanceof Error ? reason.message : String(reason), tone: 'error', durationMs: 4200 });
    }
  }, [showToast]);

  const applySlashItem = useCallback((item: SlashCommandItem) => {
    const view = viewRef.current;
    const active = slashRef.current;
    if (!view || !active) return;
    const to = view.state.selection.main.head;
    setSlashMenu(null);
    view.dispatch({
      changes: { from: active.from, to, insert: '' },
      selection: EditorSelection.cursor(active.from),
    });
    if (item.id === 'image') {
      fileInputRef.current?.click();
      return;
    }
    applyFormat(item.id);
  }, [applyFormat]);

  const applyTextStyle = useCallback((patch: TextStyle) => {
    const view = viewRef.current;
    const p = latestProps.current;
    if (!view || p.disabled || p.readOnly) return;
    const sel = view.state.selection.main;
    let rangeFrom = sel.from;
    let rangeTo = sel.to;
    if (rangeFrom === rangeTo) {
      // 无显式选区时，自动作用于当前光标所在非空行，避免点击色盘静默无响应
      const line = view.state.doc.lineAt(sel.head);
      if (!line.text.trim()) {
        showToast({ message: '请先选中文字，或把光标放在有文字的行后再选颜色。', tone: 'info' });
        return;
      }
      rangeFrom = line.from;
      rangeTo = line.to;
    }
    const nextStyles = styleSelection(
      p.text,
      p.textStyles,
      { start: p.start + rangeFrom, end: p.start + rangeTo },
      patch,
    );
    p.onEdit(p.text, nextStyles);
    view.focus();
  }, [showToast]);

  const applyColor = useCallback((color?: TextColor) => applyTextStyle({ color }), [applyTextStyle]);
  const applyBackground = useCallback((background?: TextBackground) => applyTextStyle({ background }), [applyTextStyle]);
  const clearColorAndBackground = useCallback(() => applyTextStyle({ color: undefined, background: undefined }), [applyTextStyle]);

  const activeStyleAtSelection = useMemo(() => {
    if (!textStyles.length) return { color: undefined as TextColor | undefined, background: undefined as TextBackground | undefined };
    const from = start + activeSelection.from;
    const to = start + activeSelection.to;
    const probe = from === to ? from : from;
    const hit = textStyles.find(span => span.start <= probe && span.end > probe);
    return { color: hit?.color, background: hit?.background };
  }, [textStyles, start, activeSelection]);

  // 兼容外部调用的 textarea ref（focus / selectionStart / selectionEnd / setSelectionRange）
  useImperativeHandle(externalRef, () => {
    const proxy = {
      focus: () => viewRef.current?.focus(),
      blur: () => viewRef.current?.contentDOM.blur(),
      get selectionStart() {
        return viewRef.current?.state.selection.main.from ?? 0;
      },
      get selectionEnd() {
        return viewRef.current?.state.selection.main.to ?? 0;
      },
      setSelectionRange(from: number, to: number) {
        const view = viewRef.current;
        if (!view) return;
        const len = view.state.doc.length;
        view.dispatch({
          selection: EditorSelection.range(Math.max(0, Math.min(len, from)), Math.max(0, Math.min(len, to))),
        });
      },
      get value() {
        return viewRef.current?.state.doc.toString() ?? latestProps.current.value;
      },
    };
    return proxy as unknown as HTMLTextAreaElement;
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const customKeymap = keymap.of([
      {
        key: 'Enter',
        run: view => {
          if (view.composing || latestProps.current.disabled || latestProps.current.readOnly) return false;
          const activeWiki = wikiRef.current;
          if (activeWiki) {
            const needle = activeWiki.query.normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
            const filtered = latestProps.current.wikiTargets
              .filter(item => !needle || item.title.normalize('NFKC').toLocaleLowerCase('zh-CN').includes(needle))
              .slice(0, 8);
            const picked = filtered[Math.min(activeWiki.index, Math.max(0, filtered.length - 1))];
            if (picked) {
              applyWikiTarget(picked.title);
              return true;
            }
          }
          const activeSlash = slashRef.current;
          if (activeSlash) {
            const filtered = filterSlashCommands(activeSlash.query);
            const picked = filtered[Math.min(activeSlash.index, Math.max(0, filtered.length - 1))];
            if (picked) {
              applySlashItem(picked);
              return true;
            }
          }
          const sel = view.state.selection.main;
          if (!sel.empty) return false;
          const line = view.state.doc.lineAt(sel.head);
          if (sel.head !== line.to) return false;
          const action = continueMarkdownLine(line.text);
          if (!action) return false;
          if (action.kind === 'exit') {
            view.dispatch({
              changes: { from: line.from, to: line.to, insert: '' },
              selection: EditorSelection.cursor(line.from),
            });
            return true;
          }
          const maxLen = latestProps.current.maxLength;
          if (maxLen !== undefined && view.state.doc.length + action.insert.length > maxLen) return false;
          view.dispatch({
            changes: { from: sel.head, to: sel.head, insert: action.insert },
            selection: EditorSelection.cursor(sel.head + action.insert.length),
            scrollIntoView: true,
          });
          return true;
        },
      },
      {
        key: 'ArrowDown',
        run: () => {
          const activeWiki = wikiRef.current;
          if (activeWiki) {
            const needle = activeWiki.query.normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
            const count = Math.min(8, latestProps.current.wikiTargets.filter(item => !needle || item.title.normalize('NFKC').toLocaleLowerCase('zh-CN').includes(needle)).length);
            if (!count) return false;
            setWikiMenu({ ...activeWiki, index: (activeWiki.index + 1) % count });
            return true;
          }
          const active = slashRef.current;
          if (!active) return false;
          const items = filterSlashCommands(active.query);
          if (!items.length) return false;
          setSlashMenu({ ...active, index: (active.index + 1) % items.length });
          return true;
        },
      },
      {
        key: 'ArrowUp',
        run: () => {
          const activeWiki = wikiRef.current;
          if (activeWiki) {
            const needle = activeWiki.query.normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
            const count = Math.min(8, latestProps.current.wikiTargets.filter(item => !needle || item.title.normalize('NFKC').toLocaleLowerCase('zh-CN').includes(needle)).length);
            if (!count) return false;
            setWikiMenu({ ...activeWiki, index: (activeWiki.index - 1 + count) % count });
            return true;
          }
          const active = slashRef.current;
          if (!active) return false;
          const items = filterSlashCommands(active.query);
          if (!items.length) return false;
          setSlashMenu({ ...active, index: (active.index - 1 + items.length) % items.length });
          return true;
        },
      },
      {
        key: 'Escape',
        run: () => {
          if (wikiRef.current) { setWikiMenu(null); return true; }
          if (!slashRef.current) return false;
          setSlashMenu(null);
          return true;
        },
      },
      { key: 'Tab', run: view => (view.composing ? false : indentMore(view)) },
      { key: 'Shift-Tab', run: view => (view.composing ? false : indentLess(view)) },
      { key: 'Mod-b', run: view => { if (view.composing) return false; applyFormat('bold'); return true; } },
      { key: 'Mod-i', run: view => { if (view.composing) return false; applyFormat('italic'); return true; } },
      { key: 'Mod-Shift-s', run: view => { if (view.composing) return false; applyFormat('strike'); return true; } },
      { key: 'Mod-e', run: view => { if (view.composing) return false; applyFormat('code'); return true; } },
      { key: 'Mod-k', run: view => { if (view.composing) return false; applyFormat('link'); return true; } },
      { key: 'Mod-1', run: view => { if (view.composing) return false; applyFormat('h1'); return true; } },
      { key: 'Mod-2', run: view => { if (view.composing) return false; applyFormat('h2'); return true; } },
      { key: 'Mod-3', run: view => { if (view.composing) return false; applyFormat('h3'); return true; } },
      { key: 'Mod-Shift-x', run: view => { if (view.composing) return false; applyFormat('task'); return true; } },
    ]);

    const lengthGuard = EditorState.transactionFilter.of(tr => {
      const limit = latestProps.current.maxLength;
      if (limit !== undefined && tr.docChanged && tr.newDoc.length > limit) {
        return [];
      }
      return tr;
    });

    const updateListener = EditorView.updateListener.of(update => {
      if (update.docChanged) {
        const nextDoc = update.state.doc.toString();
        if (nextDoc !== latestProps.current.value) {
          emitBodyChange(nextDoc);
        }
      }
      if (update.docChanged || update.selectionSet) {
        const currentSel = update.state.selection.main;
        setActiveSelection(prev => (prev.from === currentSel.from && prev.to === currentSel.to ? prev : { from: currentSel.from, to: currentSel.to }));
        if (latestProps.current.disabled || latestProps.current.readOnly || update.view.composing) {
          if (slashRef.current) setSlashMenu(null);
          if (wikiRef.current) setWikiMenu(null);
          return;
        }
        const sel = update.state.selection.main;
        if (!sel.empty) {
          if (slashRef.current) setSlashMenu(null);
          if (wikiRef.current) setWikiMenu(null);
          return;
        }
        const line = update.state.doc.lineAt(sel.head);
        const before = line.text.slice(0, sel.head - line.from);
        const wikiMatch = /\[\[([^\[\]\r\n|]{0,28})$/.exec(before);
        if (wikiMatch && latestProps.current.wikiTargets.length > 0) {
          const wikiStart = sel.head - wikiMatch[1].length - 2;
          const coords = update.view.coordsAtPos(sel.head);
          const hostRect = host.getBoundingClientRect();
          if (coords) {
            setSlashMenu(null);
            setWikiMenu(prev => ({
              from: wikiStart,
              query: wikiMatch[1],
              index: prev && prev.from === wikiStart && prev.query === wikiMatch[1] ? prev.index : 0,
              top: Math.max(24, coords.bottom - hostRect.top + 4),
              left: Math.max(8, Math.min(hostRect.width - 230, coords.left - hostRect.left)),
            }));
          }
          return;
        }
        if (wikiRef.current) setWikiMenu(null);
        const slashMatch = /(?:^|\s)\/([a-zA-Z0-9\u4e00-\u9fff]{0,12})$/.exec(before);
        if (slashMatch) {
          const slashStart = sel.head - slashMatch[1].length - 1;
          const coords = update.view.coordsAtPos(sel.head);
          const hostRect = host.getBoundingClientRect();
          if (coords) {
            setSlashMenu(prev => ({
              from: slashStart,
              query: slashMatch[1],
              index: prev && prev.from === slashStart && prev.query === slashMatch[1] ? prev.index : 0,
              top: Math.max(24, coords.bottom - hostRect.top + 4),
              left: Math.max(8, Math.min(hostRect.width - 210, coords.left - hostRect.left)),
            }));
          }
        } else if (slashRef.current) {
          setSlashMenu(null);
        }
      }
    });

    const domHandlers = EditorView.domEventHandlers({
      paste(event, view) {
        if (latestProps.current.disabled || latestProps.current.readOnly) return false;
        const dt = event.clipboardData;
        if (!dt) return false;
        const imageFiles: File[] = [];
        for (const item of Array.from(dt.items)) {
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) imageFiles.push(file);
          }
        }
        if (!imageFiles.length && dt.files?.length) {
          for (const file of Array.from(dt.files)) {
            if (file.type.startsWith('image/')) imageFiles.push(file);
          }
        }
        if (imageFiles.length > 0) {
          event.preventDefault();
          void (async () => {
            for (const file of imageFiles) {
              await insertImageFile(file, file.name ? file.name.replace(/\.[^.]+$/, '') : '粘贴截图');
            }
          })();
          return true;
        }
        const pasted = dt.getData('text/plain');
        const sel = view.state.selection.main;
        if (!sel.empty && pasted && isHttpUrl(pasted)) {
          const selected = view.state.doc.sliceString(sel.from, sel.to);
          if (!selected.includes('\n') && !isHttpUrl(selected)) {
            event.preventDefault();
            const insert = `[${selected}](${pasted.trim()})`;
            view.dispatch({
              changes: { from: sel.from, to: sel.to, insert },
              selection: EditorSelection.cursor(sel.from + insert.length),
            });
            return true;
          }
        }
        return false;
      },
      drop(event) {
        if (latestProps.current.disabled || latestProps.current.readOnly) return false;
        const files = event.dataTransfer?.files;
        if (!files?.length) return false;
        const imageFiles = Array.from(files).filter(f => f.type.startsWith('image/'));
        if (!imageFiles.length) return false;
        event.preventDefault();
        event.stopPropagation();
        void (async () => {
          for (const imageFile of imageFiles) {
            await insertImageFile(imageFile, imageFile.name.replace(/\.[^.]+$/, ''));
          }
        })();
        return true;
      },
      compositionstart() {
        setSlashMenu(null);
        setWikiMenu(null);
        latestProps.current.onCompositionStart?.();
      },
      compositionend() {
        latestProps.current.onCompositionEnd?.();
      },
      keydown(event) {
        latestProps.current.onKeyDown?.(event as unknown as ReactKeyboardEvent<HTMLTextAreaElement>);
      },
      mousedown(event, view) {
        if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
        const onOpen = latestProps.current.onOpenWikiLink;
        if (!onOpen) return false;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos === null) return false;
        const line = view.state.doc.lineAt(pos);
        const offset = pos - line.from;
        const pattern = /\[\[([^\[\]\r\n]+?)\]\]/g;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(line.text)) !== null) {
          const start = match.index;
          const end = start + match[0].length;
          if (offset >= start && offset <= end) {
            const raw = match[1].trim();
            const target = (raw.split('|')[0] ?? '').trim();
            if (target) {
              event.preventDefault();
              event.stopPropagation();
              onOpen(target);
              return true;
            }
          }
        }
        return false;
      },
      focus() {
        latestProps.current.onFocus?.();
      },
      blur() {
        window.setTimeout(() => {
          setSlashMenu(null);
          setWikiMenu(null);
        }, 150);
        latestProps.current.onBlur?.();
      },
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': ariaLabel,
          ...(id ? { id } : {}),
        }),
        markdown({ base: markdownLanguage, codeLanguages }),
        syntaxHighlighting(edgeNoteHighlightStyle),
        customKeymap,
        keymap.of([...defaultKeymap, ...historyKeymap]),
        lengthGuard,
        updateListener,
        domHandlers,
        modeCompartment.of(createLivePreviewPlugin(effectiveMode === 'live', isLocked, imageCallbacksRef.current)),
        editableCompartment.of([
          EditorView.editable.of(!isLocked),
          EditorState.readOnly.of(isLocked),
        ]),
        colorCompartment.of(createTextColorPlugin(textStyles, start)),
        placeholderCompartment.of(cmPlaceholder(placeholder)),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // 同步外部文本变更（切换纸笺 / 插入模板 / 恢复历史）
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (value !== current) {
      const head = Math.min(view.state.selection.main.head, value.length);
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        selection: EditorSelection.cursor(head),
      });
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: modeCompartment.reconfigure(createLivePreviewPlugin(effectiveMode === 'live', isLocked, imageCallbacksRef.current)),
    });
  }, [effectiveMode, isLocked, modeCompartment]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: editableCompartment.reconfigure([
        EditorView.editable.of(!isLocked),
        EditorState.readOnly.of(isLocked),
      ]),
    });
  }, [isLocked, editableCompartment]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: colorCompartment.reconfigure(createTextColorPlugin(textStyles, start)),
    });
  }, [textStyles, start, colorCompartment]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: placeholderCompartment.reconfigure(cmPlaceholder(placeholder)),
    });
  }, [placeholder, placeholderCompartment]);

  const jumpToHeading = (offset: number) => {
    const view = viewRef.current;
    if (!view) return;
    const pos = Math.max(0, Math.min(view.state.doc.length, offset));
    view.focus();
    view.dispatch({
      selection: EditorSelection.cursor(pos),
      scrollIntoView: true,
    });
  };

  const handlePreviewCheckboxToggle = useCallback((taskIndex: number) => {
    if (latestProps.current.disabled || latestProps.current.readOnly) return;
    const next = toggleTaskCheckboxAtIndex(latestProps.current.value, taskIndex);
    if (next !== null) emitBodyChange(next);
  }, [emitBodyChange]);

  return <div ref={editorRootRef} className={['cm-md-editor', className].filter(Boolean).join(' ')} data-md-mode={effectiveMode} data-disabled={disabled || undefined}>
    <div className="cm-md-toolbar" role="toolbar" aria-label="Markdown 格式工具栏">
      <div className="cm-md-toolbar-group">
        <div className="cm-md-dropdown">
          <button type="button" className="cm-md-btn cm-md-btn-caret" title="标题级别 (Ctrl+1/2/3)" aria-label="标题级别"
            aria-expanded={headingMenuOpen} disabled={isLocked}
            onMouseDown={e => e.preventDefault()}
            onClick={() => { setMoreMenuOpen(false); setHeadingMenuOpen(v => !v); }}>
            <ToolbarGlyph kind="heading" /><Icon name="down" size={10} />
          </button>
          {headingMenuOpen && !isLocked && <div className="cm-md-popover" role="menu">
            {([['h1', 'H1 一级标题', 'Ctrl+1'], ['h2', 'H2 二级标题', 'Ctrl+2'], ['h3', 'H3 三级标题', 'Ctrl+3']] as const).map(([act, label, key]) =>
              <button key={act} type="button" role="menuitem" onMouseDown={e => e.preventDefault()}
                onClick={() => { setHeadingMenuOpen(false); applyFormat(act); }}>
                <span className="cm-md-popover-label">{label}</span><kbd>{key}</kbd>
              </button>)}
          </div>}
        </div>
        <button type="button" className="cm-md-btn" title="加粗 (Ctrl+B)" aria-label="加粗" disabled={isLocked}
          onMouseDown={e => e.preventDefault()} onClick={() => applyFormat('bold')}><ToolbarGlyph kind="bold" /></button>
        <button type="button" className="cm-md-btn cm-md-btn-compact-hide" title="斜体 (Ctrl+I)" aria-label="斜体" disabled={isLocked}
          onMouseDown={e => e.preventDefault()} onClick={() => applyFormat('italic')}><ToolbarGlyph kind="italic" /></button>
        <button type="button" className="cm-md-btn" title="任务清单 (Ctrl+Shift+X)" aria-label="任务清单" disabled={isLocked}
          onMouseDown={e => e.preventDefault()} onClick={() => applyFormat('task')}><ToolbarGlyph kind="task" /></button>
        <button type="button" className="cm-md-btn" title="项目列表" aria-label="项目列表" disabled={isLocked}
          onMouseDown={e => e.preventDefault()} onClick={() => applyFormat('list')}><ToolbarGlyph kind="bullet" /></button>
        <button type="button" className="cm-md-btn cm-md-btn-compact-hide" title="行内代码 (Ctrl+E)" aria-label="行内代码" disabled={isLocked}
          onMouseDown={e => e.preventDefault()} onClick={() => applyFormat('code')}><ToolbarGlyph kind="inlineCode" /></button>
        <button type="button" className="cm-md-btn cm-md-btn-compact-hide" title="插入本地图片（或直接 Ctrl+V 粘贴截图）" aria-label="插入图片" disabled={isLocked}
          onMouseDown={e => e.preventDefault()} onClick={() => fileInputRef.current?.click()}><ToolbarGlyph kind="image" /></button>
        <TextColorPicker label="文字颜色与高亮" disabled={isLocked}
          value={activeStyleAtSelection.color} background={activeStyleAtSelection.background}
          onColor={applyColor} onBackground={applyBackground} onClear={clearColorAndBackground} />
        <div className="cm-md-dropdown">
          <button type="button" className="cm-md-btn" title="更多格式（删除线、代码块、表格、引用、链接、分割线）" aria-label="更多格式"
            aria-expanded={moreMenuOpen} disabled={isLocked}
            onMouseDown={e => e.preventDefault()}
            onClick={() => { setHeadingMenuOpen(false); setMoreMenuOpen(v => !v); }}>
            <ToolbarGlyph kind="more" />
          </button>
          {moreMenuOpen && !isLocked && <div className="cm-md-popover cm-md-popover-more" role="menu">
            <button type="button" role="menuitem" className="cm-md-popover-compact-only" onMouseDown={e => e.preventDefault()}
              onClick={() => { setMoreMenuOpen(false); applyFormat('italic'); }}>
              <span className="cm-md-popover-label"><ToolbarGlyph kind="italic" /><span>斜体</span></span><kbd>Ctrl+I</kbd>
            </button>
            <button type="button" role="menuitem" className="cm-md-popover-compact-only" onMouseDown={e => e.preventDefault()}
              onClick={() => { setMoreMenuOpen(false); applyFormat('code'); }}>
              <span className="cm-md-popover-label"><ToolbarGlyph kind="inlineCode" /><span>行内代码</span></span><kbd>Ctrl+E</kbd>
            </button>
            <button type="button" role="menuitem" className="cm-md-popover-compact-only" onMouseDown={e => e.preventDefault()}
              onClick={() => { setMoreMenuOpen(false); fileInputRef.current?.click(); }}>
              <span className="cm-md-popover-label"><ToolbarGlyph kind="image" /><span>插入图片</span></span>
            </button>
            {([
              ['strike', 'strike', '删除线', 'Ctrl+Shift+S'],
              ['codeblock', 'codeBlock', '代码块', ''],
              ['ordered', 'ordered', '编号列表', ''],
              ['quote', 'quote', '引用块', ''],
              ['table', 'table', '插入表格', ''],
              ['link', 'link', '插入链接', 'Ctrl+K'],
              ['hr', 'hr', '插入分割线', ''],
            ] as const).map(([act, glyph, label, key]) =>
              <button key={act} type="button" role="menuitem" onMouseDown={e => e.preventDefault()}
                onClick={() => { setMoreMenuOpen(false); applyFormat(act); }}>
                <span className="cm-md-popover-label"><ToolbarGlyph kind={glyph} /><span>{label}</span></span>
                {key && <kbd>{key}</kbd>}
              </button>)}
          </div>}
        </div>
      </div>

      <div className="cm-md-toolbar-right">
        {outline.length > 0 && <button type="button" className="cm-md-btn cm-md-outline-toggle" aria-pressed={outlineOpen}
          title={`切换文档大纲（${outline.length} 个标题）`} aria-label={`文档大纲，共 ${outline.length} 个标题`}
          onClick={() => setOutlineOpen(v => !v)}>
          <ToolbarGlyph kind="outline" /><span className="cm-md-outline-count">{outline.length}</span>
        </button>}
        <div className="cm-md-mode-switch" role="group" aria-label="编辑模式">
          {MODE_OPTIONS.filter(opt => opt.id !== 'split' || canSplit).map(opt => <button key={opt.id} type="button"
            aria-pressed={effectiveMode === opt.id} title={opt.title}
            onClick={() => setMode(opt.id)}>{opt.label}</button>)}
        </div>
        {toolbarActions && <div className="cm-md-toolbar-actions">{toolbarActions}</div>}
      </div>
    </div>

    <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (files.length > 0) {
          void (async () => {
            for (const file of files) {
              await insertImageFile(file, file.name.replace(/\.[^.]+$/, ''));
            }
          })();
        }
      }} />

    <div className="cm-md-workspace" data-has-outline={(outlineOpen && outline.length > 0) || undefined}>
      {outlineOpen && outline.length > 0 && <aside className="cm-md-outline" aria-label="文档大纲">
        <div className="cm-md-outline-title">大纲</div>
        <ul>
          {outline.map((heading, idx) => <li key={`${heading.line}-${idx}`} style={{ paddingInlineStart: `${(heading.level - 1) * 10}px` }}>
            <button type="button" onClick={() => jumpToHeading(heading.offset)} title={heading.text}>{heading.text}</button>
          </li>)}
        </ul>
      </aside>}

      <div className="cm-md-pane-host">
        <div ref={hostRef} className="cm-md-codemirror-host" />
        {slashMenu && slashItems.length > 0 && <div className="cm-md-slash-menu" role="listbox" aria-label="快捷插入菜单"
          style={{ top: slashMenu.top, left: slashMenu.left }}>
          {slashItems.map((item, idx) => <button key={item.id} type="button" role="option"
            aria-selected={idx === Math.min(slashMenu.index, slashItems.length - 1)}
            onMouseDown={e => { e.preventDefault(); applySlashItem(item); }}>
            <span className="cm-md-slash-badge">{item.badge}</span>
            <span className="cm-md-slash-copy"><strong>{item.label}</strong><small>{item.hint}</small></span>
          </button>)}
        </div>}
        {wikiMenu && wikiItems.length > 0 && <div className="cm-md-slash-menu cm-md-wiki-menu" role="listbox" aria-label="插入双链纸笺"
          style={{ top: wikiMenu.top, left: wikiMenu.left }}>
          {wikiItems.map((item, idx) => <button key={item.id} type="button" role="option"
            aria-selected={idx === Math.min(wikiMenu.index, wikiItems.length - 1)}
            onMouseDown={e => { e.preventDefault(); applyWikiTarget(item.title); }}>
            <span className="cm-md-slash-badge">[[</span>
            <span className="cm-md-slash-copy"><strong>{item.title}</strong><small>回车插入双链</small></span>
          </button>)}
        </div>}
      </div>

      {effectiveMode === 'split' && renderPreview && <div className="cm-md-split-preview" role="region" aria-label="实时预览">
        {value.trim() ? renderPreview(value, handlePreviewCheckboxToggle) : <p className="cm-md-split-empty">在左侧书写 Markdown，右侧即时呈现排版。</p>}
      </div>}
    </div>

    <footer className="cm-md-status">
      <span>{stats.words} 字</span>
      {stats.tasksTotal > 0 && <span className="cm-md-status-tasks">待办 {stats.tasksDone}/{stats.tasksTotal}</span>}
      <span className="cm-md-status-tip">输入 / 快捷插入 · [[ 双链 · Ctrl+V 贴图</span>
    </footer>
    <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
  </div>;
});

export default CodeMirrorMarkdown;
