import { forwardRef, lazy, memo, Suspense, useEffect, useId, useRef, useState } from 'react';
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { invoke } from '@tauri-apps/api/core';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import * as api from './api';
import { FormattedTextarea, StyledText, TextColorPicker, textSpanCssProps } from './TextFormatting';
import { remapTextStyles, selectionHasStyle, styleSelection, textareaDocument, type TextStyleSpan } from './text-styles';
import { markPaperColors } from './markdown-colors';
import { toggleTaskCheckboxAtIndex } from './markdown-editor-ops';
import { transformWikiLinksWithStyles } from './wiki-links';
import { ImageLightbox } from './ImageLightbox';
import type { BodyFormat } from './types';
import './paper-markdown.css';

const LazyCodeMirrorMarkdown = lazy(() => import('./CodeMirrorMarkdown'));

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
  const titleCss = textSpanCssProps(titleColor);
  return <><div className="paper-title-field"><input type="text" aria-label="纸笺标题" placeholder="纸笺标题" {...inputProps}
    data-text-color={titleCss['data-text-color']}
    style={titleColor ? { ...inputProps.style, ...(titleCss.style ?? { color: 'var(--chosen-text-color)' }) } : inputProps.style}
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
const markdownUrl = (url: string, key: string) => {
  if (key === 'href' && url.startsWith('edgenote-wiki://')) return url;
  if (key === 'href' && /^#[a-z0-9_:.-]+$/i.test(url)) return url;
  if (key === 'src' && (url.startsWith('edgenote-asset://') || url.startsWith('data:image/'))) return url;
  return httpLink(url);
};

function MarkdownLocalImage({ src, alt }: { src?: string; alt?: string }) {
  const [resolved, setResolved] = useState<string | null>(() => {
    if (!src) return null;
    if (src.startsWith('data:image/')) return src;
    return api.peekMarkdownImage(src) ?? null;
  });
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!src) return;
    if (src.startsWith('data:image/')) {
      setResolved(src);
      setFailed(false);
      return;
    }
    if (!src.startsWith('edgenote-asset://')) return;
    const hit = api.peekMarkdownImage(src);
    if (hit) {
      setResolved(hit);
      setFailed(false);
      return;
    }
    let alive = true;
    setFailed(false);
    void api.readMarkdownImage(src).then(dataUrl => {
      if (alive) setResolved(dataUrl);
    }).catch(() => {
      if (alive) setFailed(true);
    });
    return () => { alive = false; };
  }, [src]);

  if (!src || (!src.startsWith('edgenote-asset://') && !src.startsWith('data:image/'))) {
    return <span className="paper-markdown-img-fallback">{alt?.trim() ? `[图片：${alt}]` : '[图片]'}</span>;
  }
  if (failed) {
    return <span className="paper-markdown-img-fallback">{alt?.trim() ? `[图片附件缺失：${alt}]` : '[图片附件缺失]'}</span>;
  }
  if (!resolved) {
    return <span className="paper-markdown-img-loading">载入图片…</span>;
  }
  return <>
    <button type="button" className="paper-markdown-img-trigger" title="点击放大查看高清原图"
      onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setZoomed(true); }}>
      <img src={resolved} alt={alt || '纸笺图片'} loading="lazy" onError={() => setFailed(true)} />
      <span className="paper-markdown-img-zoom-hint" aria-hidden="true">点击放大</span>
    </button>
    <ImageLightbox image={zoomed ? { src: resolved, alt: alt || '纸笺图片' } : null} onClose={() => setZoomed(false)} />
  </>;
}

function MarkdownCodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);
  const codeNode = Array.isArray(children) ? children[0] : children;
  const className = (codeNode && typeof codeNode === 'object' && 'props' in codeNode
    ? (codeNode as { props?: { className?: string } }).props?.className : '') ?? '';
  const langMatch = /language-([a-z0-9_-]+)/i.exec(className);
  const lang = langMatch?.[1] ?? '';

  const copyCode = () => {
    const raw = preRef.current?.innerText ?? '';
    if (!raw) return;
    void navigator.clipboard?.writeText(raw).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  };

  return <div className="paper-code-block">
    <div className="paper-code-bar">
      <span className="paper-code-lang">{lang || '代码'}</span>
      <button type="button" className="paper-code-copy" onPointerDown={e => e.stopPropagation()} onClick={copyCode}>
        {copied ? '已复制' : '复制'}
      </button>
    </div>
    <pre ref={preRef}>{children}</pre>
  </div>;
}

export const MarkdownContent = memo(function MarkdownContent({ value, textStyles, start = 0, onToggleTask, onOpenWikiLink }: {
  value: string;
  textStyles?: readonly TextStyleSpan[];
  start?: number;
  onToggleTask?: (taskIndex: number) => void;
  onOpenWikiLink?: (targetTitle: string) => void;
}) {
  const prefix = `paper-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}-`;
  const [linkError, setLinkError] = useState(false);
  const { markdown: renderedValue, textStyles: mappedStyles } = transformWikiLinksWithStyles(value, textStyles, start);
  const hasStyledSpans = mappedStyles?.some(span => (span.color || span.background) && span.end > start);
  let taskCursor = 0;
  return <div className="paper-markdown">
    <Markdown remarkPlugins={markdownPlugins} rehypePlugins={hasStyledSpans && mappedStyles ? [[markPaperColors, mappedStyles, start]] : undefined}
      remarkRehypeOptions={{ clobberPrefix: prefix, footnoteLabel: '脚注', footnoteBackLabel: '返回引用' }}
      urlTransform={markdownUrl} components={{
        a({ href, id, title, 'aria-label': label, 'aria-describedby': description, children }) {
          if (!href) return <span>{children}</span>;
          if (href.startsWith('edgenote-wiki://')) {
            const targetTitle = decodeURIComponent(href.slice('edgenote-wiki://'.length));
            return <button type="button" className="paper-wiki-link" data-wiki-target={targetTitle}
              title={onOpenWikiLink ? `打开关联纸笺：${targetTitle}` : `关联纸笺：${targetTitle}`}
              onPointerDown={event => event.stopPropagation()}
              onClick={event => {
                event.stopPropagation();
                onOpenWikiLink?.(targetTitle);
              }}>{children}</button>;
          }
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
        img({ src, alt }) { return <MarkdownLocalImage src={src} alt={alt} />; },
        pre({ children }) { return <MarkdownCodeBlock>{children}</MarkdownCodeBlock>; },
        input({ type, checked, ...rest }) {
          if (type !== 'checkbox') return <input type={type} {...rest} />;
          const idx = taskCursor++;
          if (!onToggleTask) return <input type="checkbox" checked={Boolean(checked)} readOnly disabled />;
          return <input type="checkbox" className="paper-markdown-checkbox" checked={Boolean(checked)}
            onPointerDown={e => e.stopPropagation()}
            onChange={e => { e.stopPropagation(); onToggleTask(idx); }} />;
        },
      }}>{renderedValue}</Markdown>
    {linkError && <p role="status" className="paper-markdown-error">无法打开链接。</p>}
  </div>;
});

export function PaperBody({ text, textStyles, bodyFormat, className, onToggleTask, onOpenWikiLink }: {
  text: string;
  textStyles?: TextStyleSpan[];
  bodyFormat?: 'markdown';
  className?: string;
  onToggleTask?: (nextFullText: string, nextStyles: TextStyleSpan[]) => void;
  onOpenWikiLink?: (targetTitle: string) => void;
}) {
  const { title, bodyStart, body } = paperTextParts(text);
  const handleToggle = onToggleTask && bodyFormat === 'markdown'
    ? (taskIndex: number) => {
        const nextBody = toggleTaskCheckboxAtIndex(body, taskIndex);
        if (nextBody === null) return;
        const nextFull = nextBody ? `${title}\n${nextBody}` : title;
        onToggleTask(nextFull, remapTextStyles(text, nextFull, textStyles ?? []));
      }
    : undefined;
  return <div className={className}>
    {bodyFormat === 'markdown' ? <MarkdownContent value={body} textStyles={textStyles} start={bodyStart}
      onToggleTask={handleToggle} onOpenWikiLink={onOpenWikiLink} /> :
      <StyledText text={text} textStyles={textStyles} start={bodyStart} />}
  </div>;
}

type MarkdownEditorProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  text: string; textStyles?: TextStyleSpan[]; start?: number; writeText?: (value: string) => string;
  onEdit: PaperTextProps['onEdit'];
  toolbarActions?: ReactNode;
  wikiTargets?: readonly { id: string; title: string }[];
  onOpenWikiLink?: (targetTitle: string) => void;
};

export const MarkdownTextarea = forwardRef<HTMLTextAreaElement, MarkdownEditorProps>(function MarkdownTextarea({
  value, text, textStyles = [], start = 0, writeText, onEdit, toolbarActions, wikiTargets, onOpenWikiLink,
  maxLength, disabled, readOnly,
  onKeyDown, onCompositionStart, onCompositionEnd, onBlur, onFocus, id, className, placeholder, 'aria-label': ariaLabel,
}, externalRef) {
  return <Suspense fallback={<div className="paper-markdown-loading" aria-busy="true">正在载入 Markdown 编辑器…</div>}>
    <LazyCodeMirrorMarkdown
      ref={externalRef}
      id={id}
      className={className}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      text={text}
      textStyles={textStyles}
      start={start}
      maxLength={maxLength}
      disabled={disabled}
      readOnly={readOnly}
      writeText={writeText}
      onEdit={onEdit}
      toolbarActions={toolbarActions}
      wikiTargets={wikiTargets}
      onOpenWikiLink={onOpenWikiLink}
      onKeyDown={onKeyDown}
      onCompositionStart={() => onCompositionStart?.({} as never)}
      onCompositionEnd={() => onCompositionEnd?.({} as never)}
      onBlur={() => onBlur?.({} as never)}
      onFocus={() => onFocus?.({} as never)}
      renderPreview={(md, toggleTask) => (
        <MarkdownContent value={md} textStyles={textStyles} start={start} onToggleTask={toggleTask} onOpenWikiLink={onOpenWikiLink} />
      )}
    />
  </Suspense>;
});

type BodyProps = PaperTextProps & Omit<MarkdownEditorProps, 'value' | 'maxLength' | 'writeText' | 'start'> & {
  bodyFormat?: 'markdown';
  onEnableMarkdown?: () => void;
};

export const PaperBodyEditor = forwardRef<HTMLTextAreaElement, BodyProps>(function PaperBodyEditor({
  text: rawText, textStyles = [], bodyFormat, maxLength = 20000, onEdit, onEnableMarkdown, toolbarActions, wikiTargets, onOpenWikiLink, ...textareaProps
}, ref) {
  const { text, styles } = textareaDocument(rawText, textStyles, 0);
  const { title, body, bodyStart } = paperTextParts(text);
  const bodyLimit = Math.max(0, maxLength - bodyStart);
  const write = (value: string) => value || bodyStart <= text.length ? `${title}\n${value}` : title;
  const props = { 'aria-label': '纸笺正文', placeholder: '写下正文…', ...textareaProps, maxLength: bodyLimit };
  if (bodyFormat === 'markdown') return <MarkdownTextarea {...props} ref={ref} value={body} text={text} textStyles={styles}
    start={bodyStart} writeText={value => value ? `${title}\n${value}` : title} onEdit={onEdit} toolbarActions={toolbarActions}
    wikiTargets={wikiTargets} onOpenWikiLink={onOpenWikiLink} />;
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
