import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import * as api from './api';
import { Icon as OutlineIcon, StitchIcon as Icon } from './icons';
import type { LibraryInfo, LibraryPreview } from './types';
import './library-history.css';

function PathLines({ path }: { path: string }) {
  return path.split(/(?<=[\\/])/u).map((part, index) => <Fragment key={index}>
    {index > 0 && <wbr />}{part}
  </Fragment>);
}

export default function LibrarySettings({ children, busy, onChanged }: {
  children: ReactNode;
  busy: boolean;
  onChanged: () => Promise<void>;
}) {
  const [info, setInfo] = useState<LibraryInfo>();
  const [preview, setPreview] = useState<LibraryPreview>();
  const [working, setWorking] = useState(false);
  const [issue, setIssue] = useState('');
  const [notice, setNotice] = useState('');
  const [trialPath, setTrialPath] = useState('');
  const [trialFeedback, setTrialFeedback] = useState<{ error?: string; copied?: boolean }>({});
  const [exportingTrial, setExportingTrial] = useState(false);
  const [mdExport, setMdExport] = useState<api.MarkdownExportResult | null>(null);
  const [exportingMd, setExportingMd] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const unavailable = busy || working || !api.isDesktop;

  useEffect(() => {
    if (!api.isDesktop) return;
    let current = true;
    void api.getLibraryInfo().then(value => { if (current) setInfo(value); })
      .catch(reason => { if (current) setIssue(String(reason)); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (preview && !dialog.current?.open) dialog.current?.showModal();
  }, [preview]);

  async function run(action: () => Promise<void>) {
    if (unavailable) return;
    setWorking(true);
    setIssue('');
    setNotice('');
    try { await action(); }
    catch (reason) { setIssue(reason instanceof Error ? reason.message : String(reason)); }
    finally { setWorking(false); }
  }

  function choose(rollback: boolean) {
    void run(async () => setPreview((await api.previewLibrary(rollback)) ?? undefined));
  }

  function confirm() {
    if (!preview) return;
    void run(async () => {
      await api.switchLibrary(preview.token);
      const rollback = preview.rollback;
      setPreview(undefined);
      await onChanged();
      const current = await api.getLibraryInfo();
      setInfo(current);
      setNotice(rollback ? '已回退到上一个目录。' : '已切换数据目录。');
    });
  }

  function dismiss() {
    if (working) return;
    setIssue('');
    setPreview(undefined);
  }

  function exportMarkdownFolder() {
    void run(async () => {
      setExportingMd(true);
      try {
        const result = await api.exportMarkdownVault();
        if (result) {
          setMdExport(result);
          setNotice(`已导出 ${result.exportedNotes} 篇 Markdown（${result.copiedAttachments} 个附件）。`);
        }
      } finally {
        setExportingMd(false);
      }
    });
  }

  function exportTrialPackage() {
    void run(async () => {
      setTrialFeedback({});
      setExportingTrial(true);
      try {
        const path = await api.exportTrialPackage();
        if (path) setTrialPath(path);
      } catch (reason) {
        setTrialFeedback({ error: reason instanceof Error ? reason.message : String(reason) });
      } finally {
        setExportingTrial(false);
      }
    });
  }

  function copyTrialPath() {
    void run(async () => {
      try {
        await navigator.clipboard.writeText(trialPath);
        setTrialFeedback({ copied: true });
      } catch {
        setTrialFeedback({ error: '无法复制路径，可选中路径后手动复制。' });
      }
    });
  }

  return <>
    <section className="library-section" aria-labelledby="library-heading">
      <div className="library-section-heading">
        <h2 id="library-heading">数据目录</h2>
        {notice && <p role="status" className="library-feedback" title={info?.backupPath ?? undefined}>{notice}</p>}
      </div>
      <div className="library-location">
        <div className="library-current">
          <span>当前数据目录</span>
          <div className="library-path-field"><OutlineIcon name="drive" size={16} />
            <code data-testid="current-library-path" title={info?.activePath}>{info?.activePath ?? (api.isDesktop ? '正在读取…' : '在 Windows 应用中查看')}</code>
          </div>
        </div>
        <div className="library-actions">
          <button type="button" className="plain-button" disabled={!info?.activePath || unavailable} onClick={() => {
            const path = info?.activePath;
            if (!path) return;
            void run(async () => {
              await navigator.clipboard.writeText(path);
              setNotice('已复制数据目录路径。');
            });
          }}><OutlineIcon name="copy" size={14} />复制路径</button>
          <button type="button" className="plain-button" disabled={!info?.activePath || unavailable} onClick={() => { void run(api.openLibraryDirectory); }}>
            <Icon name="folderOpen" size={15} />打开目录</button>
        </div>
      </div>
      <div className="library-row"><span>选择旧库<small>在现有悬笺数据目录继续使用</small></span>
        <button type="button" className="plain-button" aria-label="选择旧库" disabled={unavailable} onClick={() => choose(false)}>选择旧库…</button>
      </div>
      <div className="library-row"><span>回退到上一个目录<small title={info?.previousPath ?? undefined}>{info?.previousPath ? <>历史路径：<code>{info.previousPath}</code></> : '尚无可回退的目录'}</small></span>
        <button type="button" className="plain-button" aria-label="回退到上一个目录" disabled={unavailable || !info?.previousPath}
          onClick={() => choose(true)}>回退</button>
      </div>
      {!preview && (issue || info?.error) && <p role="alert" className="library-feedback">{issue || info?.error}</p>}
    </section>
    <section className="library-section" aria-labelledby="library-backup-heading">
      <h2 id="library-backup-heading">备份与恢复</h2>
      {children}
      <div className="library-row">
        <span>导出 Markdown 文件夹<small>按分类导出标准 .md、YAML 属性、[[双链]] 与本地图片，可直接用 Obsidian 打开</small></span>
        <button type="button" className="plain-button" disabled={unavailable} onClick={exportMarkdownFolder}>
          <Icon name="folderOpen" size={15} />{exportingMd ? '正在导出…' : '导出 Markdown'}
        </button>
      </div>
      {mdExport && <div className="library-trial-result">
        <p className="library-feedback" role="status">
          已导出 {mdExport.exportedNotes} 篇纸笺（{mdExport.categories} 个分组、{mdExport.copiedAttachments} 个附件）· <PathLines path={mdExport.directory} />
        </p>
        <button type="button" className="plain-button" disabled={unavailable}
          onClick={() => { void run(() => api.openDirectoryPath(mdExport.directory)); }}>
          <Icon name="folderOpen" size={14} />打开导出目录
        </button>
      </div>}
    </section>
    <section className="library-section" aria-labelledby="library-trial-heading">
      <h2 id="library-trial-heading">分享悬笺</h2>
      <div className="library-row"><span>Windows x64 部署包<small>解压后双击「一键部署」。旧一键安装可原位升级，沿用已有资料和开始菜单入口。</small></span>
        <button type="button" className="plain-button" disabled={unavailable} onClick={exportTrialPackage}>
          <Icon name="archive" size={15} />{exportingTrial ? '正在导出…' : '导出一键部署包'}
        </button>
      </div>
      {trialPath && <div className="library-trial-result">
        <p className="library-feedback" role="status">已导出部署包 · <PathLines path={trialPath} /></p>
        <button type="button" className="plain-button" disabled={unavailable} onClick={copyTrialPath}>
          <OutlineIcon name="copy" size={14} />复制部署包路径
        </button>
      </div>}
      {trialFeedback.error && <p className="library-feedback" role="alert">{trialFeedback.error}</p>}
      {trialFeedback.copied && <p className="library-feedback" role="status">已复制部署包路径。</p>}
    </section>
    {preview && <dialog ref={dialog} className="library-dialog data-dialog" aria-labelledby="library-dialog-heading"
      onCancel={event => { event.preventDefault(); dismiss(); }}>
      <header><h2 id="library-dialog-heading">{preview.rollback ? '回退数据目录' : '切换数据目录'}</h2>
        <button type="button" className="icon-button small" aria-label="关闭" disabled={working} onClick={dismiss}><Icon name="close" size={16} /></button>
      </header>
      <div className="library-dialog-content">
        <dl className="library-target">
          <div><dt>当前目录</dt><dd><PathLines path={preview.currentPath} /></dd></div>
          <div><dt>目标目录</dt><dd><strong><PathLines path={preview.targetPath} /></strong>
            <small><Icon name="book" size={14} />{preview.itemCount} 张纸笺 · {preview.categoryCount} 个分类</small>
          </dd></div>
        </dl>
        <p className="library-safety"><OutlineIcon name="shield" size={15} /><span>{preview.rollback ? '回退' : '切换'}前会备份当前库，两套数据各自保留。
          {!preview.rollback && <small>可通过「回退到上一个目录」切回原目录。</small>}</span></p>
        {issue && <p className="library-feedback" role="alert">{issue}</p>}
      </div>
      <footer><small>更改将立即应用</small><div>
        <button type="button" autoFocus className="plain-button" disabled={working} onClick={dismiss}>取消</button>
        <button type="button" className="primary-button" disabled={working} onClick={confirm}>
          <OutlineIcon name="swap" size={15} />{working ? '正在备份…' : preview.rollback ? '备份并回退' : '备份并切换'}</button>
      </div></footer>
    </dialog>}
  </>;
}
