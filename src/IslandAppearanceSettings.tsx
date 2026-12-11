import type { BallShellAction, BallShellMotion } from './ball-shell';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon as OutlineIcon, StitchIcon as Icon } from './icons';
import { useAppConfirmation } from './AppConfirmation';
import { Pagination } from './Pagination';
import {
  SPIRIT_ACCESSORIES,
  SPIRIT_PERSONAS,
  buildSpiritPreviewSamples,
  resolveSpiritCompanionDays,
  resolveSpiritLevel,
  resolveSpiritMilestones,
  resolveSpiritName,
  resolveSpiritProactiveConfig,
} from './spirit-companion';
import { dateKey } from './calendar-utils';
import {
  activeIslandPalette, activeNamedPalette, getSurfaceAppearance, islandThemes, islandThemeStyle, islandThemeTone,
  playIslandMotion, readWorkbenchThemeColors, surfaceMaterials, workbenchThemeColorSamples,
} from './island-appearance';
import { appearancePageIds, defaultPanelWidth, floatingBallEmptyModes, floatingIslandDisplays, floatingIslandSizeRange, islandPanelCategoryLimitRange, islandPanelHeightRange, islandPanelWidthRange, islandSideLengthRange, islandThemeIds, islandWidthRange, surfaceMaterialIds, surfaceOpacityRange } from './types';
import type { AppearancePage, AppearanceSurface, BackgroundImage, Category, DefaultCategories, Dock, IslandPalette, NamedPalette, Settings, SurfaceMaterial } from './types';
import { FloatingBallFace, useBallDevicePixel } from './FloatingIslandButton';
import { SPIRIT_MOOD_CATALOG, evaluateSpiritCompatibility, type SpiritMood } from './ball-spirit';
import { getSpiritWeather, searchWeatherLocations, type WeatherLocationCandidate, type WeatherSnapshot } from './api';
import { activeBallShell } from './ball-shell';
import { ballShellScene } from './useBallShellMotion';
import BallPresetSettings from './BallPresetSettings';
import { panelCategoryShortcuts, showPanelCategoryDirectory } from './IslandCategoryNav';
import { resolveCategoryIcons } from './category-icons';
import { ballDeadlineScenario, ballDueFeedbackMs, ballScene, ballTimerLabel, resolveBallInteraction } from './ball-design';
import type { BallDesign, BallDesignAction, BallScenario } from './ball-design';
import type { Snapshot } from './types';
import { floatingCapsuleDuration } from './floating-entry-motion';
import { buildLiquidEdgePath, liquidEdgeMetrics } from './island-liquid';
import PaperSelect from './PaperSelect';
import PaletteGenerator, { paletteNameAvailable } from './PaletteGenerator';
import NamedPaletteLibrary from './NamedPaletteLibrary';
import TypographySettings from './TypographySettings';
import { backgroundImageOpacity, prepareBackgroundImage, WindowBackground } from './window-background';
import { OrderGrip, useOrderDrag } from './OrderControls';
import { moveInOrder, prioritizeOrder } from './order-model';
import './island-settings.css';
import { useSettingsDrafts } from './settings-drafts';

type PreviewMode = 'compact' | 'peek' | 'capture';
type IslandDock = Exclude<Dock, 'float'>;
const locations = { top: '顶部', left: '左侧', right: '右侧' } as const;
const previewModes = { compact: '收起', peek: '展开', capture: '快记' } as const;
const ballPreviewStates = [['idle', '日常'], ['noTasks', '今日无待办'], ['empty', '空闲'], ['upcoming', '下一件'],
  ['hover', '悬停'], ['pressed', '按下'], ['focus', '专注'], ['deadline', '临近截止'], ['due', '已到期'], ['overdue', '已逾期']] as const;
type BallPreviewScene = typeof ballPreviewStates[number][0];
export const appearanceNames = {
  theme: '主题', wallpaper: '背景图片', island: '纸笺岛', ball: '悬笺球', spirit: '纸灵伙伴', quickPanel: '纸笺面板', workbench: '纸笺中心', typography: '字体',
} satisfies Record<AppearancePage, string>;
const panelSizePresets = [
  { id: 'compact', label: '紧凑', width: 380, height: 480 },
  { id: 'standard', label: '标准', width: 460, height: 560 },
  { id: 'wide', label: '宽屏', width: 560, height: 640 },
] as const;

const defaultAppearanceOrder = [...appearancePageIds];
const themeColorFields = [['paper', '纸面颜色'], ['ink', '正文颜色'], ['button', '主按钮背景'], ['buttonText', '主按钮文字']] as const;
const themeColorGroups = [
  { label: '表面与文字', fields: [['surface', '窗口与侧栏'], ['muted', '次要文字'], ['accent', '链接与次按钮文字'], ['border', '边框与分隔线']] },
  { label: '控件与状态', fields: [['control', '控件背景'], ['controlBorder', '控件边框'], ['hover', '悬停背景'], ['selected', '选中背景'],
    ['focus', '焦点描边'], ['checked', '开关开启与复选框'], ['checkedText', '勾选符号与开关圆点']] },
  { label: '事项与纸灵', fields: [['success', '完成'], ['warning', '临近截止'], ['danger', '逾期与错误'], ['spiritEye', '纸灵瞳色']] },
] as const satisfies readonly { label: string; fields: readonly (readonly [keyof IslandPalette, string])[] }[];
const opacityTargets: readonly AppearanceSurface[] = ['ball', 'island', 'quickPanel', 'workbench'];
const exampleTitle = '周五技术方案评审';
const exampleAgenda = [
  { time: '20:30', title: '整理接口评审记录', status: '即将到期' },
  { time: '16:00', title: '核对纸笺色阶', status: '紧急' },
  { time: '14:30', title: '组内技术对齐', status: '今日' },
];
const exampleNotes = [{ time: '', title: '周会笔记', status: '' }, { time: '', title: '纸笺色阶记录', status: '' }];
const contentOptions = [['auto', '自动'], ['today', '今日待办'], ['category', '指定分类']] as const;
const motionOptions = [
  ['system', '跟随系统'], ['soft', '轻柔'], ['swift', '利落'], ['spring', '轻弹'],
  ['reveal', '揭页'], ['cascade', '回落'], ['halo', '光晕'], ['off', '关闭'],
] as const;

function ThemeColorControl({ label, value, onSave }: { label: string; value: string; onSave: (color: string) => void }) {
  const control = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = control.current;
    if (!input) return;
    const commit = () => onSave(input.value.toUpperCase());
    input.addEventListener('change', commit);
    return () => input.removeEventListener('change', commit);
  }, [onSave]);
  return <label className="island-theme-color">
    <span>{label}</span><span className="island-theme-color-value">
      <input type="color" ref={control} defaultValue={value} aria-label={label} /><code>{value}</code>
    </span>
  </label>;
}

function AppearanceOptions<T extends string>({ legend, hint, options, value, disabled, hideLegend, onChange }: {
  legend: string; hint?: string; options: readonly (readonly [T, string])[]; value: T; disabled?: boolean;
  hideLegend?: boolean; onChange: (value: T) => void;
}) {
  return <fieldset className="island-appearance-row" disabled={disabled}>
    <legend className={hideLegend ? 'sr-only' : undefined}>{legend}{hint && <small>{hint}</small>}</legend>
    <div className="island-settings-segments">
      {options.map(([key, label]) => <label key={key}>
        <input type="radio" className="sr-only" name={legend} value={key} checked={value === key}
          onClick={value === key ? () => onChange(key) : undefined} onChange={() => onChange(key)} />
        <span>{label}</span>
      </label>)}
    </div>
  </fieldset>;
}

function MaterialControl({ target, selection, onMaterial, onOpenOpacity }: {
  target: AppearanceSurface; selection: SurfaceMaterial | 'inherit';
  onMaterial: (material: SurfaceMaterial | 'inherit') => void;
  onOpenOpacity: (target: AppearanceSurface, trigger: HTMLButtonElement) => void;
}) {
  const name = appearanceNames[target];
  return <section className="island-appearance-options appearance-material-card" aria-label={`${name}材质设置`}>
    <h2>窗口材质</h2>
    <label className="appearance-material-row">
      <span>材质</span>
      <PaperSelect aria-label={`${name}材质`} value={selection} onChange={event => onMaterial(event.currentTarget.value as SurfaceMaterial | 'inherit')}>
        {(target === 'ball' || target === 'quickPanel') && <option value="inherit">跟随纸笺岛</option>}
        {surfaceMaterialIds.map(material => <option key={material} value={material}>{surfaceMaterials[material].label}</option>)}
      </PaperSelect>
    </label>
    <button type="button" className="text-button appearance-opacity-link" aria-label={`调整${name}不透明度`}
      onClick={event => onOpenOpacity(target, event.currentTarget)}>调整不透明度<Icon name="arrow" size={13} /></button>
  </section>;
}

function IslandSizeSetting({ id, label, visibleLabel = label, resetLabel, range, value, unit = '像素', onPreview, onSave, onReset }: {
  id: string; label: string; visibleLabel?: string; resetLabel: string; range: { min: number; max: number; default: number };
  value: number; unit?: '像素' | '%'; onPreview: (value: number) => void; onSave: (value: number) => void; onReset?: () => void;
}) {
  const slider = useRef<HTMLInputElement>(null);
  const beforeInput = useRef(value);
  const [numberText, setNumberText] = useState<string | null>(null);
  const { min, max } = range;
  const valueUnit = unit === '%' ? '%' : ' 像素';
  const fill = { '--island-width-fill': `${(value - min) / (max - min) * 100}%` } as CSSProperties;

  useEffect(() => {
    const input = slider.current;
    if (!input) return;
    // 变化中的滑杆只更新预览，提交选择时保存一次。
    const save = () => onSave(input.valueAsNumber);
    input.addEventListener('change', save);
    return () => input.removeEventListener('change', save);
  }, [onSave]);

  return <div className="island-width-setting">
    <div className="island-width-label">
      <label htmlFor={id}>{visibleLabel}</label>
      <small className="sr-only" id={`${id}-hint`}>{min} 至 {max}{valueUnit}，默认 {range.default}{valueUnit}</small>
    </div>
    <div className="island-width-track">
      <input id={id} ref={slider} type="range" min={min} max={max} value={value} style={fill} aria-label={label}
        aria-describedby={`${id}-hint`} onChange={event => onPreview(event.currentTarget.valueAsNumber)} />
    </div>
    <div className="island-width-actions">
        <label className="island-size-input">
          <input type="number" min={min} max={max} step={1} value={numberText ?? value}
            aria-label={`${label}数值`} aria-describedby={`${id}-hint`}
            onFocus={() => { beforeInput.current = value; onPreview(value); }}
            onChange={event => {
              const { value: text, valueAsNumber: number } = event.currentTarget;
              setNumberText(text);
              if (Number.isInteger(number) && number >= min && number <= max) onPreview(number);
            }}
            onBlur={event => {
              setNumberText(null);
              const number = event.currentTarget.valueAsNumber;
              if (!Number.isFinite(number)) { onPreview(beforeInput.current); return; }
              const next = Math.min(max, Math.max(min, Math.round(number)));
              onPreview(next);
              if (beforeInput.current !== next) onSave(next);
            }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
          <span aria-hidden="true">{unit}</span>
        </label>
        <button type="button" className="plain-button" aria-label={resetLabel} onClick={() => {
          onPreview(range.default);
          if (onReset) onReset(); else onSave(range.default);
        }}>恢复</button>
    </div>
  </div>;
}

function WindowOpacitySetting({ target, settings, visibleLabel, onSave }: {
  target: AppearanceSurface; settings: Settings; visibleLabel?: string; onSave: (opacity: number) => void;
}) {
  const [draft, setDraft] = useState<number>();
  const { opacity } = getSurfaceAppearance(settings, target);
  const name = appearanceNames[target];
  useEffect(() => setDraft(undefined), [opacity]);
  return <IslandSizeSetting id={`appearance-${target}-opacity`} label={`${name}不透明度`} visibleLabel={visibleLabel ?? name}
    resetLabel={`恢复${name}默认不透明度`} unit="%" range={surfaceOpacityRange}
    value={draft ?? opacity} onPreview={setDraft} onSave={value => { setDraft(undefined); onSave(value); }} />;
}

export function WindowOpacitySettings({ settings, update, returnAction }: {
  settings: Settings; update: (patch: (current: Settings) => Partial<Settings>) => void;
  returnAction?: ReactNode;
}) {
  return <section className="island-appearance-options settings-window-opacity" aria-labelledby="settings-window-opacity-heading">
    <div className="island-motion-heading"><h2 id="settings-window-opacity-heading">窗口不透明度</h2>{returnAction}</div>
    <div className="settings-window-opacity-grid">
      {opacityTargets.map(target => <WindowOpacitySetting key={target} target={target} settings={settings}
        onSave={value => update(current => ({ surfaceOpacities: { ...current.surfaceOpacities, [target]: value } }))} />)}
    </div>
    <p className="island-setting-hint">100% 为实底。纸笺中心最大化时会提高不透明度。</p>
    <p className="island-setting-hint island-opacity-system-hint">系统已减少透明效果，当前使用实底。</p>
  </section>;
}

export default function IslandAppearanceSettings({ settings, categories, defaultCategories, systemReduced, update,
  generation, saving, settingsOnDisk, appearanceResetKey, onOpenAiSettings, onOpenOpacity, onSaveNamedPalette, onChangeBallDesign, onSyncSpiritHistory,
  surface: controlledSurface, onSurfaceChange, hideTopNav }: {
  settings: Settings; categories: Category[]; defaultCategories?: DefaultCategories;
  systemReduced: boolean;
  update: (patch: Partial<Settings> | ((current: Settings) => Partial<Settings>)) => void;
  generation: number; saving: boolean; settingsOnDisk: boolean;
  onOpenAiSettings: (page: 'theme' | 'ball') => void;
  onOpenOpacity: (target: AppearanceSurface, trigger: HTMLButtonElement) => void;
  onSaveNamedPalette: (scheme: NamedPalette) => Promise<Snapshot>;
  appearanceResetKey?: number;
  onChangeBallDesign: (action: BallDesignAction | BallShellAction) => Promise<Snapshot>;
  onSyncSpiritHistory?: () => Promise<Snapshot>;
  surface?: AppearancePage;
  onSurfaceChange?: (page: AppearancePage) => void;
  hideTopNav?: boolean;
}) {
  const [internalSurface, setInternalSurface] = useState<AppearancePage>('theme');
  const surface = controlledSurface ?? internalSurface;
  const setSurface = (page: AppearancePage) => {
    setInternalSurface(page);
    onSurfaceChange?.(page);
  };
  const { showToast, showAlert } = useAppConfirmation();
  const [ballStudioTab, setBallStudioTab] = useState<'basic' | 'shell' | 'effect' | 'custom'>('basic');
  const [selectedCatPage, setSelectedCatPage] = useState(0);
  const currentWeatherLabel = settings.spiritWeatherLocation?.name || settings.spiritWeatherCity || '';
  const [weatherInput, setWeatherInput] = useState(currentWeatherLabel);
  const [weatherTesting, setWeatherTesting] = useState(false);
  const [weatherCandidates, setWeatherCandidates] = useState<WeatherLocationCandidate[]>([]);
  const [latestWeather, setLatestWeather] = useState<WeatherSnapshot | null>(null);
  const savedSpiritName = settings.spiritName ?? '';
  const [spiritNameDraft, setSpiritNameDraft] = useState(savedSpiritName);
  const [spiritSampleIdx, setSpiritSampleIdx] = useState(0);
  const [spiritPreviewMood, setSpiritPreviewMood] = useState<SpiritMood | undefined>(undefined);
  const [spiritPreviewPetCount, setSpiritPreviewPetCount] = useState(0);
  const [spiritCelebrateKey, setSpiritCelebrateKey] = useState(0);
  const [spiritCelebrateAt, setSpiritCelebrateAt] = useState(0);
  const [spiritCustomBubble, setSpiritCustomBubble] = useState<{ meta: string; text: string } | null>(null);
  const [spiritRulesOpen, setSpiritRulesOpen] = useState(false);
  const [spiritSyncing, setSpiritSyncing] = useState(false);
  useEffect(() => {
    setWeatherInput(currentWeatherLabel);
    setWeatherCandidates([]);
  }, [currentWeatherLabel]);
  useEffect(() => {
    setSpiritNameDraft(savedSpiritName);
  }, [savedSpiritName]);
  useEffect(() => {
    setSpiritSampleIdx(0);
    setSpiritCustomBubble(null);
  }, [settings.spiritPersona, savedSpiritName]);

  const spiritConfig = resolveSpiritProactiveConfig(settings.spiritProactiveConfig);
  const updateSpiritConfig = (patch: Partial<typeof spiritConfig>) => {
    update(current => ({
      spiritProactiveConfig: {
        ...resolveSpiritProactiveConfig(current.spiritProactiveConfig),
        ...patch,
      },
    }));
  };

  const applyWeatherCandidate = (candidate: WeatherLocationCandidate) => {
    setWeatherTesting(true);
    setWeatherCandidates([]);
    setWeatherInput(candidate.displayName);
    void getSpiritWeather(candidate.displayName, {
      force: true,
      latitude: candidate.latitude,
      longitude: candidate.longitude,
      cacheTtlMinutes: spiritConfig.weatherIntervalMinutes,
    }).then((snap: WeatherSnapshot) => {
      setLatestWeather(snap);
      update({
        spiritWeatherCity: candidate.displayName,
        spiritWeatherLocation: {
          name: candidate.displayName,
          latitude: candidate.latitude,
          longitude: candidate.longitude,
        },
      });
      showToast({
        message: `${candidate.displayName}：${snap.condition} ${Math.round(snap.temperature)}°C（${Math.round(snap.tempMin)}°~${Math.round(snap.tempMax)}°）${snap.advice ? ` · ${snap.advice}` : ''}`,
        tone: 'success',
        durationMs: 4200,
      });
    }).catch(reason => {
      showAlert({ title: '天气查询未完成', message: String(reason) });
    }).finally(() => setWeatherTesting(false));
  };

  const searchOrQueryWeather = () => {
    const trimmed = weatherInput.trim();
    if (!trimmed) {
      update({ spiritWeatherCity: null, spiritWeatherLocation: null });
      setWeatherCandidates([]);
      setLatestWeather(null);
      showToast({ message: '已关闭天气提醒，保持完全离线。', tone: 'info' });
      return;
    }
    setWeatherTesting(true);
    void searchWeatherLocations(trimmed).then(list => {
      if (list.length === 0) {
        setWeatherCandidates([]);
        showAlert({ title: '未找到该地区', message: `未找到「${trimmed}」，可尝试输入如「北京市朝阳区」「杭州市西湖区」。` });
        return;
      }
      if (list.length === 1) {
        applyWeatherCandidate(list[0]);
        return;
      }
      setWeatherCandidates(list);
      showToast({ message: `找到 ${list.length} 个匹配区县，请在下方点选目标位置。`, tone: 'info' });
    }).catch(reason => {
      showAlert({ title: '区县定位未完成', message: String(reason) });
    }).finally(() => setWeatherTesting(false));
  };

  const refreshSavedWeather = () => {
    const loc = settings.spiritWeatherLocation;
    const cityName = loc?.name || settings.spiritWeatherCity?.trim();
    if (!cityName) return;
    setWeatherTesting(true);
    void getSpiritWeather(cityName, {
      force: true,
      latitude: loc?.latitude,
      longitude: loc?.longitude,
      cacheTtlMinutes: spiritConfig.weatherIntervalMinutes,
    }).then(snap => {
      setLatestWeather(snap);
      if (!loc && snap.latitude !== undefined && snap.longitude !== undefined) {
        update({
          spiritWeatherLocation: {
            name: snap.resolvedName || cityName,
            latitude: snap.latitude,
            longitude: snap.longitude,
          },
        });
      }
      showToast({
        message: `${snap.resolvedName || cityName}：${snap.condition} ${Math.round(snap.temperature)}°C（${Math.round(snap.tempMin)}°~${Math.round(snap.tempMax)}°）${snap.advice ? ` · ${snap.advice}` : ''}`,
        tone: 'success',
        durationMs: 4200,
      });
    }).catch(reason => {
      showAlert({ title: '天气查询未完成', message: String(reason) });
    }).finally(() => setWeatherTesting(false));
  };
  const [studioShellPreview, setStudioShellPreview] = useState<{ motion?: BallShellMotion; playKey: number }>();
  const [studioEffectPreview, setStudioEffectPreview] = useState<{ design?: BallDesign; playKey: number }>();
  const [stagePointer, setStagePointer] = useState<'hover' | 'pressed'>();
  const [revealPaletteId, setRevealPaletteId] = useState<string>();
  const [ordering, setOrdering] = useState(false);
  const orderPanelId = useId();
  const orderToggle = useRef<HTMLButtonElement>(null);
  const appearances = prioritizeOrder(defaultAppearanceOrder, settings.appearancePageOrder ?? [], page => page);
  const moveAppearance = (id: string, target: string, after: boolean) => {
    update(current => {
      const order = prioritizeOrder(defaultAppearanceOrder, current.appearancePageOrder ?? [], page => page);
      const next = moveInOrder(order, id, target, after);
      return next ? { appearancePageOrder: prioritizeOrder(defaultAppearanceOrder, next, page => page) } : {};
    });
  };
  const appearanceDrag = useOrderDrag(moveAppearance, saving, '.appearance-order-scroll');
  const closeOrder = () => {
    appearanceDrag.end();
    setOrdering(false);
    orderToggle.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    appearanceDrag.end();
    setOrdering(false);
  }, [generation, appearanceDrag.end]);
  const [chosenPreview, setChosenPreview] = useState<IslandDock | null>(null);
  const [islandMode, setIslandMode] = useState<PreviewMode>('peek');
  const [ballMode, setBallMode] = useState<PreviewMode>('compact');
  const [ballPreviewScene, setBallPreviewScene] = useState<BallPreviewScene>('idle');
  const [ballPreviewClock, setBallPreviewClock] = useState<{ end: number; now: number }>();
  function setBallPreviewState(scene: BallPreviewScene, remaining?: number) {
    setBallPreviewScene(scene);
    const seconds = remaining ?? (scene === 'focus' ? 24 * 60 + 15 : scene === 'deadline' ? 4 * 60 + 59 : undefined);
    const now = Date.now();
    setBallPreviewClock(seconds === undefined ? undefined : { now, end: now + seconds * 1000 });
  }
  const [ballPreviewOrigin, setBallPreviewOrigin] = useState<{ trigger: HTMLButtonElement; scrollTop: number }>();
  const { drafts, setDraft } = useSettingsDrafts();
  const [libraryPreview, setLibraryPreview] = useState<BallDesign>();
  const ballDraft = drafts.ball?.candidate ? (drafts.ball.preview ? drafts.ball.candidate : undefined) : libraryPreview;
  const [ballPlayKey, setBallPlayKey] = useState(0);
  const [playingMorph, setPlayingMorph] = useState(false);
  const lastReset = useRef(appearanceResetKey);
  useLayoutEffect(() => {
    if (lastReset.current === appearanceResetKey) return;
    lastReset.current = appearanceResetKey;
    setBallPreviewOrigin(undefined);
    setLibraryPreview(undefined);
    setDraft('ball', current => current?.preview ? { ...current, preview: undefined } : current);
    setBallMode('compact');
    setBallPreviewState('idle');
    setPlayingMorph(false);
  }, [appearanceResetKey, setDraft]);
  const [previewStageSize, setPreviewStageSize] = useState<{ width: number; height: number }>();
  const [quickPanelMode, setQuickPanelMode] = useState<PreviewMode>('peek');
  const [backdrop, setBackdrop] = useState<'light' | 'dark'>('dark');
  const [playback, setPlayback] = useState(0);
  const isBall = surface === 'ball';
  const isSpirit = surface === 'spirit';
  const isBallStage = isBall || isSpirit;
  const ballClockEnd = ballPreviewClock?.end;
  useEffect(() => {
    if (!isBallStage || ballMode !== 'compact' || ballClockEnd === undefined) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setBallPreviewClock(clock => clock?.end === ballClockEnd ? { ...clock, now } : clock);
      if (now >= ballClockEnd + (ballPreviewScene === 'deadline' ? ballDueFeedbackMs : 0)) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isBallStage, ballMode, ballClockEnd, ballPreviewScene]);
  const isQuickPanel = surface === 'quickPanel';
  const mode = isBallStage ? ballMode : isQuickPanel ? quickPanelMode : islandMode;
  const setMode = isBallStage ? setBallMode : isQuickPanel ? setQuickPanelMode : setIslandMode;
  const savedWidth = settings.islandWidth ?? islandWidthRange.default;
  const savedSideLength = settings.islandSideLength ?? islandSideLengthRange.default;
  const savedPanelHeight = settings.islandPanelHeight ?? islandPanelHeightRange.default;
  const panelDefault = defaultPanelWidth(settings.dock);
  const savedPanelWidth = settings.islandPanelWidth ?? panelDefault;
  const savedBallSize = settings.floatingIslandSize ?? floatingIslandSizeRange.default;
  const ballStyle = settings.floatingIslandStyle ?? 'paper';
  const ballShape = settings.floatingIslandShape ?? 'circle';
  const ballDisplay = settings.floatingIslandDisplay ?? 'smart';
  const ballEmptyMode = settings.floatingBallEmptyMode ?? 'next';
  const [width, setWidth] = useState<number>(savedWidth);
  const [sideLength, setSideLength] = useState<number>(savedSideLength);
  const [panelHeight, setPanelHeight] = useState<number>(savedPanelHeight);
  const [panelWidth, setPanelWidth] = useState<number>(savedPanelWidth);
  const [ballSize, setBallSize] = useState<number>(savedBallSize);
  const preview = useRef<HTMLDivElement>(null);
  const previewPointer = useRef({ x: 0, y: 0 });
  const previewLiquidClipId = 'island-preview-liquid-' + useId().replace(/:/g, '');
  const islandLiquidPreview = Boolean(settings.islandLiquidEdge);
  const islandAppearance = getSurfaceAppearance(settings, 'island');
  const islandNeedsTranslucentForBlur = Boolean(settings.realBackdropBlur && islandAppearance.material === 'paper' && islandAppearance.opacity >= 100);
  useLayoutEffect(() => {
    if (!ballPreviewOrigin) return;
    const section = preview.current?.closest<HTMLElement>('section');
    const scroller = preview.current?.closest<HTMLElement>('.workbench-settings');
    if (section && scroller) {
      const sticky = scroller.querySelector<HTMLElement>('.settings-sticky-bar');
      scroller.scrollTop += section.getBoundingClientRect().top - scroller.getBoundingClientRect().top -
        (sticky?.offsetHeight ?? 0) - 8;
    }
    preview.current?.querySelector<HTMLElement>('[role="img"]')?.focus({ preventScroll: true });
  }, [ballPreviewOrigin]);

  function returnToBallEditor() {
    if (!ballPreviewOrigin) return;
    const { trigger, scrollTop } = ballPreviewOrigin;
    setBallPreviewOrigin(undefined);
    requestAnimationFrame(() => {
      const scroller = preview.current?.closest<HTMLElement>('.workbench-settings');
      const editor = scroller?.querySelector<HTMLDetailsElement>('.ball-preset-custom');
      if (!scroller || !editor) return;
      editor.open = true;
      const target = trigger.isConnected && !trigger.disabled ? trigger :
        editor.querySelector<HTMLElement>('.ball-preset-json textarea, .ball-preset-name input:enabled');
      scroller.scrollTop = scrollTop;
      target?.focus({ preventScroll: true });
      if (!target) return;
      const viewport = scroller.getBoundingClientRect();
      const sticky = scroller.querySelector<HTMLElement>('.settings-sticky-bar');
      const visibleTop = Math.max(viewport.top, sticky?.getBoundingClientRect().bottom ?? viewport.top) + 8;
      const visibleBottom = viewport.bottom - 8;
      const bounds = target.getBoundingClientRect();
      if (bounds.top < visibleTop) scroller.scrollTop += bounds.top - visibleTop;
      else if (bounds.bottom > visibleBottom) scroller.scrollTop += bounds.bottom - visibleBottom;
    });
  }
  const previousPreviewMode = useRef(mode);
  const previewSpeed = (mode === 'compact' ? settings.islandCollapseSpeed : settings.islandExpandSpeed) ?? 'standard';
  const dock = isBallStage ? 'float' : chosenPreview ?? (settings.dock === 'float' ? 'top' : settings.dock);
  const sidePreviewDock = dock === 'left' || (dock === 'top' && settings.dock === 'left') ? 'left' : 'right';
  const theme = settings.islandTheme ?? 'warm';
  const placement = settings.islandCategoryPlacement ?? 'left';
  const base = islandThemes[theme];
  const selectedPalette = activeNamedPalette(settings);
  const palettes = settings.namedPalettes ?? [];
  const themeColors = activeIslandPalette(settings, theme);
  const themeTone = islandThemeTone(theme, themeColors);
  const themeColorReference = useRef<HTMLDivElement>(null);
  const [themeColorDefaults, setThemeColorDefaults] = useState<IslandPalette>({});
  useLayoutEffect(() => {
    if (surface === 'theme' && themeColorReference.current) {
      setThemeColorDefaults(readWorkbenchThemeColors(themeColorReference.current));
    }
  }, [surface, theme, themeColors]);
  const motion = settings.islandMotion ?? (settings.reducedMotion ? 'off' : 'system');
  const effectiveMotion = settings.reducedMotion || systemReduced ? 'off' : motion;
  const ballMotionEnabled = !settings.reducedMotion && !systemReduced;
  const summary = settings.islandCompactContent === 'summary';
  const explicitCategory = categories.find(category => category.id === settings.islandCategoryId);
  const legacyCategoryId = settings.islandContent === 'tasks' ? defaultCategories?.task
    : settings.islandContent === 'notes' ? defaultCategories?.note : undefined;
  const legacyCategory = categories.find(category => category.id === legacyCategoryId);
  const selectedCategory = settings.islandContent === 'category' ? explicitCategory : legacyCategory;
  const content = settings.islandContent === 'category' || legacyCategory ? 'category' : settings.islandContent === 'today' ? 'today' : 'auto';
  const categoryIsNotes = selectedCategory !== undefined && selectedCategory.id === defaultCategories?.note;
  const focusedPreview = content === 'auto';
  const previewSummary = selectedCategory?.name ?? `今日 ${exampleAgenda.length} 件待办`;
  const previewRows = categoryIsNotes ? exampleNotes : exampleAgenda;
  const panelRows = isBallStage ? previewRows.slice(0, 2) : previewRows;
  const previewCategories = panelCategoryShortcuts(categories, selectedCategory?.id ?? null, categories, settings);
  const previewCategoryIcons = resolveCategoryIcons(categories, defaultCategories);
  const previewCategoryDirectory = showPanelCategoryDirectory(previewCategories.length, categories.length, settings);
  const panelCategoryMode = settings.islandPanelCategoryMode ?? 'auto';
  const panelCategoryLimit = settings.islandPanelCategoryLimit;
  const compactCaption = summary ? (focusedPreview ? '专注中' : previewSummary) : previewRows[0].title;
  const compactTimer = (summary ? focusedPreview : Boolean(previewRows[0].time)) ? '24:15' : undefined;
  const handleStudioShellPreview = useCallback((motion: BallShellMotion | undefined, scene: BallScenario, playKey: number) => {
    setStudioShellPreview({ motion, playKey });
    setBallMode('compact');
    setBallPreviewState(scene);
  }, []);
  const handleStudioEffectPreview = useCallback((design: BallDesign | undefined, scenario: BallScenario, playKey: number) => {
    setStudioEffectPreview({ design, playKey });
    setBallMode('compact');
    setBallPreviewState(scenario);
  }, []);
  const ballDesign = ballDraft ?? (ballStudioTab === 'effect' ? studioEffectPreview?.design : undefined) ?? settings.activeBallDesign?.design;
  const legacyBallAppearance = ballDesign ? ballDesign.legacyAppearance : settings.floatingBallAppearance;
  const draftBase = ballDraft?.base;
  const previewBallDisplay = draftBase?.display ?? ballDisplay;
  const previewEmptyMode = draftBase?.emptyMode ?? ballEmptyMode;
  const timedPreview = ballPreviewScene === 'deadline' && ballPreviewClock
    ? ballDeadlineScenario(ballPreviewClock.end, ballPreviewClock.now, false) : undefined;
  const ballPreviewState: BallScenario = ballPreviewScene === 'noTasks' ? previewEmptyMode === 'next' ? 'upcoming' : 'empty'
    : timedPreview ?? ballPreviewScene;
  const selectedBallScene = timedPreview ?? ballPreviewScene;
  const ballPreviewNoToday = ballPreviewState === 'empty' || ballPreviewState === 'upcoming';
  const previewDeadline = ballPreviewState === 'deadline' || ballPreviewState === 'due' || ballPreviewState === 'overdue';
  const ballPreviewPhase = previewBallDisplay !== 'count' && !summary && previewDeadline ? ballPreviewState : undefined;
  const basePreviewScene = previewBallDisplay === 'count' && (ballPreviewState === 'focus' || previewDeadline || ballPreviewState === 'upcoming' || ballPreviewScene === 'noTasks')
    ? 'idle' : previewDeadline && !ballPreviewPhase ? 'idle' : ballPreviewState;
  const ballInteraction = stagePointer ?? (basePreviewScene === 'hover' || basePreviewScene === 'pressed' ? basePreviewScene : undefined);
  const resolvedScene = resolveBallInteraction(ballDesign, ballInteraction ? 'idle' : basePreviewScene, ballInteraction);
  const { scenario: faceScene, effect, effectScenario, pauseDecoration } = resolvedScene;
  const shellMotion = ballStudioTab === 'shell' && studioShellPreview ? studioShellPreview.motion : activeBallShell(settings);
  const effectiveBallPlayKey = ballPlayKey + (ballStudioTab === 'shell' ? (studioShellPreview?.playKey ?? 0) : ballStudioTab === 'effect' ? (studioEffectPreview?.playKey ?? 0) : 0);
  const canPlayBase = pauseDecoration ? !shellMotion && ballDesign?.base?.showSurface !== false :
    Boolean((!shellMotion && !ballDesign && !legacyBallAppearance && faceScene !== 'overdue') ||
      ballScene(effect?.design ?? ballDesign, effect ? effectScenario : faceScene)?.tracks?.length ||
      ((faceScene === 'idle' || ballPreviewNoToday) && legacyBallAppearance && legacyBallAppearance.motion !== 'none'));
  const canPlayBall = canPlayBase || Boolean(ballShellScene(shellMotion, ballInteraction ?? faceScene)) || Boolean(settings.floatingBallSpirit);
  const previewBallSize = draftBase?.size ?? ballSize;
  const previewBallShapeBase = draftBase?.shape ?? ballShape;
  const ballPreviewActivity = faceScene === 'focus' ? 'focus' : ballPreviewPhase ? 'deadline' : undefined;
  const previewMotionHintId = useId();
  const playbackPaused = systemReduced ? '系统已开启减少动效，暂停播放。'
    : settings.reducedMotion ? '悬笺已开启减少动效，暂停播放。'
    : ballMode !== 'compact' ? '切换到「收起」可预览球面动效和变形。' : '';
  const ballMotionHint = !canPlayBall ? '当前情景使用静态球面。' : '';
  const ballMorphHint = !(draftBase?.autoShape ?? settings.floatingIslandAutoShape) ? '临近截止时自动变形已关闭。'
    : previewBallShapeBase === 'capsule' ? '当前已是短胶囊，无需变形。'
    : previewBallDisplay === 'count' ? '显示待办数量时保持当前形态。'
    : summary ? '仅显示概况时保持当前形态。'
    : ballPreviewPhase !== 'deadline' ? '切换到「临近截止」可预览变形。' : '';
  const playbackHint = playbackPaused || ballMotionHint + ballMorphHint;
  const canPlayMorph = isBallStage && !playbackPaused && !ballMorphHint;
  const previewMorph = canPlayMorph && playingMorph;
  const ballPreviewShape = previewMorph ? 'capsule' : previewBallShapeBase;
  const ballDevicePixel = useBallDevicePixel();
  const ballAspect = ballPreviewShape === 'capsule' ? 2 : 1;
  const spiritPreviewVisual = Boolean(settings.floatingBallSpirit || isSpirit);
  const fittedBallSize = !previewStageSize ? previewBallSize : (() => {
    const widthFactor = ballAspect + (spiritPreviewVisual ? (ballPreviewShape === 'capsule' ? 0.34 : 0.36) : 0);
    const maxByWidth = Math.floor((previewStageSize.width - 18) / widthFactor);
    const hasStageTip = previewStageSize.height >= 156;
    const verticalPad = hasStageTip ? 34 : 16;
    const bottomExtra = spiritPreviewVisual && ballPreviewShape !== 'capsule' ? 28 : 0;
    const topRatio = spiritPreviewVisual ? 0.24 : 0;
    const maxByHeight = Math.floor((previewStageSize.height - verticalPad - bottomExtra) / (1 + topRatio));
    return Math.min(previewBallSize, Math.max(36, Math.min(maxByWidth, maxByHeight)));
  })();
  // 空日样例还有一件明天的待办；数量模式统计全库，不受日期与分类影响。
  const previewBallTotal = ballPreviewScene === 'noTasks' || ballPreviewState === 'upcoming' ? 1
    : ballPreviewState === 'empty' ? 0 : exampleAgenda.length;
  const previewBallCount = previewBallDisplay === 'count' ? previewBallTotal : ballPreviewNoToday ? 0 : previewRows.length;
  const nextPreviewTitle = ballPreviewState === 'upcoming' ? (summary ? '下一项' : '核对评审记录') : undefined;
  const previewUpcoming = nextPreviewTitle && previewBallDisplay === 'smart'
    ? { label: '明天 10:00', title: nextPreviewTitle } : undefined;
  const previewBallSubject = previewBallDisplay === 'count' ? undefined
    : ballPreviewNoToday ? (previewBallDisplay === 'title' ? nextPreviewTitle : undefined)
    : summary ? undefined : '校对纸张色样';
  const previewSeconds = ballPreviewClock ? Math.max(0, Math.ceil((ballPreviewClock.end - ballPreviewClock.now) / 1000)) : 0;
  const previewBallValue = ballPreviewPhase === 'due' ? '到期' : ballPreviewPhase === 'overdue' ? '逾期'
    : ballPreviewActivity ? ballTimerLabel(previewSeconds) : previewBallCount;
  const previewBallLabel = ballPreviewPhase === 'due' ? '已到期' : ballPreviewPhase === 'overdue' ? '已逾期'
    : ballPreviewPhase === 'deadline' ? '距截止' : ballPreviewActivity === 'focus' ? '专注中' : undefined;
  const emptySceneReadout = previewBallDisplay === 'count' ? `未完成 ${previewBallCount} 项`
    : previewUpcoming ? `${previewUpcoming.label}，${previewUpcoming.title}` : previewBallSubject ?? '空闲';
  const previewTarget = mode === 'compact' ? isBallStage ? 'ball' : 'island' : 'quickPanel';
  const ballAppearance = getSurfaceAppearance(settings, 'ball');
  const ballPreviewAppearance = { material: draftBase?.material ?? ballAppearance.material, opacity: draftBase?.opacity ?? ballAppearance.opacity };
  const { material: previewMaterial, opacity: previewOpacity } = previewTarget === 'ball'
    ? ballPreviewAppearance : getSurfaceAppearance(settings, previewTarget);
  const workbenchAppearance = getSurfaceAppearance(settings, 'workbench');
  const previewStyle = {
    ...islandThemeStyle(theme, themeColors, previewOpacity),
    '--ball-device-pixel': ballDevicePixel,
    '--material-alpha': `${previewOpacity}%`,
    '--preview-capsule-width': `${width / islandWidthRange.max * 96}%`,
    '--preview-side-length': `${sideLength / islandSideLengthRange.max * 60}%`,
    '--preview-panel-ratio': panelWidth / panelHeight,
    '--preview-panel-height': `${(isQuickPanel ? 54 : 48) + (panelHeight - islandPanelHeightRange.min) /
      (islandPanelHeightRange.max - islandPanelHeightRange.min) * (isQuickPanel ? 34 : 46)}%`,
    '--island-ball-size': `${fittedBallSize}px`,
  } as CSSProperties;

  const materialControl = (target: AppearanceSurface) => {
    const field = target === 'island' ? 'islandSurface' : target === 'ball' ? 'floatingIslandSurface' :
      target === 'quickPanel' ? 'quickPanelSurface' : 'workbenchSurface';
    const selection = settings[field] ?? (target === 'island' || target === 'workbench' ? 'paper' : 'inherit');
    const showTarget = () => {
      if (target === 'island') setIslandMode('compact');
      if (target === 'ball') setBallMode('compact');
    };
    return <MaterialControl target={target} selection={selection} onOpenOpacity={onOpenOpacity}
      onMaterial={next => {
        showTarget();
        update({ [field]: next === 'inherit' ? undefined : next });
      }} />;
  };

  function changeThemeColor(key: keyof IslandPalette, color: string) {
    update(current => {
      if (selectedPalette) return { namedPalettes: current.namedPalettes?.map(item =>
        item.id === selectedPalette.id ? { ...item, colors: { ...item.colors, [key]: color } } : item) };
      return { islandPalette: { ...current.islandPalette, [theme]: { ...current.islandPalette?.[theme], [key]: color } } };
    });
  }

  function themeColorControl([key, label]: readonly [keyof IslandPalette, string]) {
    const value = themeColors?.[key] ?? themeColorDefaults[key];
    return value && <ThemeColorControl key={`${theme}-${key}-${value}`} label={label} value={value}
      onSave={color => changeThemeColor(key, color)} />;
  }

  function restoreThemeColors() {
    update(current => {
      const islandPalette = { ...current.islandPalette };
      delete islandPalette[theme];
      return { islandPalette };
    });
  }
  const changeTheme = (id: typeof theme) => update({ islandTheme: id, activeNamedPalette: undefined,
    ...(id === 'warm' || id === 'rice' ? { paperPreset: id } : {}) });

  useLayoutEffect(() => {
    const compact = mode === 'compact';
    const modeChanged = previousPreviewMode.current !== mode;
    previousPreviewMode.current = mode;
    if (preview.current && (!compact || modeChanged)) return playIslandMotion(preview.current, effectiveMotion, dock, previewSpeed, compact);
  }, [surface, mode, effectiveMotion, dock, playback, previewSpeed]);

  useEffect(() => setWidth(savedWidth), [savedWidth]);
  useEffect(() => setSideLength(savedSideLength), [savedSideLength]);
  useEffect(() => setPanelHeight(savedPanelHeight), [savedPanelHeight]);
  useEffect(() => setPanelWidth(savedPanelWidth), [savedPanelWidth]);
  useEffect(() => setBallSize(savedBallSize), [savedBallSize]);
  useEffect(() => {
    if (!canPlayMorph) {
      setPlayingMorph(false);
      return;
    }
    if (!playingMorph) return;
    const timer = window.setTimeout(() => setPlayingMorph(false), floatingCapsuleDuration);
    return () => window.clearTimeout(timer);
  }, [canPlayMorph, playingMorph]);
  useLayoutEffect(() => {
    const stage = preview.current;
    if (!stage || !isBallStage || ballMode !== 'compact') return;
    const measure = () => setPreviewStageSize({ width: stage.clientWidth, height: stage.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [isBallStage, ballMode]);
  const previewStates = <div className="island-settings-segments" aria-label="预览状态" role="group">
    {(Object.keys(previewModes) as PreviewMode[]).filter(state => !isQuickPanel || state !== 'compact').map(state => <button type="button" key={state} aria-label={`预览${previewModes[state]}`}
      aria-pressed={mode === state} onClick={() => setMode(state)}>{previewModes[state]}</button>)}
  </div>;
  const previewBackdrop = <div className="island-settings-segments" role="group" aria-label="预览桌面">
    <button type="button" aria-pressed={backdrop === 'light'} onClick={() => setBackdrop('light')}>浅色桌面</button>
    <button type="button" aria-pressed={backdrop === 'dark'} onClick={() => setBackdrop('dark')}>深色桌面</button>
  </div>;

  function renderBallPreview({ material, opacity }: typeof ballPreviewAppearance, label: string, subPreview = false) {
    return <div className="island-ball-frame island-preview-ball-frame"
      data-island-motion-part data-shape={ballPreviewShape}
      data-spirit={spiritPreviewVisual ? 'true' : undefined}
      data-motion-enabled={ballMotionEnabled || undefined}
      role="img" tabIndex={0}
      onPointerEnter={() => setStagePointer('hover')}
      onPointerMove={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          previewPointer.current.x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
          previewPointer.current.y = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
        }
      }}
      onPointerLeave={() => {
        previewPointer.current.x = 0;
        previewPointer.current.y = 0;
        setStagePointer(undefined);
      }}
      onPointerDown={() => setStagePointer('pressed')}
      onPointerUp={() => setStagePointer('hover')}
      onClick={isSpirit && !subPreview ? () => {
        const nextCount = spiritPreviewPetCount + 1;
        setSpiritPreviewPetCount(nextCount);
        setSpiritCelebrateKey(key => key + 1);
        setSpiritCelebrateAt(Date.now());
        setSpiritPreviewMood(nextCount % 3 === 0 ? 'star' : 'love');
        const petLines = activePersona.id === 'strict'
          ? ['别光顾着撸预览球，真待办清完没？', '再摸我头饰都要歪啦！', '行吧，看你这么诚恳，准你再摸一下。']
          : activePersona.id === 'concise'
            ? ['摸头测试通过。', '互动状态正常。', '连续互动响应正常。']
            : activePersona.id === 'cheerful'
              ? ['嘿嘿试撸成功！元气值飙升中～', '蹭蹭～换个新头饰给我试试嘛！', '贴贴三连！今天也要元气满满呀～']
              : ['蹭蹭～这样轻抚手感刚刚好。', '嘿嘿被摸头啦，随时听候吩咐。', '承蒙偏爱，愿今日诸事顺遂。'];
        setSpiritCustomBubble({
          meta: `${spiritDisplayName} · 试演摸头`,
          text: petLines[(nextCount - 1) % petLines.length],
        });
      } : undefined}
      onPointerCancel={() => {
        previewPointer.current.x = 0;
        previewPointer.current.y = 0;
        setStagePointer(undefined);
      }}
      title={previewUpcoming ? `${previewUpcoming.label} · ${previewUpcoming.title}` : previewBallSubject}
      aria-label={ballPreviewNoToday ? `${label}，今日无待办，${emptySceneReadout}`
        : [label, previewBallSubject, previewBallLabel ?? '待办数量', previewBallValue].filter(Boolean).join('，')}>
      <span className={`${subPreview ? 'ball-subpreview-ball' : 'island-preview-ball'} island-ball-surface`}
        data-ball-style={draftBase?.style ?? ballStyle} data-shape={ballPreviewShape} data-surface={material}
        data-spirit={Boolean(settings.floatingBallSpirit || isSpirit) ? 'true' : undefined}
        data-design-surface={!(Boolean(settings.floatingBallSpirit || isSpirit) && evaluateSpiritCompatibility({
          spirit: true, design: ballDesign, shellMotion, appearance: legacyBallAppearance, effectDesign: resolvedScene.effect?.design,
        }).suspendDesignLayers) && ballDesign?.base?.showSurface === false ? 'artwork' : undefined}
        data-activity={ballPreviewActivity} data-urgent={Boolean(ballPreviewPhase) || undefined} data-display={previewBallDisplay}>
        <FloatingBallFace diameter={fittedBallSize} shape={ballPreviewShape} kind={ballPreviewActivity} deadlinePhase={ballPreviewPhase}
          count={previewBallCount} totalCount={previewBallTotal}
          timerAvailable={ballPreviewActivity === 'focus' || ballPreviewPhase === 'deadline'}
          appearance={legacyBallAppearance} upcoming={previewUpcoming} interaction={ballInteraction} resolvedScene={resolvedScene}
          design={ballDesign} shellMotion={shellMotion} scenario={faceScene} playKey={effectiveBallPlayKey} surfaceOpacity={opacity}
          feedbackKey={previewMorph ? 'morph' : ballPreviewActivity === 'focus' ? 'focus' : undefined}
          celebrateKey={isSpirit && !subPreview ? spiritCelebrateKey : 0}
          celebrateAt={isSpirit && !subPreview ? spiritCelebrateAt : 0}
          moodOverride={isSpirit && !subPreview ? spiritPreviewMood : undefined}
          motionEnabled={ballMotionEnabled}
          spirit={Boolean(settings.floatingBallSpirit || isSpirit)}
          spiritAccessory={settings.spiritAccessory}
          pointerRef={previewPointer}
          value={previewBallValue}
          progress={ballPreviewPhase === 'deadline' ? previewSeconds / 3600 : ballPreviewActivity === 'focus' ? previewSeconds / 1500 : undefined}
          display={previewBallDisplay}
          label={previewBallLabel}
          subject={previewBallSubject} />
      </span>
    </div>;
  }

  const previewLiquidGeom = dock !== 'float' && islandLiquidPreview ? (() => {
    const m = liquidEdgeMetrics(dock, false, width, sideLength);
    return {
      ...m,
      clipPath: buildLiquidEdgePath(dock, m.width, m.height, m.fillet, m.radius, { normalized: true }),
      strokePath: buildLiquidEdgePath(dock, m.width, m.height, m.fillet, m.radius, { openFlushEdge: true }),
    };
  })() : null;

  const visualPreview = <div className="island-preview appearance-desktop-preview" ref={preview} style={previewStyle} data-theme={theme} data-tone={themeTone}
    data-category-placement={placement} data-dock={dock} data-state={mode} data-display={isBallStage ? previewBallDisplay : undefined}
    data-surface={previewMaterial} data-preview-object={previewTarget} data-surface-translucent={previewOpacity < 100 || undefined}
    data-real-backdrop-preview={Boolean(settings.realBackdropBlur && (previewMaterial !== 'paper' || previewOpacity < 100)) || undefined}
    data-backdrop={backdrop} aria-hidden={isBallStage && mode === 'compact' ? undefined : true}>
    {mode === 'compact' && dock === 'float' ? renderBallPreview(ballPreviewAppearance, '悬笺球预览') :
      mode === 'compact' ? <div className="island-preview-capsule" data-island-motion-part
        data-liquid-edge={previewLiquidGeom ? 'true' : undefined}
        style={previewLiquidGeom ? { clipPath: `url(#${previewLiquidClipId})` } : undefined}>
      {previewLiquidGeom && <>
        <svg className="island-liquid-defs" width="0" height="0" aria-hidden="true">
          <defs>
            <clipPath id={previewLiquidClipId} clipPathUnits="objectBoundingBox">
              <path d={previewLiquidGeom.clipPath} />
            </clipPath>
          </defs>
        </svg>
        <svg className="island-liquid-rim" viewBox={`0 0 ${previewLiquidGeom.width} ${previewLiquidGeom.height}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={previewLiquidGeom.strokePath} vectorEffect="non-scaling-stroke" />
        </svg>
      </>}
      <i />
      {dock !== 'top' ? <>
        <Icon name="down" size={12} />
        <div className="island-preview-side-readout"><span>{compactCaption}</span>{compactTimer && <time>{compactTimer}</time>}</div>
      </> : <>
        <span>{compactCaption}</span>
        {compactTimer && <time>{summary ? compactTimer : `还有 ${compactTimer}`}</time>}
        {!summary && !categoryIsNotes && <b>完成</b>}
      </>}
    </div> : <div className="island-preview-expanded" data-island-motion-surface>
      {mode === 'peek' && <WindowBackground image={settings.backgroundImage} />}
      <header data-island-motion-part>
        <i className="island-preview-status-dot" /><span className="island-preview-title">{mode === 'capture' ? '快记' : '纸笺面板'}</span>
        {mode === 'peek' && <OutlineIcon name="search" size={12} />}
        <Icon name="pin" size={12} /><span className="island-preview-fold"><Icon name="down" size={12} /></span>
      </header>
      <div className="island-preview-workspace">
        {mode === 'peek' && <div className="island-preview-tabs" data-island-motion-part>
          <div className="island-preview-category-heading" data-directory={previewCategoryDirectory || undefined}>
            <span><OutlineIcon name="folderOpen" size={11} />分类</span>{previewCategoryDirectory && <i className="island-preview-directory"><Icon name="search" size={11} /></i>}
          </div>
          <div className="island-preview-tab-list" tabIndex={-1}>
            <span data-selected={!selectedCategory || undefined}><OutlineIcon name="board" size={11} /><span>全部</span></span>
            {previewCategories.map(category => <span key={category.id} data-selected={category === selectedCategory || undefined}>
              <OutlineIcon name={previewCategoryIcons.get(category.id) ?? 'folder'} size={11} /><span>{category.name}</span>
            </span>)}
          </div>
        </div>}
        <div className="island-preview-list" tabIndex={-1}>
          {mode === 'capture' ? <div className="island-preview-inline-capture" data-island-motion-part>
            <div className="island-preview-entry">明早九点提醒我提交报价</div>
            <div className="island-preview-capture-actions"><span>明天 09:00</span><b>存入纸笺</b></div>
          </div> : focusedPreview && <div className="island-preview-current" data-island-motion-part>
            <div><strong>{exampleTitle}</strong><time>24:15</time></div><i />
          </div>}
          {isQuickPanel && mode === 'peek' && <div className="island-preview-group-heading">未完成 <small>{panelRows.length} 项</small></div>}
          {mode === 'peek' && <div className="island-preview-agenda" data-island-motion-part>
            {panelRows.map(({ time, title, status }) => <div key={title}>
              {time ? <time className="island-preview-row-meta">{time}</time> : <Icon name="note" size={11} />}
              <span>{title}</span>{status && <small data-urgent={status === '紧急' || undefined}>{status}</small>}
            </div>)}
          </div>}
        </div>
      </div>
      {focusedPreview && mode === 'peek' && <footer className="island-preview-actions" data-island-motion-part><b>完成本次</b><span>推迟 15 分钟</span></footer>}
    </div>}
  </div>;

  const themeSettings = <div className="appearance-shared-settings">
    <section className="island-appearance-options" aria-label="全局主题">
      <fieldset className="island-appearance-row">
        <legend>主题配色</legend>
        <p className="island-setting-hint">同步应用于纸笺中心、纸笺面板、纸笺岛、悬笺球和月历。</p>
        <div className="island-theme-swatches">
          {islandThemeIds.map(id => {
            const sample = islandThemes[id];
            return <label key={id} style={islandThemeStyle(id, settings.islandPalette?.[id])}>
              <input className="sr-only" type="radio" name="全局主题" value={id} checked={!selectedPalette && id === theme}
                onClick={!selectedPalette && id === theme ? () => changeTheme(id) : undefined} onChange={() => changeTheme(id)} />
              <i className="island-swatch-preview" aria-hidden="true"><i /><i /><i /></i>
              <span>{sample.label}{!selectedPalette && id === theme && <Icon name="check" size={14} />}</span>
            </label>;
          })}
        </div>
      </fieldset>
    </section>
    <NamedPaletteLibrary palettes={palettes} selected={selectedPalette?.id} revealId={revealPaletteId}
      onRevealed={() => setRevealPaletteId(undefined)}
      onApply={id => update(current => current.namedPalettes?.some(item => item.id === id)
        ? { islandTheme: 'custom', activeNamedPalette: id } : {})}
      onRename={(id, name) => update(current => {
        const items = current.namedPalettes ?? [];
        if (!paletteNameAvailable(name, items, id)) throw new Error('已有同名配色方案。');
        return { namedPalettes: items.map(item => item.id === id ? { ...item, name } : item) };
      })}
      onRemove={id => update(current => ({
        namedPalettes: current.namedPalettes?.filter(item => item.id !== id),
        activeNamedPalette: current.activeNamedPalette === id ? undefined : current.activeNamedPalette,
      }))} />
    <section className="island-appearance-options island-theme-color-settings" aria-labelledby="island-color-heading">
        <div className="theme-color-reference" ref={themeColorReference} data-tone={themeTone} aria-hidden="true"
          style={{ ...islandThemeStyle(theme, themeColors), display: 'none', forcedColorAdjust: 'none' }}>
          {Object.entries(workbenchThemeColorSamples).map(([role, property]) =>
            <span key={role} data-color-role={role} style={{ color: `var(${property})` }} />)}
        </div>
        <div className="island-motion-heading">
          <h2 id="island-color-heading">{selectedPalette?.name ?? base.label}配色</h2>
          <button className="text-button" type="button" disabled={!themeColors || Boolean(selectedPalette)} onClick={restoreThemeColors}>恢复当前主题</button>
        </div>
        <div className="island-theme-color-grid">
          {themeColorFields.map(themeColorControl)}
        </div>
        <details className="theme-color-details">
          <summary><span>面板、控件与状态配色</span><small aria-hidden="true">15 项</small></summary>
          {themeColorGroups.map(({ label, fields }) => <fieldset key={label} className="island-appearance-row">
            <legend>{label}</legend>
            <div className="island-theme-color-grid">{fields.map(themeColorControl)}</div>
          </fieldset>)}
        </details>
        <p className="island-setting-hint">文字和控件边界对比不足时自动调整。</p>
    </section>
    <PaletteGenerator palettes={palettes} settingsOnDisk={settingsOnDisk} onOpenServices={() => onOpenAiSettings('theme')}
      onApply={palette => update(current => ({
        islandTheme: 'custom', activeNamedPalette: undefined, islandPalette: { ...current.islandPalette, custom: palette },
      }))}
      onSave={onSaveNamedPalette} onSaved={setRevealPaletteId} />
  </div>;

  const islandSettings = <div className="island-appearance-pane island-settings-layout">
    <div className="island-appearance-form island-display-options">
      {materialControl('island')}
      <section className="island-appearance-options" aria-label="收起内容设置">
        <h2>收起内容</h2>
        <AppearanceOptions hideLegend legend="收起内容" options={[[ 'detail', '纸笺与提醒' ], [ 'summary', '仅显示概况' ]]}
          value={summary ? 'summary' : 'detail'} onChange={islandCompactContent => {
            setIslandMode('compact');
            update({ islandCompactContent });
          }} />
      </section>
      <section className="island-appearance-options island-content-options" aria-label="显示内容">
        <h2>显示内容<small>用于纸笺岛与面板</small></h2>
        <AppearanceOptions hideLegend legend="显示内容" options={contentOptions} value={content}
          onChange={islandContent => update(islandContent === 'category'
            ? { islandContent, islandCategoryId: selectedCategory?.id ?? explicitCategory?.id ?? null }
            : { islandContent })} />
        {content === 'category' && <label className="island-content-target">
          <span>展示目标</span><strong>{selectedCategory?.name ?? '选择分类'}</strong><i className="paper-select-indicator" aria-hidden="true" />
          <select aria-label="纸笺岛展示分类" value={selectedCategory?.id ?? ''} onChange={event => update({
            islandContent: 'category', islandCategoryId: event.target.value || null,
          })}>
            <option value="">{categories.length ? '选择分类' : '尚无分类'}</option>
            {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </label>}
      </section>
      <section className="island-appearance-options island-visual-enhancements" aria-label="轮廓与桌面透视">
        <h2>轮廓与桌面透视</h2>
        <div className="island-visual-enhancements-grid">
          <label className="settings-row">
            <span>贴边液态内凹耳翼
              <small id="island-liquid-edge-hint">贴边收起采用内凹倒角，外侧不拦截点击。</small></span>
            <input type="checkbox" role="switch" aria-label="贴边液态内凹耳翼" aria-describedby="island-liquid-edge-hint"
              checked={settings.islandLiquidEdge ?? false}
              onChange={event => {
                setIslandMode('compact');
                update({ islandLiquidEdge: event.target.checked });
              }} />
          </label>
          <label className="settings-row">
            <span>真实桌面毛玻璃
              <small id="island-real-backdrop-hint">{islandNeedsTranslucentForBlur
                ? '需切换磨砂/亚克力或调低不透明度后生效。'
                : '采样窗后桌面实时柔焦，静止自动降频。'}</small></span>
            <input type="checkbox" role="switch" aria-label="真实桌面毛玻璃" aria-describedby="island-real-backdrop-hint"
              checked={settings.realBackdropBlur ?? false}
              onChange={event => {
                setIslandMode('compact');
                update({ realBackdropBlur: event.target.checked });
              }} />
          </label>
        </div>
        {islandNeedsTranslucentForBlur && <div className="island-backdrop-quick-row">
          <button type="button" className="plain-button" onClick={() => {
            setIslandMode('compact');
            update(current => ({
              islandSurface: 'frosted',
              surfaceOpacities: { ...current.surfaceOpacities, island: 82 },
            }));
          }}>一键切至磨砂玻璃 (82%)</button>
        </div>}
      </section>
    </div>
    <aside className="island-appearance-aside island-preview-aside">
      <section className="island-appearance-options island-preview-settings" aria-label="纸笺岛预览">
        <div className="island-preview-header">
          <strong>纸笺岛预览</strong>
          <div className="island-preview-controls">
            <div className="island-settings-segments" aria-label="预览位置" role="group">
              {(Object.keys(locations) as IslandDock[]).map(position => <button type="button" key={position} aria-label={`预览${locations[position]}`}
                aria-pressed={dock === position} onClick={() => setChosenPreview(position)}>{locations[position]}</button>)}
            </div>
            {previewStates}
          </div>
        </div>
        {visualPreview}
        <div className="island-preview-footer">{previewBackdrop}<small>仅供实时预览</small></div>
      </section>
    </aside>
    <div className="island-settings-bottom-row">
      <section className="island-appearance-options island-motion-settings" aria-labelledby="island-motion-heading">
        <div className="island-motion-heading">
          <h2 id="island-motion-heading">展开动效</h2>
          <button type="button" className="plain-button island-preview-replay" disabled={effectiveMotion === 'off'}
            onClick={() => { if (mode === 'compact') setMode('peek'); setPlayback(value => value + 1); }}><Icon name="play" size={14} />播放动效</button>
        </div>
        <AppearanceOptions hideLegend legend="展开动效" options={motionOptions} value={motion}
          onChange={islandMotion => update({ islandMotion })} />
        {motion !== 'off' && (settings.reducedMotion || systemReduced) &&
          <p className="island-setting-hint">{systemReduced ? '系统已关闭动画' : '减少动效已开启'}</p>}
      </section>
      <section className="island-appearance-options island-dimension-settings" aria-labelledby="island-dimension-title">
        <h2 id="island-dimension-title">尺寸调节</h2>
        <IslandSizeSetting id="island-width" label="顶部胶囊宽度" resetLabel="恢复默认宽度" range={islandWidthRange} value={width}
          onPreview={value => { setWidth(value); setChosenPreview('top'); setMode('compact'); }}
          onSave={islandWidth => update({ islandWidth })} />
        <IslandSizeSetting id="island-side-length" label="侧边收起条长度" resetLabel="恢复默认侧边长度" range={islandSideLengthRange} value={sideLength}
          onPreview={value => { setSideLength(value); setChosenPreview(sidePreviewDock); setMode('compact'); }}
          onSave={islandSideLength => update({ islandSideLength })} />
      </section>
    </div>
  </div>;

  const quickPanelSettings = <div className="island-appearance-pane quick-panel-appearance">
    <div className="island-appearance-form quick-panel-controls">
      {materialControl('quickPanel')}
      <section className="island-appearance-options quick-panel-category-placement" aria-label="分类栏设置">
        <h2>分类栏位置</h2>
        <AppearanceOptions hideLegend legend="分类栏位置" options={[[ 'left', '左侧' ], [ 'top', '顶部' ], [ 'right', '右侧' ]]}
          value={placement} onChange={islandCategoryPlacement => { setQuickPanelMode('peek'); update({ islandCategoryPlacement }); }} />
      </section>
      <section className="island-appearance-options quick-panel-dimensions" aria-label="纸笺面板尺寸">
        <h2>
          <span>面板尺寸</span>
          <button type="button" className="plain-button"
            disabled={panelWidth === panelDefault && panelHeight === islandPanelHeightRange.default}
            onClick={() => {
              setPanelWidth(panelDefault);
              setPanelHeight(islandPanelHeightRange.default);
              setQuickPanelMode('peek');
              update({ islandPanelWidth: undefined, islandPanelHeight: islandPanelHeightRange.default });
            }}>恢复默认尺寸</button>
        </h2>
        {(() => {
          const matched = panelSizePresets.find(preset => preset.width === panelWidth && preset.height === panelHeight)?.id ?? 'custom';
          return <div className="settings-size-preset-grid" role="group" aria-label="纸笺面板尺寸预设">
            {panelSizePresets.map(preset => <button key={preset.id} type="button" className="settings-size-preset"
              aria-pressed={matched === preset.id}
              onClick={() => {
                setPanelWidth(preset.width);
                setPanelHeight(preset.height);
                setQuickPanelMode('peek');
                update({ islandPanelWidth: preset.width, islandPanelHeight: preset.height });
              }}>
              <strong>{preset.label}</strong>
              <small>{preset.width} × {preset.height}</small>
            </button>)}
            <div className="settings-size-preset" data-active={matched === 'custom' || undefined}>
              <strong>当前尺寸</strong>
              <small>{panelWidth} × {panelHeight}</small>
            </div>
          </div>;
        })()}
        <IslandSizeSetting id="island-panel-width" label="纸笺面板宽度" resetLabel="恢复纸笺面板默认宽度" visibleLabel="宽度"
          range={{ ...islandPanelWidthRange, default: panelDefault }} value={panelWidth}
          onPreview={value => { setPanelWidth(value); setQuickPanelMode('peek'); }}
          onSave={islandPanelWidth => update({ islandPanelWidth })} onReset={() => update({ islandPanelWidth: undefined })} />
        <IslandSizeSetting id="island-panel-height" label="纸笺面板高度" resetLabel="恢复纸笺面板默认高度" range={islandPanelHeightRange} value={panelHeight}
          visibleLabel="高度"
          onPreview={value => { setPanelHeight(value); setQuickPanelMode('peek'); }}
          onSave={islandPanelHeight => update({ islandPanelHeight })} />
        <p className="settings-floating-island-hint">支持预设、滑杆或直接拖动面板细边微调。</p>
      </section>
    </div>
    <aside className="island-appearance-aside quick-panel-preview-aside">
      <section className="island-appearance-options island-preview-settings" aria-label="纸笺面板预览">
        <div className="island-preview-header">
          <strong>纸笺面板预览</strong>
          <div className="island-preview-controls">{previewStates}</div>
        </div>
        {visualPreview}
        <div className="island-preview-footer">{previewBackdrop}</div>
      </section>
    </aside>
    <section className="island-appearance-options quick-panel-category-settings" aria-label="面板分类显示">
      <h2>面板分类显示</h2>
      <div className="quick-panel-category-controls">
        <label className="appearance-material-row">
          <span>展示分类</span>
          <PaperSelect aria-label="展示分类" value={panelCategoryMode} onChange={event => {
            setQuickPanelMode('peek');
            update({ islandPanelCategoryMode: event.target.value as Settings['islandPanelCategoryMode'] });
          }}>
            <option value="auto">自动</option>
            <option value="all">全部分类</option>
            <option value="selected">指定分类</option>
          </PaperSelect>
        </label>
        {panelCategoryMode === 'auto' && <label className="appearance-material-row">
          <span>显示数量</span>
          <input key={panelCategoryLimit ?? 'auto'} aria-label="显示分类数量" title="留空时沿用自动规则"
            type="number" step={1} min={islandPanelCategoryLimitRange.min} max={islandPanelCategoryLimitRange.max}
            defaultValue={panelCategoryLimit ?? ''} placeholder="自动"
            onBlur={event => {
              const field = event.currentTarget;
              if (field.validity.badInput) { field.value = String(panelCategoryLimit ?? ''); return; }
              const count = field.valueAsNumber;
              const next = Number.isFinite(count) ? Math.min(islandPanelCategoryLimitRange.max,
                Math.max(islandPanelCategoryLimitRange.min, Math.round(count))) : null;
              field.value = String(next ?? '');
              if (next === (panelCategoryLimit ?? null)) return;
              setQuickPanelMode('peek');
              update({ islandPanelCategoryLimit: next });
            }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
        </label>}
        <label className="appearance-material-row">
          <span>全部分类入口</span>
          <PaperSelect aria-label="全部分类入口" value={settings.islandPanelCategoryDirectory ?? 'auto'} onChange={event => {
            setQuickPanelMode('peek');
            update({ islandPanelCategoryDirectory: event.target.value as Settings['islandPanelCategoryDirectory'] });
          }}>
            <option value="auto">有更多分类时显示</option>
            <option value="show">始终显示</option>
            <option value="hide">隐藏</option>
          </PaperSelect>
        </label>
      </div>
      {panelCategoryMode === 'selected' && (() => {
        const perPage = 12;
        const safeCatPage = Math.min(selectedCatPage, Math.max(0, Math.ceil(categories.length / perPage) - 1));
        const visibleCategories = categories.slice(safeCatPage * perPage, safeCatPage * perPage + perPage);
        return <>
          <fieldset className="quick-panel-category-list">
            <legend className="sr-only">选择要展示的分类</legend>
            {visibleCategories.map(category => <label key={category.id}>
              <input type="checkbox" checked={settings.islandPanelCategoryIds?.includes(category.id) ?? false}
                onChange={event => {
                  const checked = event.target.checked;
                  setQuickPanelMode('peek');
                  update(current => {
                    const selected = new Set(current.islandPanelCategoryIds);
                    if (checked) selected.add(category.id); else selected.delete(category.id);
                    return { islandPanelCategoryIds: [...selected] };
                  });
                }} />
              <span>{category.name}</span>
            </label>)}
          </fieldset>
          <Pagination page={safeCatPage} pageSize={perPage} totalItems={categories.length}
            onPageChange={setSelectedCatPage} itemLabel="个分类" ariaLabel="指定分类分页" compact />
        </>;
      })()}
    </section>
  </div>;

  const workbenchSettings = <div className="island-appearance-pane workbench-material-settings">
    <section className="island-appearance-options appearance-material-card workbench-material-card" aria-label="纸笺中心材质与通透度设置">
      <h2>窗口材质</h2>
      <label className="appearance-material-row">
        <span>材质</span>
        <PaperSelect aria-label="纸笺中心材质" value={settings.workbenchSurface ?? 'paper'}
          onChange={event => update({ workbenchSurface: event.currentTarget.value as SurfaceMaterial })}>
          {surfaceMaterialIds.map(material => <option key={material} value={material}>{surfaceMaterials[material].label}</option>)}
        </PaperSelect>
      </label>
      <div className="workbench-opacity-block">
        <WindowOpacitySetting target="workbench" settings={settings} visibleLabel="不透明度"
          onSave={value => update(current => ({ surfaceOpacities: { ...current.surfaceOpacities, workbench: value } }))} />
        <p className="island-setting-hint">100% 为实底，窗口最大化时自动提升不透明度。</p>
      </div>
      <div className="workbench-material-footer">
        <button type="button" className="text-button appearance-opacity-link" aria-label="调整全部窗口不透明度"
          onClick={event => onOpenOpacity('workbench', event.currentTarget)}>管理全部窗口不透明度<Icon name="arrow" size={13} /></button>
      </div>
    </section>
    <section className="island-appearance-options island-preview-settings" aria-label="纸笺中心预览">
      <div className="island-preview-header">
        <strong>纸笺中心预览</strong>
      </div>
      <div className="workbench-material-preview appearance-desktop-preview" data-surface={workbenchAppearance.material}
        data-preview-object="workbench" data-surface-translucent={workbenchAppearance.opacity < 100 || undefined}
        data-backdrop={backdrop} aria-hidden="true"
        style={{ ...islandThemeStyle(theme, themeColors, workbenchAppearance.opacity),
          '--material-alpha': `${workbenchAppearance.opacity}%` } as CSSProperties}>
        <div className="workbench-material-sample">
          <header><i />悬笺 EdgeNote</header>
          <div className="workbench-material-sample-body">
            <WindowBackground image={settings.backgroundImage} />
            <div className="workbench-material-sample-nav">纸笺分类<strong><Icon name="note" size={12} />全部纸笺</strong></div>
            <div className="workbench-material-sample-list">
              <strong>今日纸笺</strong>
              <div><Icon name="check" size={12} /><span>核对纸笺色阶</span><small>16:00</small></div>
              <div><Icon name="check" size={12} /><span>整理接口评审记录</span><small>20:30</small></div>
            </div>
          </div>
        </div>
      </div>
      <div className="island-preview-footer">{previewBackdrop}</div>
    </section>
  </div>;

  const objectIcon = (page: AppearancePage) => page === 'theme' ? <OutlineIcon name="layers" size={16} />
    : page === 'wallpaper' ? <OutlineIcon name="picture" size={16} />
    : page === 'spirit' ? <OutlineIcon name="spark" size={16} />
    : page === 'quickPanel' || page === 'workbench' ? <Icon name={page === 'quickPanel' ? 'list' : 'board'} size={16} />
    : <span className="appearance-object-mark" aria-hidden="true">{page === 'typography' ? 'Aa' : null}</span>;

  const spiritLevel = resolveSpiritLevel(settings.spiritStats);
  const spiritDisplayName = resolveSpiritName(settings.spiritName);
  const spiritCompanionDays = resolveSpiritCompanionDays(settings.spiritStats);
  const spiritMilestones = resolveSpiritMilestones(settings.spiritStats, Boolean(settings.floatingBallSpirit));
  const activePersona = SPIRIT_PERSONAS.find(item => item.id === (settings.spiritPersona ?? 'scholar')) ?? SPIRIT_PERSONAS[0];
  const spiritSamples = buildSpiritPreviewSamples(activePersona.id, settings.spiritName);
  const currentSpiritSample = spiritSamples[spiritSampleIdx % spiritSamples.length] ?? spiritSamples[0];
  const shownSpiritBubble = spiritCustomBubble ?? currentSpiritSample;
  const spiritEnabled = settings.floatingBallSpirit ?? false;
  const spiritCompat = evaluateSpiritCompatibility({
    spirit: spiritEnabled,
    design: ballDesign,
    shellMotion,
    appearance: legacyBallAppearance,
    effectDesign: resolvedScene.effect?.design,
  });

  const commitSpiritName = () => {
    const cleaned = spiritNameDraft.trim().replace(/\s+/g, ' ');
    if (cleaned.length > 10) {
      showAlert({ title: '昵称过长', message: '纸灵昵称最多 10 个字。' });
      return;
    }
    const nextValue = cleaned ? cleaned : null;
    if ((settings.spiritName ?? null) === nextValue) return;
    update({ spiritName: nextValue });
    showToast({ message: nextValue ? `纸灵已改名为「${nextValue}」` : '已恢复默认称呼「纸灵」', tone: 'success' });
  };

  const spiritMainPane = <div className="ball-studio-main spirit-studio-main">
    <header className="settings-page-header spirit-studio-header">
      <div>
        <h2>纸灵伙伴</h2>
        <p>专属昵称、头饰装扮、主动提醒节律与精准区县天气</p>
      </div>
      <button type="button" className="plain-button spirit-goto-button" onClick={() => setSurface('ball')}>
        悬笺球形态与球面 →
      </button>
    </header>

    <section className="island-appearance-options spirit-profile-card" aria-label="纸灵成长档案">
      <div className="spirit-profile-head">
        <div className="spirit-profile-title">
          <span className="spirit-level-badge">Lv.{spiritLevel.level}</span>
          <strong>{spiritDisplayName}</strong>
          <small>{spiritLevel.title} · {activePersona.label}</small>
        </div>
        <div className="spirit-profile-actions">
          <span className="spirit-profile-score">
            {spiritLevel.nextScore ? `成长值 ${spiritLevel.score} / ${spiritLevel.nextScore}` : `已满级 · ${spiritLevel.score}`}
          </span>
          <button
            type="button"
            className="spirit-bubble-next"
            aria-expanded={spiritRulesOpen}
            onClick={() => setSpiritRulesOpen(open => !open)}
          >
            {spiritRulesOpen ? '收起规则' : '成长规则'}
          </button>
          {onSyncSpiritHistory && (
            <button
              type="button"
              className="spirit-bubble-next"
              disabled={spiritSyncing}
              onClick={() => {
                const beforeCompleted = settings.spiritStats?.totalCompleted ?? 0;
                setSpiritSyncing(true);
                void onSyncSpiritHistory()
                  .then(next => {
                    const afterCompleted = next.data.settings.spiritStats?.totalCompleted ?? beforeCompleted;
                    const delta = afterCompleted - beforeCompleted;
                    showToast({
                      message: delta > 0
                        ? `已同步历史已完成待办，补充记入 ${delta} 项（累计 ${afterCompleted} 项）。`
                        : `历史已完成待办已全部同步（当前累计 ${afterCompleted} 项）。`,
                      tone: 'success',
                    });
                  })
                  .catch(reason => {
                    showAlert({ title: '同步历史记录未完成', message: reason instanceof Error ? reason.message : String(reason) });
                  })
                  .finally(() => setSpiritSyncing(false));
              }}
            >
              {spiritSyncing ? '同步中…' : '同步历史待办'}
            </button>
          )}
        </div>
      </div>
      {spiritRulesOpen && (
        <div className="spirit-rules-box" role="note">
          <span>完成待办 <strong>+10</strong>（同条不重复刷分）</span>
          <span>专注每 5 分钟 <strong>+4</strong></span>
          <span>摸头互动 <strong>+2</strong></span>
          <span>等级：Lv.2(80) · Lv.3(260) · Lv.4(650) · Lv.5(1400)</span>
        </div>
      )}
      <div className="spirit-progress-track" aria-hidden="true">
        <span style={{ width: `${Math.round(spiritLevel.progress * 100)}%` }} />
      </div>
      <div className="spirit-profile-metrics">
        <div><strong>{spiritCompanionDays > 0 ? spiritCompanionDays : spiritEnabled ? 1 : 0}</strong><span>相伴天数</span></div>
        <div><strong>{settings.spiritStats?.totalCompleted ?? 0}</strong><span>完成待办</span></div>
        <div><strong>{settings.spiritStats?.totalFocusMinutes ?? 0}</strong><span>专注分钟</span></div>
        <div><strong>{settings.spiritStats?.totalPets ?? 0}</strong><span>摸头互动</span></div>
      </div>
      <div className="spirit-milestone-row" aria-label="成长里程碑印章">
        {spiritMilestones.map(stamp => (
          <span
            key={stamp.id}
            className="spirit-milestone-stamp"
            data-unlocked={stamp.unlocked ? 'true' : undefined}
            title={`${stamp.label}：${stamp.requirement}`}
          >
            {stamp.unlocked && <Icon name="check" size={11} />}
            <span>{stamp.label}</span>
            {!stamp.unlocked && stamp.progressText && <small>{stamp.progressText}</small>}
          </span>
        ))}
      </div>
    </section>

    <section className="island-appearance-options spirit-section-card" aria-label="状态与装扮">
      <h2>状态与装扮</h2>
      <label className="settings-row">
        <span>启用纸灵表情<small>在桌面悬笺球展示灵动表情与主动陪伴</small></span>
        <input type="checkbox" role="switch" aria-label="启用纸灵表情" checked={spiritEnabled}
          onChange={event => {
            setBallMode('compact');
            const checked = event.target.checked;
            update(current => ({
              floatingBallSpirit: checked,
              ...(checked && !current.spiritStats?.firstActiveDate ? {
                spiritStats: {
                  totalCompleted: current.spiritStats?.totalCompleted ?? 0,
                  totalFocusMinutes: current.spiritStats?.totalFocusMinutes ?? 0,
                  totalPets: current.spiritStats?.totalPets ?? 0,
                  firstActiveDate: dateKey(new Date()),
                },
              } : {}),
            }));
          }} />
      </label>
      <div className="settings-row spirit-name-row">
        <span>专属昵称<small>留空默认「纸灵」，显示于所有提醒气泡与右键菜单</small></span>
        <div className="spirit-name-controls">
          <input
            type="text"
            aria-label="纸灵昵称"
            placeholder="纸灵"
            maxLength={10}
            value={spiritNameDraft}
            onChange={event => setSpiritNameDraft(event.target.value)}
            onBlur={commitSpiritName}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitSpiritName();
              }
            }}
          />
          <button type="button" className="plain-button" onClick={commitSpiritName}>保存</button>
        </div>
      </div>
      {spiritEnabled && spiritCompat.notices.length > 0 && (
        <div className="spirit-compat-pill" role="status" title={spiritCompat.notices.join('；')}>
          <OutlineIcon name="info" size={14} />
          <span>已自动避让冲突球面/壳效，关闭纸灵自动还原</span>
        </div>
      )}
      <div className="spirit-group-block">
        <div className="spirit-group-head">
          <span>性格人设</span>
          <small>{activePersona.tag}</small>
        </div>
        <div className="island-settings-segments spirit-persona-segments" role="group" aria-label="纸灵性格">
          {SPIRIT_PERSONAS.map(item => (
            <button key={item.id} type="button"
              aria-pressed={(settings.spiritPersona ?? 'scholar') === item.id}
              onClick={() => update({ spiritPersona: item.id })}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="spirit-group-block">
        <div className="spirit-group-head">
          <span>头饰与配饰</span>
          <small>球外立体佩戴 · 跟随眼神与弹跳</small>
        </div>
        <div className="spirit-accessory-grid" role="group" aria-label="纸灵配饰">
          {SPIRIT_ACCESSORIES.map(item => (
            <button key={item.id} type="button" className="spirit-accessory-chip"
              aria-pressed={(settings.spiritAccessory ?? 'none') === item.id}
              onClick={() => {
                setBallMode('compact');
                update({ spiritAccessory: item.id });
              }}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </section>

    <section className="island-appearance-options spirit-section-card" aria-label="主动提醒与节奏">
      <h2>主动提醒与时间间隔</h2>
      <label className="settings-row">
        <span>开启主动提醒气泡<small>全屏或专注输入时自动静默</small></span>
        <input type="checkbox" role="switch" aria-label="开启主动提醒气泡" checked={!settings.spiritProactiveMuted}
          onChange={event => update({ spiritProactiveMuted: !event.target.checked })} />
      </label>
      {!settings.spiritProactiveMuted && <>
        <div className="spirit-group-block">
          <div className="spirit-group-head"><span>触发场景</span><small>按需独立开关</small></div>
          <div className="spirit-trigger-pills" role="group" aria-label="主动提醒场景">
            {([
              ['dueSoon', '临期提醒'],
              ['overdue', '逾期复催'],
              ['focus', '专注达成'],
              ['complete', '完成欢呼'],
              ['greeting', '节气问候'],
              ['weather', '天气播报'],
              ['rest', '久坐关怀'],
              ['hourlyChime', '整点报时'],
            ] as const).map(([key, label]) => (
              <button key={key} type="button" className="spirit-trigger-pill"
                aria-pressed={spiritConfig[key]}
                onClick={() => updateSpiritConfig({ [key]: !spiritConfig[key] })}>
                {spiritConfig[key] && <Icon name="check" size={12} />}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="spirit-timing-rows">
          <div className="settings-row">
            <span>临期提前提醒</span>
            <div className="island-settings-segments" role="group" aria-label="临期提前提醒分钟">
              {[5, 10, 15, 30].map(m => (
                <button key={m} type="button" aria-pressed={spiritConfig.dueSoonMinutes === m}
                  onClick={() => updateSpiritConfig({ dueSoonMinutes: m })}>{m}分</button>
              ))}
            </div>
          </div>
          <div className="settings-row">
            <span>逾期复催间隔</span>
            <div className="island-settings-segments" role="group" aria-label="逾期复催间隔">
              {([[0, '仅一次'], [15, '15分'], [30, '30分'], [60, '60分']] as const).map(([m, label]) => (
                <button key={m} type="button" aria-pressed={spiritConfig.overdueIntervalMinutes === m}
                  onClick={() => updateSpiritConfig({ overdueIntervalMinutes: m })}>{label}</button>
              ))}
            </div>
          </div>
          <div className="settings-row">
            <span>气泡最小冷却</span>
            <div className="island-settings-segments" role="group" aria-label="气泡最小冷却间隔">
              {[1, 2, 5, 10].map(m => (
                <button key={m} type="button" aria-pressed={spiritConfig.minGapMinutes === m}
                  onClick={() => updateSpiritConfig({ minGapMinutes: m })}>{m}分</button>
              ))}
            </div>
          </div>
          <div className="settings-row">
            <span>气泡停留时长</span>
            <div className="island-settings-segments" role="group" aria-label="气泡停留时长">
              {[3, 5, 8].map(s => (
                <button key={s} type="button" aria-pressed={spiritConfig.bubbleDurationSeconds === s}
                  onClick={() => updateSpiritConfig({ bubbleDurationSeconds: s })}>{s}秒</button>
              ))}
            </div>
          </div>
          <div className="settings-row">
            <span>专注倒计时时长</span>
            <div className="island-settings-segments" role="group" aria-label="专注倒计时时长">
              {[15, 25, 45].map(m => (
                <button key={m} type="button" aria-pressed={(settings.focusDurationMinutes ?? 25) === m}
                  onClick={() => update({ focusDurationMinutes: m })}>{m}分</button>
              ))}
            </div>
          </div>
          <div className="settings-row">
            <span>久坐活动提醒</span>
            <div className="island-settings-segments" role="group" aria-label="久坐活动间隔">
              {([[0, '关闭'], [45, '45分'], [60, '60分'], [90, '90分']] as const).map(([m, label]) => (
                <button key={m} type="button"
                  aria-pressed={(spiritConfig.rest ? spiritConfig.restIntervalMinutes : 0) === m}
                  onClick={() => updateSpiritConfig(m === 0 ? { rest: false } : { rest: true, restIntervalMinutes: m })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="settings-row spirit-quiet-row">
            <span>免打扰时段<small>时段内暂停一切主动冒泡</small></span>
            <div className="spirit-quiet-controls">
              <input type="checkbox" role="switch" aria-label="开启免打扰时段"
                checked={spiritConfig.quietHoursEnabled}
                onChange={event => updateSpiritConfig({ quietHoursEnabled: event.target.checked })} />
              {spiritConfig.quietHoursEnabled && (
                <div className="spirit-quiet-times">
                  <input type="time" aria-label="免打扰开始时间" value={spiritConfig.quietStart}
                    onChange={event => { if (event.target.value) updateSpiritConfig({ quietStart: event.target.value }); }} />
                  <span aria-hidden="true">至</span>
                  <input type="time" aria-label="免打扰结束时间" value={spiritConfig.quietEnd}
                    onChange={event => { if (event.target.value) updateSpiritConfig({ quietEnd: event.target.value }); }} />
                </div>
              )}
            </div>
          </div>
        </div>
      </>}
    </section>

    <section className="island-appearance-options spirit-section-card" aria-label="精准区县天气">
      <h2>精准区县天气</h2>
      <div className="settings-row spirit-weather-row">
        <span>所在区 / 县<small>{currentWeatherLabel ? `已定位：${currentWeatherLabel}` : '留空保持完全离线'}</small></span>
        <div className="spirit-weather-controls">
          <input type="text" aria-label="区县或城市名称" placeholder="如：北京市朝阳区、西湖区"
            maxLength={40} value={weatherInput}
            onChange={event => setWeatherInput(event.target.value)}
            onKeyDown={event => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              searchOrQueryWeather();
            }} />
          <button type="button" className="plain-button" disabled={weatherTesting} onClick={searchOrQueryWeather}>
            {weatherTesting ? '搜索中…' : weatherInput.trim() ? '搜索区县' : '关闭'}
          </button>
          {currentWeatherLabel && (
            <button type="button" className="plain-button" disabled={weatherTesting} onClick={refreshSavedWeather}>
              刷新
            </button>
          )}
        </div>
      </div>
      {weatherCandidates.length > 0 && (
        <div className="spirit-weather-candidates" role="listbox" aria-label="选择精确区县">
          {weatherCandidates.map(candidate => (
            <button key={`${candidate.displayName}-${candidate.latitude}`} type="button" className="spirit-weather-candidate"
              onClick={() => applyWeatherCandidate(candidate)}>
              <strong>{candidate.displayName}</strong>
              <small>{candidate.latitude.toFixed(2)}°N, {candidate.longitude.toFixed(2)}°E</small>
            </button>
          ))}
        </div>
      )}
      {latestWeather && (
        <div className="spirit-weather-now">
          <strong>{latestWeather.resolvedName}</strong>
          <span>{latestWeather.condition} {Math.round(latestWeather.temperature)}°C（{Math.round(latestWeather.tempMin)}° ~ {Math.round(latestWeather.tempMax)}°）</span>
          {latestWeather.advice && <small>{latestWeather.advice}</small>}
        </div>
      )}
      <div className="settings-row">
        <span>天气静默刷新间隔</span>
        <div className="island-settings-segments" role="group" aria-label="天气刷新间隔">
          {([[30, '30分'], [45, '45分'], [60, '60分'], [120, '2小时']] as const).map(([m, label]) => (
            <button key={m} type="button" aria-pressed={spiritConfig.weatherIntervalMinutes === m}
              onClick={() => updateSpiritConfig({ weatherIntervalMinutes: m })}>{label}</button>
          ))}
        </div>
      </div>
    </section>
  </div>;

  return <div className="island-appearance-page" data-surface={surface} data-sidebar-nav={hideTopNav || undefined}>
    {!hideTopNav && <div className="appearance-navigation" onKeyDown={event => {
      if (ordering && event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        closeOrder();
      }
    }}>
      <div className="island-surface-picker" role="group" aria-label="外观对象">
        {appearances.map(page => <button key={page} type="button" data-object={page} aria-pressed={surface === page}
          onClick={() => {
            appearanceDrag.end();
            setOrdering(false);
            if (page !== 'ball') { setLibraryPreview(undefined); setBallPreviewOrigin(undefined); }
            setSurface(page);
          }}>
          {objectIcon(page)}{appearanceNames[page]}
        </button>)}
      </div>
      <button type="button" className="appearance-order-toggle" ref={orderToggle} aria-expanded={ordering}
        aria-controls={ordering ? orderPanelId : undefined} onClick={() => ordering ? closeOrder() : setOrdering(true)}>
        {ordering ? '完成' : '排序'}
      </button>
      {ordering && <section className="appearance-order-panel" id={orderPanelId} aria-label="调整外观顺序">
        <div className="appearance-order-scroll">
          <ol className="appearance-order-list">
            {appearances.map((page, index) => <li key={page} data-object={page} {...appearanceDrag.row(page)}>
              <span>{objectIcon(page)}{appearanceNames[page]}</span>
              <OrderGrip id={page} name={appearanceNames[page]} before={appearances[index - 1]} after={appearances[index + 1]}
                saving={saving} drag={appearanceDrag} move={moveAppearance} />
            </li>)}
          </ol>
        </div>
      </section>}
    </div>}
    {isBallStage ? <div className="island-appearance-pane island-ball-appearance island-ball-studio">
      {isSpirit ? spiritMainPane : <div className="ball-studio-main">
        <header className="settings-page-header ball-studio-header">
          <div className="ball-studio-header-row">
            <div>
              <h2 id="island-ball-title">悬笺球</h2>
              <p>形态、尺寸与交互动效</p>
            </div>
            <button type="button" className="plain-button spirit-goto-button" onClick={() => setSurface('spirit')}>
              <OutlineIcon name="spark" size={14} />纸灵伙伴 →
            </button>
          </div>
          <div className="ball-studio-tabs" role="tablist" aria-label="悬笺球配置分区">
            {([
              ['basic', '基础与形态'],
              ['shell', '球体动效'],
              ['effect', '球内动效'],
              ['custom', '自定义球面'],
            ] as const).map(([tabKey, tabLabel]) => <button key={tabKey} type="button" role="tab"
              aria-selected={ballStudioTab === tabKey}
              onClick={() => {
                setBallStudioTab(tabKey);
                if (tabKey !== 'shell') setStudioShellPreview(undefined);
                if (tabKey !== 'effect') setStudioEffectPreview(undefined);
              }}>{tabLabel}</button>)}
          </div>
        </header>
        {ballStudioTab === 'basic' && <>
          <BallPresetSettings key={`${generation}-basic`} studioTab="basic" settings={settings} preview={ballDraft} appearanceResetKey={appearanceResetKey}
            themeStyle={islandThemeStyle(theme, themeColors, ballPreviewAppearance.opacity)} tone={themeTone}
            backdrop={backdrop} onBackdrop={setBackdrop} motionEnabled={ballMotionEnabled}
            onOpenAiSettings={() => onOpenAiSettings('ball')} onChange={onChangeBallDesign}
            onBuiltinApplied={() => { setBallMode('compact'); setBallPreviewState('idle'); }}
            onRevealPreview={() => setBallMode('compact')}
            onPreview={draft => { setLibraryPreview(draft); }} />
          <section className="island-appearance-options island-ball-controls" aria-label="尺寸与显示">
            <IslandSizeSetting id="floating-island-size" label="悬笺球大小" resetLabel="恢复默认球大小" range={floatingIslandSizeRange}
              value={ballSize} onPreview={value => { setBallSize(value); setBallMode('compact'); }}
              onSave={floatingIslandSize => update({ floatingIslandSize })} />
            <div className="island-ball-size-range" aria-hidden="true">
              <span>{floatingIslandSizeRange.min}px</span><span>{floatingIslandSizeRange.default}px 默认</span><span>{floatingIslandSizeRange.max}px</span>
            </div>
            <AppearanceOptions legend="球面内容" options={floatingIslandDisplays} value={ballDisplay}
              hint={ballDisplay === 'smart' ? '悬停查看纸笺' : ballDisplay === 'count' ? '全库未完成待办' : undefined}
              onChange={floatingIslandDisplay => { setBallMode('compact'); update({ floatingIslandDisplay }); }} />
            <AppearanceOptions legend="今天没有待办时" options={floatingBallEmptyModes} value={ballEmptyMode}
              disabled={ballDisplay === 'count'} hint={ballDisplay === 'count' ? '用于智能摘要和当前纸笺' : undefined}
              onChange={floatingBallEmptyMode => {
                setBallMode('compact');
                setBallPreviewState('noTasks');
                if (floatingBallEmptyMode !== ballEmptyMode) update({ floatingBallEmptyMode });
              }} />
            <label className="settings-row island-ball-spirit-toggle">
              <span>灵动双眼（纸灵）<small id="ball-spirit-hint">球面动态表情与主动陪伴</small></span>
              <input type="checkbox" role="switch" aria-describedby="ball-spirit-hint"
                aria-label="灵动双眼（纸灵）" checked={spiritEnabled}
                onChange={event => {
                  setBallMode('compact');
                  update({ floatingBallSpirit: event.target.checked });
                }} />
            </label>
            {spiritEnabled && (
              <div className="spirit-entry-bar">
                {spiritCompat.notices.length > 0 && (
                  <span className="spirit-compat-pill" title={spiritCompat.notices.join('；')}>
                    <OutlineIcon name="info" size={13} />已自动避让冲突球面
                  </span>
                )}
                <button type="button" className="plain-button spirit-goto-button" onClick={() => setSurface('spirit')}>
                  <OutlineIcon name="spark" size={14} />纸灵性格、配饰与提醒设置 →
                </button>
              </div>
            )}
            <label className="settings-row island-ball-auto-shape">
              <span>临近截止时自动变形
                <small id="ball-auto-shape-hint">{!ballMotionEnabled ? '开启减少动效时暂停自动变形。'
                  : ballDisplay === 'count' ? '待办数量模式保持所选形态。'
                  : summary ? '仅显示概况时保持所选形态。'
                  : ballShape === 'capsule' ? '选用短胶囊时只提示临近截止。'
                  : '距截止 5 分钟时短暂变成胶囊。'}</small></span>
              <input type="checkbox" role="switch" aria-describedby="ball-auto-shape-hint"
                aria-label="临近截止时自动变形" checked={settings.floatingIslandAutoShape ?? false}
                onChange={event => update({ floatingIslandAutoShape: event.target.checked })} />
            </label>
            {materialControl('ball')}
            <p className="island-setting-hint">单击打开纸笺面板，滚轮调整大小，右键打开快捷菜单。</p>
          </section>
        </>}
        {ballStudioTab === 'shell' && <BallPresetSettings key={`${generation}-shell`} studioTab="shell" settings={settings} preview={ballDraft} appearanceResetKey={appearanceResetKey}
          themeStyle={islandThemeStyle(theme, themeColors, ballPreviewAppearance.opacity)} tone={themeTone}
          backdrop={backdrop} onBackdrop={setBackdrop} motionEnabled={ballMotionEnabled}
          onPreviewMotion={handleStudioShellPreview}
          onOpenAiSettings={() => onOpenAiSettings('ball')} onChange={onChangeBallDesign}
          onBuiltinApplied={() => { setBallMode('compact'); setBallPreviewState('idle'); }}
          onRevealPreview={() => setBallMode('compact')}
          onPreview={draft => { setLibraryPreview(draft); }} />}
        {ballStudioTab === 'effect' && <BallPresetSettings key={`${generation}-effect`} studioTab="effect" settings={settings} preview={ballDraft} appearanceResetKey={appearanceResetKey}
          themeStyle={islandThemeStyle(theme, themeColors, ballPreviewAppearance.opacity)} tone={themeTone}
          backdrop={backdrop} onBackdrop={setBackdrop} motionEnabled={ballMotionEnabled}
          onPreviewEffect={handleStudioEffectPreview}
          onOpenAiSettings={() => onOpenAiSettings('ball')} onChange={onChangeBallDesign}
          onBuiltinApplied={() => { setBallMode('compact'); setBallPreviewState('idle'); }}
          onRevealPreview={() => setBallMode('compact')}
          onPreview={draft => { setLibraryPreview(draft); }} />}
        {ballStudioTab === 'custom' && <BallPresetSettings key={`${generation}-custom`} studioTab="custom" settings={settings} preview={ballDraft} appearanceResetKey={appearanceResetKey}
          themeStyle={islandThemeStyle(theme, themeColors, ballPreviewAppearance.opacity)} tone={themeTone}
          backdrop={backdrop} onBackdrop={setBackdrop} motionEnabled={ballMotionEnabled}
          onOpenAiSettings={() => onOpenAiSettings('ball')} onChange={onChangeBallDesign}
          onBuiltinApplied={() => { setBallMode('compact'); setBallPreviewState('idle'); }}
          onRevealPreview={() => setBallMode('compact')}
          onPreview={draft => {
            setBallPreviewOrigin(undefined);
            if (draft) { setBallMode('compact'); if (!ballDraft) setBallPreviewState('idle'); }
            setLibraryPreview(draft);
          }} />}
      </div>}
      <aside className="island-appearance-aside ball-studio-preview" data-studio-mode={isSpirit ? 'spirit' : 'ball'} aria-label="实时预览">
        <section className="island-appearance-options island-preview-settings island-ball-preview-settings" aria-label="悬笺球预览">
          <div className="ball-studio-pinned">
            <div className="ball-studio-preview-top">
              <strong>{isSpirit ? '纸灵实时预览' : '实时预览'}</strong>
              <div className="island-settings-segments ball-studio-backdrop-toggle" role="group" aria-label="预览桌面">
                <button type="button" aria-pressed={backdrop === 'light'} onClick={() => setBackdrop('light')}>浅底</button>
                <button type="button" aria-pressed={backdrop === 'dark'} onClick={() => setBackdrop('dark')}>深底</button>
              </div>
            </div>
            <div className="ball-studio-stage-bundle">
              <div className="ball-studio-stage-wrap">
                {visualPreview}
                {ballMode === 'compact' && (
                  <span className="ball-studio-stage-tip" aria-hidden="true">
                    {isSpirit ? '点击摸头互动 · 移动鼠标眼神跟随' : '悬停或按住预览球实测手感'}
                  </span>
                )}
              </div>
              {isSpirit && (
                <div className="spirit-stage-meta">
                  <div className="spirit-preview-bubble" aria-live="polite">
                    <div className="spirit-preview-bubble-head">
                      <small>{shownSpiritBubble.meta}</small>
                      <button
                        type="button"
                        className="spirit-bubble-next"
                        onClick={() => {
                          const nextIdx = (spiritSampleIdx + 1) % spiritSamples.length;
                          setSpiritSampleIdx(nextIdx);
                          setSpiritCustomBubble(null);
                          setSpiritPreviewMood(spiritSamples[nextIdx]?.mood);
                        }}
                      >
                        换一句
                      </button>
                    </div>
                    <p>{shownSpiritBubble.text}</p>
                  </div>
                  <div className="spirit-quick-switchers">
                    <div className="spirit-quick-switcher-row">
                      <span>形态</span>
                      <div className="island-settings-segments" role="group" aria-label="快捷切换纸灵形态">
                        {([['circle', '圆球'], ['rounded', '圆角'], ['capsule', '胶囊']] as const).map(([shapeId, shapeLabel]) => (
                          <button
                            key={shapeId}
                            type="button"
                            aria-pressed={ballShape === shapeId}
                            onClick={() => {
                              setBallMode('compact');
                              update({ floatingIslandShape: shapeId });
                            }}
                          >
                            {shapeLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="spirit-quick-switcher-row">
                      <span>读数</span>
                      <div className="island-settings-segments" role="group" aria-label="快捷切换试演读数状态">
                        {([
                          ['idle', '计数'],
                          ['focus', '专注'],
                          ['deadline', '临期'],
                          ['overdue', '逾期'],
                          ['empty', '无标'],
                        ] as const).map(([sceneId, sceneLabel]) => (
                          <button
                            key={sceneId}
                            type="button"
                            aria-pressed={ballMode === 'compact' && selectedBallScene === sceneId}
                            onClick={() => {
                              setBallMode('compact');
                              setBallPreviewState(sceneId);
                            }}
                          >
                            {sceneLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
          {isSpirit ? (
            <div className="ball-studio-scene-block spirit-mood-scroll-box">
              <div className="ball-studio-scene-head">
                <span>试演全部 {SPIRIT_MOOD_CATALOG.length} 种神态</span>
                <button
                  type="button"
                  className="spirit-bubble-next"
                  onClick={() => {
                    setSpiritPreviewMood(undefined);
                    setSpiritCustomBubble(null);
                    setBallMode('compact');
                    setBallPreviewState('idle');
                  }}
                >
                  恢复常态
                </button>
              </div>
              <div className="spirit-mood-try-grid" role="group" aria-label="试演纸灵神态">
                {SPIRIT_MOOD_CATALOG.map(item => {
                  const active = ballMode === 'compact' && (
                    spiritPreviewMood === item.id || (spiritPreviewMood === undefined && item.id === 'curious' && selectedBallScene === 'idle')
                  );
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="spirit-mood-chip"
                      data-mood-id={item.id}
                      aria-pressed={active}
                      onClick={() => {
                        setBallMode('compact');
                        setSpiritPreviewMood(item.id);
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : <>
            <div className="ball-studio-scene-block">
              <div className="ball-studio-scene-head">
                <span>场景模拟</span>
                {previewStates}
              </div>
              <div className="island-settings-segments ball-studio-scene-grid" aria-label="悬笺球预览情景" role="group">
                {ballPreviewStates.map(([state, label]) => <button type="button" key={state}
                  data-activity={state}
                  aria-pressed={ballMode === 'compact' && selectedBallScene === state}
                  onClick={() => { setBallMode('compact'); setBallPreviewState(state); }}>{label}</button>)}
              </div>
            </div>
            {playbackHint && <p id={previewMotionHintId} role="status" className="island-setting-hint">{playbackHint}</p>}
            <div className="ball-studio-preview-actions">
              <button type="button" className="plain-button island-ball-play" disabled={Boolean(playbackPaused || ballMotionHint)}
                aria-describedby={playbackPaused || ballMotionHint ? previewMotionHintId : undefined}
                onClick={() => setBallPlayKey(key => key + 1)}><OutlineIcon name="repeat" size={14} />重播</button>
              <button type="button" className="plain-button island-ball-play" disabled={previewBallDisplay === 'count' || summary}
                onClick={() => { setBallMode('compact'); setBallPreviewState('deadline', 5); }}><OutlineIcon name="clock" size={14} />演示截止</button>
              <button type="button" className="plain-button island-ball-play" disabled={!canPlayMorph || playingMorph}
                aria-describedby={playbackPaused || ballMorphHint ? previewMotionHintId : undefined}
                onClick={() => setPlayingMorph(true)}><Icon name="play" size={14} />{playingMorph ? '播放中' : '变形'}</button>
            </div>
          </>}
          {ballPreviewOrigin && <button type="button" className="plain-button ball-preview-return"
            onClick={returnToBallEditor}><Icon name="back" size={14} />返回编辑方案</button>}
        </section>
      </aside>
    </div> : <div className="appearance-standard-container">
      {hideTopNav && <header className="settings-page-header">
        <h2>{appearanceNames[surface]}</h2>
        <p>{surface === 'theme' ? '切换全局纸墨主题、定制配色与管理收藏色板'
          : surface === 'typography' ? '调节正文字体风格与全局界面字号比例'
          : surface === 'wallpaper' ? '为纸笺中心与面板设置柔和背景图片'
          : surface === 'island' ? '配置顶部与侧边纸笺岛的展示内容、宽度与展开动效'
          : surface === 'quickPanel' ? '自定义快捷纸笺面板的尺寸、分类栏布局与窗口材质'
          : '配置纸笺中心主窗口材质与视觉通透度'}</p>
      </header>}
      {surface === 'theme' ? themeSettings
        : surface === 'wallpaper' ? <WallpaperSettings key={generation} image={settings.backgroundImage} update={update} />
        : surface === 'typography' ? <TypographySettings settings={settings} update={update} />
        : surface === 'workbench' ? workbenchSettings : isQuickPanel ? quickPanelSettings : islandSettings}
    </div>}
  </div>;
}

function WallpaperSettings({ image, update }: {
  image?: BackgroundImage;
  update: (change: (current: Settings) => Partial<Settings>) => void;
}) {
  const { showAlert, showToast } = useAppConfirmation();
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [draftOpacity, setDraftOpacity] = useState<number>();
  useEffect(() => setDraftOpacity(undefined), [image?.dataUrl, image?.opacity]);

  async function choose(file: File) {
    setBusy(true);
    try {
      const dataUrl = await prepareBackgroundImage(file);
      update(current => ({ backgroundImage: { dataUrl, opacity: current.backgroundImage?.opacity ?? backgroundImageOpacity.default } }));
      showToast({ message: '背景图片已更新。', tone: 'success' });
    } catch (reason) {
      showAlert({ title: '背景图片读取失败', message: reason instanceof Error ? reason.message : '背景图片无法读取，请重试。' });
    } finally {
      setBusy(false);
    }
  }

  const imagePreview = image && { ...image, opacity: draftOpacity ?? image.opacity };
  return <section className="island-appearance-options wallpaper-settings" aria-labelledby="wallpaper-heading">
    <div className="island-motion-heading">
      <h2 id="wallpaper-heading">共享背景图片</h2>
      <div className="wallpaper-file-actions">
        <input type="file" hidden ref={picker} accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          aria-label="背景图片文件" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file && !busy) void choose(file);
          }} />
        {image && <button type="button" className="plain-button" disabled={busy} onClick={() => {
          update(() => ({ backgroundImage: undefined }));
          showToast({ message: '已移除背景图片。', tone: 'info' });
        }}>移除图片</button>}
        <button type="button" className="primary-button" disabled={busy} onClick={() => picker.current?.click()}>
          <Icon name="folderOpen" size={15} />{busy ? '正在处理…' : image ? '替换图片' : '选择图片'}
        </button>
      </div>
    </div>
    <p className="island-setting-hint">支持 JPG / PNG / WebP，用于纸笺中心与展开面板。</p>
    {imagePreview && <>
      <div className="wallpaper-previews" role="group" aria-label="背景图片预览">
        <div className="wallpaper-preview-sheet"><WindowBackground image={imagePreview} /><strong>纸笺中心</strong><span>项目评审纪要</span></div>
        <div className="wallpaper-preview-sheet"><WindowBackground image={imagePreview} /><strong>纸笺面板</strong><span>检查本周待办</span></div>
      </div>
      <div className="wallpaper-opacity">
        <IslandSizeSetting id="paper-background-opacity" label="图片不透明度" resetLabel="恢复图片默认不透明度"
          unit="%" range={backgroundImageOpacity} value={imagePreview.opacity} onPreview={setDraftOpacity} onSave={opacity => {
            update(current => current.backgroundImage?.dataUrl === imagePreview.dataUrl
              ? { backgroundImage: { ...current.backgroundImage, opacity } } : {});
          }} />
      </div>
    </>}
  </section>;
}
