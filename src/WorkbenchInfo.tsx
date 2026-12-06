/// <reference types="vite/client" />
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { version } from '../package.json';
import changelog from '../CHANGELOG.md?raw';
import { Icon } from './icons';
import './workbench-info.css';

function extractVersionToken(title: string): string | undefined {
  return /^v?(\d+\.\d+\.\d+(?:-[\w.]+)?)\b/.exec(title.trim())?.[1];
}

function compareReleaseTitles(a: string, b: string): number {
  const parse = (title: string) => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)\b/.exec(title.trim());
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  };
  const va = parse(a);
  const vb = parse(b);
  if (!va || !vb) return 0;
  return vb[0] - va[0] || vb[1] - va[1] || vb[2] - va[2];
}

const releases = changelog.split(/^## /m).slice(1).map(section => {
  const [summary, ...topics] = section.split(/^### /m);
  const parse = (text: string) => {
    const [title, ...lines] = text.trim().split(/\r?\n/);
    return { title, versionToken: extractVersionToken(title), items: lines.filter(line => line.startsWith('- ')).map(line => line.slice(2)) };
  };
  return { ...parse(summary), topics: topics.map(parse).filter(topic => topic.items.length) };
}).filter(release => release.items.length || release.topics.length)
  .sort((a, b) => compareReleaseTitles(a.title, b.title));

const releasesPerPage = 7;
const releasePageCount = Math.ceil(releases.length / releasesPerPage);

function ChangesList({ items }: { items: string[] }) {
  return items.length ? <ul>{items.map(item => <li key={item}>{item}</li>)}</ul> : null;
}

function WorkbenchChanges() {
  const contentId = useId();
  const content = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const firstRelease = page * releasesPerPage;

  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [page]);

  function goToPage(next: number) {
    if (next >= 0 && next < releasePageCount) setPage(next);
  }

  return <div className="workbench-info-changes">
    <div ref={content} id={contentId} className="workbench-info-content" role="region" tabIndex={0} aria-label="各版本变更">
      <div className="workbench-releases">
        {releases.slice(firstRelease, firstRelease + releasesPerPage).map(({ title, versionToken, items, topics }, index) => {
          const isCurrent = versionToken === version;
          const defaultOpen = isCurrent || (firstRelease === 0 && index === 0);
          return <details className="workbench-release" key={title} data-current={isCurrent || undefined} open={defaultOpen}>
            <summary><span>{title}</span>{isCurrent && <small className="workbench-release-current">当前版本</small>}</summary>
            <ChangesList items={items} />
            {topics.map(topic => <details className="workbench-release-topic" key={topic.title}>
              <summary>{topic.title}</summary>
              <ChangesList items={topic.items} />
            </details>)}
          </details>;
        })}
        {!releases.length && <p className="workbench-release-empty">暂无版本更新记录</p>}
      </div>
    </div>
    {releasePageCount > 1 && <nav className="workbench-release-pages" aria-label="版本更新记录分页">
      <span role="status">第 {page + 1} 页 / 共 {releasePageCount} 页 · 共 {releases.length} 个版本</span>
      <div>
        <button type="button" aria-controls={contentId} aria-disabled={page === 0}
          onClick={() => goToPage(page - 1)}>上一页</button>
        <button type="button" aria-controls={contentId} aria-disabled={page === releasePageCount - 1}
          onClick={() => goToPage(page + 1)}>下一页</button>
      </div>
    </nav>}
  </div>;
}

const guideTopics = [
  { name: '快速记录', icon: 'pencil', title: '先把这件事记下来', steps: [
    <><strong>打开快记</strong>在纸笺面板点「＋」，或按 <kbd>Ctrl+Alt+N</kbd>。也可右击 Windows 托盘中的悬笺图标，选「快速记录」。</>,
    <><strong>写下标题和正文</strong>第一行写标题，用 <kbd>Shift+Enter</kbd> 换行补充正文。输入完后点「存入纸笺」。</>,
    <><strong>安排后续跟进</strong>需要跟进时选为待办。加上日期后，可在「今日纸笺」或对应的月历日期里查看。</>,
  ], hint: '从悬笺球打开纸笺面板后，可以拖动左上角的圆点移动面板。' },
  { name: '查找与阅读', icon: 'search', title: '找回一张纸笺', steps: [
    <><strong>在当前页面搜</strong>先打开所在分类或月历，再按 <kbd>Ctrl+F</kbd> 搜索当前范围。</>,
    <><strong>忘了位置就全局找</strong>按 <kbd>Ctrl+Alt+F</kbd>，或从托盘打开「全局快速定位」。搜标题、正文或视图名，用 <kbd>↑</kbd> <kbd>↓</kbd> 选结果，按 <kbd>Enter</kbd> 跳转。</>,
    <><strong>找标签和归档</strong>在全局定位中输入 <kbd>#标签</kbd> 可只搜标签。要找已归档的纸笺，勾选「含归档」。</>,
    <><strong>阅读或继续编辑</strong>在列表点「查看正文」阅读和复制内容。需要修改时点「编辑正文」，也可聚焦相应纸笺后按 <kbd>F4</kbd>。</>,
  ] },
  { name: '分类与视图', icon: 'filter', title: '把每天都看的清单留在手边', steps: [
    <><strong>用分类分开存放</strong>在纸笺看板左栏选「分类」，点「新建分类」。拖动分类右侧的拖柄可调整顺序。</>,
    <><strong>筛出想看的清单</strong>点「筛选」。例如选「待办」「未完成」和「未来七天（含今天）」，点「应用筛选」看结果。</>,
    <><strong>保存这组条件</strong>点「保存为视图」并命名。左栏切到「常用视图」即可回到这份清单，结果会随纸笺变化。</>,
    <><strong>调整已有视图</strong>点侧栏的「管理视图」，可以编辑条件、改名、排序或删除。排在前四位的视图会显示在侧栏。</>,
  ] },
  { name: '纸笺模板', icon: 'copy', title: '为重复写作准备一份模板', steps: [
    <><strong>准备模板</strong>打开「设置 → 纸笺模板」新建模板。模板名称用于查找，纸笺标题和多行正文可以分开填写。</>,
    <><strong>固定常用模板</strong>勾选「设为常用」，选择器会把它放在前面。已有纸笺可从卡片的更多菜单「另存为模板」。</>,
    <><strong>套用到草稿</strong>在快记、月历或新建纸笺时选择模板。空白草稿套用标题、正文和预设项目。编辑已有纸笺时，「插入模板」只插入模板正文。</>,
    <><strong>确认后再保存</strong>套用后可以继续编辑草稿。以后修改或删除模板，已创建的纸笺仍会保留原样。</>,
  ] },
  { name: '月历与提醒', icon: 'calendar', title: '把纸笺排到具体的一天', steps: [
    <><strong>查看一天的安排</strong>在「月历」点击日期。也可以用方向键换日，按 <kbd>Tab</kbd> 进入当天详情。</>,
    <><strong>快填并核对日期</strong>在详情底部输入，确认日期后点「添加到月历」。开始输入后日期会锁定，需要挪到别天时点「改为选中日期」。</>,
    <><strong>设置到点提醒</strong>编辑纸笺时展开「截止与提醒」，选日期和具体时刻，再打开「截止时提醒」。重复规则也在这里设置。</>,
    <><strong>处理重复待办</strong>勾选只完成本次。调整日期时可以仅修改本次排期，也可以修改整个重复系列。</>,
  ], hint: '收起窗口后，悬笺仍在托盘运行并继续提醒。完全退出、休眠或关机期间没有弹窗。重新运行后可处理尚未完成的到期提醒，常规重复事项只补最近一期。' },
  { name: '周回顾', icon: 'clock', title: '回看进展，安排下一周', steps: [
    <><strong>选择回顾周期</strong>在「今日纸笺」点「周回顾」，选择本周或上周。</>,
    <><strong>展开分组，处理原纸笺</strong>展开「已记录完成」或「仍需处理」，点击条目定位原纸笺。处理后点「返回周回顾」继续。</>,
    <><strong>把复盘写成纸笺</strong>点「写周回顾」打开预填好的编辑器，写完后保存。</>,
  ], hint: '旧资料库缺少完成日期的周会标注「当周尚未记录实际完成日期」。' },
  { name: '数据与备份', icon: 'drive', title: '备份或恢复当前资料库', steps: [
    <><strong>确认正在使用的资料库</strong>打开「设置 → 数据与备份」，查看「当前数据目录」。</>,
    <><strong>导出备份文件</strong>点「导出备份」，把 JSON 文件存到容易找到的位置。</>,
    <><strong>预览并恢复备份</strong>点「选择备份文件…」，核对预览后确认恢复。当前资料会先保存为恢复前备份。</>,
  ], hint: '如果磁盘写入异常，可在这里用「导出救援文件」保存当前内容。' },
] as const;

function WorkbenchGuide({ onClose, onOpenDataSettings }: { onClose: () => void; onOpenDataSettings?: () => void }) {
  const id = useId();
  const [active, setActive] = useState(0);

  return <div className="workbench-info-guide">
    <div role="tablist" aria-label="说明主题" aria-orientation="vertical" className="workbench-guide-nav" onKeyDown={event => {
      const count = guideTopics.length;
      const next = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (active + 1) % count
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (active - 1 + count) % count
        : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      setActive(next);
      event.currentTarget.querySelectorAll('button')[next]?.focus();
    }}>
      {guideTopics.map((topic, index) => <button type="button" role="tab" key={topic.name} id={`${id}-tab-${index}`}
        aria-controls={`${id}-topic-${index}`} aria-selected={active === index} tabIndex={active === index ? 0 : -1}
        onClick={() => setActive(index)}><Icon name={topic.icon} size={16} />{topic.name}</button>)}
    </div>
    {guideTopics.map((topic, index) => <div key={topic.name} id={`${id}-topic-${index}`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`}
      className="workbench-guide-topic" hidden={active !== index}>
      <div className="workbench-info-content workbench-guide-steps" tabIndex={0}>
        <h3>{topic.title}</h3>
        <ol>{topic.steps.map((step, stepIndex) => <li key={stepIndex}>{step}</li>)}</ol>
        {'hint' in topic && <p className="workbench-guide-hint"><Icon name="book" size={15} />{topic.hint}</p>}
      </div>
    </div>)}
    <footer className="workbench-guide-footer">
      {guideTopics[active]?.icon === 'drive' && onOpenDataSettings && <button type="button" className="plain-button workbench-guide-settings" onClick={onOpenDataSettings}>
        前往数据与备份<Icon name="arrow" size={15} />
      </button>}
      <button type="button" className="primary-button" onClick={onClose}>我知道了</button>
    </footer>
  </div>;
}

export default function WorkbenchInfo({ page, trigger, onClose, onOpenDataSettings }: {
  page: 'changes' | 'guide';
  trigger: HTMLButtonElement;
  onClose: () => void;
  onOpenDataSettings?: () => void;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const changes = page === 'changes';
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    close.current?.focus({ preventScroll: true });
    return () => {
      node.close();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [trigger]);

  return <dialog ref={dialog} className="workbench-info" data-info-page={page} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="workbench-info-sheet">
      <header>
        {changes && <span aria-hidden="true"><Icon name="clock" size={20} /></span>}
        <div><h2 id={heading}>{changes ? '版本更新记录' : '使用说明'}</h2>
          {changes && <p>应用版本 {version}</p>}
        </div>
        <button ref={close} type="button" className="icon-button" aria-label={changes ? '关闭版本更新记录' : '关闭使用说明'} onClick={onClose}><Icon name="close" size={17} /></button>
      </header>
      {changes ? <WorkbenchChanges /> : <WorkbenchGuide onClose={onClose} onOpenDataSettings={onOpenDataSettings} />}
    </div>
  </dialog>;
}
