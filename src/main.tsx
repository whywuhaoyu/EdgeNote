import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import App from './App';
import Calendar from './Calendar';
import ReminderView from './ReminderView';
import NoteWindow from './NoteWindow';
import Workbench from './Workbench';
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
    root.render(<QuickFind />);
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
  const content = view === 'calendar' ? <Calendar /> : view === 'reminders' ? <ReminderView />
    : view === 'workbench' ? <Workbench /> : view === 'note' ? <NoteWindow id={query.get('id') ?? ''} /> : <App />;
  root.render(<AppConfirmation>{content}</AppConfirmation>);
  if (migrationError) console.warn(migrationError);
}

void start();
