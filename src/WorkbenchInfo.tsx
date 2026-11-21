/// <reference types="vite/client" />
import { useId, useLayoutEffect, useRef } from 'react';
import { version } from '../package.json';
import changelog from '../CHANGELOG.md?raw';
import { Icon } from './icons';
import './workbench-info.css';

const releases = changelog.split(/^## /m).slice(1).map(section => {
  const [summary, ...topics] = section.split(/^### /m);
  const parse = (text: string) => {
    const [title, ...lines] = text.trim().split(/\r?\n/);
    return { title, items: lines.filter(line => line.startsWith('- ')).map(line => line.slice(2)) };
  };
  return { ...parse(summary), topics: topics.map(parse).filter(topic => topic.items.length) };
}).filter(release => release.items.length || release.topics.length);

function ChangesList({ items }: { items: string[] }) {
  return items.length ? <ul>{items.map(item => <li key={item}>{item}</li>)}</ul> : null;
}

export default function WorkbenchInfo({ page, trigger, onClose }: {
  page: 'changes' | 'guide';
  trigger: HTMLButtonElement;
  onClose: () => void;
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

  return <dialog ref={dialog} className="workbench-info" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="workbench-info-sheet">
      <header>
        <span aria-hidden="true"><Icon name={changes ? 'clock' : 'book'} size={20} /></span>
        <div><h2 id={heading}>{changes ? '版本更新记录' : '使用说明'}</h2>
          {changes && <p>应用版本 {version}</p>}
        </div>
        <button ref={close} type="button" className="icon-button" aria-label={changes ? '关闭版本更新记录' : '关闭使用说明'} onClick={onClose}><Icon name="close" size={17} /></button>
      </header>
      <div className="workbench-info-content" tabIndex={0} aria-label={changes ? '各版本变更' : '操作说明'}>
        {changes ? <div className="workbench-releases">
          {releases.map(({ title, items, topics }, index) => <details className="workbench-release" key={title} open={index === 0}>
            <summary><span>{title}</span>{index === 0 && title.startsWith(version) && <small>当前版本</small>}</summary>
            <ChangesList items={items} />
            {topics.map(topic => <details className="workbench-release-topic" key={topic.title}>
              <summary>{topic.title}</summary>
              <ChangesList items={topic.items} />
            </details>)}
          </details>)}
        </div> : <dl className="workbench-info-guide">
          <div><dt>快速记录</dt><dd>在快捷面板点「＋」，或按 <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>N</kbd>。</dd></div>
          <div><dt>全局快速定位</dt><dd>按 <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>F</kbd> 搜索纸笺或视图，回车在事务中心打开。也可从托盘打开。</dd></div>
          <div><dt>常用视图</dt><dd>在列表上方点「筛选」，选好条件后保存为视图。在侧栏顶部切到「常用视图」，即可打开或管理视图。</dd></div>
          <div><dt>周回顾</dt><dd>在「今日事务」打开周回顾，切换本周或上周，点击条目可定位原纸笺。</dd></div>
          <div><dt>纸笺模板</dt><dd>在「设置 → 纸笺模板」管理常用模板，再从快记、新建纸笺或月历插入。</dd></div>
          <div><dt>正文预览</dt><dd>把鼠标移到快捷面板的纸笺标题上，或点击预览按钮。</dd></div>
          <div><dt>编辑正文</dt><dd>在事务中心点「编辑正文」，或选中纸笺后按 <kbd>F4</kbd>。</dd></div>
          <div><dt>整理分类</dt><dd>左栏可添加分类。按住分类右侧的拖柄可以排序。</dd></div>
          <div><dt>到点提醒</dt><dd>编辑纸笺时设置「截止与提醒」。勾选重复待办只完成本次。</dd></div>
          <div><dt>备份数据</dt><dd>在「设置 → 数据与备份」查看数据目录、导出或恢复备份。</dd></div>
        </dl>}
      </div>
    </div>
  </dialog>;
}
