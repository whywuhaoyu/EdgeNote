import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { AppConfirmation } from './AppConfirmation';
import { isDesktop } from './api';
import './styles.css';
import './window-materials.css';

const query = new URLSearchParams(location.search);
const view = query.get('view');
const root = createRoot(document.getElementById('root')!);

async function start() {
  if (view === 'quick-find') {
    const { default: QuickFind } = await import('./QuickFind');
    root.render(<AppConfirmation><QuickFind /></AppConfirmation>);
    return;
  }
  let migrationError = '';
  if (!view && isDesktop) {
    try {
      const legacyLunar = localStorage.getItem('edgenote-calendar-lunar');
      if (legacyLunar === 'true' || legacyLunar === 'false') {
        await invoke('migrate_legacy_lunar', { showLunar: legacyLunar === 'true' });
      }
    } catch (reason) { migrationError = `未能迁移旧农历设置：${String(reason)}`; }
  }

  let content;
  if (view === 'reminders') {
    const { default: ReminderView } = await import('./ReminderView');
    content = <ReminderView />;
  } else if (view === 'workbench') {
    const { default: Workbench } = await import('./Workbench');
    content = <Workbench />;
  } else if (view === 'note') {
    const { default: NoteWindow } = await import('./NoteWindow');
    content = <NoteWindow id={query.get('id') ?? ''} />;
  } else {
    const { default: App } = await import('./App');
    content = <App />;
  }

  root.render(<AppConfirmation>{content}</AppConfirmation>);
  if (migrationError) console.warn(migrationError);
}

void start();
