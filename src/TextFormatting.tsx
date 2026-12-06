import { forwardRef, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { remapTextStyles, sameTextStyles, selectionHasStyle, styleSelection, textareaDocument, textColors,
  type TextColor, type TextSelection, type TextStyle, type TextStyleSpan } from './text-styles';
import './text-formatting.css';

export function TextColorPicker({ label, value, disabled, onColor }: {
  label: string; value?: TextColor; disabled?: boolean; onColor: (color?: TextColor) => void;
}) {
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLSpanElement>(null);
  const menuId = useId();
  useLayoutEffect(() => {
    const popup = menu.current;
    const anchor = trigger.current;
    if (!open || !popup || !anchor) return;
    // A wrapped toolbar may put the trigger at the left edge of a narrow window.
    const position = () => {
      const field = anchor.getBoundingClientRect();
      const container = anchor.closest('dialog,[role="dialog"]')?.getBoundingClientRect();
      const left = Math.max(4, container?.left ?? 0) + 4;
      const right = Math.min(innerWidth - 4, container?.right ?? innerWidth) - 4;
      const x = Math.max(left, Math.min(field.right, right) - popup.offsetWidth);
      popup.style.left = (x - field.left) + 'px';
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) { if (!host.current?.contains(event.target as Node)) setOpen(false); }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
    }
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', escape, true); };
  }, [open]);
  function choose(color?: TextColor) {
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
    onColor(color);
  }
  return <span className="paper-color-picker" ref={host}
    onBlur={e => { if (e.relatedTarget && !host.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
    <button type="button" className="plain-button paper-color-trigger" aria-label={label} aria-expanded={open && !disabled}
      aria-controls={open && !disabled ? menuId : undefined} ref={trigger} disabled={disabled}
      title={disabled ? (label === '标题颜色' ? '填写标题后可选色' : '选中正文文字后可选色') : label}
      onMouseDown={e => e.preventDefault()} onClick={() => setOpen(!open)}>
      <span className="paper-color-letter" aria-hidden="true">A<i data-text-color={value}/></span>
    </button>
    {open && !disabled && <span ref={menu} id={menuId} className="paper-color-menu" role="group" aria-label={label+'选项'}>
      {([['', '默认字色'], ...Object.entries(textColors)] as const).map(([tone, name]) =>
        <button type="button" className="plain-button paper-ink-swatch" key={tone} title={name} aria-label={name}
          aria-pressed={value === (tone || undefined)} onMouseDown={e => e.preventDefault()} onClick={() => choose(tone as TextColor || undefined)}>
          <i aria-hidden="true" data-text-color={tone || undefined}/></button>)}
      <button type="button" className="plain-button paper-ink-default"
        onMouseDown={e => e.preventDefault()} onClick={() => choose()}>恢复默认</button>
    </span>}
  </span>;
}

export function StyledText({ text, textStyles, start = 0, end = text.length }: {
  text: string; textStyles?: readonly TextStyleSpan[]; start?: number; end?: number;
}) {
  const parts = [];
  let cursor = start;
  for (const span of textStyles ?? []) {
    if (span.start >= end) break;
    if (span.end <= cursor) continue;
    const from = Math.max(span.start, cursor);
    const to = Math.min(span.end, end);
    if (cursor < from) parts.push(text.slice(cursor, from));
    parts.push(<span key={from} data-text-color={span.color} data-text-bold={span.bold || undefined}
      data-text-italic={span.italic || undefined}>{text.slice(from, to)}</span>);
    cursor = to;
  }
  if (cursor < end) parts.push(text.slice(cursor, end));
  return <>{parts}</>;
}

type DocumentState = { text: string; styles: TextStyleSpan[] };
type Step = { before: DocumentState; after: DocumentState; selection: TextSelection };
type FormatterProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  text: string;
  textStyles?: TextStyleSpan[];
  start?: number;
  showToolbar?: boolean;
  toolbarActions?: ReactNode;
  markdownTools?: ReactNode;
  writeText?: (value: string) => string;
  onEdit: (text: string, styles: TextStyleSpan[]) => void;
};

const inkLayoutProperties = [
  'color', 'direction', 'fontFamily', 'fontFeatureSettings', 'fontKerning', 'fontSize', 'fontStretch',
  'fontStyle', 'fontSynthesis', 'fontVariant', 'fontVariationSettings', 'fontWeight', 'letterSpacing', 'lineHeight',
  'overflowWrap', 'paddingBottom', 'paddingLeft', 'paddingRight', 'paddingTop', 'tabSize', 'textAlign',
  'textIndent', 'textTransform', 'unicodeBidi', 'whiteSpace', 'wordBreak', 'wordSpacing',
] as const;

function alignInk(input: HTMLTextAreaElement, ink: HTMLDivElement) {
  const computed = getComputedStyle(input);
  for (const property of inkLayoutProperties) ink.style[property] = computed[property];
  ink.style.top = `${input.offsetTop + input.clientTop}px`;
  ink.style.left = `${input.offsetLeft + input.clientLeft}px`;
  ink.style.width = `${input.clientWidth}px`;
  ink.style.height = `${input.clientHeight}px`;
  if (input.wrap === 'off') ink.style.whiteSpace = 'pre';
  ink.scrollTop = input.scrollTop;
  ink.scrollLeft = input.scrollLeft;
}

export const FormattedTextarea = forwardRef<HTMLTextAreaElement, FormatterProps>(function FormattedTextarea({
  value: rawValue, text: rawText, textStyles: rawStyles = [], start: rawStart = 0, showToolbar = true, toolbarActions, markdownTools, children, writeText, onEdit,
  onCompositionStart, onCompositionEnd, disabled, ...textareaProps
}, externalRef) {
  const { text, styles: textStyles, start } = textareaDocument(rawText, rawStyles, rawStart);
  const value = rawValue.replace(/\r\n?/g, '\n');
  const input = useRef<HTMLTextAreaElement | null>(null);
  const ink = useRef<HTMLDivElement | null>(null);
  const beforeInput = useRef<{ selection: TextSelection; inputType: string }>();
  const composition = useRef<{ state: DocumentState; selection: TextSelection }>();
  const history = useRef<{ undo: Step[]; redo: Step[] }>({ undo: [], redo: [] });
  const [selected, setSelected] = useState<TextSelection>({ start: 0, end: 0 });
  const [composing, setComposing] = useState(false);
  const selectedWord = selected.start < selected.end;
  const canFormat = !disabled && !textareaProps.readOnly && !textareaProps.hidden && selectedWord;
  const visibleStyles = textStyles.filter(span => span.end > start && span.start < start + value.length);
  const showInk = visibleStyles.length > 0 && !composing && !textareaProps.hidden;

  // Keep the actual textarea for selection, keyboard editing and Windows IME. The ink layer
  // paints formatting over the same text area and stays outside interaction and accessibility.
  useLayoutEffect(() => {
    if (input.current && ink.current) alignInk(input.current, ink.current);
  });
  useLayoutEffect(() => {
    if (!showInk || !input.current || !ink.current) return;
    const node = input.current;
    const layer = ink.current;
    const sync = () => alignInk(node, layer);
    const resize = new ResizeObserver(sync);
    resize.observe(node);
    document.fonts?.addEventListener('loadingdone', sync);
    return () => {
      resize.disconnect();
      document.fonts?.removeEventListener('loadingdone', sync);
    };
  }, [showInk]);

  function selection(node: HTMLTextAreaElement): TextSelection {
    return { start: start + node.selectionStart, end: start + node.selectionEnd };
  }

  useEffect(() => {
    const node = input.current;
    if (!node) return;
    function capture(event: Event) {
      const range = selection(node!);
      // Chromium reports these offsets before applying the native edit.
      const kind = (event as InputEvent).inputType ?? '';
      beforeInput.current = { selection: range, inputType: kind };
    }
    node.addEventListener('beforeinput', capture);
    return () => node.removeEventListener('beforeinput', capture);
  }, [start]);

  function remember(before: DocumentState, after: DocumentState, range: TextSelection) {
    if (before.text === after.text && sameTextStyles(before.styles, after.styles)) return;
    history.current.undo = [...history.current.undo.slice(-31), { before, after, selection: range }];
    history.current.redo = [];
  }

  function undo(redo: boolean) {
    const source = redo ? history.current.redo : history.current.undo;
    const target = redo ? history.current.undo : history.current.redo;
    const step = source.at(-1);
    if (!step) return false;
    const current = redo ? step.before : step.after;
    if (current.text !== text || !sameTextStyles(current.styles, textStyles)) return false;
    const next = redo ? step.after : step.before;
    source.pop();
    target.push(step);
    onEdit(next.text, next.styles);
    const node = input.current;
    requestAnimationFrame(() => {
      if (node !== input.current || !node) return;
      node.setSelectionRange(step.selection.start - start, step.selection.end - start);
      setSelected(selection(node));
    });
    return true;
  }

  function applyStyle(patch: TextStyle) {
    const node = input.current;
    if (!node || disabled || textareaProps.readOnly || composition.current) return;
    const range = selection(node);
    if (range.start >= range.end) return;
    const next = styleSelection(text, textStyles, range, patch);
    remember({ text, styles: textStyles }, { text, styles: next }, range);
    onEdit(text, next);
    setSelected(range);
    node.focus({ preventScroll: true });
    node.setSelectionRange(range.start - start, range.end - start);
  }

  function setStyle(field: 'bold' | 'italic') {
    if (input.current) applyStyle({ [field]: !selectionHasStyle(textStyles, selection(input.current), field, true) });
  }

  return <div className={markdownTools ? 'formatted-editor paper-markdown-editor' : 'formatted-editor'} data-format-toolbar={showToolbar}>
    {(showToolbar || toolbarActions) && <div className="text-format-controls" role="group"
      aria-label={toolbarActions ? '正文工具' : '正文格式'} title={selectedWord || toolbarActions ? undefined : '先选中文字，再设置格式'}>
      {markdownTools ? !textareaProps.hidden && <>{markdownTools}<TextColorPicker label="文字颜色" disabled={!canFormat}
        value={(Object.keys(textColors) as TextColor[]).find(color => selectionHasStyle(textStyles, selected, 'color', color))}
        onColor={color => applyStyle({ color })} /></> : showToolbar && <>
      <button type="button" className="plain-button text-format-bold" title="加粗（Ctrl+B）" aria-label="加粗" disabled={!canFormat}
        aria-pressed={selectionHasStyle(textStyles, selected, 'bold', true)} onMouseDown={event => event.preventDefault()} onClick={() => setStyle('bold')}>B</button>
      <button type="button" className="plain-button text-format-italic" title="斜体（Ctrl+I）" aria-label="斜体" disabled={!canFormat}
        aria-pressed={selectionHasStyle(textStyles, selected, 'italic', true)} onMouseDown={event => event.preventDefault()} onClick={() => setStyle('italic')}>I</button>
      <div className="text-format-swatches" role="group" aria-label="文字颜色">
        {([['default', '默认字色'], ...Object.entries(textColors)] as [TextColor | 'default', string][]).map(([color, label]) => {
          const tone = color === 'default' ? undefined : color;
          const pressed = tone ? selectionHasStyle(textStyles, selected, 'color', tone)
            : selectedWord && !textStyles.some(span => span.color && span.end > selected.start && span.start < selected.end);
          return <button type="button" className="plain-button text-format-color" key={color} title={label} aria-label={label}
            aria-pressed={pressed} disabled={!canFormat} onMouseDown={event => event.preventDefault()}
            onClick={() => applyStyle({ color: tone })}><i data-text-color={tone} /></button>;
        })}
      </div>
      <button type="button" className="plain-button" title="清除格式" aria-label="清除格式" disabled={!canFormat}
        onMouseDown={event => event.preventDefault()} onClick={() => applyStyle({ bold: false, italic: false, color: undefined })}>Tx</button>
      </>}
      {toolbarActions && <div className="text-format-actions">{toolbarActions}</div>}
    </div>}
    <textarea {...textareaProps} data-text-format-live={showInk || undefined} ref={node => {
      input.current = node;
      if (typeof externalRef === 'function') externalRef(node);
      else if (externalRef) externalRef.current = node;
    }} value={value} disabled={disabled}
      onSelect={event => {
        setSelected(selection(event.currentTarget));
        textareaProps.onSelect?.(event);
      }}
      onScroll={event => {
        if (ink.current) {
          ink.current.scrollTop = event.currentTarget.scrollTop;
          ink.current.scrollLeft = event.currentTarget.scrollLeft;
        }
        textareaProps.onScroll?.(event);
      }}
      onCompositionStart={event => {
        setComposing(true);
        composition.current = { state: { text, styles: textStyles }, selection: selection(event.currentTarget) };
        onCompositionStart?.(event);
      }} onCompositionEnd={event => {
        const saved = composition.current;
        composition.current = undefined;
        setComposing(false);
        if (saved) remember(saved.state, { text, styles: textStyles }, saved.selection);
        onCompositionEnd?.(event);
      }} onBlur={event => {
        if (composition.current) {
          composition.current = undefined;
          setComposing(false);
        }
        textareaProps.onBlur?.(event);
      }} onChange={event => {
        const nextText = (writeText ? writeText(event.currentTarget.value) : event.currentTarget.value).replace(/\r\n?/g, '\n');
        const previous = composition.current?.state ?? { text, styles: textStyles };
        const before = beforeInput.current;
        const next = remapTextStyles(previous.text, nextText, previous.styles, composition.current?.selection ?? before?.selection, before?.inputType);
        if (!composition.current) remember(previous, { text: nextText, styles: next }, before?.selection ?? selection(event.currentTarget));
        beforeInput.current = undefined;
        onEdit(nextText, next);
        setSelected(selection(event.currentTarget));
      }} onKeyDown={event => {
        textareaProps.onKeyDown?.(event);
        if (event.defaultPrevented || event.nativeEvent.isComposing || composition.current || event.altKey || !(event.ctrlKey || event.metaKey)) return;
        const key = event.key.toLowerCase();
        if (!markdownTools && (key === 'b' || key === 'i')) { event.preventDefault(); setStyle(key === 'b' ? 'bold' : 'italic'); }
        if ((key === 'z' || key === 'y') && undo(key === 'y' || event.shiftKey)) event.preventDefault();
      }} />
    {showInk && <div className="text-format-ink" ref={ink} aria-hidden="true">
      <StyledText text={value} textStyles={visibleStyles.map(span => ({ ...span, start: span.start - start, end: span.end - start }))} />
      {value.endsWith('\n') ? '\u200b' : null}
    </div>}
    {children}
  </div>;
});
