import { islandThemeIds, type Dock, type IslandTheme, type Settings } from './types';
import { islandThemes, islandThemeTone } from './island-appearance';

export type PaletteIcon =
  | 'plus'
  | 'note'
  | 'check'
  | 'calendar'
  | 'folderOpen'
  | 'settings'
  | 'layers'
  | 'shield'
  | 'spark'
  | 'pause'
  | 'archive'
  | 'focus'
  | 'swap';

export type PaletteCommandAction =
  | { kind: 'quickCreate'; entryKind: 'task' | 'note'; text: string }
  | { kind: 'openSection'; section: 'today' | 'all' | 'calendar' | 'settings' }
  | { kind: 'setDock'; dock: Dock }
  | { kind: 'toggleClickThrough' }
  | { kind: 'toggleHoverPaused' }
  | { kind: 'toggleAcrylic' }
  | { kind: 'toggleCaptureExclusion' }
  | { kind: 'toggleSpirit' }
  | { kind: 'toggleSpiritProactiveMute' }
  | { kind: 'setTheme'; theme: IslandTheme }
  | { kind: 'exportMarkdown' };

export interface PaletteCommand {
  id: string;
  title: string;
  subtitle: string;
  keywords: string[];
  badge?: string;
  icon: PaletteIcon;
  action: PaletteCommandAction;
}

export interface PaletteContext {
  settings?: Settings;
  clickThrough?: boolean;
  hoverPaused?: boolean;
}

export function isCommandQuery(rawQuery: string): boolean {
  const trimmed = rawQuery.trimStart();
  return trimmed.startsWith('>') || trimmed.startsWith('》');
}

export function stripCommandPrefix(rawQuery: string): string {
  const trimmed = rawQuery.trimStart();
  if (trimmed.startsWith('>') || trimmed.startsWith('》')) {
    return trimmed.slice(1).trim();
  }
  return trimmed.trim();
}

const QUICK_TASK_PREFIX = /^(?:新建待办|待办|todo|task)\s+(.+)$/iu;
const QUICK_NOTE_PREFIX = /^(?:新建纸笺|纸笺|便签|note|md)\s+(.+)$/iu;

function normalize(text: string): string {
  return text.normalize('NFKC').toLocaleLowerCase('zh-CN');
}

export function buildPaletteCommands(ctx: PaletteContext): PaletteCommand[] {
  const settings = ctx.settings;
  const dock = settings?.dock ?? 'top';
  const acrylic = Boolean(settings?.realBackdropBlur);
  const excludeCapture = Boolean(settings?.excludeFromCapture);
  const currentTheme = settings?.islandTheme ?? 'warm';

  return [
    {
      id: 'cmd-open-today',
      title: '前往今日纸笺',
      subtitle: '在纸笺中心打开今天待办与重点安排',
      keywords: ['今日', 'today', '今天', '日程'],
      icon: 'calendar',
      action: { kind: 'openSection', section: 'today' },
    },
    {
      id: 'cmd-open-all',
      title: '前往全部纸笺',
      subtitle: '打开纸笺中心列表与自由画布',
      keywords: ['全部', 'all', '画布', 'canvas', '中心'],
      icon: 'folderOpen',
      action: { kind: 'openSection', section: 'all' },
    },
    {
      id: 'cmd-open-calendar',
      title: '打开月历视图',
      subtitle: '查看公历、农历、节气与每月日程',
      keywords: ['月历', '日历', 'calendar', '农历'],
      icon: 'calendar',
      action: { kind: 'openSection', section: 'calendar' },
    },
    {
      id: 'cmd-open-settings',
      title: '打开偏好设置',
      subtitle: '调整停靠形态、外观主题、快捷键与数据目录',
      keywords: ['设置', '偏好', 'settings', '外观', '配置'],
      icon: 'settings',
      action: { kind: 'openSection', section: 'settings' },
    },
    {
      id: 'cmd-dock-float',
      title: '切换为桌面悬笺球',
      subtitle: '圆球或胶囊自由浮于桌面，悬停展开纸笺面板',
      keywords: ['悬浮球', '悬笺球', '球', 'float', 'ball'],
      badge: dock === 'float' ? '当前' : undefined,
      icon: 'focus',
      action: { kind: 'setDock', dock: 'float' },
    },
    {
      id: 'cmd-dock-top',
      title: '切换为顶部中央停靠',
      subtitle: '吸附屏幕顶部边缘，悬停下滑展开',
      keywords: ['顶边', '顶部', '灵动岛', 'top'],
      badge: dock === 'top' ? '当前' : undefined,
      icon: 'swap',
      action: { kind: 'setDock', dock: 'top' },
    },
    {
      id: 'cmd-dock-left',
      title: '切换为屏幕左侧停靠',
      subtitle: '竖向吸附屏幕左边缘，侧滑展开',
      keywords: ['左边', '左侧', 'left'],
      badge: dock === 'left' ? '当前' : undefined,
      icon: 'swap',
      action: { kind: 'setDock', dock: 'left' },
    },
    {
      id: 'cmd-dock-right',
      title: '切换为屏幕右侧停靠',
      subtitle: '竖向吸附屏幕右边缘，侧滑展开',
      keywords: ['右边', '右侧', 'right'],
      badge: dock === 'right' ? '当前' : undefined,
      icon: 'swap',
      action: { kind: 'setDock', dock: 'right' },
    },
    {
      id: 'cmd-toggle-click-through',
      title: '切换鼠标穿透防误触',
      subtitle: '开启后紧凑悬浮态不拦截点击，按快捷键或托盘还原',
      keywords: ['穿透', '鼠标穿透', '防误触', 'click', 'through'],
      badge: ctx.clickThrough ? '已开启' : '已关闭',
      icon: 'shield',
      action: { kind: 'toggleClickThrough' },
    },
    {
      id: 'cmd-toggle-hover-pause',
      title: '切换暂停悬停展开',
      subtitle: '演示或阅读时防止鼠标扫过边缘意外弹出面板',
      keywords: ['暂停悬停', '悬停', '防误触', 'hover', 'pause'],
      badge: ctx.hoverPaused ? '已暂停' : '正常',
      icon: 'pause',
      action: { kind: 'toggleHoverPaused' },
    },
    {
      id: 'cmd-toggle-acrylic',
      title: '切换真实桌面毛玻璃材质',
      subtitle: '实时采样窗后桌面低功耗柔焦，静止自动降频',
      keywords: ['毛玻璃', '亚克力', '材质', 'acrylic', 'glass', 'blur'],
      badge: acrylic ? '毛玻璃' : '普通',
      icon: 'layers',
      action: { kind: 'toggleAcrylic' },
    },
    {
      id: 'cmd-toggle-capture-hide',
      title: '切换录屏与共享隐身',
      subtitle: '开启后屏幕共享、会议录屏与常规截图中自动隐藏悬笺窗口',
      keywords: ['录屏', '隐身', '隐私', '共享', 'capture', 'privacy'],
      badge: excludeCapture ? '已隐身' : '正常可见',
      icon: 'shield',
      action: { kind: 'toggleCaptureExclusion' },
    },
    {
      id: 'cmd-toggle-spirit',
      title: '切换纸灵伙伴表情',
      subtitle: '开启或关闭桌面悬笺球的 24 种纸灵互动神态与陪伴',
      keywords: ['纸灵', '伙伴', '表情', '双眼', 'spirit', 'pet'],
      badge: settings?.floatingBallSpirit ? '已开启' : '已关闭',
      icon: 'spark',
      action: { kind: 'toggleSpirit' },
    },
    {
      id: 'cmd-toggle-spirit-mute',
      title: '切换纸灵主动提醒气泡',
      subtitle: '静音或恢复纸灵的临期、逾期、整点、久坐与天气主动冒泡',
      keywords: ['纸灵', '静默', '静音', '气泡', '提醒', 'mute', 'spirit'],
      badge: settings?.spiritProactiveMuted ? '已静默' : '正常冒泡',
      icon: 'pause',
      action: { kind: 'toggleSpiritProactiveMute' },
    },
    {
      id: 'cmd-export-markdown',
      title: '导出 Markdown 文件夹（Obsidian 兼容）',
      subtitle: '按分类输出标准 .md 文档、YAML 属性、[[双链]] 与图片附件目录',
      keywords: ['导出', 'markdown', 'md', 'obsidian', '备份', 'export'],
      icon: 'archive',
      action: { kind: 'exportMarkdown' },
    },
    ...islandThemeIds
      .filter((id): id is Exclude<IslandTheme, 'custom'> => id !== 'custom')
      .map(id => {
        const meta = islandThemes[id];
        const tone = islandThemeTone(id);
        const toneText = tone === 'dark' ? '深色' : '浅色';
        return {
          id: `cmd-theme-${id}`,
          title: `切换主题：${meta.label}`,
          subtitle: `${toneText}纸墨全局主题`,
          keywords: ['主题', '配色', 'theme', id, meta.label, toneText, tone === 'dark' ? 'dark' : 'light', ...(tone === 'dark' ? ['暗色', '夜间'] : ['宣纸'])],
          badge: currentTheme === id ? '当前' : undefined,
          icon: 'spark' as const,
          action: { kind: 'setTheme' as const, theme: id },
        };
      }),
  ];
}

export function filterPaletteCommands(rawQuery: string, ctx: PaletteContext): PaletteCommand[] {
  const term = stripCommandPrefix(rawQuery);
  const commands = buildPaletteCommands(ctx);

  const inline: PaletteCommand[] = [];
  const taskMatch = QUICK_TASK_PREFIX.exec(term);
  if (taskMatch && taskMatch[1].trim()) {
    const content = taskMatch[1].trim();
    inline.push({
      id: 'cmd-inline-task',
      title: `立即新建待办：${content}`,
      subtitle: '回车直接创建 Markdown 待办并保存，无需打开编辑器',
      keywords: [],
      badge: '直建待办',
      icon: 'plus',
      action: { kind: 'quickCreate', entryKind: 'task', text: content },
    });
  }
  const noteMatch = QUICK_NOTE_PREFIX.exec(term);
  if (noteMatch && noteMatch[1].trim()) {
    const content = noteMatch[1].trim();
    inline.push({
      id: 'cmd-inline-note',
      title: `立即新建纸笺：${content}`,
      subtitle: '回车直接创建 Markdown 纸笺并保存',
      keywords: [],
      badge: '直建纸笺',
      icon: 'note',
      action: { kind: 'quickCreate', entryKind: 'note', text: content },
    });
  }

  if (!term) return commands;

  const tokens = normalize(term).split(/\s+/).filter(Boolean);
  const matched = commands
    .map(command => {
      const haystack = normalize([command.title, command.subtitle, ...command.keywords].join(' '));
      const titleNorm = normalize(command.title);
      if (!tokens.every(token => haystack.includes(token))) return null;
      const score = tokens.every(token => titleNorm.includes(token)) ? 0 : 1;
      return { command, score };
    })
    .filter((item): item is { command: PaletteCommand; score: number } => item !== null)
    .sort((a, b) => a.score - b.score)
    .map(item => item.command);

  if (inline.length) return [...inline, ...matched];

  // 在命令模式下，如果输入了任意非指令短语且未命中命令，提供「直接创建为待办 / 纸笺」兜底快捷项
  if (isCommandQuery(rawQuery) && !matched.length && term.length >= 2) {
    return [
      {
        id: 'cmd-fallback-task',
        title: `作为新待办创建：${term}`,
        subtitle: '回车直接保存为 Markdown 待办',
        keywords: [],
        badge: '直建待办',
        icon: 'plus',
        action: { kind: 'quickCreate', entryKind: 'task', text: term },
      },
      {
        id: 'cmd-fallback-note',
        title: `作为新纸笺创建：${term}`,
        subtitle: '回车直接保存为 Markdown 纸笺',
        keywords: [],
        badge: '直建纸笺',
        icon: 'note',
        action: { kind: 'quickCreate', entryKind: 'note', text: term },
      },
    ];
  }

  return matched;
}
