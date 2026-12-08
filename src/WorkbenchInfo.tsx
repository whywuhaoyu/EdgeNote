/// <reference types="vite/client" />
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { version } from '../package.json';
import changelog from '../CHANGELOG.md?raw';
import {
  CHANGE_KIND_META,
  filterChangelogReleases,
  parseChangelog,
  tokenizeInlineMarkdown,
  type ChangeEntry,
  type ChangeKind,
} from './changelog-model';
import { Icon } from './icons';
import './workbench-info.css';

const allReleases = parseChangelog(changelog);
const releasesPerPage = 6;

function InlineMarkdownText({ text }: { text: string }) {
  const tokens = tokenizeInlineMarkdown(text);
  return <>
    {tokens.map((tok, idx) => {
      if (tok.type === 'code') return <code key={idx} className="wl-inline-code">{tok.value}</code>;
      if (tok.type === 'strong') return <strong key={idx}>{tok.value}</strong>;
      return <span key={idx}>{tok.value}</span>;
    })}
  </>;
}

function ChangeEntriesList({ entries }: { entries: readonly ChangeEntry[] }) {
  if (!entries.length) return null;
  return <ul className="wl-entry-list">
    {entries.map((entry, idx) => {
      const meta = CHANGE_KIND_META[entry.kind];
      return <li key={`${entry.kind}-${idx}`} className="wl-entry-item">
        <span className="wl-kind-badge" data-kind={entry.kind}>{meta.badge}</span>
        <span className="wl-entry-text"><InlineMarkdownText text={entry.text} /></span>
      </li>;
    })}
  </ul>;
}

const FILTER_OPTIONS: readonly { id: ChangeKind | 'all'; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'feat', label: '新增' },
  { id: 'improve', label: '优化' },
  { id: 'fix', label: '修复' },
];

function WorkbenchChanges() {
  const contentId = useId();
  const content = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<ChangeKind | 'all'>('all');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    allReleases.slice(0, 2).forEach(r => { init[r.title] = true; });
    return init;
  });

  const filtered = useMemo(
    () => filterChangelogReleases(allReleases, query, kindFilter),
    [query, kindFilter],
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / releasesPerPage));
  const safePage = Math.min(page, pageCount - 1);
  const slice = filtered.slice(safePage * releasesPerPage, safePage * releasesPerPage + releasesPerPage);
  const filtering = Boolean(query.trim()) || kindFilter !== 'all';

  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [safePage, query, kindFilter]);

  const toggleRelease = (title: string) => {
    setExpanded(prev => ({ ...prev, [title]: !prev[title] }));
  };

  return <div className="workbench-info-changes">
    <div className="wl-toolbar">
      <div className="wl-search">
        <Icon name="search" size={14} />
        <input type="search" value={query} aria-label="搜索版本记录" placeholder="搜索版本或更新关键词…"
          onChange={e => { setQuery(e.target.value); setPage(0); }} />
        {query && <button type="button" className="wl-search-clear" aria-label="清除搜索"
          onClick={() => { setQuery(''); setPage(0); }}><Icon name="close" size={12} /></button>}
      </div>
      <div className="wl-filters" role="group" aria-label="按变更类型筛选">
        {FILTER_OPTIONS.map(opt => <button key={opt.id} type="button" aria-pressed={kindFilter === opt.id}
          onClick={() => { setKindFilter(opt.id); setPage(0); }}>{opt.label}</button>)}
      </div>
    </div>

    <div ref={content} id={contentId} className="workbench-info-content wl-timeline-scroll" role="region" tabIndex={0} aria-label="版本时间轴">
      {slice.length > 0 ? <ol className="wl-timeline">
        {slice.map((release, idx) => {
          const isCurrent = release.versionToken === version;
          const isOpen = filtering || (expanded[release.title] ?? (safePage === 0 && idx === 0));
          const totalCount = release.entries.length + release.topics.reduce((n, t) => n + t.entries.length, 0);
          return <li key={release.title} className="wl-timeline-item" data-current={isCurrent || undefined} data-open={isOpen || undefined}>
            <span className="wl-timeline-node" aria-hidden="true" />
            <article className="wl-release-card">
              <button type="button" className="wl-release-header" aria-expanded={isOpen} onClick={() => toggleRelease(release.title)}>
                <div className="wl-release-heading">
                  <strong className="wl-version-num">{release.versionToken ? `v${release.versionToken}` : release.title}</strong>
                  {isCurrent && <span className="wl-current-pill">当前版本</span>}
                  {release.tag && <span className="wl-tag-pill">{release.tag}</span>}
                </div>
                <div className="wl-release-meta">
                  {release.date && <time dateTime={release.date}>{release.date}</time>}
                  <span className="wl-count-chip">{totalCount} 项</span>
                  <span className="wl-chevron" aria-hidden="true"><Icon name="down" size={14} /></span>
                </div>
              </button>

              {release.summary && <p className="wl-release-summary">{release.summary}</p>}

              {isOpen && <div className="wl-release-body">
                <ChangeEntriesList entries={release.entries} />
                {release.topics.map(topic => <div key={topic.title} className="wl-topic-block">
                  <h4>{topic.title}</h4>
                  <ChangeEntriesList entries={topic.entries} />
                </div>)}
              </div>}
            </article>
          </li>;
        })}
      </ol> : <div className="wl-empty">
        <Icon name="search" size={20} />
        <p>没有找到匹配的更新记录</p>
      </div>}
    </div>

    <nav className="workbench-release-pages" aria-label="版本更新记录分页">
      <span role="status">
        {filtered.length ? `第 ${safePage + 1} / ${pageCount} 页 · 共 ${filtered.length} 个版本` : '0 个匹配版本'}
      </span>
      {pageCount > 1 && <div>
        <button type="button" aria-controls={contentId} aria-disabled={safePage === 0}
          onClick={() => safePage > 0 && setPage(safePage - 1)}>上一页</button>
        <button type="button" aria-controls={contentId} aria-disabled={safePage >= pageCount - 1}
          onClick={() => safePage < pageCount - 1 && setPage(safePage + 1)}>下一页</button>
      </div>}
    </nav>
  </div>;
}

type GuideIconName = 'pencil' | 'layers' | 'spark' | 'note' | 'calendar' | 'drive' | 'search';

interface GuideTopic {
  id: string;
  name: string;
  icon: GuideIconName;
  title: string;
  lead: string;
  searchKeywords: string;
  steps?: { heading: string; body: ReactNode }[];
  shortcutGroups?: { group: string; rows: { keys: string[]; desc: string }[] }[];
  hint?: string;
}

const guideTopics: readonly GuideTopic[] = [
  {
    id: 'start',
    name: '一分钟上手',
    icon: 'pencil',
    title: '三形态协同，随时记录不打断思路',
    lead: '悬笺围绕「平时无打扰、记录不切屏、整理有深度」设计，由三个轻重形态无缝配合。',
    searchKeywords: '快速记录 悬笺球 灵动岛 纸笺中心 快记 拖放 顺序 排序',
    steps: [
      {
        heading: '桌面常驻入口：悬笺球或贴边胶囊',
        body: <>平时以小圆球或贴边胶囊静驻屏幕边缘。悬浮球永远与纸笺面板第 1 条待办同源，你在面板里拖动调整顺序后，球面内容会立即同步。</>,
      },
      {
        heading: '零摩擦快速记录',
        body: <>按 <kbd>Ctrl+Alt+N</kbd>、在面板点「＋」、或 <strong>中键点击悬笺球</strong> 直达快记。支持自然语言排期（如输入「明早 9 点提醒交周报」），也支持直接把网页链接或文字拖放到胶囊上。</>,
      },
      {
        heading: '打开纸笺中心做深度整理',
        body: <>需要集中整理长文档、看月历、摆画布或调整偏好时，点击「打开纸笺中心」；写完随手关闭，悬笺继续在托盘轻盈守护。</>,
      },
    ],
    hint: '从悬笺球展开纸笺面板后，可拖动左上角手柄自由移动面板位置，也可拖动外侧细边微调，或在「设置 → 外观 → 纸笺面板」中按预设与滑杆精确调整尺寸。',
  },
  {
    id: 'edge',
    name: '贴边与防误触',
    icon: 'layers',
    title: '灵动贴边美学与全场景防误触',
    lead: '面向编码、写文档、看视频与投屏演示打磨，兼顾精致视觉与零误触体验。',
    searchKeywords: '贴边 细边 液态 耳翼 毛玻璃 穿透 悬停 录屏 隐身 滚轮 显隐 停靠',
    steps: [
      {
        heading: '6px 极简细边 & 贴边液态耳翼',
        body: <>在「设置 → 停靠与展开」可开启极简 6px 细边停靠；在「外观 → 纸笺岛」开启 <strong>贴边液态内凹耳翼</strong> 后，收起边缘呈表面张力弧线，两侧透明区完全不拦截桌面点击。</>,
      },
      {
        heading: '真实桌面毛玻璃',
        body: <>在「外观 → 纸笺岛 / 悬笺球」切至磨砂或亚克力材质并开启「真实桌面毛玻璃」，可低功耗实时柔焦窗后桌面并随静止自动降频。</>,
      },
      {
        heading: '防误触三件套：鼠标穿透 / 暂停悬停 / 录屏隐身',
        body: <>按 <kbd>Ctrl+Alt+P</kbd> 一键开启鼠标穿透（文字和按钮完全不挡下层窗口）；右键胶囊或托盘可暂停悬停展开；在「运行与系统」打开「录屏与共享屏幕隐藏」可保护隐私。</>,
      },
      {
        heading: '顶边滚轮速览 & 快速显隐',
        body: <>鼠标移到顶边收起胶囊上滚动滚轮，可在「今日待办 / 完成进度 / 实时时钟」之间速切；按 <kbd>Ctrl+Alt+I</kbd> 随时显隐桌面入口。</>,
      },
    ],
    hint: '全屏看视频或玩游戏时，悬笺默认自动隐身并静默提醒，不会打断当前画面。',
  },
  {
    id: 'ball',
    name: '悬笺球与纸灵',
    icon: 'spark',
    title: '会呼吸的悬笺球、智能摘要与纸灵双眼',
    lead: '平时静谧克制，临近截止或专注时清晰醒目，悬停即现完整主题浮卡。',
    searchKeywords: '悬笺球 智能摘要 悬浮卡 纸灵 双眼 动效 专注 倒计时 右键 滚轮缩放',
    steps: [
      {
        heading: '分级智能摘要，告别全天倒计时焦虑',
        body: <>在「智能摘要」模式下，球面仅在 <strong>专注进行中、已到期/逾期、或距截止 ≤ 60 分钟</strong> 时锁定倒计时；其余常态平静展示未完成计数或纸灵表情，悬停即看主题浮卡。</>,
      },
      {
        heading: '原生主题悬浮卡',
        body: <>鼠标轻停悬笺球即可唤出与当前 13 套主题同步的圆角柔影卡片，一眼看清首条纸笺标题、优先级、排期倒计时与剩余未完成总数。</>,
      },
      {
        heading: '纸灵双眼 & 三层动效工坊',
        body: <>在「外观 → 悬笺球」开启 <strong>纸灵双眼</strong>，球面会生出跟随鼠标指针、按状态变换神态并偶尔眨眼的灵动双眼；右键球体可快速完成首项、切换球面方案或切显示模式，滚轮可直接微调球径。</>,
      },
    ],
  },
  {
    id: 'markdown',
    name: 'Markdown 与整理',
    icon: 'note',
    title: '三模 Markdown 写作、图片粘贴与多维整理',
    lead: '从一句灵感成长为带清单、代码、表格与截图的结构化笔记。',
    searchKeywords: 'Markdown 编辑器 实时预览 分栏 源码 斜杠 图片 截图 复选框 大纲 模板 视图 画布 便签 拖拽',
    steps: [
      {
        heading: '实时排版 / 左右分栏 / 纯源码三模切换',
        body: <>默认采用 Obsidian 风格的 <strong>实时排版模式</strong>（光标离开即渲染标题、粗体、引用与复选框，光标落入显示源码），也可一键切至左右分栏或纯源码，中文输入法全程零吞字。</>,
      },
      {
        heading: '高效写作手感与本地截图附件',
        body: <>输入 <kbd>/</kbd> 弹出斜杠命令菜单；列表项与待办清单回车自动续行，<kbd>Tab</kbd> 缩进；直接 <kbd>Ctrl+V</kbd> 粘贴截图或拖入图片即自动去重存入本地附件目录，点击缩略图可放大。</>,
      },
      {
        heading: '阅读态直接勾选清单 & 一键复制代码',
        body: <>在分栏预览或独立便签阅读态中，点击 Markdown 里的任务复选框会直接写回并保存；代码块右上角自带语言标签与一键复制按钮。</>,
      },
      {
        heading: '[[双链]] 知识关联、反向链接与画布自动连线',
        body: <>在 Markdown 正文中输入 <kbd>[[</kbd> 可自动补全已有纸笺标题，点击双链即可快速跳转；被其他纸笺提及的笔记会自动展示 <strong>反向链接</strong>，自由画布也会自动以虚线连接双链关联的卡片。</>,
      },
      {
        heading: '分类、常用视图、自由画布与菜单排序',
        body: <>支持拖拽调整纸笺顺序、分类顺序、以及 <strong>设置侧栏主菜单与外观子菜单顺序</strong>；常用筛选条件可存为视图，复杂想法可拖入自由画布并创建关系连线，或拆成独立便签置顶贴边。</>,
      },
    ],
  },
  {
    id: 'calendar',
    name: '月历、提醒与备份',
    icon: 'calendar',
    title: '排期提醒、周回顾与本地数据安全',
    lead: '所有纸笺、附件与配置 100% 存储在你的本机，无云端账号绑定与后台遥测。',
    searchKeywords: '月历 农历 重复 提醒 周回顾 备份 恢复 资料库 救援',
    steps: [
      {
        heading: '内嵌月历与重复待办',
        body: <>在纸笺中心切到「月历」查看每日安排与农历节气。重复待办勾选 <strong>仅完成当前一期</strong>，后续周期照常提醒；改期可单独挪动本次，也可批量调整整条重复规则。</>,
      },
      {
        heading: '本地周回顾',
        body: <>在「今日纸笺」打开「周回顾」，按本周或上周自动汇总已记录完成与仍需跟进的事项，一键定位原纸笺或直接生成复盘笔记。</>,
      },
      {
        heading: '备份、Markdown 目录导出（兼容 Obsidian）与多资料库切换',
        body: <>在「设置 → 数据与备份」可导出 JSON 备份，或一键 <strong>导出 Markdown 文件夹</strong>（含分类目录、YAML 属性、<code>INDEX.md</code> 与相对路径图片附件，可直接用 Obsidian 打开）。异常写盘时可用「导出救援文件」保底。</>,
      },
    ],
    hint: '收起窗口后悬笺在托盘持续守护提醒；关机或休眠期间不弹窗，重新启动后会温和补齐未处理的最近一期到期提醒。',
  },
  {
    id: 'shortcuts',
    name: '快捷键速查',
    icon: 'search',
    title: '全场景快捷键速查卡',
    lead: '用键盘完成高频操作，全局热键均可在「设置 → 运行与系统」或托盘核对状态。',
    searchKeywords: '快捷键 热键 Ctrl Alt F1 F4 键盘 穿透 显隐 快记 快搜 Markdown',
    shortcutGroups: [
      {
        group: '全局桌面热键',
        rows: [
          { keys: ['Ctrl', 'Alt', 'N'], desc: '随时呼出快速记录' },
          { keys: ['Ctrl', 'Alt', 'F'], desc: '打开全局快速定位 / 命令面板（输入 > 执行命令，FTS5 全文检索）' },
          { keys: ['Ctrl', 'K'], desc: '在纸笺中心或面板内快速呼出命令面板与全局定位' },
          { keys: ['Ctrl', 'Alt', 'I'], desc: '一键隐藏或显示桌面灵动岛 / 悬笺球' },
          { keys: ['Ctrl', 'Alt', 'P'], desc: '一键切换桌面鼠标穿透（防误触）' },
        ],
      },
      {
        group: 'Markdown 编辑器',
        rows: [
          { keys: ['/'], desc: '唤出斜杠快捷插入菜单（标题/任务/表格/代码块/图片）' },
          { keys: ['[['], desc: '唤出纸笺双链自动补全，自动建立反向链接与画布连线' },
          { keys: ['Ctrl', 'B'], desc: '加粗选中文字' },
          { keys: ['Ctrl', 'I'], desc: '斜体选中文字' },
          { keys: ['Ctrl', 'Shift', 'S'], desc: '删除线' },
          { keys: ['Ctrl', 'E'], desc: '行内代码' },
          { keys: ['Ctrl', 'K'], desc: '插入链接（选中文字粘贴网址可自动包装）' },
          { keys: ['Ctrl', '1 / 2 / 3'], desc: '切换一级 / 二级 / 三级标题' },
          { keys: ['Ctrl', 'Shift', 'X'], desc: '切换或插入任务复选框' },
          { keys: ['Ctrl', 'V'], desc: '粘贴剪贴板截图为本地图片附件' },
          { keys: ['Tab', 'Shift+Tab'], desc: '列表项增加 / 减少缩进' },
        ],
      },
      {
        group: '面板、工作台与设置',
        rows: [
          { keys: ['Ctrl', 'F'], desc: '在当前纸笺面板或工作台内搜索' },
          { keys: ['F4'], desc: '聚焦纸笺后快速进入正文编辑' },
          { keys: ['Alt', '↑ / ↓'], desc: '键盘调整设置分类与外观子菜单顺序' },
          { keys: ['Esc'], desc: '逐层关闭弹层、搜索框或收起面板' },
        ],
      },
    ],
  },
];

function WorkbenchGuide({ onClose, onOpenDataSettings }: { onClose: () => void; onOpenDataSettings?: () => void }) {
  const id = useId();
  const [activeId, setActiveId] = useState(guideTopics[0].id);
  const [query, setQuery] = useState('');

  const matchedTopics = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return guideTopics;
    return guideTopics.filter(t =>
      t.name.toLowerCase().includes(q)
      || t.title.toLowerCase().includes(q)
      || t.lead.toLowerCase().includes(q)
      || t.searchKeywords.toLowerCase().includes(q),
    );
  }, [query]);

  const currentTopic = matchedTopics.find(t => t.id === activeId) ?? matchedTopics[0] ?? guideTopics[0];
  const activeIndex = matchedTopics.findIndex(t => t.id === currentTopic.id);

  return <div className="workbench-info-guide">
    <aside className="workbench-guide-sidebar">
      <div className="wl-guide-search">
        <Icon name="search" size={13} />
        <input type="search" value={query} aria-label="搜索使用说明" placeholder="筛查功能或快捷键…"
          onChange={e => setQuery(e.target.value)} />
      </div>
      <div role="tablist" aria-label="说明主题" aria-orientation="vertical" className="workbench-guide-nav" onKeyDown={event => {
        const count = matchedTopics.length;
        if (!count) return;
        const next = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (activeIndex + 1) % count
          : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (activeIndex - 1 + count) % count
          : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -1;
        if (next < 0) return;
        event.preventDefault();
        setActiveId(matchedTopics[next].id);
        event.currentTarget.querySelectorAll('button')[next]?.focus();
      }}>
        {matchedTopics.map((topic, index) => <button type="button" role="tab" key={topic.id} id={`${id}-tab-${topic.id}`}
          aria-controls={`${id}-panel-${topic.id}`} aria-selected={currentTopic.id === topic.id}
          tabIndex={index === Math.max(0, activeIndex) ? 0 : -1}
          onClick={() => setActiveId(topic.id)}>
          <Icon name={topic.icon} size={15} /><span>{topic.name}</span>
        </button>)}
      </div>
    </aside>

    <div id={`${id}-panel-${currentTopic.id}`} role="tabpanel" aria-labelledby={`${id}-tab-${currentTopic.id}`}
      className="workbench-guide-topic">
      <div className="workbench-info-content workbench-guide-steps" tabIndex={0}>
        <header className="wl-guide-head">
          <h3>{currentTopic.title}</h3>
          <p>{currentTopic.lead}</p>
        </header>

        {currentTopic.steps && <ol className="wl-guide-cards">
          {currentTopic.steps.map((step, stepIndex) => <li key={stepIndex} className="wl-guide-card">
            <span className="wl-guide-step-num">{String(stepIndex + 1).padStart(2, '0')}</span>
            <div className="wl-guide-card-copy">
              <strong>{step.heading}</strong>
              <p>{step.body}</p>
            </div>
          </li>)}
        </ol>}

        {currentTopic.shortcutGroups && <div className="wl-shortcut-sections">
          {currentTopic.shortcutGroups.map(section => <section key={section.group} className="wl-shortcut-section">
            <h4>{section.group}</h4>
            <div className="wl-shortcut-grid">
              {section.rows.map((row, idx) => <div key={idx} className="wl-shortcut-row">
                <span className="wl-shortcut-desc">{row.desc}</span>
                <span className="wl-shortcut-keys">
                  {row.keys.map((k, kIdx) => <kbd key={kIdx}>{k}</kbd>)}
                </span>
              </div>)}
            </div>
          </section>)}
        </div>}

        {currentTopic.hint && <p className="workbench-guide-hint"><Icon name="book" size={15} /><span>{currentTopic.hint}</span></p>}
      </div>
    </div>

    <footer className="workbench-guide-footer">
      {currentTopic.id === 'calendar' && onOpenDataSettings && <button type="button" className="plain-button workbench-guide-settings" onClick={onOpenDataSettings}>
        前往数据与备份<Icon name="arrow" size={15} />
      </button>}
      <span className="wl-guide-version">悬笺 EdgeNote v{version}</span>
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
      <header className="wl-dialog-header">
        <span className="wl-dialog-icon" aria-hidden="true"><Icon name={changes ? 'clock' : 'book'} size={19} /></span>
        <div className="wl-dialog-titles">
          <div className="wl-dialog-title-row">
            <h2 id={heading}>{changes ? '版本更新记录' : '使用说明与快捷键'}</h2>
            <span className="wl-dialog-ver">v{version}</span>
          </div>
          <p>{changes ? `完整记录悬笺自 v0.3.0 起共 ${allReleases.length} 个版本的演进脉络` : '桌面三形态协同、防误触控制、Markdown 写作与键盘速查'}</p>
        </div>
        <button ref={close} type="button" className="icon-button" aria-label={changes ? '关闭版本更新记录' : '关闭使用说明'} onClick={onClose}><Icon name="close" size={17} /></button>
      </header>
      {changes ? <WorkbenchChanges /> : <WorkbenchGuide onClose={onClose} onOpenDataSettings={onOpenDataSettings} />}
    </div>
  </dialog>;
}
