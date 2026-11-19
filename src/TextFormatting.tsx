import { forwardRef, useEffect, useId, useRef, useState, type TextareaHTMLAttributes } from 'react';
import { remapTextStyles, sameTextStyles, selectionHasStyle, styleSelection, textareaDocument, textColors,
  type TextColor, type TextSelection, type TextStyle, type TextStyleSpan } from './text-styles';
import './text-formatting.css';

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
  writeText?: (value: string) => string;
  onEdit: (text: string, styles: TextStyleSpan[]) => void;
};

export const FormattedTextarea = forwardRef<HTMLTextAreaElement, FormatterProps>(function FormattedTextarea({
  value: rawValue, text: rawText, textStyles: rawStyles = [], start: rawStart = 0, writeText, onEdit, onCompositionStart, onCompositionEnd, disabled, ...textareaProps
}, externalRef) {
  const { text, styles: textStyles, start } = textareaDocument(rawText, rawStyles, rawStart);
  const value = rawValue.replace(/\r\n?/g, '\n');
  const input = useRef<HTMLTextAreaElement | null>(null);
  const beforeInput = useRef<{ selection: TextSelection; inputType: string }>();
  const composition = useRef<{ state: DocumentState; selection: TextSelection }>();
  const history = useRef<{ undo: Step[]; redo: Step[] }>({ undo: [], redo: [] });
  const [selected, setSelected] = useState<TextSelection>({ start: 0, end: 0 });
  const [expanded, setExpanded] = useState(true);
  const previewId = useId();
  const selectedWord = selected.start < selected.end;
  const canFormat = !disabled && selectedWord;
  const visibleStyles = textStyles.filter(span => span.end > start && span.start < start + value.length);
  const preview = expanded && visibleStyles.length > 0;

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
    if (!node || disabled || composition.current) return;
    const range = selection(node);
    if (range.start >= range.end) return;
    const next = styleSelection(text, textStyles, range, patch);
    remember({ text, styles: textStyles }, { text, styles: next }, range);
    onEdit(text, next);
    setSelected(range);
    setExpanded(true);
    node.focus({ preventScroll: true });
    node.setSelectionRange(range.start - start, range.end - start);
  }

  function setStyle(field: 'bold' | 'italic') {
    if (input.current) applyStyle({ [field]: !selectionHasStyle(textStyles, selection(input.current), field, true) });
  }

  return <div className="formatted-editor">
    <div className="text-format-controls" role="group" aria-label="正文格式" title={selectedWord ? undefined : '先选中文字，再设置格式'}>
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
      {visibleStyles.length > 0 && !preview && <button type="button" className="plain-button text-format-preview-toggle" aria-expanded={false}
        onClick={() => setExpanded(true)}>预览格式</button>}
    </div>
    <textarea {...textareaProps} ref={node => {
      input.current = node;
      if (typeof externalRef === 'function') externalRef(node);
      else if (externalRef) externalRef.current = node;
    }} value={value} disabled={disabled}
      onSelect={event => setSelected(selection(event.currentTarget))}
      onCompositionStart={event => {
        composition.current = { state: { text, styles: textStyles }, selection: selection(event.currentTarget) };
        onCompositionStart?.(event);
      }} onCompositionEnd={event => {
        const saved = composition.current;
        composition.current = undefined;
        if (saved) remember(saved.state, { text, styles: textStyles }, saved.selection);
        onCompositionEnd?.(event);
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
        if (key === 'b' || key === 'i') { event.preventDefault(); setStyle(key === 'b' ? 'bold' : 'italic'); }
        if ((key === 'z' || key === 'y') && undo(key === 'y' || event.shiftKey)) event.preventDefault();
      }} />
    {preview && <div className="text-format-preview" id={previewId} aria-label="格式预览">
      <header><span>格式预览</span><button type="button" className="plain-button text-format-preview-toggle" aria-expanded={true}
        aria-controls={previewId} onClick={() => setExpanded(false)}>收起</button></header>
      <StyledText text={text} textStyles={visibleStyles} start={start} end={start + value.length} />
    </div>}
  </div>;
});
