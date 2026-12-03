import { forwardRef, memo, useId, useRef, useState } from 'react';
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { invoke } from '@tauri-apps/api/core';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import * as api from './api';
import { Icon, StitchIcon } from './icons';
import { FormattedTextarea, StyledText, TextColorPicker } from './TextFormatting';
import { remapTextStyles, selectionHasStyle, styleSelection, textareaDocument, type TextStyleSpan } from './text-styles';
import { markPaperColors } from './markdown-colors';
import type { BodyFormat } from './types';
import './paper-markdown.css';

export function paperTextParts(text: string) {
  const newline = /\r\n?|\n/.exec(text);
  const end = newline?.index ?? text.length;
  const bodyStart = end + (newline?.[0].length ?? 1);
  return { title: text.slice(0, end), body: text.slice(bodyStart), bodyStart };
}

export function canSavePaperText(text: string, format?: BodyFormat) {
  // Saved drafts from the combined editor may still have blank lines before the title.
  return Boolean((format === 'markdown' ? paperTextParts(text).title : text).trim());
}

// 模板使用整篇纸笺的光标，正文输入框提供的是正文内的下标。
export function templateInsertOffset(text: string, field: 'title' | 'body', bodyInput: HTMLTextAreaElement | null) {
  if (field === 'title' || !bodyInput) return undefined;
  const normalized = textareaDocument(text, [], 0).text;
  return paperTextParts(normalized).bodyStart + bodyInput.selectionEnd;
}

type PaperTextProps = {
  text: string;
  textStyles?: TextStyleSpan[];
  maxLength?: number;
  onEdit: (text: string, styles: TextStyleSpan[]) => void;
};

type TitleProps = PaperTextProps & { bodyFormat?: BodyFormat } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'maxLength' | 'type'>;

export const PaperTitleInput = forwardRef<HTMLInputElement, TitleProps>(function PaperTitleInput({
  text: rawText, textStyles = [], bodyFormat, onEdit, maxLength = 20000, className, ...inputProps
}, ref) {
  const hintId = useId();
  const { text, styles } = textareaDocument(rawText, textStyles, 0);
  const { title, body } = paperTextParts(text);
  const color = styles[0]?.color;
  const titleColor = color && selectionHasStyle(styles, {start: 0, end: title.length}, 'color', color) ? color : undefined;
  const missingTitle = bodyFormat === 'markdown' && !title.trim() && Boolean(body.trim());
  const suffix = text.slice(title.length);
  const titleLimit = Math.max(title.length, Math.min(120, maxLength - suffix.length));
  return <><div className="paper-title-field"><input type="text" aria-label="纸笺标题" placeholder="纸笺标题" {...inputProps} data-text-color={titleColor}
    style={titleColor ? {...inputProps.style, color: 'var(--chosen-text-color)'} : inputProps.style}
    aria-invalid={missingTitle || undefined} aria-describedby={missingTitle ? hintId : undefined}
    className={['paper-title-input', className].filter(Boolean).join(' ')} ref={ref} value={title}
    maxLength={titleLimit} onChange={event => {
      const nextTitle = event.currentTarget.value;
      const next = nextTitle + suffix;
      const remapped = remapTextStyles(text, next, styles);
      onEdit(next, titleColor ? styleSelection(next, remapped, {start: 0, end: nextTitle.length}, {color: titleColor}) : remapped);
    }} />
    <TextColorPicker label="标题颜色" value={titleColor} disabled={!title || inputProps.disabled || inputProps.readOnly}
      onColor={color => onEdit(text, styleSelection(text, styles, {start: 0, end: title.length}, {color}))} /></div>
    {missingTitle && <small id={hintId} className="paper-title-required" role="status">请先填写纸笺标题。</small>}</>;
});

function httpLink(url: string) {
  if (!/^https?:\/\//i.test(url)) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.hostname && !parsed.username && !parsed.password ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

const markdownPlugins = [remarkGfm];
const markdownUrl = (url: string, key: string) => key === 'href' && /^#[a-z0-9_:.-]+$/i.test(url)
  ? url : httpLink(url);

export const MarkdownContent = memo(function MarkdownContent({ value, textStyles, start = 0 }: {
  value: string; textStyles?: readonly TextStyleSpan[]; start?: number;
}) {
  const prefix = `paper-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}-`;
  const [linkError, setLinkError] = useState(false);
  return <div className="paper-markdown">
    <Markdown remarkPlugins={markdownPlugins} rehypePlugins={textStyles?.some(span => span.color && span.end > start) ? [[markPaperColors, textStyles, start]] : undefined}
      remarkRehypeOptions={{ clobberPrefix: prefix, footnoteLabel: '脚注', footnoteBackLabel: '返回引用' }}
      urlTransform={markdownUrl} components={{
        a({ href, id, title, 'aria-label': label, 'aria-describedby': description, children }) {
          if (!href) return <span>{children}</span>;
          if (href.startsWith('#')) return href.startsWith(`#${prefix}`) ? <a href={href} id={id} title={title}
            aria-label={label} aria-describedby={description} onPointerDown={event => event.stopPropagation()} onClick={event => {
            event.preventDefault();
            document.getElementById(href.slice(1))?.scrollIntoView({ block: 'nearest' });
          }}>{children}</a> : <span>{children}</span>;
          return <a href={href} title={title} target="_blank" rel="noreferrer noopener" onPointerDown={event => event.stopPropagation()} onClick={event => {
            if (!api.isDesktop) return;
            event.preventDefault();
            setLinkError(false);
            void invoke('open_markdown_link', { target: href }).catch(() => setLinkError(true));
          }}>{children}</a>;
        },
        img({ alt }) { return <span>{alt?.trim() ? `[图片：${alt}]` : '[图片]'}</span>; },
      }}>{value}</Markdown>
    {linkError && <p role="status" className="paper-markdown-error">无法打开链接。</p>}
  </div>;
});

export function PaperBody({ text, textStyles, bodyFormat, className }: {
  text: string;
  textStyles?: TextStyleSpan[];
  bodyFormat?: 'markdown';
  className?: string;
}) {
  const { bodyStart, body } = paperTextParts(text);
  return <div className={className}>
    {bodyFormat === 'markdown' ? <MarkdownContent value={body} textStyles={textStyles} start={bodyStart} /> :
      <StyledText text={text} textStyles={textStyles} start={bodyStart} />}
  </div>;
}

type MarkdownAction = 'heading' | 'bold' | 'italic' | 'list' | 'ordered' | 'task' | 'quote' | 'code' | 'link' | 'table';

const markdownActions: { action: MarkdownAction; label: string; mark: ReactNode }[] = [
  { action: 'heading', label: '小标题', mark: <strong>#</strong> },
  { action: 'bold', label: '加粗', mark: <b>B</b> },
  { action: 'italic', label: '斜体', mark: <i>I</i> },
  { action: 'list', label: '项目列表', mark: <Icon name="list" size={16} /> },
  { action: 'ordered', label: '编号列表', mark: <span>1.</span> },
  { action: 'task', label: '任务清单', mark: <Icon name="check" size={16} /> },
  { action: 'quote', label: '引用', mark: <span>❞</span> },
  { action: 'code', label: '代码', mark: <span>&lt;/&gt;</span> },
  { action: 'link', label: '链接', mark: <Icon name="link" size={16} /> },
  { action: 'table', label: '插入表格', mark: <StitchIcon name="grid" size={16} /> },
];

function markdownEdit(value: string, start: number, end: number, action: MarkdownAction) {
  const selection = value.slice(start, end);
  if (action === 'table') {
    // 表格是独立段落，插在当前行（或选区末行）之后，保留原文并选中新表头。
    const lineEnd = value.indexOf('\n', end > start && value[end - 1] === '\n' ? end - 1 : end);
    const position = lineEnd < 0 ? value.length : lineEnd;
    const before = value.slice(0, position);
    const after = value.slice(position);
    const prefix = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const suffix = after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
    const table = '| 项目 | 说明 |\n| --- | --- |\n| 待填写 | 待填写 |';
    const headerStart = position + prefix.length + 2;
    return { start: position, end: position, replacement: prefix + table + suffix, selectionStart: headerStart, selectionEnd: headerStart + 2 };
  }
  if (action === 'link') {
    const label = selection || '链接文字';
    const replacement = `[${label}](https://)`;
    return { start, end, replacement, selectionStart: start + label.length + 3, selectionEnd: start + replacement.length - 1 };
  }
  if (action === 'bold' || action === 'italic' || (action === 'code' && !selection.includes('\n'))) {
    const mark = action === 'bold' ? '**' : action === 'italic' ? '*' : '`';
    if (selection && value.slice(start - mark.length, start) === mark && value.slice(end, end + mark.length) === mark) {
      return { start: start - mark.length, end: end + mark.length, replacement: selection,
        selectionStart: start - mark.length, selectionEnd: end - mark.length };
    }
    const middle = selection || (action === 'code' ? '代码' : '文字');
    return { start, end, replacement: mark + middle + mark,
      selectionStart: start + mark.length, selectionEnd: start + mark.length + middle.length };
  }

  const lineStart = start > 0 ? value.lastIndexOf('\n', start - 1) + 1 : 0;
  const nextBreak = value.indexOf('\n', Math.max(start, end - 1));
  const lineEnd = nextBreak < 0 ? value.length : nextBreak;
  const lines = value.slice(lineStart, lineEnd);
  if (action === 'code') {
    const longest = Math.max(2, ...Array.from(lines.matchAll(/`+/g), match => match[0].length));
    const fence = '`'.repeat(longest + 1);
    return { start: lineStart, end: lineEnd, replacement: `${fence}\n${lines}\n${fence}`,
      selectionStart: lineStart + fence.length + 1, selectionEnd: lineEnd + fence.length + 1 };
  }
  const prefixes = { heading: '## ', task: '- [ ] ', list: '- ', quote: '> ' };
  const label = action === 'heading' ? '小标题' : action === 'quote' ? '引用文字' : '列表项';
  const content = (lines || label).split('\n');
  const output = content.map((line, index) => {
    if (!line.trim()) return line;
    const prefix = action === 'ordered' ? `${index + 1}. ` : prefixes[action];
    return line.startsWith(prefix) ? line : prefix + line;
  });
  const replacement = output.join('\n');
  const firstPrefix = output[0].length - content[0].length;
  return { start: lineStart, end: lineEnd, replacement,
    selectionStart: lineStart + firstPrefix, selectionEnd: lineStart + replacement.length };
}

type MarkdownEditorProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  text: string; textStyles?: TextStyleSpan[]; start?: number; writeText?: (value: string) => string;
  onEdit: PaperTextProps['onEdit'];
  toolbarActions?: ReactNode;
};

export const MarkdownTextarea = forwardRef<HTMLTextAreaElement, MarkdownEditorProps>(function MarkdownTextarea({
  value, text, textStyles = [], start = 0, writeText, onEdit, toolbarActions, maxLength, disabled, readOnly, onKeyDown, onCompositionStart, onCompositionEnd,
  ...textareaProps
}, externalRef) {
  const input = useRef<HTMLTextAreaElement | null>(null);
  const composing = useRef(false);
  const [preview, setPreview] = useState(false);
  const format = (action: MarkdownAction) => {
    const node = input.current;
    if (!node || composing.current || disabled || readOnly || preview) return;
    const change = markdownEdit(value, node.selectionStart, node.selectionEnd, action);
    const next = value.slice(0, change.start) + change.replacement + value.slice(change.end);
    if (maxLength !== undefined && next.length > maxLength) return;
    node.focus({ preventScroll: true });
    node.setSelectionRange(change.start, change.end);
    // Use the native edit history when the WebView supports it.
    if (!document.execCommand('insertText', false, change.replacement)) {
      const full = writeText ? writeText(next) : next;
      onEdit(full, remapTextStyles(text, full, textStyles));
    }
    requestAnimationFrame(() => {
      if (node === input.current) node.setSelectionRange(change.selectionStart, change.selectionEnd);
    });
  };
  return <FormattedTextarea {...textareaProps} value={value} text={text} textStyles={textStyles} start={start}
    writeText={writeText} onEdit={onEdit} maxLength={maxLength} disabled={disabled} readOnly={readOnly} hidden={preview}
    markdownTools={markdownActions.map(({action, label, mark}) =>
      <button key={action} type="button" className="plain-button" aria-label={label} title={label}
        disabled={disabled || readOnly || preview} onMouseDown={event => event.preventDefault()} onClick={() => format(action)}>
        {mark}</button>)}
    toolbarActions={<><button type="button" className="plain-button paper-markdown-preview-toggle" aria-pressed={preview} disabled={disabled}
      onClick={() => {
        if (composing.current) return;
        setPreview(!preview);
        if (preview) requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
      }}>{preview ? '返回编辑' : '预览'}</button>{toolbarActions}</>}
      ref={node => {
        input.current = node;
        if (typeof externalRef === 'function') externalRef(node);
        else if (externalRef) externalRef.current = node;
      }}
      onCompositionStart={event => { composing.current = true; onCompositionStart?.(event); }}
      onCompositionEnd={event => { composing.current = false; onCompositionEnd?.(event); }}
      onKeyDown={event => {
        onKeyDown?.(event);
        if (event.defaultPrevented || event.nativeEvent.isComposing || composing.current || event.altKey || !(event.ctrlKey || event.metaKey)) return;
        const key = event.key.toLowerCase();
        if (key === 'b' || key === 'i') { event.preventDefault(); format(key === 'b' ? 'bold' : 'italic'); }
      }}>
    {preview && <div className="paper-markdown-editor-preview" aria-label="正文预览" role="region" tabIndex={0}>
      {value.trim() ? <MarkdownContent value={value} textStyles={textStyles} start={start} /> : <p>还没有正文</p>}
    </div>}
  </FormattedTextarea>;
});

type BodyProps = PaperTextProps & Omit<MarkdownEditorProps, 'value' | 'maxLength' | 'writeText' | 'start'> & {
  bodyFormat?: 'markdown';
  onEnableMarkdown?: () => void;
};

export const PaperBodyEditor = forwardRef<HTMLTextAreaElement, BodyProps>(function PaperBodyEditor({
  text: rawText, textStyles = [], bodyFormat, maxLength = 20000, onEdit, onEnableMarkdown, toolbarActions, ...textareaProps
}, ref) {
  const { text, styles } = textareaDocument(rawText, textStyles, 0);
  const { title, body, bodyStart } = paperTextParts(text);
  const bodyLimit = Math.max(0, maxLength - bodyStart);
  const write = (value: string) => value || bodyStart <= text.length ? `${title}\n${value}` : title;
  const props = { 'aria-label': '纸笺正文', placeholder: '写下正文…', ...textareaProps, maxLength: bodyLimit };
  if (bodyFormat === 'markdown') return <MarkdownTextarea {...props} ref={ref} value={body} text={text} textStyles={styles}
    start={bodyStart} writeText={value => value ? `${title}\n${value}` : title} onEdit={onEdit} toolbarActions={toolbarActions} />;
  const hasLegacyFormat = styles.some(span => span.end > bodyStart && (span.bold || span.italic));
  const actions = onEnableMarkdown ? <>
    {hasLegacyFormat ? <span className="paper-legacy-format" title="这张纸笺使用旧版文字样式，继续按原样编辑。">保留原格式</span>
      : <button type="button" className="plain-button paper-enable-markdown" disabled={textareaProps.disabled || textareaProps.readOnly}
        onClick={onEnableMarkdown}>启用 Markdown</button>}
    {toolbarActions}
  </> : toolbarActions;
  return <FormattedTextarea {...props} ref={ref} value={body} text={text} start={bodyStart} textStyles={styles} writeText={write}
    toolbarActions={actions} onEdit={onEdit} />;
});
