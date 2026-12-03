import { useId, useRef, useState, type CSSProperties } from 'react';
import { FloatingBallFace } from './FloatingIslandButton';
import { staticBallSurface } from './ball-design';
import { PaperBody } from './PaperMarkdown';
import { Icon } from './icons';
import { availableContentName, readContentPack, type ContentItem } from './content-pack';
import { ballPresetLimit, type Snapshot, type V2Operation } from './types';
import catalog from './sales-pack/catalog.json';
import samples from './sales-pack/samples.json';
import './sales-content-pack.css';

const sampleItems = (samples as ContentItem[]).map(item =>
  item.kind === 'ball' ? { ...item, design: staticBallSurface(item.design) } : item);
const itemName = (item: ContentItem) => item.kind === 'ball' ? item.design.name : item.template.name;

export default function SalesContentPack({ snapshot, onApply }: {
  snapshot: Snapshot;
  onApply: (operation: V2Operation) => Promise<Snapshot>;
}) {
  const heading = useId();
  const previewHeading = useId();
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [selectedId, setSelectedId] = useState(sampleItems[0].id);
  const [pack, setPack] = useState<{ name: string; items: ContentItem[] }>();
  const [phase, setPhase] = useState<'idle' | 'deadline'>('idle');
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  const items = pack?.items ?? sampleItems;
  const content = items.find(item => item.id === selectedId) ?? items[0];
  const name = itemName(content);
  const summary = catalog.items.find(item => item.id === content.id && item.name === name)?.summary;
  const installed = content.kind === 'ball'
    ? snapshot.data.settings.ballDesigns?.find(preset => preset.id === content.id)
    : snapshot.data.templates.find(template => template.id === content.id);
  const design = content.kind === 'ball' ? content.design : undefined;
  const ballLibraryFull = (snapshot.data.settings.ballDesigns?.length ?? 0) >= ballPresetLimit;
  const shape = design?.base?.shape ?? 'circle';
  const previewSurface = design?.base?.material ?? 'paper';
  const previewOpacity = design?.base?.opacity ?? 100;
  const urgent = phase === 'deadline';
  const motionEnabled = !snapshot.data.settings.reducedMotion && snapshot.data.settings.islandMotion !== 'off';

  function choose(item: ContentItem) {
    setSelectedId(item.id);
    setPhase('idle');
    setFeedback(undefined);
  }

  async function run(action: () => Promise<string>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      setFeedback({ message: await action() });
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function save() {
    if (installed || (content.kind === 'ball' && ballLibraryFull)) return;
    void run(async () => {
      if (content.kind === 'ball') {
        const name = availableContentName((snapshot.data.settings.ballDesigns ?? []).map(preset => preset.design.name), content.design.name);
        await onApply({ type: 'saveBallDesign', id: content.id, design: { ...content.design, name }, createOnly: true });
        return '已可在「我的球面方案」使用。已有同款时保留原版本。';
      }
      const categoryId = snapshot.data.categories.some(category => category.id === content.template.categoryId) ? content.template.categoryId : null;
      const template = { ...content.template, categoryId, name: availableContentName(snapshot.data.templates.map(saved => saved.name), content.template.name) };
      await onApply({ type: 'saveTemplate', template, expectedRevision: null });
      return content.template.categoryId && !categoryId ? '已保存到「我的模板」。原分类在此资料库中不存在，已设为未分类。' : '已保存到「我的模板」。';
    });
  }

  return <section className="library-section sales-pack" aria-labelledby={heading}>
    <header className="sales-pack-header">
      <div><h2 id={heading}>导入球面与模板</h2>
        <p>打开悬笺内容包，预览后把需要的项目保存到自己的库。</p>
      </div>
      <div className="sales-pack-actions">
        <button type="button" className="plain-button sales-pack-toggle" aria-expanded={opened} aria-controls={opened ? previewHeading : undefined}
          onClick={() => { setOpened(value => !value); setFeedback(undefined); }}>
          {opened ? '收起预览' : pack ? '查看预览' : '查看示例'}
        </button>
        <input ref={input} type="file" accept=".edgenote-pack.json,.json,application/json" hidden onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          void run(async () => {
            const items = await readContentPack(file);
            setPack({ name: file.name, items });
            choose(items[0]);
            setOpened(true);
            const converted = items.filter(item => item.kind === 'ball' && item.convertedMotion).length;
            return '已打开内容包，共 ' + items.length + ' 项。' + (converted ? '其中 ' + converted + ' 个球面已提取静态外观。' : '');
          });
        }} />
        <button type="button" className="plain-button" disabled={busy} onClick={() => input.current?.click()}>
          <Icon name="archive" size={15} />打开内容包文件
        </button>
      </div>
    </header>
    {feedback && <p className="library-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    {opened && <div id={previewHeading} className="sales-pack-content">
      <div className="sales-pack-file">
        <strong>{pack?.name ?? '内置示例'}</strong>
        <small>{items.filter(item => item.kind === 'ball').length} 个球面 / {items.filter(item => item.kind === 'template').length} 个模板</small>
        {pack && <button type="button" className="plain-button" disabled={busy}
          onClick={() => { setPack(undefined); choose(sampleItems[0]); }}>返回内置示例</button>}
      </div>
      <div className="sales-pack-grid">
        <div className="sales-pack-choices">
          {(['ball', 'template'] as const).filter(kind => items.some(item => item.kind === kind)).map(kind => <section key={kind} aria-label={kind === 'ball' ? '球面' : '模板'}>
            <h3>{kind === 'ball' ? '桌面球面' : '办公模板'}</h3>
            <div>
              {items.filter(item => item.kind === kind).map(item => <button key={item.id} type="button" className="plain-button"
                disabled={busy} aria-pressed={item.id === content.id} onClick={() => choose(item)}>
                <Icon name={kind === 'ball' ? 'spark' : 'note'} size={14} />{itemName(item)}
              </button>)}
            </div>
          </section>)}
        </div>
        <section className="sales-pack-detail" aria-label={`预览${name}`}>
          <h3>{name}</h3>
          {summary && <p>{summary}</p>}
          {design && <>
            <div className="island-preview appearance-desktop-preview sales-pack-ball" data-backdrop={content.id === 'launch-ball-midnight-orbit' ? 'dark' : 'light'}
              style={{ '--island-ball-size': (design.base?.size ?? 96) + 'px', '--material-alpha': previewOpacity + '%' } as CSSProperties}>
              <div className="island-ball-frame island-preview-ball-frame" data-shape={shape} role="img"
                aria-label={name + (urgent ? '临期预览' : '日常预览')}>
                <span className="island-preview-ball island-ball-surface" data-shape={shape} data-surface={previewSurface}
                  data-ball-style={design.base?.style ?? 'paper'} data-design-surface={design.base?.showSurface === false ? 'artwork' : undefined}
                  data-activity={urgent ? 'deadline' : undefined} data-urgent={urgent || undefined}>
                  <FloatingBallFace design={design} diameter={design.base?.size ?? 96} scenario={phase} shape={shape} display="smart" count={3} totalCount={3}
                    kind={urgent ? 'deadline' : undefined} deadlinePhase={urgent ? 'deadline' : undefined}
                    timerAvailable={urgent} value={urgent ? '02:40' : 3} label={urgent ? '临近截止' : undefined}
                    subject={urgent ? '周报交付' : undefined} progress={urgent ? 160 / 300 : undefined}
                    motionEnabled={motionEnabled} surfaceOpacity={previewOpacity} />
                </span>
              </div>
            </div>
            <div className="island-settings-segments" role="group" aria-label="球面试播状态">
              <button type="button" aria-pressed={!urgent} onClick={() => setPhase('idle')}>日常</button>
              <button type="button" aria-pressed={urgent} onClick={() => setPhase('deadline')}>临近截止</button>
            </div>
          </>}
          {content.kind === 'template' && <div className="sales-pack-template">
            <PaperBody text={content.template.text} bodyFormat={content.template.bodyFormat} textStyles={content.template.textStyles} />
            {content.template.checklist.length > 0 && <div aria-label="模板待办清单">
              <strong>待办清单</strong>
              <ul>{content.template.checklist.map(step => <li key={step.id}>{step.text}</li>)}</ul>
            </div>}
            {content.example && <details><summary>看填写示例</summary>
              <PaperBody text={`示例\n${content.example}`} bodyFormat="markdown" />
            </details>}
          </div>}
          <div className="sales-pack-actions">
            {installed ? <span>{snapshot.saveError ? '当前资料库有更改尚未写入磁盘' : '已保存，保留你的版本'}</span> : <button type="button" className="plain-button"
              disabled={busy || (content.kind === 'ball' && ballLibraryFull)}
              onClick={save}>{content.kind === 'ball' ? '保存到我的球面' : '保存到我的模板'}</button>}
            {content.kind === 'ball' && <button type="button" className="primary-button" disabled={busy}
              onClick={() => void run(async () => {
                await onApply(installed ? { type: 'applyBallDesign', id: content.id }
                  : { type: 'applyBallDesign', design: content.design });
                return '球面已应用。';
              })}>{installed ? '应用已保存的球面' : '直接应用球面'}</button>}
          </div>
          {!installed && content.kind === 'ball' && ballLibraryFull && <small>已保存 24 套球面。仍可直接应用套装球面。</small>}
        </section>
      </div>
    </div>}
  </section>;
}
