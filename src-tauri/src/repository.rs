use crate::{
    auxiliary, ball_design,
    calendar_window::CalendarPreferences,
    reminders::{rule_for_date, DueReminder, ReminderLedger},
    storage::{
        parse_date, parse_time, read_legacy, validate, validate_text_styles, AppData, Category,
        BodyFormat, CaptureReference, ChecklistItem, CompletionRecord, Draft, EntryTemplate, FloatingIslandShape,
        FloatingIslandStyle, IslandContent, Item,
        OccurrenceOverride, PriorityLevel, SavedView, SavedViewFields, Schedule, SchedulePeriod,
        Settings, TemplateFields, TextStyleSpan, DEFAULT_FLOATING_ISLAND_SIZE, FLOATING_ISLAND_SIZE_RANGE,
    },
};
use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
#[cfg(test)]
use std::fs::OpenOptions;
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, ErrorKind, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

mod library;
mod settings_drafts;
pub use library::{LibraryInfo, LibraryPreview};
use settings_drafts::DraftSlot;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasNode {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    #[serde(default)]
    group_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasGroup {
    name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasLink {
    id: String,
    source_id: String,
    target_id: String,
    #[serde(default)]
    label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Viewport {
    x: f64,
    y: f64,
    zoom: f64,
}

impl Default for Viewport {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            zoom: 1.0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NoteDockSide {
    Left,
    Right,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteWindow {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub topmost: bool,
    pub visible: bool,
    #[serde(default)]
    pub collapsed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dock_side: Option<NoteDockSide>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pinned_expanded: bool,
}

impl Default for NoteWindow {
    fn default() -> Self {
        Self {
            x: 0,
            y: 0,
            width: 320,
            height: 270,
            topmost: false,
            visible: false,
            collapsed: false,
            dock_side: None,
            pinned_expanded: false,
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteWindowPatch {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub topmost: Option<bool>,
    pub visible: Option<bool>,
    pub collapsed: Option<bool>,
    pub dock_side: Option<NoteDockSide>,
    pub pinned_expanded: Option<bool>,
}

impl NoteWindowPatch {
    fn apply(self, window: &mut NoteWindow) {
        if let Some(value) = self.x {
            window.x = value;
        }
        if let Some(value) = self.y {
            window.y = value;
        }
        if let Some(value) = self.width {
            window.width = value;
        }
        if let Some(value) = self.height {
            window.height = value;
        }
        if let Some(value) = self.topmost {
            window.topmost = value;
        }
        if let Some(value) = self.visible {
            window.visible = value;
        }
        if let Some(value) = self.collapsed {
            window.collapsed = value;
        }
        if let Some(value) = self.dock_side {
            window.dock_side = Some(value);
        }
        if let Some(value) = self.pinned_expanded {
            window.pinned_expanded = value;
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_run: Option<FirstRun>,
    #[serde(default, deserialize_with = "settings_drafts::read_drafts", skip_serializing_if = "BTreeMap::is_empty")]
    settings_drafts: settings_drafts::Drafts,
    pub current_entry_id: Option<String>,
    pub nodes: BTreeMap<String, CanvasNode>,
    pub groups: BTreeMap<String, CanvasGroup>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<CanvasLink>,
    pub viewport: Viewport,
    pub windows: BTreeMap<String, NoteWindow>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub island_order: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floating_island_position: Option<FloatingIslandPosition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paper_panel_position: Option<FloatingIslandPosition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floating_island_monitor: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paper_panel_monitor: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "step", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FirstRun {
    Welcome,
    Ball { previous_dock: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FloatingIslandPosition {
    pub x: u16,
    pub y: u16,
}

impl FloatingIslandPosition {
    // 用工作区比例保存落点，显示器尺寸和 DPI 变化后仍能复位到可见范围。
    pub const SCALE: u16 = 10_000;
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Focus {
    pub entry_id: String,
    pub minutes: u32,
    pub elapsed_seconds: u32,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    checkpoint_id: Option<[u8; 16]>,
}

const FOCUS_CHECKPOINT_FILE: &str = "edgenote-focus-checkpoint.json";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FocusCheckpoint {
    generation: u64,
    revision: u64,
    focus: Focus,
}

fn new_focus_checkpoint_id() -> Option<[u8; 16]> {
    use windows_sys::Win32::Security::Cryptography::{
        BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    };

    let mut id = [0; 16];
    // The system RNG supplies a fresh identity for each uninterrupted running session.
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            id.as_mut_ptr(),
            id.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    (status == 0).then_some(id)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub version: u32,
    pub generation: u64,
    pub revision: u64,
    #[serde(default)]
    pub saved_revision: u64,
    #[serde(default)]
    pub save_error: Option<String>,
    pub data: AppData,
    pub workspace: Workspace,
    pub calendar_preferences: CalendarPreferences,
    pub reminders: ReminderLedger,
    pub focus: Option<Focus>,
    #[serde(default, skip_serializing_if = "entry_history_is_empty")]
    entry_history: EntryHistory,
    #[serde(default)]
    lunar_imported: bool,
}

impl Snapshot {
    pub fn clear_entry_history(&mut self) {
        self.entry_history = Arc::default();
    }

    pub(crate) fn for_each_history_text(&self, mut visitor: impl FnMut(&str)) {
        for records in self.entry_history.values() {
            for record in records.iter() {
                visitor(&record.text);
                for row in &record.checklist {
                    visitor(&row.text);
                }
            }
        }
    }

    fn remember_entry(&mut self, id: String, previous: Option<HistoryRecord>) {
        if let Some(previous) = previous {
            let history = Arc::make_mut(&mut self.entry_history);
            let versions = Arc::make_mut(history.entry(id).or_default());
            versions.insert(0, previous);
            versions.truncate(ENTRY_HISTORY_LIMIT);
        }
    }
}

const ENTRY_HISTORY_LIMIT: usize = 30;
type EntryHistory = Arc<BTreeMap<String, Arc<Vec<HistoryRecord>>>>;

fn entry_history_is_empty(history: &EntryHistory) -> bool {
    history.is_empty()
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum HistoryField {
    Text,
    Tags,
    Checklist,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum HistoryKind {
    Created,
    Edited,
    Restored,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRecord {
    revision: u64,
    saved_at: String,
    kind: HistoryKind,
    changed_fields: Vec<HistoryField>,
    text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    text_styles: Vec<TextStyleSpan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    body_format: Option<BodyFormat>,
    tags: Vec<String>,
    checklist: Vec<ChecklistItem>,
}

impl HistoryRecord {
    fn before_change(
        item: &Item,
        text: &str,
        text_styles: &[TextStyleSpan],
        body_format: Option<BodyFormat>,
        tags: &[String],
        checklist: &[ChecklistItem],
        now: &DateTime<Local>,
        kind: HistoryKind,
    ) -> Option<Self> {
        let mut changed_fields = Vec::new();
        if item.text != text || item.text_styles != text_styles || item.body_format != body_format {
            changed_fields.push(HistoryField::Text);
        }
        if item.tags != tags {
            changed_fields.push(HistoryField::Tags);
        }
        if item.checklist != checklist {
            changed_fields.push(HistoryField::Checklist);
        }
        if changed_fields.is_empty() {
            return None;
        }

        let (kind, saved_at) = if matches!(kind, HistoryKind::Edited)
            && item.revision <= 1
            && item.created_at == item.updated_at
        {
            changed_fields = vec![HistoryField::Text];
            if !item.tags.is_empty() {
                changed_fields.push(HistoryField::Tags);
            }
            if !item.checklist.is_empty() {
                changed_fields.push(HistoryField::Checklist);
            }
            (HistoryKind::Created, item.created_at.clone())
        } else {
            (kind, now.to_rfc3339())
        };

        Some(Self {
            revision: item.revision,
            saved_at,
            kind,
            changed_fields,
            text: item.text.clone(),
            text_styles: item.text_styles.clone(),
            body_format: item.body_format,
            tags: item.tags.clone(),
            checklist: item.checklist.clone(),
        })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Mutation {
    pub snapshot: Snapshot,
    pub error: Option<String>,
    pub applied: bool,
}

#[derive(Default)]
pub struct Tick {
    pub present: bool,
    pub library_changed: bool,
    pub focus_changed: bool,
    pub focus_finished: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPreview {
    version: u32,
    item_count: usize,
    category_count: usize,
    draft_count: usize,
    file_reference_count: usize,
    note_window_count: usize,
    has_focus: bool,
    generation: u64,
    revision: u64,
}

#[derive(Deserialize)]
#[serde(untagged)]
pub enum PriorityUpdate {
    Level(PriorityLevel),
    Legacy(bool),
}

impl From<PriorityUpdate> for PriorityLevel {
    fn from(value: PriorityUpdate) -> Self {
        match value {
            PriorityUpdate::Level(level) => level,
            PriorityUpdate::Legacy(urgent) => urgent.into(),
        }
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Operation {
    SaveEntry {
        id: String,
        expected_revision: Option<u64>,
        kind: String,
        text: String,
        text_styles: Option<Vec<TextStyleSpan>>,
        body_format: Option<BodyFormat>,
        category_id: Option<String>,
        schedule: Option<Schedule>,
        effective_from: Option<String>,
        draft_id: Option<String>,
        tags: Option<Vec<String>>,
        priority: Option<PriorityUpdate>,
        checklist: Option<Vec<ChecklistItem>>,
        references: Option<Vec<CaptureReference>>,
    },
    SetDone {
        id: String,
        date: Option<String>,
        done: bool,
    },
    SetArchived {
        id: String,
        archived: bool,
    },
    SetTrashed {
        id: String,
        trashed: bool,
    },
    DeleteEntry {
        id: String,
    },
    EmptyTrash,
    SetPriority {
        id: String,
        priority: PriorityUpdate,
    },
    SetChecklist {
        id: String,
        expected_revision: u64,
        checklist: Vec<ChecklistItem>,
    },
    RestoreEntryHistory {
        id: String,
        revision: u64,
        expected_revision: u64,
    },
    SetPinned {
        id: String,
        pinned: bool,
    },
    SaveDraft {
        id: String,
        draft: Option<Draft>,
    },
    SetSettingsDraft {
        slot: DraftSlot,
        draft: Option<serde_json::Value>,
    },
    SaveTemplate {
        template: TemplateFields,
        expected_revision: Option<u64>,
        #[serde(default)]
        finish_draft: bool,
    },
    DeleteTemplate {
        id: String,
        expected_revision: u64,
        #[serde(default)]
        finish_draft: bool,
    },
    SetTemplateFavorite {
        id: String,
        favorite: bool,
        expected_revision: u64,
    },
    SaveView {
        view: SavedViewFields,
        expected_revision: Option<u64>,
    },
    DeleteView {
        id: String,
        expected_revision: u64,
    },
    ReorderViews {
        ids: Vec<String>,
        expected_ids: Vec<String>,
    },
    SaveCategory {
        id: String,
        name: String,
    },
    DeleteCategory {
        id: String,
    },
    MoveCategory {
        id: String,
        target_id: String,
        after: bool,
    },
    SetIslandOrder {
        ids: Vec<String>,
        expected_ids: Vec<String>,
    },
    SetFloatingIslandPosition {
        position: FloatingIslandPosition,
        #[serde(default)]
        monitor: Option<String>,
    },
    SetPaperPanelPosition {
        position: FloatingIslandPosition,
        dock: String,
        #[serde(default)]
        monitor: Option<String>,
    },
    ResizeFloatingIsland {
        steps: i16,
    },
    ResizePaperPanel {
        width: u16,
        height: u16,
    },
    SetSettings {
        settings: Settings,
    },
    RecordSpiritActivity {
        #[serde(default)]
        pets: Option<u32>,
        #[serde(default)]
        focus_minutes: Option<u32>,
    },
    SyncSpiritHistory,
    FinishFirstRun {
        try_ball: bool,
    },
    RestoreFirstRunDock,
    ApplyBallShell {
        id: Option<String>,
        motion: Option<crate::ball_shell::BallShellMotion>,
    },
    DeleteBallShell { id: String },
    ResetAppearance {
        settings: Settings,
    },
    SaveBallDesign {
        id: String,
        design: ball_design::BallDesign,
        #[serde(default)]
        finish_draft: bool,
        #[serde(default)]
        activate: bool,
        #[serde(default)]
        create_only: bool,
    },
    RenameBallDesign {
        id: String,
        name: String,
    },
    ApplyBallDesign {
        #[serde(default)]
        id: Option<String>,
        #[serde(default)]
        design: Option<ball_design::BallDesign>,
        #[serde(default)]
        motion_only: bool,
    },
    ApplyBuiltinBallDesign {
        shape: FloatingIslandShape,
        style: FloatingIslandStyle,
    },
    #[serde(skip)]
    RefreshInstalledBallEffects { startup_only: bool },
    RestoreDefaultBallDesign,
    DeleteBallDesign {
        id: String,
    },
    SetOccurrence {
        id: String,
        date: String,
        #[serde(rename = "override")]
        override_value: Option<OccurrenceOverride>,
        expected_occurrence_revision: Option<u64>,
    },
    SetCurrent {
        id: Option<String>,
    },
    SetNodes {
        nodes: BTreeMap<String, CanvasNode>,
    },
    SetGroups {
        groups: BTreeMap<String, CanvasGroup>,
        nodes: BTreeMap<String, CanvasNode>,
    },
    SetViewport {
        viewport: Viewport,
    },
    SaveCanvasLink {
        link: CanvasLink,
        expected_link: Option<CanvasLink>,
    },
    DeleteCanvasLink {
        link: CanvasLink,
    },
    SetNoteWindow {
        id: String,
        layout: NoteWindow,
    },
    PatchNoteWindow {
        id: String,
        patch: NoteWindowPatch,
    },
    SetCalendarPreferences {
        preferences: CalendarPreferences,
    },
    ImportCalendarLunar {
        show_lunar: bool,
    },
    SetFocus {
        action: String,
        entry_id: Option<String>,
        minutes: Option<u32>,
    },
    ReminderAction {
        key: String,
        action: String,
        minutes: Option<u32>,
    },
    RetrySave,
}

#[derive(Default)]
struct State {
    library: library::LibraryState,
    current: Option<Snapshot>,
    load_error: Option<String>,
    preview: Option<(PathBuf, Snapshot, u64, u64)>,
    presented: bool,
    focus_clock: Option<(u64, u32)>,
    focus_checkpoint: u32,
}

pub struct Repository {
    pub directory: PathBuf,
    state: Mutex<State>,
}

impl Repository {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            state: Mutex::new(State::default()),
        }
    }

    #[cfg(test)]
    fn file(&self) -> PathBuf {
        self.directory.join("edgenote-v3.json")
    }

    fn load(&self, state: &mut State) -> Result<(), String> {
        if state.current.is_some() {
            return Ok(());
        }
        if let Some(error) = &state.load_error {
            return Err(error.clone());
        }
        self.load_initial(state, false)
    }

    fn load_initial(&self, state: &mut State, require_existing: bool) -> Result<(), String> {
        let initial = state.library.mount(&self.directory).and_then(|()| {
            Self::read_initial(
                state.library.active_directory(&self.directory),
                require_existing || state.library.has_selection(),
            )
        });
        match initial {
            Ok((mut snapshot, format)) => {
                if format == library::LibraryFormat::Empty {
                    snapshot.workspace.first_run = Some(FirstRun::Welcome);
                }
                let was_running = snapshot
                    .focus
                    .as_ref()
                    .is_some_and(|focus| focus.status == "running");
                pause_snapshot(&mut snapshot);
                snapshot.saved_revision = snapshot.revision;
                snapshot.save_error = None;
                snapshot.data.start_completion_tracking(Local::now().date_naive());
                if format.needs_migration() || was_running {
                    if was_running {
                        snapshot.revision = next_revision(snapshot.revision)?;
                    }
                    Self::persist(state.library.active_directory(&self.directory), &mut snapshot);
                }
                state.current = Some(snapshot);
                Ok(())
            }
            Err(error) => {
                state.load_error = Some(error.clone());
                Err(error)
            }
        }
    }

    fn read_initial(
        directory: &Path,
        require_existing: bool,
    ) -> Result<(Snapshot, library::LibraryFormat), String> {
        use library::LibraryFormat;
        let path = directory.join("edgenote-v3.json");
        match read_snapshot(&path, false)? {
            Some((mut snapshot, _)) => {
                recover_focus_checkpoint(directory, &mut snapshot);
                Ok((snapshot, LibraryFormat::V3))
            }
            None if path
                .with_extension("json.bak")
                .try_exists()
                .map_err(|e| e.to_string())? =>
            {
                Err("新版主数据缺失，已保留备用文件，请从备份恢复。".into())
            }
            None => {
                let previous = directory.join("edgenote-v2.json");
                if let Some((snapshot, _)) = read_snapshot(&previous, false)? {
                    return Ok((snapshot, LibraryFormat::V2));
                }
                if previous
                    .with_extension("json.bak")
                    .try_exists()
                    .map_err(|e| e.to_string())?
                {
                    return Err("旧版主数据缺失，请使用备用文件恢复。".into());
                }
                let legacy = directory.join("edgenote.json");
                let existing = legacy.try_exists().map_err(|e| e.to_string())?;
                let data = read_legacy(directory)
                    .map_err(|error| format!("无法迁移旧纸笺数据：{error}"))?;
                let format = if existing && legacy.try_exists().map_err(|e| e.to_string())? {
                    LibraryFormat::V1
                } else if require_existing {
                    return Err("所选目录中没有悬笺数据文件。".into());
                } else {
                    LibraryFormat::Empty
                };
                let calendar_preferences = auxiliary::read::<CalendarPreferences>(
                    &directory.join("calendar-preferences.json"),
                )
                .map_err(|error| format!("无法迁移旧月历设置：{error}"))?;
                let reminders =
                    auxiliary::read::<ReminderLedger>(&directory.join("reminders.json"))
                        .map_err(|error| format!("无法迁移旧提醒：{error}"))?;
                Ok((from_legacy(data, calendar_preferences, reminders)?, format))
            }
        }
    }

    pub fn load_snapshot(&self) -> Result<Snapshot, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        self.load(&mut state)?;
        Ok(state.current.as_ref().unwrap().clone())
    }

    pub(crate) fn window_appearance(&self) -> crate::storage::WindowAppearance {
        // 读取失败也要能打开窗口，让前端展示原有的资料库错误和恢复入口。
        let Ok(mut state) = self.state.lock() else { return Default::default() };
        if self.load(&mut state).is_err() { return Default::default(); }
        crate::storage::WindowAppearance::from_settings(&state.current.as_ref().unwrap().data.settings)
    }

    pub fn retry_load_snapshot(&self) -> Result<(Snapshot, bool), String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        let recovered = state.current.is_none();
        if recovered {
            state.load_error = None;
            // 主动恢复只接续已有资料，文件被移走时仍提示找回原库。
            self.load_initial(&mut state, true)?;
        }
        Ok((state.current.as_ref().unwrap().clone(), recovered))
    }

    pub fn entry_history(&self, generation: u64, id: &str) -> Result<Vec<HistoryRecord>, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        self.load(&mut state)?;
        let current = state.current.as_ref().unwrap();
        if current.generation != generation {
            return Err("数据已切换，请重新打开纸笺。".into());
        }
        if !current.data.items.iter().any(|item| item.id == id) {
            return Err("这张纸笺已不存在。".into());
        }
        Ok(current.entry_history.get(id).map_or_else(Vec::new, |versions| versions.to_vec()))
    }

    pub fn entry_reference(
        &self,
        generation: u64,
        id: &str,
        index: usize,
        target: &str,
    ) -> Result<CaptureReference, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        self.load(&mut state)?;
        let current = state.current.as_ref().unwrap();
        if current.generation != generation {
            return Err("数据已恢复，请重新打开纸笺。".into());
        }
        current.data.items.iter()
            .find(|item| item.id == id && !item.trashed)
            .and_then(|item| item.references.get(index))
            .filter(|reference| reference.target() == target)
            .cloned()
            .ok_or_else(|| "引用已变更，请重新打开纸笺。".into())
    }

    pub fn apply(&self, generation: u64, operation: Operation) -> Result<Mutation, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        self.load(&mut state)?;
        let current = state.current.as_ref().unwrap();
        if current.generation != generation {
            return Ok(rejected(current, "数据已恢复，请重新打开当前内容。"));
        }
        let mut next = current.clone();
        let retry = matches!(operation, Operation::RetrySave);
        let save_atomically = matches!(operation,
            Operation::SaveView { .. } | Operation::DeleteView { .. } | Operation::ReorderViews { .. }
            | Operation::SaveCanvasLink { .. } | Operation::DeleteCanvasLink { .. }
            | Operation::SetSettingsDraft { .. } | Operation::SaveTemplate { finish_draft: true, .. }
            | Operation::DeleteTemplate { finish_draft: true, .. } | Operation::ResizePaperPanel { .. }
            | Operation::SaveBallDesign { .. } | Operation::RenameBallDesign { .. }
            | Operation::ApplyBallShell { .. } | Operation::DeleteBallShell { .. }
            | Operation::ApplyBallDesign { .. } | Operation::RefreshInstalledBallEffects { .. } | Operation::DeleteBallDesign { .. }
            | Operation::ApplyBuiltinBallDesign { .. } | Operation::RestoreDefaultBallDesign | Operation::ResetAppearance { .. }
            | Operation::FinishFirstRun { .. } | Operation::RestoreFirstRunDock
        );
        let now = Local::now();
        let previous_schedule_item = match &operation {
            Operation::SaveEntry { id, schedule, .. } => current.data.items.iter()
                .find(|item| item.id == *id && item.schedule != *schedule),
            Operation::SetOccurrence { id, .. } => current.data.items.iter().find(|item| item.id == *id),
            _ => None,
        };
        let draft_only_key = match &operation {
            Operation::SaveDraft { id, .. } => Some(id.clone()),
            _ => None,
        };
        let result = change(&mut next, operation, now).and_then(|changed| {
            if changed {
                if let Some(ref draft_key) = draft_only_key {
                    if let Some(saved_draft) = next.data.drafts.get(draft_key) {
                        crate::storage::validate_single_draft(&next.data, saved_draft)?;
                    }
                } else {
                    if matches!(next.workspace.first_run, Some(FirstRun::Welcome)) && !next.data.items.is_empty() {
                        next.workspace.first_run = None;
                    }
                    if let Some(previous) = previous_schedule_item {
                        if let Some(updated) = next.data.items.iter().find(|item| item.id == previous.id) {
                            next.reminders.rearm_rescheduled(previous, updated, now);
                        }
                    }
                    validate_snapshot(&next)?;
                }
            }
            Ok(changed)
        });
        let changed = match result {
            Ok(changed) => changed,
            Err(error) => return Ok(rejected(current, &error)),
        };
        if changed {
            next.revision = next_revision(next.revision)?;
            Self::persist(state.library.active_directory(&self.directory), &mut next);
            if save_atomically {
                if let Some(error) = &next.save_error {
                    // 写盘失败时保留生效版本和修订号，当前编辑草稿可原样重试。
                    return Ok(rejected(current, error));
                }
            }
            let running = next
                .focus
                .as_ref()
                .filter(|focus| focus.status == "running");
            let reset_clock = match (&current.focus, running) {
                (Some(before), Some(after)) => {
                    before.status != "running" || before.entry_id != after.entry_id
                        || before.checkpoint_id != after.checkpoint_id
                }
                _ => true,
            };
            if reset_clock {
                state.focus_clock =
                    running.map(|focus| (crate::windowing::awake_ticks(), focus.elapsed_seconds));
            }
            if reset_clock || next.save_error.is_none() {
                state.focus_checkpoint = next.focus.as_ref().map_or(0, |focus| focus.elapsed_seconds);
            }
            state.current = Some(next.clone());
        } else if retry {
            Self::persist(state.library.active_directory(&self.directory), &mut next);
            if next.save_error.is_none() {
                state.focus_checkpoint = next.focus.as_ref().map_or(0, |focus| focus.elapsed_seconds);
            }
            state.current = Some(next.clone());
        }
        Ok(Mutation {
            error: next.save_error.clone(),
            snapshot: next,
            applied: true,
        })
    }

    pub fn patch_note_window(
        &self,
        generation: u64,
        id: &str,
        patch: NoteWindowPatch,
    ) -> Result<Mutation, String> {
        self.apply(
            generation,
            Operation::PatchNoteWindow {
                id: id.into(),
                patch,
            },
        )
    }

    pub fn pause_focus_on_suspend(&self) -> Result<Mutation, String> {
        let snapshot = self.load_snapshot()?;
        self.apply(
            snapshot.generation,
            Operation::SetFocus {
                action: "pause".into(),
                entry_id: None,
                minutes: None,
            },
        )
    }

    pub fn tick(&self, now: DateTime<Local>) -> Result<Tick, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        self.load(&mut state)?;
        let mut outcome = Tick::default();
        let mut checkpoint = state.focus_checkpoint;
        let clock = state.focus_clock;
        let presented = state.presented;
        let directory = state.library.active_directory(&self.directory).to_path_buf();
        let snapshot = state.current.as_mut().unwrap();
        let mut focus_checkpoint_due = false;
        if let (Some(focus), Some((started, previous))) = (&mut snapshot.focus, clock) {
            if focus.status == "running" {
                let seconds = crate::windowing::awake_ticks().saturating_sub(started) / 10_000_000;
                let elapsed = u64::from(previous)
                    .saturating_add(seconds)
                    .min(u64::from(focus.minutes) * 60) as u32;
                if elapsed != focus.elapsed_seconds {
                    focus.elapsed_seconds = elapsed;
                    outcome.focus_changed = true;
                    if elapsed >= focus.minutes * 60 {
                        focus.status = "finished".into();
                        focus.checkpoint_id = None;
                        outcome.focus_finished = true;
                    }
                    if outcome.focus_finished || elapsed.saturating_sub(checkpoint) >= 10 {
                        focus_checkpoint_due = true;
                        checkpoint = elapsed;
                    }
                }
            }
        }
        let (reminders_changed, present) = snapshot.reminders.tick(&snapshot.data, now);
        outcome.present =
            present || (!presented && !snapshot.reminders.due(&snapshot.data).is_empty());
        let had_unsaved_changes = snapshot.save_error.is_some() || snapshot.saved_revision < snapshot.revision;
        // A checkpoint covers elapsed time only. It must never mark unrelated changes as saved.
        let needs_full_save = reminders_changed || outcome.focus_finished
            || (focus_checkpoint_due
                && (had_unsaved_changes || !write_focus_checkpoint(&directory, snapshot)));
        if needs_full_save {
            snapshot.revision = next_revision(snapshot.revision)?;
            Self::persist(&directory, snapshot);
            if snapshot.save_error.is_none() {
                checkpoint = snapshot.focus.as_ref().map_or(0, |focus| focus.elapsed_seconds);
            }
            // 专注进度经单独事件同步。资料变化或保存结果改变时再让前端重读全库。
            outcome.library_changed = reminders_changed || outcome.focus_finished
                || had_unsaved_changes || snapshot.save_error.is_some();
        }
        if outcome.focus_finished {
            state.focus_clock = None;
        }
        state.focus_checkpoint = checkpoint;
        state.presented = true;
        Ok(outcome)
    }

    pub fn active_directory(&self) -> Result<PathBuf, String> {
        let state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        Ok(state.library.active_directory(&self.directory).to_path_buf())
    }

    pub fn due(&self) -> Result<Vec<DueReminder>, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        self.load(&mut state)?;
        let snapshot = state.current.as_ref().unwrap();
        Ok(snapshot.reminders.due(&snapshot.data))
    }

    fn persist(directory: &Path, snapshot: &mut Snapshot) {
        let old_saved = snapshot.saved_revision;
        snapshot.saved_revision = snapshot.revision;
        snapshot.save_error = None;
        if let Err(error) = auxiliary::write(&directory.join("edgenote-v3.json"), snapshot) {
            snapshot.saved_revision = old_saved;
            snapshot.save_error = Some(error);
        }
    }

    pub fn export_snapshot(&self, path: &Path, rescue: bool) -> Result<String, String> {
        let snapshot = self.load_snapshot()?;
        if !rescue && snapshot.save_error.is_some() {
            return Err("仍有未保存内容，请先重试保存，或使用“救出当前内容”。".into());
        }
        let mut copy = snapshot;
        pause_snapshot(&mut copy);
        copy.save_error = None;
        copy.saved_revision = copy.revision;
        if is_zip_backup_path(path) {
            let active_dir = self.active_directory()?;
            export_zip_backup(path, &copy, &active_dir)?;
        } else {
            write_new(path, |output| write_snapshot(output, &copy))?;
        }
        Ok(path.to_string_lossy().into_owned())
    }

    pub fn preview_backup(&self, path: &Path) -> Result<BackupPreview, String> {
        let (snapshot, source_version) = read_backup_snapshot(path)?.ok_or("找不到所选备份文件。")?;
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        let _ = self.load(&mut state);
        let (generation, revision) = state
            .current
            .as_ref()
            .map_or((0, 0), |current| (current.generation, current.revision));
        let preview = BackupPreview {
            version: source_version,
            item_count: snapshot.data.items.len(),
            category_count: snapshot.data.categories.len(),
            draft_count: snapshot.data.drafts.len() + snapshot.workspace.settings_drafts.len(),
            file_reference_count: snapshot
                .data
                .items
                .iter()
                .flat_map(|item| &item.references)
                .chain(snapshot.data.drafts.values().flat_map(|draft| &draft.references))
                .chain(&snapshot.data.draft.references)
                .filter(|reference| matches!(reference, CaptureReference::File { .. }))
                .count(),
            note_window_count: snapshot
                .workspace
                .windows
                .values()
                .filter(|window| window.visible)
                .count(),
            has_focus: snapshot.focus.is_some(),
            generation,
            revision,
        };
        state.preview = Some((path.to_path_buf(), snapshot, generation, revision));
        Ok(preview)
    }

    pub fn restore_backup(
        &self,
        path: &Path,
        generation: u64,
        expected_revision: u64,
    ) -> Result<Snapshot, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        let _ = self.load(&mut state);
        let (actual_generation, actual_revision) = state
            .current
            .as_ref()
            .map_or((0, 0), |current| (current.generation, current.revision));
        if (generation, expected_revision) != (actual_generation, actual_revision) {
            return Err("预览后数据已有变动，请重新预览再恢复。".into());
        }
        let (selected_path, mut restored, preview_generation, preview_revision) =
            state.preview.clone().ok_or("请先预览备份。")?;
        if selected_path != path
            || (preview_generation, preview_revision) != (generation, expected_revision)
        {
            return Err("备份文件已变更，请重新预览。".into());
        }
        state.library.mount(&self.directory)?;
        let directory = state.library.active_directory(&self.directory);
        let file = directory.join("edgenote-v3.json");
        if let Some(current) = &state.current {
            write_recovery(
                directory,
                "before-restore",
                |output| write_snapshot(output, current),
            )?;
        } else {
            for path in [file.clone(), file.with_extension("json.bak")] {
                copy_original(&path, directory, "before-restore-original")?;
            }
        }
        restored.generation = next_revision(actual_generation.max(restored.generation))?;
        restored.revision = next_revision(actual_revision.max(restored.revision))?;
        restored.saved_revision = restored.revision;
        restored.save_error = None;
        restored.lunar_imported = true;
        restored.data.start_completion_tracking(Local::now().date_naive());
        pause_snapshot(&mut restored);
        if is_zip_backup_file(&selected_path)? {
            restore_zip_attachments(&selected_path, directory)?;
        }
        auxiliary::write(&file, &restored)?;
        state.current = Some(restored.clone());
        state.load_error = None;
        state.preview = None;
        state.presented = false;
        state.focus_clock = None;
        state.focus_checkpoint = 0;
        Ok(restored)
    }
}

fn rejected(snapshot: &Snapshot, message: &str) -> Mutation {
    Mutation {
        snapshot: snapshot.clone(),
        error: Some(message.into()),
        applied: false,
    }
}

fn next_revision(revision: u64) -> Result<u64, String> {
    revision
        .checked_add(1)
        .filter(|value| *value < 9_007_199_254_740_992)
        .ok_or("数据版本号超出可用范围。".into())
}

fn from_legacy(
    mut data: AppData,
    calendar_preferences: CalendarPreferences,
    mut reminders: ReminderLedger,
) -> Result<Snapshot, String> {
    if !data.draft.text.is_empty()
        || data.draft.editing_id.is_some()
        || data.draft.schedule.is_some()
    {
        let mut migrated = data.draft.clone();
        if let Some(item) = data
            .items
            .iter()
            .find(|item| Some(&item.id) == migrated.editing_id.as_ref())
        {
            migrated.base_revision = Some(item.revision);
        }
        data.drafts.entry("main".into()).or_insert(migrated);
    }
    data.draft = AppData::default().draft;
    reminders.migrate(&data)?;
    let mut snapshot = Snapshot {
        version: 3,
        generation: 1,
        revision: 1,
        saved_revision: 1,
        save_error: None,
        data,
        workspace: Workspace::default(),
        calendar_preferences,
        reminders,
        focus: None,
        entry_history: Arc::default(),
        lunar_imported: false,
    };
    validate_snapshot(&snapshot)?;
    snapshot.data.ensure_default_categories();
    Ok(snapshot)
}

#[cfg(test)]
fn decode(bytes: &[u8], allow_legacy: bool) -> Result<(Snapshot, u32), String> {
    decode_snapshot(io::Cursor::new(bytes), allow_legacy)
}

fn decode_snapshot(mut input: impl Read + Seek, allow_legacy: bool) -> Result<(Snapshot, u32), String> {
    // 直接读取有类型的结构，避免为大资料库再构造一份完整的 JSON 树。
    let result: Result<Snapshot, _> = serde_json::from_reader(&mut input);
    match result {
        Ok(mut snapshot) if matches!(snapshot.version, 2 | 3) => {
            let version = snapshot.version;
            snapshot.version = 3;
            validate_snapshot(&snapshot)?;
            validate_entry_history(&snapshot)?;
            snapshot.data.ensure_default_categories();
            return Ok((snapshot, version));
        }
        Ok(snapshot) if snapshot.version == 1 && allow_legacy => {}
        Ok(_) => return Err("备份版本不受支持，原文件已保留。".into()),
        Err(error) if error.is_data() && allow_legacy => {}
        Err(error) => return Err(format!("数据格式错误，原文件已保留：{error}")),
    }
    input.rewind().map_err(|error| format!("文件读取失败：{error}"))?;
    let data: AppData = serde_json::from_reader(input)
        .map_err(|error| format!("旧版纸笺备份无效，原文件已保留：{error}"))?;
    if data.version != 1 {
        return Err("备份版本不受支持，原文件已保留。".into());
    }
    from_legacy(
        data,
        CalendarPreferences::default(),
        ReminderLedger::default(),
    ).map(|snapshot| (snapshot, 1))
}

fn open_optional(path: &Path) -> Result<Option<File>, String> {
    match File::open(path) {
        Ok(file) => Ok(Some(file)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("文件读取失败：{error}")),
    }
}

fn is_zip_backup_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
}

fn is_zip_backup_file(path: &Path) -> Result<bool, String> {
    if is_zip_backup_path(path) {
        return Ok(true);
    }
    let Some(mut file) = open_optional(path)? else {
        return Ok(false);
    };
    let mut magic = [0u8; 4];
    Ok(file.read_exact(&mut magic).is_ok() && magic == [b'P', b'K', 0x03, 0x04])
}

fn read_backup_snapshot(path: &Path) -> Result<Option<(Snapshot, u32)>, String> {
    if !is_zip_backup_file(path)? {
        return read_snapshot(path, true);
    }
    let Some(file) = open_optional(path)? else {
        return Ok(None);
    };
    let mut archive = zip::ZipArchive::new(file).map_err(|_| "所选压缩备份已损坏或无法读取。")?;
    let entry = archive
        .by_name("edgenote-v3.json")
        .map_err(|_| "备份包内缺少 edgenote-v3.json。")?;
    const MAX_ZIP_SNAPSHOT_BYTES: u64 = 64 * 1024 * 1024;
    let mut bytes = Vec::new();
    entry
        .take(MAX_ZIP_SNAPSHOT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("读取压缩备份主数据失败：{error}"))?;
    if bytes.len() as u64 > MAX_ZIP_SNAPSHOT_BYTES {
        return Err("备份包主数据体积超过安全上限（64 MB），原文件已保留。".into());
    }
    decode_snapshot(io::Cursor::new(bytes), true).map(Some)
}

fn export_zip_backup(path: &Path, snapshot: &Snapshot, data_dir: &Path) -> Result<(), String> {
    let directory = path.parent().ok_or("无法确定备份目录。")?;
    let json_bytes = serde_json::to_vec_pretty(snapshot)
        .map_err(|error| format!("序列化备份内容失败：{error}"))?;
    let referenced = crate::attachments::collect_referenced_assets(snapshot);
    let temporary = tempfile::Builder::new()
        .prefix("edgenote-backup-zip-")
        .rand_bytes(12)
        .suffix(".tmp")
        .tempfile_in(directory)
        .map_err(|error| format!("无法创建临时备份包：{error}"))?;
    {
        let mut zip = zip::ZipWriter::new(temporary.as_file());
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("edgenote-v3.json", opts)
            .and_then(|_| zip.write_all(&json_bytes).map_err(zip::result::ZipError::Io))
            .map_err(|error| format!("写入备份包主数据失败：{error}"))?;
        for filename in referenced {
            if let Some(bytes) = crate::attachments::load_attachment_bytes(data_dir, &filename)? {
                let entry_name = format!("attachments/{filename}");
                zip.start_file(&entry_name, opts)
                    .and_then(|_| zip.write_all(&bytes).map_err(zip::result::ZipError::Io))
                    .map_err(|error| format!("写入备份包附件 {filename} 失败：{error}"))?;
            }
        }
        zip.finish()
            .map_err(|error| format!("封包备份文件失败：{error}"))?;
        temporary
            .as_file()
            .sync_all()
            .map_err(|error| format!("落盘备份包失败：{error}"))?;
    }
    temporary
        .persist_noclobber(path)
        .map_err(|error| format!("无法新建备份包（已有文件不会被覆盖）：{}", error.error))?;
    Ok(())
}

fn restore_zip_attachments(path: &Path, target_dir: &Path) -> Result<(), String> {
    let file = File::open(path).map_err(|error| format!("无法读取备份包附件：{error}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|_| "所选压缩备份已损坏或无法读取。")?;
    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .map_err(|_| "读取备份包附件条目失败。")?;
        let name = entry.name().replace('\\', "/");
        let Some(filename) = name.strip_prefix("attachments/") else {
            continue;
        };
        if filename.is_empty() || filename.contains('/') {
            continue;
        }
        let Ok((clean, _)) = crate::attachments::parse_asset_filename(filename) else {
            continue;
        };
        if entry.size() > 8 * 1024 * 1024 {
            return Err("备份包中存在超出 8 MB 限制的异常附件。".into());
        }
        let mut bytes = Vec::with_capacity(entry.size() as usize);
        entry
            .read_to_end(&mut bytes)
            .map_err(|error| format!("读取备份包附件 {clean} 失败：{error}"))?;
        crate::attachments::write_attachment_bytes(target_dir, &clean, &bytes)?;
    }
    Ok(())
}

fn read_snapshot(path: &Path, allow_legacy: bool) -> Result<Option<(Snapshot, u32)>, String> {
    open_optional(path)?
        .map(|file| decode_snapshot(BufReader::new(file), allow_legacy))
        .transpose()
}

fn write_snapshot(output: &mut BufWriter<&mut File>, snapshot: &Snapshot) -> io::Result<()> {
    serde_json::to_writer_pretty(output, snapshot).map_err(io::Error::from)
}

fn stage_backup(
    directory: &Path,
    prefix: &str,
    write: impl FnOnce(&mut BufWriter<&mut File>) -> io::Result<()>,
) -> io::Result<tempfile::NamedTempFile> {
    let mut temporary = tempfile::Builder::new()
        .prefix(prefix)
        .rand_bytes(12)
        .suffix(".tmp")
        .tempfile_in(directory)?;
    {
        let mut output = BufWriter::new(temporary.as_file_mut());
        write(&mut output)?;
        output.flush()?;
    }
    temporary.as_file().sync_all()?;
    Ok(temporary)
}

fn write_new(path: &Path, write: impl FnOnce(&mut BufWriter<&mut File>) -> io::Result<()>) -> Result<(), String> {
    let directory = path.parent().ok_or("无法确定备份目录。")?;
    let temporary = stage_backup(directory, "edgenote-backup-", write)
        .map_err(|error| format!("备份写入未完成，原文件已保留：{error}"))?;
    temporary.persist_noclobber(path)
        .map_err(|error| format!("无法新建备份（已有文件不会被覆盖）：{}", error.error))?;
    Ok(())
}

fn write_recovery(
    directory: &Path,
    prefix: &str,
    write: impl FnOnce(&mut BufWriter<&mut File>) -> io::Result<()>,
) -> Result<PathBuf, String> {
    let stamp = chrono::Utc::now().timestamp_millis();
    let temporary = stage_backup(directory, &format!("{prefix}-{stamp}-"), write)
        .map_err(|error| format!("无法生成操作前备份，原数据未替换：{error}"))?;
    let path = temporary.path().with_extension("json");
    temporary.persist_noclobber(&path)
        .map_err(|error| format!("无法生成操作前备份，原数据未替换：{}", error.error))?;
    Ok(path)
}

fn copy_original(source: &Path, directory: &Path, prefix: &str) -> Result<Option<PathBuf>, String> {
    let Some(mut input) = open_optional(source)? else { return Ok(None) };
    fs::create_dir_all(directory).map_err(|error| format!("无法创建操作前备份目录：{error}"))?;
    write_recovery(directory, prefix, |output| io::copy(&mut input, output).map(|_| ())).map(Some)
}

fn validate_snapshot(snapshot: &Snapshot) -> Result<(), String> {
    if snapshot.version != 3 || snapshot.generation == 0 {
        return Err("数据版本无效。".into());
    }
    next_revision(snapshot.generation)?;
    next_revision(snapshot.revision)?;
    validate(&snapshot.data)?;
    let workspace = &snapshot.workspace;
    let entries: std::collections::HashMap<_, _> = snapshot
        .data
        .items
        .iter()
        .map(|entry| (entry.id.as_str(), entry))
        .collect();
    if workspace.current_entry_id.as_ref().is_some_and(|id| {
        entries
            .get(id.as_str())
            .is_none_or(|entry| entry.archived || entry.trashed)
    }) {
        return Err("当前纸笺不存在或已归档。".into());
    }
    let mut ranked = HashSet::new();
    if workspace.island_order.iter().any(|id| {
        !entries.contains_key(id.as_str()) || !ranked.insert(id.as_str())
    }) {
        return Err("纸笺岛顺序包含无效或重复的纸笺。".into());
    }
    if workspace.floating_island_position.is_some_and(|position| {
        position.x > FloatingIslandPosition::SCALE || position.y > FloatingIslandPosition::SCALE
    }) {
        return Err("悬笺球位置不在显示器工作区内。".into());
    }
    if workspace.paper_panel_position.is_some_and(|position| {
        position.x > FloatingIslandPosition::SCALE || position.y > FloatingIslandPosition::SCALE
    }) {
        return Err("纸笺面板位置不在显示器工作区内。".into());
    }
    if [workspace.floating_island_monitor.as_deref(), workspace.paper_panel_monitor.as_deref()]
        .into_iter().flatten().any(|id| id.trim().is_empty() || id.len() > 256 || id.chars().any(char::is_control)) {
        return Err("桌面入口的显示器标识无效。".into());
    }
    if !(0.25..=3.0).contains(&workspace.viewport.zoom)
        || !valid_coord(workspace.viewport.x)
        || !valid_coord(workspace.viewport.y)
        || workspace.groups.iter().any(|(id, group)| {
            id.is_empty() || group.name.trim().is_empty() || group.name.chars().count() > 80
        })
    {
        return Err("画布视角或分组无效。".into());
    }
    for (id, node) in &workspace.nodes {
        if !entries.contains_key(id.as_str())
            || !valid_coord(node.x)
            || !valid_coord(node.y)
            || !(60.0..=4000.0).contains(&node.width)
            || !(24.0..=4000.0).contains(&node.height)
            || node
                .group_id
                .as_ref()
                .is_some_and(|group| !workspace.groups.contains_key(group))
        {
            return Err("画布节点的位置、尺寸或分组引用无效。".into());
        }
    }
    let mut link_ids = HashSet::new();
    let mut link_pairs = HashSet::new();
    for link in &workspace.links {
        if link.id.trim().is_empty() || !link_ids.insert(&link.id)
            || link.source_id == link.target_id
            || !entries.contains_key(link.source_id.as_str())
            || !entries.contains_key(link.target_id.as_str())
            || !link_pairs.insert((&link.source_id, &link.target_id))
            || link.label.chars().count() > 80 || link.label.chars().any(char::is_control)
        {
            return Err("画布连线的纸笺、标识或说明无效。".into());
        }
    }
    for (id, window) in &workspace.windows {
        if entries
            .get(id.as_str())
            .is_none_or(|entry| (entry.archived || entry.trashed) && window.visible)
            || !(100..=32_768).contains(&window.width)
            || !(64..=32_768).contains(&window.height)
        {
            return Err("独立纸笺窗口的尺寸或关联纸笺无效。".into());
        }
    }
    if snapshot.focus.as_ref().is_some_and(|focus| {
        !matches!(focus.status.as_str(), "running" | "paused" | "finished")
            || !(1..=180).contains(&focus.minutes)
            || focus.elapsed_seconds > focus.minutes * 60
            || entries
                .get(focus.entry_id.as_str())
                .is_none_or(|entry| (entry.archived || entry.trashed) && focus.status == "running")
    }) {
        return Err("专注会话数据无效。".into());
    }
    let calendar = &snapshot.calendar_preferences;
    if !(0.35..=1.0).contains(&calendar.opacity) || (calendar.embedded && calendar.topmost) {
        return Err("月历窗口的设置无效。".into());
    }
    snapshot.reminders.validate(&snapshot.data)
}

fn validate_entry_history(snapshot: &Snapshot) -> Result<(), String> {
    if snapshot.entry_history.is_empty() {
        return Ok(());
    }
    let entries: std::collections::HashMap<_, _> = snapshot.data.items.iter()
        .map(|entry| (entry.id.as_str(), entry.revision))
        .collect();
    for (id, versions) in snapshot.entry_history.iter() {
        let revision = entries.get(id.as_str()).ok_or("修改历史引用的纸笺不存在。")?;
        if versions.is_empty()
            || versions.len() > ENTRY_HISTORY_LIMIT
            || versions[0].revision >= *revision
            || versions.windows(2).any(|pair| pair[0].revision <= pair[1].revision)
            || versions.iter().any(|version| {
                let mut check_ids = std::collections::HashSet::new();
                version.changed_fields.is_empty()
                    || version.text.trim().is_empty()
                    || version.text.chars().count() > 20_000
                    || validate_text_styles(&version.text, &version.text_styles).is_err()
                    || DateTime::parse_from_rfc3339(&version.saved_at).is_err()
                    || version.tags.iter().any(|tag| tag.trim().is_empty())
                    || version.checklist.iter().any(|row| {
                        row.id.trim().is_empty() || row.text.trim().is_empty() || !check_ids.insert(&row.id)
                    })
            })
        {
            return Err("纸笺修改历史无效。".into());
        }
    }
    Ok(())
}

const SPIRIT_CREDIT_HISTORY_LIMIT: usize = 500;

fn push_spirit_credit_key(stats: &mut crate::storage::SpiritStats, key: String) -> bool {
    if stats.credited_completions.iter().any(|existing| existing == &key) {
        return false;
    }
    stats.credited_completions.push(key);
    if stats.credited_completions.len() > SPIRIT_CREDIT_HISTORY_LIMIT {
        let excess = stats.credited_completions.len() - SPIRIT_CREDIT_HISTORY_LIMIT;
        stats.credited_completions.drain(0..excess);
    }
    true
}

fn credit_spirit_completion(data: &mut AppData, credit_key: String) {
    if !data.settings.floating_ball_spirit {
        return;
    }
    let stats = data
        .settings
        .spirit_stats
        .get_or_insert_with(crate::storage::SpiritStats::default);
    if !push_spirit_credit_key(stats, credit_key) {
        return;
    }
    stats.total_completed = stats.total_completed.saturating_add(1);
    if stats.first_active_date.is_none() {
        stats.first_active_date = Some(Local::now().format("%Y-%m-%d").to_string());
    }
}

fn sync_spirit_history(data: &mut AppData) -> bool {
    let mut history_keys: Vec<String> = Vec::new();
    let mut earliest_date: Option<String> = None;
    for item in data.items.iter().filter(|item| !item.trashed) {
        let created_day = item.created_at.get(0..10).filter(|s| s.len() == 10);
        if let Some(day) = created_day {
            if earliest_date.as_deref().is_none_or(|cur| day < cur) {
                earliest_date = Some(day.to_string());
            }
        }
        if item.schedule.as_ref().is_some_and(|s| s.repeat != "none") {
            for day in &item.completed_dates {
                history_keys.push(format!("{}:{day}", item.id));
            }
        } else if item.done {
            history_keys.push(item.id.clone());
        }
    }
    let total_history = history_keys.len() as u32;
    let stats = data
        .settings
        .spirit_stats
        .get_or_insert_with(crate::storage::SpiritStats::default);
    let mut changed = false;
    let mut newly_recorded = 0u32;
    for key in history_keys {
        if push_spirit_credit_key(stats, key) {
            newly_recorded = newly_recorded.saturating_add(1);
            changed = true;
        }
    }
    // 兼容旧版尚未写入 credited_completions 的已计分数据：取历史总量与当前值的较大者，避免重复叠加。
    let target_completed = stats.total_completed.max(total_history);
    if target_completed > stats.total_completed {
        stats.total_completed = target_completed;
        changed = true;
    } else if newly_recorded > 0 && stats.total_completed == 0 {
        stats.total_completed = newly_recorded;
        changed = true;
    }
    if stats.first_active_date.is_none() {
        stats.first_active_date = earliest_date.or_else(|| Some(Local::now().format("%Y-%m-%d").to_string()));
        changed = true;
    }
    changed
}

fn deactivate_entry(snapshot: &mut Snapshot, id: &str) {
    if let Some(window) = snapshot.workspace.windows.get_mut(id) {
        window.visible = false;
    }
    if snapshot.workspace.current_entry_id.as_deref() == Some(id) {
        snapshot.workspace.current_entry_id = None;
    }
    if let Some(focus) = snapshot
        .focus
        .as_mut()
        .filter(|f| f.entry_id == id && f.status == "running")
    {
        focus.status = "paused".into();
        focus.checkpoint_id = None;
    }
}

fn purge_trashed_entries(snapshot: &mut Snapshot, targets: &HashSet<String>) -> bool {
    let before = snapshot.data.items.len();
    snapshot
        .data
        .items
        .retain(|item| !(item.trashed && targets.contains(&item.id)));
    if snapshot.data.items.len() == before {
        return false;
    }
    if snapshot
        .workspace
        .current_entry_id
        .as_ref()
        .is_some_and(|id| targets.contains(id))
    {
        snapshot.workspace.current_entry_id = None;
    }
    snapshot.workspace.island_order.retain(|id| !targets.contains(id));
    snapshot.workspace.nodes.retain(|id, _| !targets.contains(id));
    snapshot
        .workspace
        .links
        .retain(|link| !targets.contains(&link.source_id) && !targets.contains(&link.target_id));
    snapshot.workspace.windows.retain(|id, _| !targets.contains(id));
    if snapshot
        .focus
        .as_ref()
        .is_some_and(|focus| targets.contains(&focus.entry_id))
    {
        snapshot.focus = None;
    }
    snapshot
        .reminders
        .receipts
        .retain(|receipt| !targets.contains(&receipt.item_id));
    if !snapshot.entry_history.is_empty() {
        let history = Arc::make_mut(&mut snapshot.entry_history);
        history.retain(|id, _| !targets.contains(id));
    }
    if snapshot
        .data
        .draft
        .editing_id
        .as_ref()
        .is_some_and(|id| targets.contains(id))
    {
        snapshot.data.draft = AppData::default().draft;
    }
    snapshot.data.drafts.retain(|_, draft| {
        !draft
            .editing_id
            .as_ref()
            .is_some_and(|id| targets.contains(id))
    });
    true
}

fn valid_coord(value: f64) -> bool {
    value.is_finite() && value.abs() <= 1_000_000.0
}

fn pause_snapshot(snapshot: &mut Snapshot) {
    if let Some(focus) = snapshot
        .focus
        .as_mut()
        .filter(|focus| focus.status == "running")
    {
        focus.status = "paused".into();
        focus.checkpoint_id = None;
    }
}

fn write_focus_checkpoint(directory: &Path, snapshot: &Snapshot) -> bool {
    let Some(focus) = snapshot.focus.as_ref().filter(|focus| {
        focus.status == "running" && focus.checkpoint_id.is_some() && focus.entry_id.len() <= 512
    }) else {
        return false;
    };
    let checkpoint = FocusCheckpoint {
        generation: snapshot.generation,
        revision: snapshot.revision,
        focus: focus.clone(),
    };
    auxiliary::write(&directory.join(FOCUS_CHECKPOINT_FILE), &checkpoint).is_ok()
}

fn recover_focus_checkpoint(directory: &Path, snapshot: &mut Snapshot) {
    const MAX_BYTES: usize = 4096;
    let Some(focus) = snapshot.focus.as_mut().filter(|focus| {
        focus.status == "running" && focus.checkpoint_id.is_some()
    }) else {
        return;
    };
    let path = directory.join(FOCUS_CHECKPOINT_FILE);
    for source in [path.clone(), path.with_extension("json.bak")] {
        let Ok(file) = File::open(source) else { continue };
        let mut bytes = Vec::new();
        if file.take((MAX_BYTES + 1) as u64).read_to_end(&mut bytes).is_err() || bytes.len() > MAX_BYTES {
            continue;
        }
        let Ok(checkpoint) = serde_json::from_slice::<FocusCheckpoint>(&bytes) else { continue };
        let saved = checkpoint.focus;
        if checkpoint.generation == snapshot.generation && checkpoint.revision == snapshot.revision
            && saved.checkpoint_id == focus.checkpoint_id && saved.entry_id == focus.entry_id
            && saved.minutes == focus.minutes && saved.status == "running"
            && saved.elapsed_seconds > focus.elapsed_seconds && saved.elapsed_seconds < focus.minutes * 60
        {
            focus.elapsed_seconds = saved.elapsed_seconds;
            return;
        }
    }
}

fn template_index(templates: &[EntryTemplate], id: &str, expected_revision: u64) -> Result<usize, String> {
    templates.iter().position(|template| template.fields.id == id && template.revision == expected_revision)
        .ok_or_else(|| "模板已变更或被删除，请刷新后再操作。".into())
}

fn saved_view_index(views: &[SavedView], id: &str, expected_revision: u64) -> Result<usize, String> {
    views.iter().position(|view| view.fields.id == id && view.revision == expected_revision)
        .ok_or_else(|| "视图已变更或被删除，请刷新后再操作。".into())
}

fn apply_builtin_ball_design(settings: &mut Settings, shape: FloatingIslandShape, style: FloatingIslandStyle, keep_motion: bool) -> bool {
    let next = if keep_motion {
        settings.active_ball_design.as_ref().and_then(|active| active.design.motion_on_builtin_face())
    } else { None };
    let design_changed = settings.active_ball_design != next;
    settings.active_ball_design = next;
    let removed_legacy = settings.floating_ball_appearance.take().is_some();
    let changed = settings.floating_island_shape != shape || settings.floating_island_style != style;
    settings.floating_island_shape = shape;
    settings.floating_island_style = style;
    design_changed || removed_legacy || changed
}

fn change(
    snapshot: &mut Snapshot,
    operation: Operation,
    now: DateTime<Local>,
) -> Result<bool, String> {
    match operation {
        Operation::SaveEntry {
            id,
            expected_revision,
            kind,
            text,
            text_styles,
            body_format,
            category_id,
            schedule,
            effective_from,
            draft_id,
            tags,
            priority,
            checklist,
            references,
        } => {
            let body_format = body_format.or_else(|| snapshot.data.items.iter()
                .find(|item| item.id == id).and_then(|item| item.body_format));
            let trimmed = if body_format.is_some() {
                if text.lines().next().is_none_or(|title| title.trim().is_empty()) {
                    return Err("请先填写纸笺标题。".into());
                }
                text.as_str()
            } else {
                text.trim()
            };
            let text_styles = text_styles.map(|mut styles| {
                validate_text_styles(&text, &styles)?;
                // 保持保存前去首尾空白的行为，同时移动格式位置。
                let from = if body_format.is_some() { 0 } else {
                    text[..text.len() - text.trim_start().len()].encode_utf16().count()
                };
                let to = from + trimmed.encode_utf16().count();
                styles.retain_mut(|span| {
                    let start = span.start.max(from);
                    let end = span.end.min(to);
                    if start >= end { return false; }
                    span.start = start - from;
                    span.end = end - from;
                    true
                });
                Ok::<_, String>(styles)
            }).transpose()?;
            let text = trimmed.to_owned();
            let priority_level = priority.map(PriorityLevel::from);
            let tags = tags.map(|raw| {
                let mut result = Vec::new();
                for tag in raw {
                    let value = tag.trim();
                    if !value.is_empty() && !result.iter().any(|v| v == value) {
                        result.push(value.to_owned());
                    }
                }
                result
            });
            if text.is_empty() {
                return Err("请先写下一点内容。".into());
            }
            if let Some(item) = snapshot.data.items.iter_mut().find(|item| item.id == id) {
                if item.trashed {
                    return Err("这条纸笺已移入废纸篓，请先还原。".into());
                }
                let category_id = if item.archived { item.category_id.clone() }
                    else { category_id.or_else(|| item.category_id.clone()) };
                let text_styles = text_styles.unwrap_or_else(|| {
                    if text == item.text { item.text_styles.clone() } else { Vec::new() }
                });
                let changed = tags.as_ref().is_some_and(|v| v != &item.tags)
                    || priority_level.is_some_and(|level| level != item.priority_level())
                    || checklist.as_ref().is_some_and(|v| v != &item.checklist)
                    || references.as_ref().is_some_and(|v| v != &item.references)
                    || item.kind != kind
                    || item.text != text
                    || item.text_styles != text_styles
                    || item.body_format != body_format
                    || item.category_id != category_id
                    || item.schedule != schedule;
                if changed && expected_revision != Some(item.revision) {
                    return Err(
                        "这张纸笺已在另一个窗口修改，当前草稿已保留，请对照后再保存。".into(),
                    );
                }
                if item.kind != kind {
                    return Err("编辑时无法切换纸笺的类型。".into());
                }
                if changed {
                    let previous = HistoryRecord::before_change(
                        item,
                        &text,
                        &text_styles,
                        body_format,
                        tags.as_deref().unwrap_or(&item.tags),
                        checklist.as_deref().unwrap_or(&item.checklist),
                        &now,
                        HistoryKind::Edited,
                    );
                    change_schedule(
                        item,
                        &mut snapshot.data.completion_records,
                        schedule,
                        effective_from.as_deref(),
                        now.date_naive(),
                    )?;
                    if let Some(tags) = tags {
                        item.tags = tags;
                    }
                    if let Some(level) = priority_level {
                        item.set_priority_level(level);
                    }
                    if let Some(checklist) = checklist {
                        item.checklist = checklist;
                    }
                    if let Some(references) = references {
                        item.references = references;
                    }
                    item.text = text;
                    item.text_styles = text_styles;
                    item.body_format = body_format;
                    item.category_id = category_id;
                    touch(item, &now)?;
                    snapshot.remember_entry(id, previous);
                }
                let cleared = draft_id.is_some_and(|id| snapshot.data.drafts.remove(&id).is_some());
                return Ok(changed || cleared);
            }
            if expected_revision.is_some() {
                return Err("这张纸笺已不存在，请另存当前草稿。".into());
            }
            let category_id = category_id.or_else(|| {
                snapshot.data.default_categories.as_ref().map(|defaults| defaults.note.clone())
            });
            let time = now.to_rfc3339();
            snapshot.data.items.insert(
                0,
                Item {
                    id,
                    kind,
                    text,
                    text_styles: text_styles.unwrap_or_default(),
                    body_format,
                    done: false,
                    archived: false,
                    created_at: time.clone(),
                    updated_at: time,
                    category_id,
                    schedule,
                    completed_dates: Vec::new(),
                    revision: 1,
                    pinned: false,
                    tags: tags.unwrap_or_default(),
                    priority: priority_level == Some(PriorityLevel::Urgent),
                    priority_level: priority_level.filter(|&level| level == PriorityLevel::Important),
                    checklist: checklist.unwrap_or_default(),
                    references: references.unwrap_or_default(),
                    trashed: false,
                    occurrence_revisions: BTreeMap::new(),
                    overrides: BTreeMap::new(),
                    series_from: None,
                    previous_schedules: Vec::new(),
                },
            );
            if let Some(id) = draft_id {
                snapshot.data.drafts.remove(&id);
            }
        }
        Operation::SetDone { id, date, done } => {
            let credit_key = match date.as_deref() {
                Some(day) if !day.is_empty() => format!("{id}:{day}"),
                _ => id.clone(),
            };
            let changed = set_done(&mut snapshot.data, &id, date.as_deref(), done, &now)?;
            if changed && done {
                credit_spirit_completion(&mut snapshot.data, credit_key);
            }
            return Ok(changed);
        }
        Operation::SetArchived { id, archived } => {
            let item = item_mut(snapshot, &id)?;
            if item.archived == archived {
                return Ok(false);
            }
            item.archived = archived;
            touch(item, &now)?;
            if archived {
                deactivate_entry(snapshot, &id);
            }
        }
        Operation::SetTrashed { id, trashed } => {
            let item = item_mut(snapshot, &id)?;
            if item.trashed == trashed {
                return Ok(false);
            }
            item.trashed = trashed;
            touch(item, &now)?;
            if trashed {
                deactivate_entry(snapshot, &id);
            }
        }
        Operation::DeleteEntry { id } => {
            let Some(item) = snapshot.data.items.iter().find(|item| item.id == id) else {
                return Ok(false);
            };
            if !item.trashed {
                return Err("请先将纸笺移入废纸篓后再彻底删除。".into());
            }
            let targets = HashSet::from([id]);
            return Ok(purge_trashed_entries(snapshot, &targets));
        }
        Operation::EmptyTrash => {
            let targets: HashSet<String> = snapshot
                .data
                .items
                .iter()
                .filter(|item| item.trashed)
                .map(|item| item.id.clone())
                .collect();
            if targets.is_empty() {
                return Ok(false);
            }
            return Ok(purge_trashed_entries(snapshot, &targets));
        }
        Operation::SetChecklist {
            id,
            expected_revision,
            checklist,
        } => {
            let item = item_mut(snapshot, &id)?;
            if item.trashed {
                return Err("请先还原这条纸笺。".into());
            }
            if item.checklist == checklist {
                return Ok(false);
            }
            if expected_revision != item.revision {
                return Err("清单已在另一窗口更改，请核对后重试。".into());
            }
            let previous = HistoryRecord::before_change(
                item, &item.text, &item.text_styles, item.body_format, &item.tags, &checklist, &now, HistoryKind::Edited,
            );
            item.checklist = checklist;
            touch(item, &now)?;
            snapshot.remember_entry(id, previous);
        }
        Operation::RestoreEntryHistory { id, revision, expected_revision } => {
            let version = snapshot.entry_history.get(&id)
                .and_then(|versions| versions.iter().find(|version| version.revision == revision))
                .cloned()
                .ok_or("这条历史版本已不存在，请重新打开修改历史。")?;
            let item = item_mut(snapshot, &id)?;
            if item.trashed {
                return Err("请先还原这条纸笺。".into());
            }
            if item.revision != expected_revision {
                return Err("这张纸笺已在另一个窗口修改，请重新打开修改历史。".into());
            }
            let previous = HistoryRecord::before_change(
                item, &version.text, &version.text_styles, version.body_format, &version.tags, &version.checklist, &now, HistoryKind::Restored,
            );
            if previous.is_none() {
                return Ok(false);
            }
            item.text = version.text;
            item.text_styles = version.text_styles;
            item.body_format = version.body_format;
            item.tags = version.tags;
            item.checklist = version.checklist;
            touch(item, &now)?;
            snapshot.remember_entry(id, previous);
        }
        Operation::SetPriority { id, priority } => {
            let item = item_mut(snapshot, &id)?;
            if item.trashed {
                return Err("请先还原这条纸笺。".into());
            }
            let level = PriorityLevel::from(priority);
            if item.priority_level() == level {
                return Ok(false);
            }
            item.set_priority_level(level);
            touch(item, &now)?;
        }
        Operation::SetPinned { id, pinned } => {
            let item = item_mut(snapshot, &id)?;
            if item.pinned == pinned {
                return Ok(false);
            }
            item.pinned = pinned;
            touch(item, &now)?;
        }
        Operation::SaveDraft { id, draft } => {
            if id.trim().is_empty() || id.chars().count() > 200 {
                return Err("草稿标识无效。".into());
            }
            match draft {
                Some(draft) => {
                    if snapshot.data.drafts.get(&id) == Some(&draft) {
                        return Ok(false);
                    }
                    snapshot.data.drafts.insert(id, draft);
                }
                None => return Ok(snapshot.data.drafts.remove(&id).is_some()),
            }
        }
        Operation::SetSettingsDraft { slot, draft } => {
            return settings_drafts::set(&mut snapshot.workspace.settings_drafts, slot, draft);
        }
        Operation::SaveTemplate { mut template, expected_revision, finish_draft } => {
            template.name = template.name.trim().to_owned();
            let mut tags = HashSet::new();
            template.tags.retain_mut(|tag| {
                *tag = tag.trim().to_owned();
                !tag.is_empty() && tags.insert(tag.clone())
            });
            for line in &mut template.checklist {
                line.done = false;
            }
            let templates = &mut snapshot.data.templates;
            let name_key = template.name.to_lowercase();
            if templates.iter().any(|saved| {
                saved.fields.id != template.id && saved.fields.name.trim().to_lowercase() == name_key
            }) {
                return Err("已有同名模板。".into());
            }
            let cleared = finish_draft && settings_drafts::finish_template(
                &mut snapshot.workspace.settings_drafts, &template.id, expected_revision,
            );
            if let Some(expected_revision) = expected_revision {
                let index = template_index(templates, &template.id, expected_revision)?;
                let saved = &mut templates[index];
                if saved.fields == template {
                    return Ok(cleared);
                }
                saved.revision = next_revision(snapshot.revision.max(saved.revision))?;
                saved.fields = template;
            } else {
                if templates.iter().any(|saved| saved.fields.id == template.id) {
                    return Err("模板已存在，请刷新后再操作。".into());
                }
                templates.push(EntryTemplate { fields: template, revision: next_revision(snapshot.revision)? });
            }
        }
        Operation::DeleteTemplate { id, expected_revision, finish_draft } => {
            let templates = &mut snapshot.data.templates;
            let index = template_index(templates, &id, expected_revision)?;
            templates.remove(index);
            if finish_draft {
                settings_drafts::finish_template(&mut snapshot.workspace.settings_drafts, &id, Some(expected_revision));
            }
        }
        Operation::SetTemplateFavorite { id, favorite, expected_revision } => {
            let templates = &mut snapshot.data.templates;
            let index = template_index(templates, &id, expected_revision)?;
            let template = &mut templates[index];
            if template.fields.favorite == favorite {
                return Ok(false);
            }
            template.revision = next_revision(snapshot.revision.max(template.revision))?;
            template.fields.favorite = favorite;
        }
        Operation::SaveView { mut view, expected_revision } => {
            view.name = view.name.trim().to_owned();
            view.filters.keyword = view.filters.keyword.trim().to_owned();
            let mut tags = HashSet::new();
            view.filters.tags.retain_mut(|tag| {
                *tag = tag.trim().to_owned();
                !tag.is_empty() && tags.insert(tag.to_lowercase())
            });
            let views = &mut snapshot.data.saved_views;
            let index = expected_revision
                .map(|revision| saved_view_index(views, &view.id, revision))
                .transpose()?;
            if view.filters.category_id.as_ref().is_some_and(|id| {
                id != "uncategorized"
                    && !index.is_some_and(|index| views[index].fields.filters.category_id.as_ref() == Some(id))
                    && !snapshot.data.categories.iter().any(|category| &category.id == id)
            }) {
                return Err("视图分类已不存在，请重新选择。".into());
            }
            if let Some(index) = index {
                let saved = &mut views[index];
                if saved.fields == view {
                    return Ok(false);
                }
                saved.revision = next_revision(snapshot.revision.max(saved.revision))?;
                saved.fields = view;
            } else {
                if views.iter().any(|saved| saved.fields.id == view.id) {
                    return Err("视图已存在，请刷新后再操作。".into());
                }
                views.push(SavedView { fields: view, revision: next_revision(snapshot.revision)? });
            }
        }
        Operation::DeleteView { id, expected_revision } => {
            let views = &mut snapshot.data.saved_views;
            let index = saved_view_index(views, &id, expected_revision)?;
            views.remove(index);
        }
        Operation::ReorderViews { ids, expected_ids } => {
            let views = &mut snapshot.data.saved_views;
            if !views.iter().map(|view| &view.fields.id).eq(expected_ids.iter()) {
                return Err("常用视图顺序已变化，请重新调整。".into());
            }
            if ids == expected_ids {
                return Ok(false);
            }
            let positions: BTreeMap<_, _> = ids.iter().enumerate().map(|(index, id)| (id, index)).collect();
            if positions.len() != views.len()
                || ids.len() != views.len()
                || views.iter().any(|view| !positions.contains_key(&view.fields.id))
            {
                return Err("常用视图顺序不完整，请重新调整。".into());
            }
            views.sort_by_key(|view| positions[&view.fields.id]);
        }
        Operation::SaveCategory { id, name } => {
            let name = name.trim().to_owned();
            let existing = snapshot.data.categories.iter().position(|category| category.id == id);
            if existing.is_some_and(|index| snapshot.data.categories[index].name == name) {
                return Ok(false);
            }
            let limit = snapshot.data.settings.category_name_limit;
            if name.is_empty() || name.chars().count() > usize::from(limit) {
                return Err(format!("请输入 1 至 {limit} 字的分类名称。"));
            }
            if name == "归档" {
                return Err("「归档」是系统分类，请换一个名称。".into());
            }
            let name_key = name.to_lowercase();
            if snapshot
                .data
                .categories
                .iter()
                .any(|category| category.id != id && category.name.trim().to_lowercase() == name_key)
            {
                return Err("已有同名分类。".into());
            }
            if let Some(index) = existing {
                snapshot.data.categories[index].name = name;
            } else {
                snapshot.data.categories.push(Category { id, name });
            }
        }
        Operation::DeleteCategory { id } => {
            let data = &mut snapshot.data;
            let index = data.categories.iter().position(|category| category.id == id)
                .ok_or("分类已不存在。")?;
            let defaults = data.default_categories.as_ref().ok_or("默认分类不可用。")?;
            if defaults.note == id || defaults.task == id {
                return Err("系统默认分类不能删除。".into());
            }
            let belongs = |category: &Option<String>| category.as_deref() == Some(id.as_str());
            if data.items.iter().any(|item| belongs(&item.category_id) && !item.archived) {
                return Err("此分类仍有未归档纸笺，含废纸篓中的纸笺。".into());
            }
            let drafts = std::iter::once(&mut data.draft).chain(data.drafts.values_mut());
            for draft in drafts.filter(|draft| belongs(&draft.category_id)) {
                if draft.editing_id.is_some() || !draft.text.trim().is_empty() || draft.schedule.is_some() ||
                    !draft.tags.is_empty() || !draft.checklist.is_empty() || !draft.references.is_empty() ||
                    draft.priority || draft.priority_level.is_some_and(|level| level != PriorityLevel::Normal) {
                    return Err("此分类仍有草稿，请先更换草稿分类或清除草稿。".into());
                }
                draft.category_id = None;
            }
            for item in data.items.iter_mut().filter(|item| belongs(&item.category_id)) {
                // 归档状态保持，原分类移除后，恢复事项时使用对应的默认分类。
                item.category_id = Some(if item.kind == "task" { &defaults.task } else { &defaults.note }.clone());
                item.revision = next_revision(item.revision)?;
            }
            for template in data.templates.iter_mut().filter(|template| belongs(&template.fields.category_id)) {
                template.fields.category_id = None;
                template.revision = next_revision(snapshot.revision.max(template.revision))?;
            }
            if belongs(&data.settings.island_category_id) {
                data.settings.island_category_id = None;
                if matches!(data.settings.island_content, IslandContent::Category) {
                    data.settings.island_content = IslandContent::Auto;
                }
            }
            data.settings.island_panel_category_ids.retain(|category| category != &id);
            data.categories.remove(index);
        }
        Operation::MoveCategory { id, target_id, after } => {
            let categories = &mut snapshot.data.categories;
            let from = categories.iter().position(|category| category.id == id);
            let target = categories.iter().position(|category| category.id == target_id);
            let (Some(from), Some(target)) = (from, target) else {
                return Err("分类已变更，请重新调整顺序。".into());
            };
            let to = target + usize::from(after) - usize::from(from < target);
            if from == target || from == to {
                return Ok(false);
            }
            let category = categories.remove(from);
            categories.insert(to, category);
        }
        Operation::SetIslandOrder { ids, expected_ids } => {
            if snapshot.workspace.island_order != expected_ids {
                return Err("纸笺岛顺序已变化，请重新调整。".into());
            }
            if ids == expected_ids {
                return Ok(false);
            }
            snapshot.workspace.island_order = ids;
        }
        Operation::SetFloatingIslandPosition { position, monitor } => {
            if snapshot.data.settings.dock != "float" {
                return Err("当前已切换为其他停靠方式。".into());
            }
            if monitor.is_some() && !snapshot.data.settings.floating_island_cross_monitor {
                return Err("跨屏拖动已关闭，请重新拖动。".into());
            }
            if snapshot.workspace.floating_island_position == Some(position)
                && snapshot.workspace.floating_island_monitor == monitor {
                return Ok(false);
            }
            snapshot.workspace.floating_island_position = Some(position);
            snapshot.workspace.floating_island_monitor = monitor;
        }
        Operation::SetPaperPanelPosition { position, dock, monitor } => {
            if dock != "float" || snapshot.data.settings.dock != "float" {
                return Err("只有从悬笺球打开的纸笺面板可以移动。".into());
            }
            if monitor.is_some() && !snapshot.data.settings.floating_island_cross_monitor {
                return Err("跨屏拖动已关闭，请重新拖动。".into());
            }
            if snapshot.workspace.paper_panel_position == Some(position)
                && snapshot.workspace.paper_panel_monitor == monitor {
                return Ok(false);
            }
            snapshot.workspace.paper_panel_position = Some(position);
            snapshot.workspace.paper_panel_monitor = monitor;
        }
        Operation::ResizePaperPanel { width, height } => {
            let settings = &mut snapshot.data.settings;
            if width != settings.island_panel_width.unwrap_or_else(|| crate::storage::default_panel_width(&settings.dock)) {
                settings.island_panel_width = Some(width);
            } else if settings.island_panel_height == height {
                return Ok(false);
            }
            settings.island_panel_height = height;
        }
        Operation::SetSettings { mut settings } => {
            // 常规设置覆盖不能绕过方案事务，也不能用旧快照替换方案库。
            settings.ball_designs = std::mem::take(&mut snapshot.data.settings.ball_designs);
            settings.active_ball_design = snapshot.data.settings.active_ball_design.take();
            settings.active_ball_shell = snapshot.data.settings.active_ball_shell.take();
            settings.ball_shell_plugins = std::mem::take(&mut snapshot.data.settings.ball_shell_plugins);
            settings.hidden_ball_shells = std::mem::take(&mut snapshot.data.settings.hidden_ball_shells);
            if settings.dock != snapshot.data.settings.dock {
                snapshot.workspace.first_run = None;
            }
            snapshot.data.settings = settings;
        }
        Operation::FinishFirstRun { try_ball } => {
            if !matches!(snapshot.workspace.first_run, Some(FirstRun::Welcome)) {
                return Ok(false);
            }
            snapshot.workspace.first_run = if try_ball && snapshot.data.settings.dock != "float" {
                let previous_dock = std::mem::replace(&mut snapshot.data.settings.dock, "float".into());
                Some(FirstRun::Ball { previous_dock })
            } else {
                None
            };
        }
        Operation::RestoreFirstRunDock => {
            if let Some(FirstRun::Ball { previous_dock }) = snapshot.workspace.first_run.take() {
                snapshot.data.settings.dock = previous_dock;
            } else {
                return Ok(false);
            }
        }
        Operation::ResetAppearance { mut settings } => {
            // 全局恢复一次保存外观和方案停用，方案库沿用本次事务的最新内容。
            settings.ball_designs = std::mem::take(&mut snapshot.data.settings.ball_designs);
            settings.active_ball_design = None;
            settings.active_ball_shell = None;
            settings.ball_shell_plugins = std::mem::take(&mut snapshot.data.settings.ball_shell_plugins);
            settings.hidden_ball_shells = std::mem::take(&mut snapshot.data.settings.hidden_ball_shells);
            snapshot.data.settings = settings;
        }
        Operation::ApplyBallShell { id, motion } => return crate::ball_shell::apply(&mut snapshot.data.settings, id, motion),
        Operation::DeleteBallShell { id } => return crate::ball_shell::remove(&mut snapshot.data.settings, &id),
        Operation::SaveBallDesign { id, design, finish_draft, activate, create_only } => {
            if create_only && snapshot.data.settings.ball_designs.iter().any(|preset| preset.id == id) {
                return Ok(false);
            }
            if finish_draft {
                let existing = snapshot.data.settings.ball_designs.iter().find(|preset| preset.id == id);
                // An acknowledged write may lose its IPC response. A retry after the draft was finished is a no-op.
                let finished = snapshot.workspace.settings_drafts.get(&DraftSlot::Ball).is_none_or(|draft|
                    draft.as_object().is_some_and(|fields| fields.keys().all(|key| matches!(key.as_str(), "composer" | "source"))));
                let active_matches = snapshot.data.settings.active_ball_design.as_ref()
                    .is_some_and(|active| active.id.as_ref() == Some(&id) && active.design == design);
                if finished && existing.is_some_and(|preset| preset.design == design) && (!activate || active_matches) {
                    return Ok(false);
                }
                settings_drafts::finish_ball(&mut snapshot.workspace.settings_drafts, &id, &design, existing.map(|preset| &preset.design))?;
            }
            let settings = &mut snapshot.data.settings;
            let changed = ball_design::save_to_library(settings, id.clone(), design)?;
            let activated = activate && ball_design::apply_to_settings(settings, Some(id), None)?;
            return Ok(changed || activated || finish_draft);
        }
        Operation::RenameBallDesign { id, name } => {
            return ball_design::rename_in_library(&mut snapshot.data.settings, &id, name);
        }
        Operation::ApplyBallDesign { id, design, motion_only } => {
            if motion_only { return ball_design::apply_motion_only(&mut snapshot.data.settings, id, design); }
            return ball_design::apply_to_settings(&mut snapshot.data.settings, id, design);
        }
        Operation::ApplyBuiltinBallDesign { shape, style } => {
            return Ok(apply_builtin_ball_design(&mut snapshot.data.settings, shape, style, true));
        }
        Operation::RefreshInstalledBallEffects { startup_only } => return ball_design::refresh_active(&mut snapshot.data.settings, startup_only),
        Operation::RestoreDefaultBallDesign => {
            let settings = &mut snapshot.data.settings;
            let appearance_changed = apply_builtin_ball_design(
                settings, FloatingIslandShape::default(), FloatingIslandStyle::default(), false,
            );
            let size_changed = settings.floating_island_size != DEFAULT_FLOATING_ISLAND_SIZE;
            let auto_shape_changed = settings.floating_island_auto_shape;
            // 避免恢复圆球后继承纸笺岛的材质和旧透明度。
            let material = crate::storage::SurfaceMaterial::Paper;
            let material_changed = settings.floating_island_surface.replace(material) != Some(material);
            let opacity_changed = settings.surface_opacities.ball.replace(100) != Some(100);
            let display_changed = settings.floating_island_display.take().is_some();
            let empty_mode_changed = std::mem::take(&mut settings.floating_ball_empty_mode) != Default::default();
            let spirit_changed = std::mem::replace(&mut settings.floating_ball_spirit, false);
            settings.floating_island_size = DEFAULT_FLOATING_ISLAND_SIZE;
            settings.floating_island_auto_shape = false;
            return Ok(appearance_changed || size_changed || auto_shape_changed || material_changed || opacity_changed || display_changed || empty_mode_changed || spirit_changed);
        }
        Operation::DeleteBallDesign { id } => {
            return ball_design::delete_from_library(&mut snapshot.data.settings, &id);
        }
        Operation::ResizeFloatingIsland { steps } => {
            let settings = &mut snapshot.data.settings;
            if settings.dock != "float" {
                return Err("当前已切换为其他停靠方式。".into());
            }
            let size = (i32::from(settings.floating_island_size) + i32::from(steps) * 4).clamp(
                i32::from(*FLOATING_ISLAND_SIZE_RANGE.start()),
                i32::from(*FLOATING_ISLAND_SIZE_RANGE.end()),
            ) as u16;
            if size == settings.floating_island_size {
                return Ok(false);
            }
            settings.floating_island_size = size;
        }
        Operation::SetOccurrence {
            id,
            date,
            override_value,
            expected_occurrence_revision,
        } => {
            let item = item_mut(snapshot, &id)?;
            let version = item.occurrence_revisions.get(&date).copied().unwrap_or(0);
            if expected_occurrence_revision.is_some_and(|expected| expected != version) {
                return Err("本次排期已在另一个窗口更改，草稿已保留。".into());
            }
            let original = parse_date(&date)?;
            if item.archived
                || item.trashed
                || (rule_for_date(item, original).is_none() && !item.overrides.contains_key(&date))
            {
                return Err("本期纸笺已不存在或已归档。".into());
            }
            if item.completed_dates.contains(&date)
                || (item.done
                    && item
                        .schedule
                        .as_ref()
                        .is_some_and(|schedule| schedule.repeat == "none" && schedule.date == date))
            {
                return Err("请先撤销这一次完成，再修改安排。".into());
            }
            match override_value {
                Some(mut exception) => {
                    parse_date(&exception.date)?;
                    if let Some(time) = &exception.time {
                        parse_time(time)?;
                    } else if exception.remind == Some(true) {
                        return Err("请先设置本次截止时间，再开启提醒。".into());
                    } else {
                        exception.remind = None;
                    }
                    exception.original_remind = rule_for_date(item, original)
                        .map(|rule| rule.remind)
                        .or_else(|| {
                            item.overrides
                                .get(&date)
                                .and_then(|previous| previous.original_remind)
                        });
                    if item.overrides.get(&date) == Some(&exception) {
                        return Ok(false);
                    }
                    item.overrides.insert(date.clone(), exception);
                }
                None => {
                    if item.overrides.remove(&date).is_none() {
                        return Ok(false);
                    }
                }
            }
            item.occurrence_revisions
                .insert(date, next_revision(version)?);
            touch(item, &now)?;
        }
        Operation::SetCurrent { id } => {
            if snapshot.workspace.current_entry_id == id {
                return Ok(false);
            }
            snapshot.workspace.current_entry_id = id;
        }
        Operation::SetNodes { nodes } => snapshot.workspace.nodes.extend(nodes),
        Operation::SetGroups { groups, nodes } => {
            snapshot.workspace.groups = groups;
            snapshot.workspace.nodes.extend(nodes);
        }
        Operation::SetViewport { viewport } => snapshot.workspace.viewport = viewport,
        Operation::SaveCanvasLink { mut link, expected_link } => {
            link.label = link.label.trim().to_owned();
            let links = &mut snapshot.workspace.links;
            if let Some(index) = links.iter().position(|saved| saved.id == link.id) {
                if links[index] == link { return Ok(false); }
                if expected_link.as_ref() != Some(&links[index]) {
                    return Err("这条关系已更新，请重新选择后编辑。".into());
                }
                links[index] = link;
            } else {
                if expected_link.is_some() { return Err("这条关系已被移除，请重新选择。".into()); }
                links.push(link);
            }
        }
        Operation::DeleteCanvasLink { link } => {
            let links = &mut snapshot.workspace.links;
            let Some(index) = links.iter().position(|saved| saved.id == link.id) else { return Ok(false) };
            if links[index] != link { return Err("这条关系已更新，请重新选择后移除。".into()); }
            links.remove(index);
        }
        Operation::SetNoteWindow { id, layout } => {
            snapshot.workspace.windows.insert(id, layout);
        }
        Operation::PatchNoteWindow { id, patch } => {
            let window = snapshot.workspace.windows.entry(id).or_default();
            patch.apply(window);
        }
        Operation::SetCalendarPreferences { preferences } => {
            snapshot.calendar_preferences = preferences;
            snapshot.lunar_imported = true;
        }
        Operation::ImportCalendarLunar { show_lunar } => {
            if snapshot.lunar_imported {
                return Ok(false);
            }
            snapshot.calendar_preferences.show_lunar = show_lunar;
            snapshot.lunar_imported = true;
        }
        Operation::SetFocus {
            action,
            entry_id,
            minutes,
        } => {
            return change_focus(snapshot, &action, entry_id, minutes);
        }
        Operation::ReminderAction {
            key,
            action,
            minutes,
        } => {
            let receipt = snapshot
                .reminders
                .receipts
                .iter()
                .find(|receipt| receipt.key == key)
                .ok_or("这次提醒已不存在。")?;
            let item_id = receipt.item_id.clone();
            let date = receipt.occurrence_date.clone();
            if action == "complete" {
                if !snapshot
                    .reminders
                    .due(&snapshot.data)
                    .iter()
                    .any(|entry| entry.key == key)
                {
                    let item = item_mut(snapshot, &item_id)?;
                    if item.completed_dates.contains(&date) || item.done {
                        return Ok(false);
                    }
                    return Err("这次提醒已发生变化，请刷新后重试。".into());
                }
                let changed = set_done(&mut snapshot.data, &item_id, Some(&date), true, &now)?;
                if changed {
                    credit_spirit_completion(&mut snapshot.data, format!("{item_id}:{date}"));
                }
                return Ok(changed);
            }
            if receipt.status == "pending"
                && !snapshot
                    .reminders
                    .due(&snapshot.data)
                    .iter()
                    .any(|entry| entry.key == key)
            {
                return Err("这次提醒已发生变化，请刷新后重试。".into());
            }
            return snapshot.reminders.act(&key, &action, minutes);
        }
        Operation::RecordSpiritActivity { pets, focus_minutes } => {
            if !snapshot.data.settings.floating_ball_spirit {
                return Ok(false);
            }
            let add_pets = pets.unwrap_or(0).min(20);
            let add_focus = focus_minutes.unwrap_or(0).min(240);
            if add_pets == 0 && add_focus == 0 {
                return Ok(false);
            }
            let stats = snapshot
                .data
                .settings
                .spirit_stats
                .get_or_insert_with(crate::storage::SpiritStats::default);
            stats.total_pets = stats.total_pets.saturating_add(add_pets);
            stats.total_focus_minutes = stats.total_focus_minutes.saturating_add(add_focus);
            if stats.first_active_date.is_none() {
                stats.first_active_date = Some(Local::now().format("%Y-%m-%d").to_string());
            }
            return Ok(true);
        }
        Operation::SyncSpiritHistory => {
            return Ok(sync_spirit_history(&mut snapshot.data));
        }
        Operation::RetrySave => return Ok(false),
    }
    Ok(true)
}

fn item_mut<'a>(snapshot: &'a mut Snapshot, id: &str) -> Result<&'a mut Item, String> {
    snapshot
        .data
        .items
        .iter_mut()
        .find(|item| item.id == id)
        .ok_or_else(|| "这张纸笺已不存在。".into())
}

fn touch(item: &mut Item, now: &DateTime<Local>) -> Result<(), String> {
    item.revision = next_revision(item.revision)?;
    item.updated_at = now.to_rfc3339();
    Ok(())
}

fn set_done(
    data: &mut AppData,
    id: &str,
    date: Option<&str>,
    done: bool,
    now: &DateTime<Local>,
) -> Result<bool, String> {
    let item = data.items.iter_mut().find(|item| item.id == id)
        .ok_or("这张纸笺已不存在。")?;
    if item.archived || item.trashed {
        return Err("只能完成未归档且未删除的纸笺。".into());
    }
    let current = item.schedule.as_ref();
    if date.is_none() && current.is_some_and(|schedule| schedule.repeat != "none") {
        return Err("请先选择要修改的期次。".into());
    }
    let date = date.or_else(|| current.map(|schedule| schedule.date.as_str()));
    let mut occurrence_date = None;
    if let Some(date) = date {
        let parsed = parse_date(date)?;
        if rule_for_date(item, parsed).is_none() && !item.overrides.contains_key(date) {
            return Err("本期纸笺已不存在。".into());
        }
        if item.overrides.get(date).is_some_and(|exception| exception.skipped) {
            return Err("本期纸笺已跳过。".into());
        }
        if !current.is_some_and(|schedule| schedule.repeat == "none" && schedule.date == date) {
            occurrence_date = Some(date.to_owned());
        }
    }
    if let Some(date) = &occurrence_date {
        if item.completed_dates.contains(date) == done {
            return Ok(false);
        }
        if done {
            item.completed_dates.push(date.clone());
            item.completed_dates.sort_unstable();
        } else {
            item.completed_dates.retain(|completed| completed != date);
        }
    } else {
        if item.done == done {
            return Ok(false);
        }
        item.done = done;
    }
    touch(item, now)?;
    data.completion_records.retain(|record| record.entry_id != id || record.occurrence_date != occurrence_date);
    if done {
        let date = now.date_naive();
        data.start_completion_tracking(date);
        data.completion_records.push(CompletionRecord {
            entry_id: id.into(),
            occurrence_date,
            completed_on: date.format("%Y-%m-%d").to_string(),
        });
    }
    Ok(true)
}

fn change_schedule(
    item: &mut Item,
    completion_records: &mut Vec<CompletionRecord>,
    schedule: Option<Schedule>,
    effective_from: Option<&str>,
    today: chrono::NaiveDate,
) -> Result<(), String> {
    if item.schedule == schedule {
        return Ok(());
    }
    let old = item.schedule.as_ref();
    let next = schedule.as_ref();
    let old_repeats = old.is_some_and(|rule| rule.repeat != "none");
    let new_repeats = next.is_some_and(|rule| rule.repeat != "none");
    let mut retained_single_date = None;
    let only_remind_changed = match (old, next) {
        (Some(old), Some(next)) => {
            old.date == next.date
                && old.time == next.time
                && old.repeat == next.repeat
                && old.interval == next.interval
                && old.weekdays == next.weekdays
                && old.shift_holidays == next.shift_holidays
        }
        _ => false,
    };
    let effective_date = effective_from.map(parse_date).transpose()?.unwrap_or(today);
    let rule_start = item.series_from.as_deref().map(parse_date).transpose()?;
    // 立即切换现行规则时保留同一期回执的身份和稍后提醒时间。
    if only_remind_changed && effective_date == today && rule_start.is_none_or(|from| from <= today)
    {
        item.schedule = schedule;
        return Ok(());
    }
    if old_repeats || new_repeats {
        let date = effective_date;
        if date < today {
            return Err("整个系列只能从今天或以后的日期开始变更。".into());
        }
        let boundary = date.format("%Y-%m-%d").to_string();
        item.previous_schedules
            .retain(|period| period.from < boundary);
        for period in &mut item.previous_schedules {
            if period.until > boundary {
                period.until = boundary.clone();
            }
        }
        if let Some(old) = old {
            let anchor = parse_date(&old.date)?;
            let from = rule_start.map_or(anchor, |from| from.max(anchor));
            if from < date {
                item.previous_schedules.push(SchedulePeriod {
                    schedule: old.clone(),
                    from: from.format("%Y-%m-%d").to_string(),
                    until: boundary.clone(),
                });
                if !old_repeats && item.done {
                    retained_single_date = Some(old.date.as_str());
                    if !item.completed_dates.contains(&old.date) {
                        item.completed_dates.push(old.date.clone());
                    }
                }
            }
        }
        item.series_from = schedule.as_ref().map(|_| boundary);
    } else {
        item.series_from = None;
    }
    if new_repeats {
        if !old_repeats && item.done {
            // 保持与完成状态一致。纳入历史排期时，将单次记录转到原期次。
            if let Some(date) = retained_single_date {
                move_completion_record(completion_records, &item.id, None, Some(date));
            } else {
                completion_records.retain(|record| record.entry_id != item.id || record.occurrence_date.is_some());
            }
        }
        item.done = false;
    } else if old_repeats {
        item.done = next.is_some_and(|rule| item.completed_dates.contains(&rule.date));
        // 恢复单次后按其 done 字段处理，不让旧周期日期永久压住撤销操作。
        if let Some(rule) = next {
            if item.done {
                move_completion_record(completion_records, &item.id, Some(&rule.date), None);
            }
            item.completed_dates.retain(|date| date != &rule.date);
        }
    }
    item.schedule = schedule;
    Ok(())
}

fn move_completion_record(
    records: &mut Vec<CompletionRecord>,
    entry_id: &str,
    from: Option<&str>,
    to: Option<&str>,
) {
    if let Some(index) = records.iter().position(|record| {
        record.entry_id == entry_id && record.occurrence_date.as_deref() == from
    }) {
        let mut record = records.remove(index);
        records.retain(|record| record.entry_id != entry_id || record.occurrence_date.as_deref() != to);
        record.occurrence_date = to.map(str::to_owned);
        records.push(record);
    }
}

fn change_focus(
    snapshot: &mut Snapshot,
    action: &str,
    entry_id: Option<String>,
    minutes: Option<u32>,
) -> Result<bool, String> {
    match action {
        "start" => {
            let entry_id = entry_id.ok_or("请先选择一张纸笺。")?;
            if !snapshot
                .data
                .items
                .iter()
                .any(|entry| entry.id == entry_id && !entry.archived && !entry.trashed)
            {
                return Err("纸笺已归档或不存在。".into());
            }
            let minutes = minutes.unwrap_or(25);
            if !(1..=180).contains(&minutes) {
                return Err("专注时长请设为 1 至 180 分钟。".into());
            }
            if let Some(focus) = &snapshot.focus {
                if focus.status != "finished" {
                    if focus.entry_id == entry_id && focus.status == "running" {
                        return Ok(false);
                    }
                    return Err("请先结束现有专注，再开始新的专注。".into());
                }
            }
            snapshot.focus = Some(Focus {
                entry_id,
                minutes,
                elapsed_seconds: 0,
                status: "running".into(),
                checkpoint_id: new_focus_checkpoint_id(),
            });
        }
        "pause" => {
            let Some(focus) = snapshot
                .focus
                .as_mut()
                .filter(|focus| focus.status == "running")
            else {
                return Ok(false);
            };
            focus.status = "paused".into();
            focus.checkpoint_id = None;
        }
        "resume" => {
            let Some(focus) = snapshot
                .focus
                .as_mut()
                .filter(|focus| focus.status == "paused")
            else {
                return Ok(false);
            };
            if !snapshot
                .data
                .items
                .iter()
                .any(|entry| entry.id == focus.entry_id && !entry.archived && !entry.trashed)
            {
                return Err("关联纸笺已归档，请先恢复纸笺。".into());
            }
            focus.status = "running".into();
            focus.checkpoint_id = new_focus_checkpoint_id();
        }
        "end" => return Ok(snapshot.focus.take().is_some()),
        _ => return Err("专注操作无效。".into()),
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_run_is_limited_to_new_libraries_and_ball_returns_to_previous_dock() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../work").join(format!(
            "edgenote-first-run-{}", Local::now().timestamp_nanos_opt().unwrap()
        ));
        let repo = Repository::new(directory.clone());
        let initial = repo.load_snapshot().unwrap();
        assert_eq!(initial.workspace.first_run, Some(FirstRun::Welcome));
        let trial = repo.apply(initial.generation, Operation::FinishFirstRun { try_ball: true }).unwrap();
        assert!(trial.applied && trial.snapshot.save_error.is_none());
        assert_eq!(trial.snapshot.data.settings.dock, "float");
        assert_eq!(trial.snapshot.workspace.first_run, Some(FirstRun::Ball { previous_dock: "top".into() }));
        drop(repo);
        let repo = Repository::new(directory);
        let loaded = repo.load_snapshot().unwrap();
        assert_eq!(loaded.workspace.first_run, trial.snapshot.workspace.first_run);
        let restored = repo.apply(loaded.generation, Operation::RestoreFirstRunDock).unwrap();
        assert!(restored.applied && restored.snapshot.save_error.is_none());
        assert_eq!(restored.snapshot.data.settings.dock, "top");
        assert!(restored.snapshot.workspace.first_run.is_none());
        assert!(restored.snapshot.data.items.is_empty());
        let repeated = repo.apply(loaded.generation, Operation::FinishFirstRun { try_ball: true }).unwrap();
        assert_eq!(repeated.snapshot.revision, restored.snapshot.revision);

        // A previously created empty library has no welcome step serialized.
        let older_directory = repo.directory.join("existing");
        fs::create_dir_all(&older_directory).unwrap();
        fs::write(older_directory.join("edgenote-v3.json"), serde_json::to_vec(&restored.snapshot).unwrap()).unwrap();
        let older = Repository::new(older_directory).load_snapshot().unwrap();
        assert!(older.workspace.first_run.is_none());
        assert!(older.data.items.is_empty());
    }

    #[test]
    fn focus_checkpoint_survives_reopen_without_rewriting_the_whole_library() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../work").join(format!(
            "edgenote-focus-checkpoint-{}", Local::now().timestamp_nanos_opt().unwrap()
        ));
        let repo = Repository::new(directory.clone());
        let generation = repo.load_snapshot().unwrap().generation;
        assert!(repo.apply(generation, create_entry("checkpoint", "专注检查点", None)).unwrap().applied);
        let active = repo.apply(generation, Operation::SetFocus {
            action: "start".into(), entry_id: Some("checkpoint".into()), minutes: Some(25),
        }).unwrap();
        assert!(active.applied);
        let original = fs::read(repo.file()).unwrap();
        repo.state.lock().unwrap().focus_clock = Some((crate::windowing::awake_ticks(), 10));
        let tick = repo.tick(Local::now()).unwrap();
        assert!(tick.focus_changed && !tick.library_changed && !tick.focus_finished);
        repo.state.lock().unwrap().focus_clock = Some((crate::windowing::awake_ticks(), 20));
        assert!(repo.tick(Local::now()).unwrap().focus_changed);
        assert_eq!(fs::read(repo.file()).unwrap(), original);
        assert_eq!(repo.load_snapshot().unwrap().revision, active.snapshot.revision);
        let sidecar = directory.join(FOCUS_CHECKPOINT_FILE);
        assert!(sidecar.metadata().unwrap().len() < 4096);
        let mut stale: FocusCheckpoint = serde_json::from_slice(&fs::read(&sidecar).unwrap()).unwrap();
        assert_eq!(stale.focus.elapsed_seconds, 20);

        repo.state.lock().unwrap().focus_clock = Some((crate::windowing::awake_ticks(), 23));
        repo.tick(Local::now()).unwrap();
        let export = directory.join("focus-export.json");
        repo.export_snapshot(&export, false).unwrap();
        let exported = read_snapshot(&export, true).unwrap().unwrap().0.focus.unwrap();
        assert_eq!((exported.status.as_str(), exported.elapsed_seconds), ("paused", 23));
        assert_eq!(exported.checkpoint_id, None);
        drop(repo);
        let repo = Repository::new(directory);
        let reopened = repo.load_snapshot().unwrap();
        let focus = reopened.focus.unwrap();
        assert_eq!((focus.status.as_str(), focus.elapsed_seconds), ("paused", 20));
        let resumed = repo.apply(generation, Operation::SetFocus {
            action: "resume".into(), entry_id: None, minutes: None,
        }).unwrap().snapshot;
        assert_ne!(resumed.focus.as_ref().unwrap().checkpoint_id, stale.focus.checkpoint_id);
        // Even with matching generation/revision, an older running session cannot be replayed.
        stale.generation = resumed.generation;
        stale.revision = resumed.revision;
        stale.focus.elapsed_seconds = 40;
        auxiliary::write(&sidecar, &stale).unwrap();
        let mut disk = read_snapshot(&repo.file(), false).unwrap().unwrap().0;
        recover_focus_checkpoint(&repo.directory, &mut disk);
        assert_eq!(disk.focus.unwrap().elapsed_seconds, 20);

        repo.state.lock().unwrap().focus_clock = Some((crate::windowing::awake_ticks(), 25 * 60));
        let finished = repo.tick(Local::now()).unwrap();
        assert!(finished.focus_changed && finished.library_changed && finished.focus_finished);
        let disk = read_snapshot(&repo.file(), false).unwrap().unwrap().0;
        let focus = disk.focus.unwrap();
        assert_eq!((focus.status.as_str(), focus.elapsed_seconds), ("finished", 25 * 60));
    }

    #[test]
    fn failed_focus_checkpoint_falls_back_to_a_full_save() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../work").join(format!(
            "edgenote-focus-checkpoint-fallback-{}", Local::now().timestamp_nanos_opt().unwrap()
        ));
        let repo = Repository::new(directory);
        let generation = repo.load_snapshot().unwrap().generation;
        assert!(repo.apply(generation, create_entry("checkpoint", "专注检查点", None)).unwrap().applied);
        let active = repo.apply(generation, Operation::SetFocus {
            action: "start".into(), entry_id: Some("checkpoint".into()), minutes: Some(25),
        }).unwrap().snapshot;
        fs::create_dir(repo.directory.join(FOCUS_CHECKPOINT_FILE)).unwrap();
        repo.state.lock().unwrap().focus_clock = Some((crate::windowing::awake_ticks(), 10));
        let tick = repo.tick(Local::now()).unwrap();
        assert!(tick.focus_changed && !tick.library_changed);
        let disk = read_snapshot(&repo.file(), false).unwrap().unwrap().0;
        assert_eq!(disk.saved_revision, active.revision + 1);
        assert_eq!(disk.focus.unwrap().elapsed_seconds, 10);
    }

    #[test]
    fn explicit_retry_recovers_repaired_library_without_reopening() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../work").join(format!("edgenote-load-retry-{}", Local::now().timestamp_nanos_opt().unwrap()));
        let original = Repository::new(directory.clone());
        let snapshot = original.load_snapshot().unwrap();
        assert!(original.apply(snapshot.generation, create_entry("kept", "恢复后还在的纸笺", None)).unwrap().applied);
        let file = original.file();
        let bytes = fs::read(&file).unwrap();
        drop(original);
        fs::write(&file, b"invalid library").unwrap();
        let reopened = Repository::new(directory.clone());
        assert!(reopened.load_snapshot().is_err());
        fs::write(&file, &bytes).unwrap();
        assert!(reopened.load_snapshot().is_err());
        let (loaded, recovered) = reopened.retry_load_snapshot().unwrap();
        assert!(recovered);
        assert_eq!(loaded.data.items[0].text, "恢复后还在的纸笺");
        assert_eq!(fs::read(&file).unwrap(), bytes);
        assert!(!reopened.retry_load_snapshot().unwrap().1);
        assert!(reopened.load_snapshot().is_ok());
    }

    #[test]
    #[cfg(windows)]
    fn explicit_retry_recovers_after_library_lock_is_released() {
        use std::os::windows::fs::OpenOptionsExt;
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../work").join(format!("edgenote-load-lock-{}", Local::now().timestamp_nanos_opt().unwrap()));
        let original = Repository::new(directory.clone());
        let expected = original.load_snapshot().unwrap();
        drop(original);
        let lock = OpenOptions::new().read(true).write(true).share_mode(0)
            .open(directory.join("edgenote.lock")).unwrap();
        let repository = Repository::new(directory);
        assert!(repository.load_snapshot().is_err());
        drop(lock);
        assert!(repository.load_snapshot().is_err());
        let (recovered, did_recover) = repository.retry_load_snapshot().unwrap();
        assert!(did_recover);
        assert_eq!(serde_json::to_value(recovered.data).unwrap(), serde_json::to_value(expected.data).unwrap());
    }

    #[test]
    fn explicit_retry_keeps_missing_and_damaged_library_protected() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../work").join(format!("edgenote-load-protected-{}", Local::now().timestamp_nanos_opt().unwrap()));
        fs::create_dir_all(&directory).unwrap();
        let file = directory.join("edgenote-v3.json");
        let backup = directory.join("edgenote-v3.json.bak");
        fs::write(&backup, b"retained damaged backup").unwrap();
        let repository = Repository::new(directory.clone());
        assert!(repository.load_snapshot().is_err());
        assert!(repository.retry_load_snapshot().is_err());
        assert!(!file.exists());
        assert_eq!(fs::read(&backup).unwrap(), b"retained damaged backup");
        // 空目录的主动重试也不能初始化成新资料库。
        let empty = directory.join("empty");
        fs::create_dir_all(&empty).unwrap();
        assert!(Repository::new(empty.clone()).retry_load_snapshot().is_err());
        assert!(!empty.join("edgenote-v3.json").exists());
    }

    fn create_entry(id: &str, text: &str, expected_revision: Option<u64>) -> Operation {
        Operation::SaveEntry {
            id: id.into(),
            expected_revision,
            kind: "note".into(),
            text: text.into(),
            text_styles: None,
            body_format: None,
            category_id: None,
            schedule: None,
            effective_from: None,
            draft_id: None,
            tags: None,
            priority: None,
            checklist: None,
            references: None,
        }
    }

    fn saved_view_operation(id: &str, name: &str, category: Option<&str>, revision: Option<u64>) -> Operation {
        serde_json::from_value(serde_json::json!({
            "type": "saveView", "expectedRevision": revision,
            "view": { "id": id, "name": name, "sortMode": "new", "filters": {
                "keyword": " 校对 ", "categoryId": category, "kind": "task", "priority": "important",
                "tags": ["工作", " Review ", "review"], "status": "open", "deadline": "next-seven"
            } }
        })).unwrap()
    }

    fn c2_test_directory(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("{name}-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()))
    }

    fn canvas_link(id: &str, source_id: &str, target_id: &str, label: &str) -> CanvasLink {
        CanvasLink { id: id.into(), source_id: source_id.into(), target_id: target_id.into(), label: label.into() }
    }

    #[test]
    fn canvas_links_validate_idempotence_and_survive_reopen_and_restore() {
        let directory = c2_test_directory("canvas-links");
        let store = Repository::new(directory.clone());
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |operation| store.apply(generation, operation).unwrap();
        for (id, text) in [("a", "需求"), ("b", "实现"), ("c", "验收")] {
            assert!(apply(create_entry(id, text, None)).applied);
        }

        let mut legacy: serde_json::Value = serde_json::from_slice(&fs::read(store.file()).unwrap()).unwrap();
        assert!(legacy["workspace"].get("links").is_none());
        for version in [2, 3] {
            legacy["version"] = serde_json::json!(version);
            let (loaded, source_version) = decode(&serde_json::to_vec(&legacy).unwrap(), false).unwrap();
            assert_eq!(source_version, version);
            assert!(loaded.workspace.links.is_empty());
            assert_eq!(loaded.data.items.len(), 3);
        }

        let add = || serde_json::from_value(serde_json::json!({
            "type": "saveCanvasLink", "link": {"id":"link", "sourceId":"a", "targetId":"b", "label":"  依赖  "}
        })).unwrap();
        let created = apply(add());
        let original = canvas_link("link", "a", "b", "依赖");
        assert!(created.applied && created.error.is_none());
        assert_eq!(created.snapshot.workspace.links, [original.clone()]);
        let repeated = apply(add());
        assert!(repeated.applied && repeated.error.is_none());
        assert_eq!(repeated.snapshot.revision, created.snapshot.revision);

        let save = |link, expected_link| apply(Operation::SaveCanvasLink { link, expected_link });
        for invalid in [canvas_link("duplicate", "a", "b", ""), canvas_link("self", "a", "a", ""),
            canvas_link("missing", "a", "missing", ""), canvas_link(" ", "a", "c", ""),
            canvas_link("long", "a", "c", &"字".repeat(81)), canvas_link("control", "a", "c", "甲\n乙")]
        {
            let rejected = save(invalid, None);
            assert!(!rejected.applied && rejected.error.is_some());
            assert_eq!(rejected.snapshot.revision, created.snapshot.revision);
        }

        let edited = canvas_link("link", "a", "b", "下一步");
        assert!(save(edited.clone(), Some(original.clone())).applied);
        let stale_label = canvas_link("link", "a", "c", "过时的修改");
        assert!(!save(stale_label, Some(original.clone())).applied);
        assert!(!apply(Operation::DeleteCanvasLink { link: original }).applied);
        let reverse = canvas_link("reverse", "b", "a", "参考");
        assert!(save(reverse.clone(), None).applied);
        let expected = vec![edited.clone(), reverse.clone()];
        assert_eq!(store.load_snapshot().unwrap().workspace.links, expected);

        let backup = directory.join("canvas-links-backup.json");
        store.export_snapshot(&backup, false).unwrap();
        drop(store);
        let store = Repository::new(directory);
        let loaded = store.load_snapshot().unwrap();
        assert_eq!(loaded.workspace.links, expected);
        let delete = || Operation::DeleteCanvasLink { link: edited.clone() };
        let removed = store.apply(loaded.generation, delete()).unwrap();
        assert!(removed.applied && removed.error.is_none());
        assert_eq!(removed.snapshot.workspace.links, [reverse]);
        let repeated = store.apply(loaded.generation, delete()).unwrap();
        assert!(repeated.applied && repeated.error.is_none());
        assert_eq!(repeated.snapshot.revision, removed.snapshot.revision);
        let missing = store.apply(loaded.generation, Operation::SaveCanvasLink {
            link: canvas_link("link", "a", "b", "不应重新创建"), expected_link: Some(edited),
        }).unwrap();
        assert!(!missing.applied);

        let preview = store.preview_backup(&backup).unwrap();
        let restored = store.restore_backup(&backup, preview.generation, preview.revision).unwrap();
        assert!(restored.generation > loaded.generation);
        assert_eq!(restored.workspace.links, expected);
    }

    #[test]
    fn canvas_link_writes_preserve_persisted_snapshot_on_failure() {
        let store = Repository::new(c2_test_directory("canvas-links-write-failure"));
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |operation| store.apply(generation, operation).unwrap();
        for id in ["a", "b", "c"] { assert!(apply(create_entry(id, id, None)).applied); }
        let original = canvas_link("link", "a", "b", "依赖");
        let before = apply(Operation::SaveCanvasLink { link: original.clone(), expected_link: None });
        assert!(before.applied && before.error.is_none());
        let edit = || Operation::SaveCanvasLink {
            link: canvas_link("link", "a", "b", "完成后继续"), expected_link: Some(original.clone()),
        };
        let previous_bytes = fs::read(store.file()).unwrap();
        let backup = store.file().with_extension("json.bak");
        fs::rename(&backup, backup.with_extension("held")).unwrap();
        fs::create_dir(&backup).unwrap();
        for operation in [edit(), Operation::DeleteCanvasLink { link: original.clone() },
            Operation::SaveCanvasLink { link: canvas_link("other", "a", "c", ""), expected_link: None }]
        {
            let failed = apply(operation);
            assert!(!failed.applied && failed.error.is_some());
            assert_eq!(failed.snapshot.revision, before.snapshot.revision);
            assert_eq!(failed.snapshot.workspace.links, [original.clone()]);
        }
        assert_eq!(store.load_snapshot().unwrap().workspace.links, [original.clone()]);
        assert_eq!(fs::read(store.file()).unwrap(), previous_bytes);

        fs::rename(&backup, backup.with_extension("blocker")).unwrap();
        let retried = apply(edit());
        assert!(retried.applied && retried.error.is_none());
        assert_eq!(retried.snapshot.revision, before.snapshot.revision + 1);
        assert_eq!(retried.snapshot.workspace.links[0].label, "完成后继续");
    }

    #[test]
    fn saved_views_follow_identity_and_survive_library_switch_and_restore() {
        let directory = c2_test_directory("saved-views");
        let store = Repository::new(directory.clone());
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |operation| store.apply(generation, operation).unwrap();
        assert!(apply(Operation::SaveCategory { id: "work".into(), name: "工作".into() }).applied);
        let first = apply(saved_view_operation("a", "  交付 Review  ", Some("work"), None));
        assert!(first.applied && first.error.is_none());
        let first = &first.snapshot.data.saved_views[0];
        assert_eq!(first.fields.name, "交付 Review");
        assert_eq!(first.fields.filters.keyword, "校对");
        assert_eq!(first.fields.filters.tags, ["工作", "Review"]);
        let duplicate = apply(saved_view_operation("b", "交付 review", None, None));
        assert_eq!(duplicate.error.as_deref(), Some("已有同名视图。"));
        assert!(apply(saved_view_operation("b", "紧急未完成", None, None)).applied);
        assert!(apply(Operation::SaveCategory { id: "work".into(), name: "项目".into() }).applied);
        assert!(apply(Operation::DeleteCategory { id: "work".into() }).applied);
        assert!(!apply(saved_view_operation("c", "新视图", Some("work"), None)).applied);
        let renamed = apply(saved_view_operation("a", "交付一览", Some("work"), Some(first.revision)));
        assert!(renamed.applied);
        assert_eq!(renamed.snapshot.data.saved_views[0].fields.filters.category_id.as_deref(), Some("work"));
        assert!(!apply(Operation::DeleteView { id: "a".into(), expected_revision: first.revision }).applied);

        let order = |a: &str, b: &str| vec![a.to_owned(), b.to_owned()];
        assert!(!apply(Operation::ReorderViews { ids: order("a", "a"), expected_ids: order("a", "b") }).applied);
        let reordered = apply(Operation::ReorderViews { ids: order("b", "a"), expected_ids: order("a", "b") });
        assert!(reordered.applied && reordered.error.is_none());
        assert!(!apply(Operation::ReorderViews { ids: order("a", "b"), expected_ids: order("a", "b") }).applied);
        let expected = reordered.snapshot.data.saved_views;
        let backup = directory.join("views-backup.json");
        store.export_snapshot(&backup, false).unwrap();
        drop(store);

        let store = Repository::new(directory.clone());
        assert_eq!(store.load_snapshot().unwrap().data.saved_views, expected);
        let other = Repository::new(c2_test_directory("saved-views-other"));
        assert!(other.load_snapshot().unwrap().data.saved_views.is_empty());
        let other_file = other.file();
        drop(other);
        let preview = store.preview_library(&other_file).unwrap();
        assert!(store.switch_library(preview.token).unwrap().data.saved_views.is_empty());
        let rollback = store.preview_library_rollback().unwrap();
        let switched_back = store.switch_library(rollback.token).unwrap();
        assert_eq!(switched_back.data.saved_views, expected);
        let deleted = store.apply(switched_back.generation, Operation::DeleteView {
            id: expected[0].fields.id.clone(),
            expected_revision: expected[0].revision,
        }).unwrap();
        assert!(deleted.applied && deleted.error.is_none());
        assert_eq!(deleted.snapshot.data.saved_views.len(), 1);
        let preview = store.preview_backup(&backup).unwrap();
        let restored = store.restore_backup(&backup, preview.generation, preview.revision).unwrap();
        assert_eq!(restored.data.saved_views, expected);
    }

    #[test]
    fn saved_view_writes_keep_original_state_and_revisions_on_disk_failure() {
        let directory = c2_test_directory("saved-views-write-failure");
        let store = Repository::new(directory);
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |operation| store.apply(generation, operation).unwrap();
        assert!(apply(saved_view_operation("a", "交付", None, None)).applied);
        let before = apply(saved_view_operation("b", "紧急", None, None)).snapshot;
        let revision = before.data.saved_views[0].revision;
        let edit = || saved_view_operation("a", "未来交付", None, Some(revision));
        let delete = || Operation::DeleteView { id: "a".into(), expected_revision: revision };
        let reorder = || Operation::ReorderViews { ids: vec!["b".into(), "a".into()], expected_ids: vec!["a".into(), "b".into()] };

        let original = fs::read(store.file()).unwrap();
        let bak = store.file().with_extension("json.bak");
        fs::rename(&bak, bak.with_extension("held")).unwrap();
        fs::create_dir(&bak).unwrap();
        for operation in [saved_view_operation("c", "工作", None, None), edit(), delete(), reorder()] {
            let rejected = apply(operation);
            assert!(!rejected.applied && rejected.error.is_some());
            assert_eq!(rejected.snapshot.revision, before.revision);
            assert_eq!(rejected.snapshot.data.saved_views, before.data.saved_views);
        }
        assert_eq!(fs::read(store.file()).unwrap(), original);
        assert_eq!(store.load_snapshot().unwrap().data.saved_views, before.data.saved_views);
        fs::rename(&bak, bak.with_extension("blocker")).unwrap();
        assert!(apply(reorder()).applied);
        assert!(apply(edit()).applied);
    }

    #[test]
    fn ball_shell_plugins_survive_stale_settings_and_reopen() {
        use serde_json::json;
        let path = c2_test_directory("shell-plugin");
        let store = Repository::new(path.clone());
        let initial = store.load_snapshot().unwrap();
        let apply = |operation| store.apply(initial.generation, operation).unwrap();
        let current = json!({"format":"edgenote.ball-shell-motion","version":1,"name":"轻摆",
            "states":{"hover":{"durationMs":310,"frames":[{"at":0},{"at":1,"turn":-3}]}}});
        let install = || Operation::ApplyBallShell { id:Some("user-one".into()),
            motion:Some(serde_json::from_value(current.clone()).unwrap()) };
        let first = apply(install());
        assert!(first.applied);
        assert_eq!(apply(install()).snapshot.revision, first.snapshot.revision);
        let stale = apply(Operation::SetSettings { settings: initial.data.settings.clone() });
        assert_eq!(stale.snapshot.data.settings.active_ball_shell.as_deref(), Some("user-one"));
        assert!(apply(Operation::ApplyBallShell {id:Some("missing".into()), motion:None}).error.is_some());
        let reset = apply(Operation::ResetAppearance {settings:initial.data.settings});
        assert!(reset.snapshot.data.settings.active_ball_shell.is_none());
        assert_eq!(reset.snapshot.data.settings.ball_shell_plugins.len(), 1);
        assert!(apply(Operation::ApplyBallShell {id:Some("user-one".into()), motion:None}).applied);
        drop(store);
        let reopened = Repository::new(path);
        let state = reopened.load_snapshot().unwrap();
        assert_eq!(state.data.settings.active_ball_shell.as_deref(), Some("user-one"));
        let removed = reopened.apply(state.generation, Operation::DeleteBallShell {id:"user-one".into()}).unwrap();
        assert!(removed.applied && removed.snapshot.data.settings.active_ball_shell.is_none());
        assert!(removed.snapshot.data.settings.ball_shell_plugins.is_empty());
    }

    #[test]
    fn retired_ball_shell_opens_and_removed_builtins_stay_hidden_after_reopen() {
        use serde_json::json;
        let directory = c2_test_directory("retired-ball-shell");
        fs::create_dir_all(&directory).unwrap();
        let store = Repository::new(directory.clone());
        let old = from_legacy(AppData::default(), CalendarPreferences::default(), ReminderLedger::default()).unwrap();
        let mut payload = serde_json::to_value(old).unwrap();
        payload["data"]["settings"]["activeBallShell"] = json!("paper-airmail");
        let personal = json!([{"id":"user-legacy","motion":{"format":"edgenote.ball-shell-motion","version":1,
            "name":"个人动效","states":{"hover":{"durationMs":600,"frames":[{"at":0},{"at":1,"turn":3}]}}}}]);
        payload["data"]["settings"]["ballShellPlugins"] = personal.clone();
        fs::write(store.file(), serde_json::to_vec(&payload).unwrap()).unwrap();
        let initial = store.load_snapshot().unwrap();
        assert_eq!(initial.data.settings.active_ball_shell.as_deref(), Some("paper-airmail"));
        let apply = |op| store.apply(initial.generation, op).unwrap();
        let retired = apply(Operation::DeleteBallShell {id:"paper-airmail".into()});
        assert!(retired.applied && retired.snapshot.data.settings.active_ball_shell.is_none());
        let select = || Operation::ApplyBallShell {id:Some("paper-breath".into()), motion:None};
        assert!(apply(select()).applied);
        let removed = apply(Operation::DeleteBallShell {id:"paper-breath".into()});
        assert!(removed.applied && removed.snapshot.data.settings.active_ball_shell.is_none());
        assert!(apply(select()).error.is_some());
        let stale = apply(Operation::SetSettings {settings:initial.data.settings.clone()});
        assert_eq!(stale.snapshot.data.settings.hidden_ball_shells, ["paper-breath"]);
        let reset = apply(Operation::ResetAppearance {settings:initial.data.settings});
        assert_eq!(reset.snapshot.data.settings.hidden_ball_shells, ["paper-breath"]);
        drop(store);
        let reopened = Repository::new(directory);
        let state = reopened.load_snapshot().unwrap();
        let settings = state.data.settings;
        assert!(settings.active_ball_shell.is_none());
        assert_eq!(settings.hidden_ball_shells, ["paper-breath"]);
        assert_eq!(settings.ball_shell_plugins, serde_json::from_value::<Vec<crate::ball_shell::BallShellPlugin>>(personal).unwrap());
        let catalog: serde_json::Value = serde_json::from_str(include_str!("../../src/ball-shell-presets.json")).unwrap();
        let motion = &catalog.as_array().unwrap().iter().find(|entry| entry["id"] == "paper-breath").unwrap()["motion"];
        let restored = reopened.apply(state.generation, Operation::ApplyBallShell {
            id:Some("user-reimport".into()), motion:Some(serde_json::from_value(motion.clone()).unwrap())
        }).unwrap();
        assert!(restored.applied && restored.snapshot.data.settings.hidden_ball_shells.is_empty());
        assert_eq!(restored.snapshot.data.settings.active_ball_shell.as_deref(), Some("paper-breath"));
    }

    #[test]
    fn ball_design_builtin_selection_and_default_reset_keep_saved_presets() {
        use crate::storage::{BallOrnament, BallStandbyMotion, FloatingBallAppearance, FloatingBallPreset,
            FloatingBallEmptyMode, FloatingIslandDisplay, IslandTheme, SurfaceMaterial};

        let directory = c2_test_directory("builtin-ball-design");
        let store = Repository::new(directory.clone());
        let initial = store.load_snapshot().unwrap();
        let generation = initial.generation;
        let apply = |operation| {
            let mutation = store.apply(generation, operation).unwrap();
            assert!(mutation.applied && mutation.error.is_none());
            mutation.snapshot
        };
        let appearance = FloatingBallAppearance {
            motion: BallStandbyMotion::Breathe, ornament: BallOrnament::DoubleRing, accent: None, intensity: 42,
        };
        let mut settings = initial.data.settings;
        settings.dock = "float".into();
        settings.island_theme = IslandTheme::Mist;
        settings.island_surface = SurfaceMaterial::Frosted;
        settings.island_compact_opacity = 87;
        settings.quick_panel_surface = Some(SurfaceMaterial::Clear);
        settings.surface_opacities.quick_panel = Some(79);
        settings.floating_ball_appearance = Some(appearance.clone());
        settings.floating_ball_empty_mode = FloatingBallEmptyMode::Idle;
        settings.floating_ball_presets.push(FloatingBallPreset {
            id: "legacy".into(), name: "旧球面".into(), style: FloatingIslandStyle::Glow, appearance,
        });
        apply(Operation::SetSettings { settings });

        let mut custom: serde_json::Value = serde_json::from_slice(include_bytes!("../../docs/ball-design/examples/quiet-jade.json")).unwrap();
        custom["base"]["autoShape"] = true.into();
        custom["base"]["display"] = "title".into();
        let design = serde_json::from_value(custom).unwrap();
        apply(Operation::SaveBallDesign { id: "jade".into(), design, finish_draft: false, activate: false, create_only: false });
        let choose_custom = || Operation::ApplyBallDesign { id: Some("jade".into()), design: None, motion_only: false };
        apply(choose_custom());

        let choose_builtin = serde_json::from_value(serde_json::json!({
            "type": "applyBuiltinBallDesign", "shape": "rounded", "style": "outline"
        })).unwrap();
        let selected = apply(choose_builtin).data.settings;
        assert!(selected.active_ball_design.is_none() && selected.floating_ball_appearance.is_none());
        assert_eq!(selected.floating_island_shape, FloatingIslandShape::Rounded);
        assert_eq!(selected.floating_island_style, FloatingIslandStyle::Outline);
        assert_eq!(selected.floating_island_size, 72);
        assert_eq!(selected.floating_island_surface, Some(SurfaceMaterial::Frosted));
        assert_eq!(selected.surface_opacities.ball, Some(92));
        assert_eq!(selected.floating_island_display, Some(FloatingIslandDisplay::Title));
        assert_eq!(selected.floating_ball_empty_mode, FloatingBallEmptyMode::Idle);
        assert!(selected.floating_island_auto_shape);
        apply(choose_custom());

        let restore = serde_json::from_value(serde_json::json!({ "type": "restoreDefaultBallDesign" })).unwrap();
        let restored = apply(restore);
        let revision = restored.revision;
        let settings = restored.data.settings;
        assert!(settings.active_ball_design.is_none() && settings.floating_ball_appearance.is_none());
        assert_eq!(settings.floating_island_shape, FloatingIslandShape::Circle);
        assert_eq!(settings.floating_island_style, FloatingIslandStyle::Paper);
        assert_eq!(settings.floating_island_size, DEFAULT_FLOATING_ISLAND_SIZE);
        assert_eq!(settings.floating_island_surface, Some(SurfaceMaterial::Paper));
        assert_eq!(settings.surface_opacities.ball, Some(100));
        assert_eq!(settings.floating_island_display, None);
        assert_eq!(settings.floating_ball_empty_mode, FloatingBallEmptyMode::Next);
        assert!(!settings.floating_island_auto_shape);
        assert_eq!(settings.island_theme, IslandTheme::Mist);
        assert_eq!(settings.island_surface, SurfaceMaterial::Frosted);
        assert_eq!(settings.island_compact_opacity, 87);
        assert_eq!(settings.quick_panel_surface, Some(SurfaceMaterial::Clear));
        assert_eq!(settings.surface_opacities.quick_panel, Some(79));
        assert_eq!(settings.dock, "float");
        assert_eq!(settings.ball_designs[0].id, "jade");
        assert_eq!(settings.floating_ball_presets[0].id, "legacy");
        assert_eq!(apply(Operation::RestoreDefaultBallDesign).revision, revision);

        let mut reset_settings = settings.clone();
        reset_settings.ball_designs.clear();
        let expected = serde_json::to_value(settings).unwrap();
        apply(choose_custom());
        let reset = apply(Operation::ResetAppearance { settings: reset_settings });
        assert_eq!(serde_json::to_value(reset.data.settings).unwrap(), expected);
        drop(store);
        let reopened = Repository::new(directory).load_snapshot().unwrap().data.settings;
        assert_eq!(serde_json::to_value(reopened).unwrap(), expected);
    }

    #[test]
    fn ball_design_writes_keep_active_snapshot_and_revision_on_disk_failure() {
        let store = Repository::new(c2_test_directory("ball-design-write-failure"));
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |operation| store.apply(generation, operation).unwrap();
        let jade = ball_design::parse(include_bytes!("../../docs/ball-design/examples/quiet-jade.json")).unwrap();
        let dusk = ball_design::parse(include_bytes!("../../docs/ball-design/examples/dusk-orbit.json")).unwrap();
        let save = |id: &str, design: &ball_design::BallDesign| Operation::SaveBallDesign {
            id: id.into(), design: design.clone(), finish_draft: false, activate: false, create_only: false,
        };
        let select = |id: &str| Operation::ApplyBallDesign { id: Some(id.into()), design: None, motion_only: false };
        let remove = |id: &str| Operation::DeleteBallDesign { id: id.into() };

        assert!(apply(save("jade", &jade)).applied);
        assert!(apply(save("dusk", &dusk)).applied);
        let before = apply(select("jade")).snapshot;
        let original = fs::read(store.file()).unwrap();
        let bak = store.file().with_extension("json.bak");
        fs::rename(&bak, bak.with_extension("held")).unwrap();
        fs::create_dir(&bak).unwrap();
        let mut new_design = dusk.clone();
        new_design.name = "新方案".into();
        let mut reset_settings = before.data.settings.clone();
        reset_settings.floating_island_surface = Some(crate::storage::SurfaceMaterial::Paper);
        reset_settings.surface_opacities.ball = Some(100);
        for operation in [select("dusk"), remove("jade"), save("new", &new_design),
            Operation::ApplyBuiltinBallDesign { shape: FloatingIslandShape::Capsule, style: FloatingIslandStyle::Glow },
            Operation::RestoreDefaultBallDesign,
            Operation::ResetAppearance { settings: reset_settings },
        ] {
            let rejected = apply(operation);
            assert!(!rejected.applied && rejected.error.is_some());
            assert_eq!(rejected.snapshot.revision, before.revision);
            assert_eq!(rejected.snapshot.data.settings.active_ball_design, before.data.settings.active_ball_design);
            assert_eq!(rejected.snapshot.data.settings.ball_designs, before.data.settings.ball_designs);
            assert_eq!(rejected.snapshot.data.settings.surface_opacities.ball, Some(92));
        }
        assert_eq!(fs::read(store.file()).unwrap(), original);
        fs::rename(&bak, bak.with_extension("blocker")).unwrap();

        let stale = store.apply(generation + 1, select("dusk")).unwrap();
        assert!(!stale.applied && stale.error.is_some());
        let applied = apply(select("dusk"));
        assert!(applied.applied && applied.error.is_none());
        assert_eq!(applied.snapshot.data.settings.surface_opacities.ball, Some(100));
        let after_removal = apply(remove("dusk"));
        assert!(after_removal.applied && after_removal.error.is_none());
        let active = after_removal.snapshot.data.settings.active_ball_design.unwrap();
        assert_eq!(active.id, None);
        assert_eq!(active.design, dusk);
    }

    #[test]
    fn completion_dates_start_per_library_without_inventing_old_history() {
        let directory = c2_test_directory("completion-date-migration");
        fs::create_dir_all(&directory).unwrap();
        let now = Local::now();
        let mut old = from_legacy(AppData::default(), CalendarPreferences::default(), ReminderLedger::default()).unwrap();
        change(&mut old, create_entry("old", "原来已经勾过", None), now).unwrap();
        old.data.items[0].done = true;
        let mut payload = serde_json::to_value(old).unwrap();
        let fields = payload["data"].as_object_mut().unwrap();
        for field in ["savedViews", "completionTrackingStartedOn", "completionRecords"] {
            fields.remove(field);
        }
        let store = Repository::new(directory);
        fs::write(store.file(), serde_json::to_vec(&payload).unwrap()).unwrap();
        let first = store.load_snapshot().unwrap();
        assert!(first.data.items[0].done);
        assert!(first.data.saved_views.is_empty());
        assert!(first.data.completion_records.is_empty());
        let started = first.data.completion_tracking_started_on.unwrap();
        assert!(decode(&fs::read(store.file()).unwrap(), false).unwrap().0.data.completion_tracking_started_on.is_none());
        let today = Local::now().date_naive();
        assert!((now.date_naive()..=today).contains(&parse_date(&started).unwrap()));

        let toggle = |done| Operation::SetDone { id: "old".into(), date: None, done };
        assert!(store.apply(first.generation, toggle(true)).unwrap().snapshot.data.completion_records.is_empty());
        assert!(store.apply(first.generation, toggle(false)).unwrap().snapshot.data.completion_records.is_empty());
        let completed = store.apply(first.generation, toggle(true)).unwrap().snapshot;
        assert!(completed.data.items[0].done);
        assert_eq!(completed.data.completion_records[0].occurrence_date, None);
        let stored = decode(&fs::read(store.file()).unwrap(), false).unwrap().0;
        assert_eq!(stored.data.completion_tracking_started_on.as_deref(), Some(started.as_str()));
        assert_eq!(stored.data.completion_records, completed.data.completion_records);
        let backup = store.file().with_file_name("recorded-backup.json");
        store.export_snapshot(&backup, false).unwrap();
        assert!(store.apply(first.generation, toggle(false)).unwrap().snapshot.data.completion_records.is_empty());
        let preview = store.preview_backup(&backup).unwrap();
        let restored = store.restore_backup(&backup, preview.generation, preview.revision).unwrap();
        assert_eq!(restored.data.completion_tracking_started_on.as_deref(), Some(started.as_str()));
        assert_eq!(restored.data.completion_records, completed.data.completion_records);
        assert!(restored.data.items[0].done);
    }

    #[test]
    fn completion_dates_use_actual_local_day_for_moved_reminders_and_recompletion() {
        use chrono::Duration;
        let now = Local::now();
        let completed = now - Duration::days(1);
        let original = (now.date_naive() - Duration::days(8)).to_string();
        let moved_to = (completed.date_naive() - Duration::days(2)).to_string();
        let mut snapshot = from_legacy(AppData::default(), CalendarPreferences::default(), ReminderLedger::default()).unwrap();
        let mut create = create_entry("repeat", "重复周报", None);
        if let Operation::SaveEntry { kind, schedule, .. } = &mut create {
            *kind = "task".into();
            *schedule = Some(Schedule {
                date: original.clone(), time: Some("00:00".into()), repeat: "weekly".into(),
                remind: true, interval: 1, weekdays: vec![], shift_holidays: false,
            });
        }
        assert!(change(&mut snapshot, create, completed).unwrap());
        assert!(change(&mut snapshot, Operation::SetOccurrence {
            id: "repeat".into(), date: original.clone(), expected_occurrence_revision: None,
            override_value: Some(OccurrenceOverride {
                date: moved_to, time: Some("00:00".into()), skipped: false, remind: None, original_remind: None,
            }),
        }, completed).unwrap());
        snapshot.reminders.tick(&snapshot.data, completed);
        let key = snapshot.reminders.due(&snapshot.data).into_iter()
            .find(|reminder| reminder.occurrence_date == original).unwrap().key;
        let remind = || Operation::ReminderAction { key: key.clone(), action: "complete".into(), minutes: None };
        assert!(change(&mut snapshot, remind(), completed).unwrap());
        assert!(!change(&mut snapshot, remind(), now).unwrap());
        assert_eq!(snapshot.data.items[0].completed_dates, [original.clone()]);
        assert_eq!(snapshot.data.completion_records, [CompletionRecord {
            entry_id: "repeat".into(), occurrence_date: Some(original.clone()),
            completed_on: completed.date_naive().to_string(),
        }]);
        let toggle = |done| Operation::SetDone { id: "repeat".into(), date: Some(original.clone()), done };
        assert!(change(&mut snapshot, toggle(false), now).unwrap());
        assert!(snapshot.data.completion_records.is_empty());
        assert!(change(&mut snapshot, toggle(true), now).unwrap());
        assert_eq!(snapshot.data.completion_records[0].completed_on, now.date_naive().to_string());
        assert_eq!(snapshot.data.completion_records[0].occurrence_date.as_deref(), Some(original.as_str()));
    }

    #[test]
    fn completion_state_and_date_retry_in_the_same_snapshot() {
        let store = Repository::new(c2_test_directory("completion-date-write-failure"));
        let generation = store.load_snapshot().unwrap().generation;
        assert!(store.apply(generation, create_entry("task", "原子保存", None)).unwrap().applied);
        let bak = store.file().with_extension("json.bak");
        fs::rename(&bak, bak.with_extension("held")).unwrap();
        fs::create_dir(&bak).unwrap();

        let result = store.apply(generation, Operation::SetDone { id: "task".into(), date: None, done: true }).unwrap();
        assert!(result.applied && result.error.is_some());
        assert!(result.snapshot.data.items[0].done);
        assert_eq!(result.snapshot.data.completion_records.len(), 1);
        let persisted = || decode(&fs::read(store.file()).unwrap(), false).unwrap().0;
        let before = persisted();
        assert!(!before.data.items[0].done);
        assert!(before.data.completion_records.is_empty());
        fs::rename(&bak, bak.with_extension("blocker")).unwrap();

        let retried = store.apply(generation, Operation::RetrySave).unwrap();
        assert!(retried.applied && retried.error.is_none());
        let after = persisted();
        assert!(after.data.items[0].done);
        assert_eq!(after.data.completion_records, result.snapshot.data.completion_records);
    }

    #[test]
    fn settings_drafts_roundtrip_by_library_and_ignore_only_the_damaged_slot() {
        use serde_json::json;
        let directory = c2_test_directory("settings-drafts");
        let store = Repository::new(directory.clone());
        let initial = store.load_snapshot().unwrap();
        let generation = initial.generation;
        let set = |slot, value| Operation::SetSettingsDraft { slot, draft: Some(value) };
        let ball = json!({"rawJson":"{草稿\n", "source":"json"});
        let prompt = "色".repeat(420);
        let palette = json!({"composer":{"description":prompt}});
        let template = json!({"revision":null, "template":{
            "id":"test-template", "name":"", "text":"", "kind":"note", "categoryId":null, "favorite":false,
            "tags":[], "priorityLevel":"normal", "checklist":[]
        }, "content":{"title":"","titleStyles":[], "body":"甲\n\n乙\n","bodyStyles":[]}, "pendingTag":"评审"});
        for (slot, data) in [(DraftSlot::Template, &template), (DraftSlot::Palette, &palette), (DraftSlot::Ball, &ball)] {
            assert!(store.apply(generation, set(slot, data.clone())).unwrap().applied);
        }
        let persisted = store.load_snapshot().unwrap();
        assert_eq!(persisted.workspace.settings_drafts[&DraftSlot::Template].as_ref(), &template);
        assert_eq!(serde_json::to_value(&initial.data.settings).unwrap(), serde_json::to_value(&persisted.data.settings).unwrap());
        let bad = set(DraftSlot::Palette, json!({"composer":{"description":"内容","apiKey":"不应写入"}}));
        assert!(!store.apply(generation, bad).unwrap().applied);
        assert!(!store.apply(generation + 1, set(DraftSlot::Ball, json!({"source":"ai"}))).unwrap().applied);
        let backup = directory.join("full-backup.json");
        store.export_snapshot(&backup, false).unwrap();
        assert_eq!(store.preview_backup(&backup).unwrap().draft_count, 3);
        let mut bytes: serde_json::Value = serde_json::from_slice(&fs::read(&backup).unwrap()).unwrap();
        bytes["workspace"]["settingsDrafts"]["ball"]["candidate"] = json!({"layers":"损坏"});
        let (read, _) = decode(&serde_json::to_vec(&bytes).unwrap(), false).unwrap();
        assert_eq!(read.workspace.settings_drafts.len(), 2);
        assert_eq!(read.workspace.settings_drafts[&DraftSlot::Palette].as_ref(), &palette);
        assert_eq!(read.data.templates.len(), initial.data.templates.len());
        let restored = store.restore_backup(&backup, generation, persisted.revision).unwrap();
        assert!(restored.generation > generation);
        assert_eq!(restored.workspace.settings_drafts, persisted.workspace.settings_drafts);
        drop(store);
        let reopened = Repository::new(directory);
        let snapshot = reopened.load_snapshot().unwrap();
        assert_eq!(snapshot.workspace.settings_drafts[&DraftSlot::Ball].as_ref(), &ball);
        let saved = reopened.apply(snapshot.generation, serde_json::from_value(json!({
            "type":"saveTemplate", "finishDraft":true, "expectedRevision":null,
            "template":{ "id":"test-template","name":"评审","text":"正式标题\n正文",
                "kind":"note","categoryId":null,"favorite":false,"tags":[],"priorityLevel":"normal","checklist":[]}
        })).unwrap()).unwrap();
        assert!(saved.applied && !saved.snapshot.workspace.settings_drafts.contains_key(&DraftSlot::Template));
        assert_eq!(saved.snapshot.workspace.settings_drafts.len(), 2);
        assert!(saved.snapshot.data.templates.iter().any(|template| template.fields.name == "评审"));
    }

    #[test]
    fn ball_save_and_apply_keeps_draft_and_appearance_on_failed_write() {
        use serde_json::json;
        let store = Repository::new(c2_test_directory("ball-draft-commit"));
        let generation = store.load_snapshot().unwrap().generation;
        let design = ball_design::parse(include_bytes!("../../docs/ball-design/examples/quiet-jade.json")).unwrap();
        let apply = |op| store.apply(generation, op).unwrap();
        assert!(apply(Operation::ApplyBallDesign { id: None, design: Some(design.clone()), motion_only: false }).applied);
        let draft = json!({"candidate":design, "composer":{"description":"玉石"}, "preview":true, "name":"手改名称"});
        assert!(apply(Operation::SetSettingsDraft {slot: DraftSlot::Ball, draft:Some(draft.clone())}).applied);
        let mut renamed = design.clone();
        renamed.name = "手改名称".into();
        let save = || Operation::SaveBallDesign { id:"new".into(), design:renamed.clone(), finish_draft:true, activate:true, create_only:false };
        let before = store.load_snapshot().unwrap();
        let backup = store.file().with_extension("json.bak");
        if backup.exists() { fs::rename(&backup, backup.with_extension("held")).unwrap(); }
        fs::create_dir(&backup).unwrap();
        let failed = apply(save());
        assert!(!failed.applied && failed.error.is_some());
        assert_eq!(failed.snapshot.revision, before.revision);
        assert!(failed.snapshot.data.settings.ball_designs.is_empty());
        assert_eq!(failed.snapshot.data.settings.active_ball_design.unwrap().design, design);
        assert_eq!(failed.snapshot.workspace.settings_drafts[&DraftSlot::Ball].as_ref(), &draft);
        fs::rename(&backup, backup.with_extension("blocker")).unwrap();
        let result = apply(save());
        assert!(result.applied && result.error.is_none());
        assert_eq!(result.snapshot.revision, before.revision + 1);
        assert_eq!(result.snapshot.data.settings.ball_designs.len(), 1);
        assert_eq!(result.snapshot.workspace.settings_drafts[&DraftSlot::Ball].as_ref(), &json!({"composer":{"description":"玉石"}}));
        let active = result.snapshot.data.settings.active_ball_design.as_ref().unwrap();
        assert_eq!(active.id.as_deref(), Some("new"));
        assert_eq!(active.design, renamed);
        let stored = decode(&fs::read(store.file()).unwrap(), false).unwrap().0;
        assert_eq!(stored.data.settings.ball_designs, result.snapshot.data.settings.ball_designs);
        assert_eq!(stored.data.settings.active_ball_design, result.snapshot.data.settings.active_ball_design);
        assert_eq!(stored.workspace.settings_drafts, result.snapshot.workspace.settings_drafts);
        let retry = apply(save());
        assert!(retry.applied && retry.error.is_none());
        assert_eq!(retry.snapshot.revision, result.snapshot.revision);
    }

    #[test]
    fn motion_only_keeps_library_and_overrides_and_rejects_stale_or_failed_changes() {
        use std::os::windows::fs::OpenOptionsExt;
        let directory = c2_test_directory("ball-motion-only");
        let store = Repository::new(directory.clone());
        let generation = store.load_snapshot().unwrap().generation;
        let original = ball_design::parse(include_bytes!("../../docs/ball-design/examples/dusk-orbit.json")).unwrap();
        let apply = |op| store.apply(generation, op).unwrap();
        let mix = |design| Operation::ApplyBallDesign { id: None, design: Some(design), motion_only: true };
        let linked = apply(Operation::SaveBallDesign {
            id: "old".into(), design: original.clone(), activate: true, finish_draft: false, create_only: false,
        });
        let mut settings = linked.snapshot.data.settings;
        settings.floating_island_size = 96;
        let before = apply(Operation::SetSettings { settings }).snapshot;
        let enhanced = original.clone().with_install_orbit().unwrap();
        let lock = OpenOptions::new().read(true).share_mode(0).open(store.file()).unwrap();
        let rejected = apply(mix(enhanced.clone()));
        assert!(!rejected.applied && rejected.error.is_some());
        assert_eq!(rejected.snapshot.revision, before.revision);
        drop(lock);
        let changed = apply(mix(enhanced.clone())).snapshot;
        let active = changed.data.settings.active_ball_design.as_ref().unwrap();
        assert_eq!(active.design, enhanced);
        assert!(active.id.is_none());
        assert_eq!(changed.data.settings.ball_designs, before.data.settings.ball_designs);
        assert_eq!(changed.data.settings.floating_island_size, 96);
        assert_eq!(changed.saved_revision, before.revision + 1);
        assert_eq!(apply(mix(enhanced)).snapshot.revision, changed.revision);
        let other = ball_design::parse(include_bytes!("../../docs/ball-design/examples/quiet-jade.json")).unwrap();
        assert!(!apply(mix(other)).applied);
        drop(store);
        let reopened = Repository::new(directory);
        assert_eq!(reopened.load_snapshot().unwrap().data.settings.active_ball_design.as_ref(), Some(active));
        let restored = reopened.apply(generation, mix(original)).unwrap().snapshot.data.settings;
        assert_eq!(restored.active_ball_design, before.data.settings.active_ball_design);
        assert_eq!(restored.ball_designs, before.data.settings.ball_designs);
        assert_eq!(restored.floating_island_size, 96);
    }

    #[test]
    fn install_refresh_updates_only_matching_0422_effects_and_keeps_personal_library() {
        use serde_json::{json, Value};
        let directory = c2_test_directory("ball-install-refresh");
        let store = Repository::new(directory.clone());
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |operation| store.apply(generation, operation).unwrap();
        let old_petals: Value = serde_json::from_slice(include_bytes!("ball_effects_0_4_22/falling-petals.json")).unwrap();
        let old_orbit: Value = serde_json::from_slice(include_bytes!("ball_effects_0_4_22/cinnabar-orbit.json")).unwrap();
        let mut source: Value = serde_json::from_slice(include_bytes!("../../docs/ball-design/examples/quiet-jade.json")).unwrap();
        let design = |document: &Value| ball_design::parse(&serde_json::to_vec(document).unwrap()).unwrap();
        assert!(design(&source).refresh_install_effects().unwrap().is_none());
        source["motionMix"] = json!({
            "defaultEffect": "falling-petals", "states": {"deadline": "cinnabar-orbit", "focus": "private-copy"},
            "effects": [
                {"id": "falling-petals", "design": old_petals},
                {"id": "cinnabar-orbit", "design": old_orbit},
                {"id": "private-copy", "design": old_petals},
            ]
        });
        let old = design(&source);
        let mut expected = source.clone();
        expected["motionMix"]["effects"][0]["design"] = serde_json::from_slice(include_bytes!("../../src/ball-effects/falling-petals.json")).unwrap();
        expected["version"] = expected["motionMix"]["effects"][0]["design"]["version"].clone();
        expected["motionMix"]["effects"][1]["design"] = serde_json::from_slice(include_bytes!("../../src/ball-effects/cinnabar-orbit.json")).unwrap();
        let updated = old.clone().refresh_install_effects().unwrap().unwrap();
        assert_eq!(updated, design(&expected));
        assert!(updated.clone().refresh_install_effects().unwrap().is_none());

        let saved = apply(Operation::SaveBallDesign {
            id: "my-mix".into(), design: old, activate: true, finish_draft: false, create_only: false,
        });
        let mut settings = saved.snapshot.data.settings;
        settings.floating_island_size = 96;
        let before = apply(Operation::SetSettings { settings }).snapshot;
        let changed = apply(Operation::ApplyBallDesign { id: None, design: Some(updated.clone()), motion_only: true });
        assert!(changed.applied && changed.error.is_none());
        assert_eq!(changed.snapshot.saved_revision, before.revision + 1);
        let mut expected_settings = before.data.settings;
        let active = expected_settings.active_ball_design.as_mut().unwrap();
        active.id = None;
        active.design = updated;
        drop(store);
        let reopened = Repository::new(directory).load_snapshot().unwrap();
        assert_eq!(serde_json::to_value(&reopened.data.settings).unwrap(), serde_json::to_value(&expected_settings).unwrap());
        assert_eq!(reopened.saved_revision, changed.snapshot.saved_revision);

        // 相同 id 和名称，但用户只改过图层透明度，也必须保留。
        for index in [0, 1] {
            source["motionMix"]["effects"][index]["design"]["layers"][0]["opacity"] = json!(0.37);
        }
        assert!(design(&source).refresh_install_effects().unwrap().is_none());
    }

    #[test]
    fn catalog_refresh_respects_saved_and_custom_art_and_is_idempotent() {
        use serde_json::{json, Value};
        let directory = c2_test_directory("refresh-builtin-palette");
        let store = Repository::new(directory.clone());
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |op| store.apply(generation, op).unwrap();
        let old: Value = serde_json::from_slice(include_bytes!("../../tests/fixtures/ball-effects-0.4.23/meeting-waves.json")).unwrap();
        let new: Value = serde_json::from_slice(include_bytes!("../../src/ball-effects/meeting-waves.json")).unwrap();
        let design = |value: &Value| ball_design::parse(&serde_json::to_vec(value).unwrap()).unwrap();
        let saved = apply(Operation::SaveBallDesign { id: "my-waves".into(), design: design(&old), activate: true, finish_draft: false, create_only: false });
        assert!(saved.applied);
        assert_eq!(apply(Operation::RefreshInstalledBallEffects { startup_only: false }).snapshot.revision, saved.snapshot.revision);
        let library = saved.snapshot.data.settings.ball_designs;
        let mut customized = old.clone();
        customized["name"] = json!("我的潮汐");
        let mix = json!({
            "defaultEffect": "meeting-waves", "states": {"focus": "my-copy"},
            "effects": [{"id": "meeting-waves", "design": old}, {"id": "my-copy", "design": old}]
        });
        customized["motionMix"] = mix;
        assert!(apply(Operation::ApplyBallDesign { id: None, design: Some(design(&customized)), motion_only: false }).applied);
        customized["motionMix"]["effects"][0]["design"] = new;
        let refreshed = apply(Operation::RefreshInstalledBallEffects { startup_only: false });
        assert!(refreshed.applied);
        assert_eq!(apply(Operation::RefreshInstalledBallEffects { startup_only: false }).snapshot.revision, refreshed.snapshot.revision);
        assert_eq!(refreshed.snapshot.data.settings.active_ball_design.as_ref().unwrap().design, design(&customized));
        assert_eq!(refreshed.snapshot.data.settings.ball_designs, library);
        drop(store);
        let reopened = Repository::new(directory).load_snapshot().unwrap();
        assert_eq!(serde_json::to_value(reopened.data.settings).unwrap(), serde_json::to_value(refreshed.snapshot.data.settings).unwrap());
    }

    #[test]
    fn current_petals_upgrade_keeps_v1_library_copies_and_custom_layers_on_reopen() {
        check_builtin_upgrade("falling-petals", "0426", include_bytes!("../../tests/fixtures/ball-effects-0.4.26/falling-petals.json"),
            include_bytes!("../../src/ball-effects/falling-petals.json"));
    }

    #[test]
    fn fine_petals_upgrade_keeps_v2_library_copies_and_custom_layers_on_reopen() {
        check_builtin_upgrade("falling-petals", "0427", include_bytes!("../../tests/fixtures/ball-effects-0.4.27/falling-petals.json"),
            include_bytes!("../../src/ball-effects/falling-petals.json"));
    }

    #[test]
    fn tech_effects_upgrade_only_shipped_0430_designs_on_reopen() {
        check_builtin_upgrade("phosphor-scope", "0430", include_bytes!("../../tests/fixtures/ball-effects-0.4.30/phosphor-scope.json"),
            include_bytes!("../../src/ball-effects/phosphor-scope.json"));
        check_builtin_upgrade("eink-matrix", "0430", include_bytes!("../../tests/fixtures/ball-effects-0.4.30/eink-matrix.json"),
            include_bytes!("../../src/ball-effects/eink-matrix.json"));
    }

    #[test]
    fn micro_effects_upgrade_only_shipped_0428_designs_on_reopen() {
        macro_rules! check {
            ($id:literal) => { check_builtin_upgrade($id, "0428",
                include_bytes!(concat!("../../tests/fixtures/ball-effects-0.4.28/", $id, ".json")),
                include_bytes!(concat!("../../src/ball-effects/", $id, ".json"))) };
        }
        check!("optical-prism");
        check!("paper-crane");
        check!("lantern-firefly");
        check!("celadon-koi");
        check!("ginkgo-breeze");
    }

    #[test]
    fn oversized_micro_effects_upgrade_reopens_the_original_mix() {
        use serde_json::{json, Value};
        let directory = c2_test_directory("upgrade-near-limit");
        let store = Repository::new(directory.clone());
        let generation = store.load_snapshot().unwrap().generation;
        let old: Value = serde_json::from_slice(include_bytes!("../../tests/fixtures/ball-effects-0.4.28/optical-prism.json")).unwrap();
        let mut effects = vec![json!({"id":"optical-prism", "design":old})];
        let mut states = serde_json::Map::new();
        // 五套各自合规的第三方贴图，占用接近 1 MiB 的混搭空间。
        for (index, scene) in ["empty", "upcoming", "focus", "due", "overdue"].iter().enumerate() {
            let id = format!("custom-{index}");
            let layers: Vec<_> = (0..if index < 2 { 12 } else { 11 }).map(|layer| {
                json!({"id":format!("texture-{layer}"), "geometry":old["layers"][1]["geometry"]})
            }).collect();
            effects.push(json!({"id":id, "design":{"format":ball_design::FORMAT, "version":2, "name":id, "layers":layers}}));
            states.insert((*scene).into(), json!(id));
        }
        let source = json!({"format":ball_design::FORMAT, "version":2, "name":"大贴图混搭", "layers":[],
            "motionMix":{"effects":effects, "states":states, "defaultEffect":"optical-prism"}});
        let design = ball_design::parse(&serde_json::to_vec(&source).unwrap()).unwrap();
        let old = store.apply(generation, Operation::ApplyBallDesign { id: None, design: Some(design), motion_only: false }).unwrap().snapshot;
        assert!(ball_design::has_startup_effect_candidate(&old.data.settings));
        let modified_at = fs::metadata(store.file()).unwrap().modified().unwrap();
        let result = store.apply(generation, Operation::RefreshInstalledBallEffects { startup_only: true }).unwrap();
        assert!(!result.applied);
        assert!(result.error.as_deref().is_some_and(|error| error.contains("1 MiB")));
        assert_eq!(result.snapshot.data.settings.active_ball_design, old.data.settings.active_ball_design);
        assert_eq!(fs::metadata(store.file()).unwrap().modified().unwrap(), modified_at);
        drop(store);
        let reopened = Repository::new(directory).load_snapshot().unwrap();
        assert_eq!(reopened.revision, old.revision);
        assert_eq!(reopened.data.settings.active_ball_design, old.data.settings.active_ball_design);
    }

    fn check_builtin_upgrade(id: &str, version: &str, old_bytes: &[u8], current_bytes: &[u8]) {
        use serde_json::{json, Value};
        let directory = c2_test_directory(&format!("upgrade-{version}-{id}"));
        let store = Repository::new(directory.clone());
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |op| {
            let result = store.apply(generation, op).unwrap();
            assert!(result.error.is_none(), "{:?}", result.error);
            result.snapshot
        };
        let old: Value = serde_json::from_slice(old_bytes).unwrap();
        let current: Value = serde_json::from_slice(current_bytes).unwrap();
        let design = |value: &Value| ball_design::parse(&serde_json::to_vec(value).unwrap()).unwrap();
        let refresh = || apply(Operation::RefreshInstalledBallEffects { startup_only: true });
        let activate = |value: &Value| apply(Operation::ApplyBallDesign { id: None, design: Some(design(value)), motion_only: false });
        let original = design(&old);
        let saved = apply(Operation::SaveBallDesign {
            id: "my-copy".into(), design: original.clone(), activate: true, finish_draft: false, create_only: true,
        });
        assert!(!ball_design::has_startup_effect_candidate(&saved.data.settings));
        assert_eq!(refresh().revision, saved.revision);
        assert!(ball_design::has_startup_effect_candidate(&activate(&old).data.settings));
        let standalone = refresh();
        assert!(!ball_design::has_startup_effect_candidate(&standalone.data.settings), "{id}");
        assert_eq!(standalone.data.settings.active_ball_design.unwrap().design, design(&current));

        let mut tweaked = old.clone();
        tweaked["layers"][0]["opacity"] = json!(0.79);
        let custom = activate(&tweaked);
        assert_eq!(refresh().revision, custom.revision);
        assert_eq!(custom.data.settings.active_ball_design.unwrap().design, design(&tweaked));

        let mut base: Value = serde_json::from_slice(include_bytes!("../../docs/ball-design/examples/quiet-jade.json")).unwrap();
        base["version"] = old["version"].clone();
        base["motionMix"] = json!({"effects":[{"id":id,"design":old},{"id":"personal","design":old}],
            "defaultEffect":id,"states":{"deadline":id,"focus":"personal"}});
        let before = activate(&base);
        let after = refresh();
        assert_eq!(before.saved_revision + 1, after.saved_revision);
        base["version"] = json!(2);
        base["motionMix"]["effects"][0]["design"] = current;
        assert_eq!(after.data.settings.active_ball_design.as_ref().unwrap().design, design(&base));
        assert_eq!(after.data.settings.ball_designs, saved.data.settings.ball_designs);
        assert_eq!(refresh().revision, after.revision);
        let backup = directory.join("v2-effect-backup.json");
        store.export_snapshot(&backup, false).unwrap();
        activate(&tweaked);
        let preview = store.preview_backup(&backup).unwrap();
        let restored = store.restore_backup(&backup, preview.generation, preview.revision).unwrap();
        assert_eq!(restored.data.settings.ball_designs, saved.data.settings.ball_designs);
        assert_eq!(restored.data.settings.active_ball_design, after.data.settings.active_ball_design);
        drop(store);
        let reopened = Repository::new(directory).load_snapshot().unwrap();
        assert_eq!(reopened.data.settings.active_ball_design, after.data.settings.active_ball_design);
        assert!(!ball_design::has_startup_effect_candidate(&reopened.data.settings), "{id}");
    }

    #[test]
    fn paper_panel_resize_preserves_legacy_defaults_and_commits_dimensions_together() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = c2_test_directory("panel-size");
        let store = Repository::new(dir.clone());
        let initial = store.load_snapshot().unwrap();
        let mut legacy = serde_json::to_value(&initial.data.settings).unwrap();
        assert!(legacy.get("islandPanelWidth").is_none());
        legacy["islandPanelHeight"] = serde_json::json!(620);
        let old: Settings = serde_json::from_value(legacy).unwrap();
        assert_eq!((old.island_panel_width, old.island_panel_height), (None, 620));
        let apply = |width, height| store.apply(initial.generation, Operation::ResizePaperPanel { width, height }).unwrap();
        let height_only = apply(crate::storage::default_panel_width(&old.dock), 620);
        assert!(height_only.applied && height_only.snapshot.data.settings.island_panel_width.is_none());
        let smallest = apply(360, 320);
        assert!(smallest.applied);
        let largest = apply(960, 900);
        assert!(largest.applied);
        for (w, h) in [(359, 320), (961, 900), (360, 319), (960, 901)] {
            let rejected = apply(w, h);
            assert!(!rejected.applied && rejected.error.is_some());
            assert_eq!(rejected.snapshot.revision, largest.snapshot.revision);
        }
        let lock = OpenOptions::new().read(true).share_mode(0).open(store.file()).unwrap();
        let failed = apply(640, 540);
        assert!(!failed.applied && failed.error.is_some());
        assert_eq!(failed.snapshot.revision, largest.snapshot.revision);
        drop(lock);
        drop(store);
        let reopened = Repository::new(dir).load_snapshot().unwrap();
        assert_eq!((reopened.data.settings.island_panel_width, reopened.data.settings.island_panel_height), (Some(960), 900));
    }

    #[test]
    fn templates_save_structure_and_reject_stale_changes_across_windows() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("templates-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
        let store = Repository::new(directory.clone());
        let generation = store.load_snapshot().unwrap().generation;
        let apply = |operation| store.apply(generation, operation).unwrap();
        let category = apply(Operation::SaveCategory { id: "review".into(), name: "评审".into() });
        assert!(category.applied);
        let save = |id: &str, name: &str, expected_revision| serde_json::from_value(serde_json::json!({
            "type": "saveTemplate", "expectedRevision": expected_revision,
            "template": {
                "id": id, "name": name, "favorite": false, "kind": "task", "categoryId": "review",
                "text": "模板😀\n复核细节", "textStyles": [{ "start": 0, "end": 4, "bold": true }],
                "tags": [" 评审 ", "评审", "工作"], "priorityLevel": "important",
                "checklist": [{ "id": "step", "text": "逐项校对", "done": true }]
            }
        })).unwrap();
        let created = apply(save("custom", "  评审任务 Équipe  ", None));
        assert!(created.applied && created.snapshot.save_error.is_none());
        let template = created.snapshot.data.templates.last().unwrap();
        assert_eq!(template.fields.name, "评审任务 Équipe");
        assert_eq!(template.fields.text, "模板😀\n复核细节");
        assert_eq!(template.fields.tags, ["评审", "工作"]);
        assert!(!template.fields.checklist[0].done);
        let duplicate = apply(save("another", "  评审任务 équipe", None));
        assert!(!duplicate.applied);
        assert_eq!(duplicate.error.as_deref(), Some("已有同名模板。"));
        let renamed = apply(save("custom", "评审任务 équipe", Some(template.revision)));
        assert!(renamed.applied && renamed.snapshot.save_error.is_none());
        let renamed_template = renamed.snapshot.data.templates.last().unwrap();
        assert_eq!(renamed_template.fields.name, "评审任务 équipe");
        let initial_revision = renamed_template.revision;
        let favorited = apply(Operation::SetTemplateFavorite { id: "custom".into(), favorite: true, expected_revision: initial_revision });
        assert!(favorited.applied && favorited.snapshot.save_error.is_none());
        let template = favorited.snapshot.data.templates.last().unwrap();
        assert!(template.fields.favorite);
        assert!(!apply(save("custom", "过时的编辑", Some(initial_revision))).applied);
        assert!(!apply(Operation::DeleteTemplate { id: "custom".into(), expected_revision: initial_revision, finish_draft: false }).applied);

        let backup = directory.join("templates-backup.json");
        store.export_snapshot(&backup, false).unwrap();
        let detached = apply(Operation::DeleteCategory { id: "review".into() });
        assert!(detached.applied);
        let updated = detached.snapshot.data.templates.last().unwrap();
        assert_eq!(updated.fields.category_id, None);
        assert!(updated.revision > template.revision);
        assert!(!apply(Operation::DeleteTemplate { id: "custom".into(), expected_revision: template.revision, finish_draft: false }).applied);

        let preview = store.preview_backup(&backup).unwrap();
        let restored = store.restore_backup(&backup, preview.generation, preview.revision).unwrap();
        let restored_template = restored.data.templates.last().unwrap();
        assert_eq!(restored_template.fields, template.fields);
        assert_eq!(restored_template.revision, template.revision);
        let serialized = serde_json::to_value(restored_template).unwrap();
        assert_eq!(serialized["categoryId"], "review");
        assert_eq!(serialized["priorityLevel"], "important");
        assert_eq!(serialized["textStyles"][0]["end"], 4);
        assert!(serialized.get("references").is_none() && serialized.get("schedule").is_none());
    }

    #[test]
    fn templates_seed_only_missing_fields_and_keep_an_explicit_empty_library() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("templates-empty-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
        let store = Repository::new(directory.clone());
        let initial = store.load_snapshot().unwrap();
        assert_eq!(initial.data.templates.iter().map(|template| template.fields.name.as_str()).collect::<Vec<_>>(),
            ["会议纪要", "工作复盘", "灵感随记", "工作周报", "项目启动", "任务交接", "学习笔记", "问题排查", "决策记录"]);
        for version in [1, 2, 3] {
            let mut old = serde_json::to_value(&initial).unwrap();
            if version == 1 {
                old = old["data"].take();
                old.as_object_mut().unwrap().remove("templates");
            } else {
                old["data"].as_object_mut().unwrap().remove("templates");
            }
            old["version"] = serde_json::Value::from(version);
            let (decoded, source_version) = decode(&serde_json::to_vec(&old).unwrap(), true).unwrap();
            assert_eq!(source_version, version);
            assert_eq!(decoded.data.templates.len(), 9);
        }
        for template in initial.data.templates {
            let result = store.apply(initial.generation, Operation::DeleteTemplate {
                finish_draft: false,
                id: template.fields.id, expected_revision: template.revision,
            }).unwrap();
            assert!(result.applied && result.snapshot.save_error.is_none());
        }
        let backup = directory.join("templates-empty-backup.json");
        store.export_snapshot(&backup, false).unwrap();
        let (decoded, _) = decode(&fs::read(&backup).unwrap(), true).unwrap();
        assert!(decoded.data.templates.is_empty());
        drop(store);
        assert!(Repository::new(directory).load_snapshot().unwrap().data.templates.is_empty());
    }

    #[test]
    fn category_names_reject_duplicates_on_create_and_rename() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("category-name-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
        let store = Repository::new(directory);
        let generation = store.load_snapshot().unwrap().generation;
        let save = |id: &str, name: &str| store.apply(generation, Operation::SaveCategory {
            id: id.into(), name: name.into(),
        }).unwrap();

        assert!(save("first", "  复盘 Équipe  ").applied);
        assert!(save("other", "工作记录").applied);
        for id in ["duplicate", "other"] {
            let duplicate = save(id, "复盘 équipe");
            assert!(!duplicate.applied);
            assert_eq!(duplicate.error.as_deref(), Some("已有同名分类。"));
        }
        assert!(save("first", "复盘 équipe").applied);
        let saved = store.load_snapshot().unwrap();
        assert!(saved.data.categories.iter().any(|category| category.id == "first" && category.name == "复盘 équipe"));
        assert!(saved.data.categories.iter().any(|category| category.id == "other" && category.name == "工作记录"));
    }

    #[test]
    fn category_delete_preserves_archives_and_protects_active_records_and_drafts() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("category-delete-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
        let store = Repository::new(directory);
        let initial = store.load_snapshot().unwrap();
        let defaults = initial.data.default_categories.unwrap();
        let generation = initial.generation;
        let apply = |operation| store.apply(generation, operation).unwrap();
        let save_category = |id: &str, name: &str| Operation::SaveCategory { id: id.into(), name: name.into() };
        let delete = |id: &str| Operation::DeleteCategory { id: id.into() };
        let category_id = "project";
        assert!(!apply(delete(&defaults.note)).applied);
        assert!(apply(save_category(category_id, "每周项目记录")).applied);
        assert!(!apply(save_category("reserved", "归档")).applied);
        let mut settings = initial.data.settings;
        settings.category_name_limit = 3;
        settings.island_category_id = Some(category_id.into());
        settings.island_panel_category_ids = vec![category_id.into(), defaults.note.clone()];
        settings.island_content = IslandContent::Category;
        let updated = apply(Operation::SetSettings { settings });
        assert!(updated.applied);
        assert_eq!(updated.snapshot.data.categories.iter().find(|category| category.id == category_id).unwrap().name, "每周项目记录");
        assert!(!apply(save_category("too-long", "长度溢出")).applied);
        assert!(apply(save_category("unicode", "计划😀")).applied);

        let entry_id = "project-note".to_owned();
        let mut entry = create_entry(&entry_id, "归档后保留内容", None);
        if let Operation::SaveEntry { category_id: category, .. } = &mut entry {
            *category = Some(category_id.into());
        }
        assert!(apply(entry).applied);
        assert!(!apply(delete(category_id)).applied);
        assert!(apply(Operation::SetTrashed { id: entry_id.clone(), trashed: true }).applied);
        assert!(!apply(delete(category_id)).applied);
        assert!(apply(Operation::SetTrashed { id: entry_id.clone(), trashed: false }).applied);
        assert!(apply(Operation::SetArchived { id: entry_id.clone(), archived: true }).applied);

        let mut draft = AppData::default().draft;
        draft.category_id = Some(category_id.into());
        draft.text = "尚未保存".into();
        assert!(apply(Operation::SaveDraft { id: "main".into(), draft: Some(draft.clone()) }).applied);
        assert!(!apply(delete(category_id)).applied);
        draft.text.clear();
        assert!(apply(Operation::SaveDraft { id: "main".into(), draft: Some(draft) }).applied);
        let deleted = apply(delete(category_id));
        assert!(deleted.applied, "{:?}", deleted.error);
        assert!(!deleted.snapshot.data.categories.iter().any(|category| category.id == category_id));
        assert_eq!(deleted.snapshot.data.drafts["main"].category_id, None);
        assert!(matches!(deleted.snapshot.data.settings.island_content, IslandContent::Auto));
        assert_eq!(deleted.snapshot.data.settings.island_category_id, None);
        assert_eq!(deleted.snapshot.data.settings.island_panel_category_ids, vec![defaults.note.clone()]);
        let archived = &deleted.snapshot.data.items[0];
        assert!(archived.archived);
        assert_eq!(archived.text, "归档后保留内容");
        assert_eq!(archived.category_id.as_deref(), Some(defaults.note.as_str()));
        let restored = apply(Operation::SetArchived { id: entry_id, archived: false });
        assert!(restored.applied);
        assert!(!restored.snapshot.data.items[0].archived);
        assert_eq!(restored.snapshot.data.items[0].category_id.as_deref(), Some(defaults.note.as_str()));
        assert!(apply(delete("unicode")).applied);
    }

    #[test]
    fn floating_island_position_survives_reopen_and_rejects_invalid_coordinates() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("floating-island-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
        let store = Repository::new(directory.clone());
        let initial = store.load_snapshot().unwrap();
        assert_eq!(initial.workspace.floating_island_position, None);
        let generation = initial.generation;
        let mut settings = initial.data.settings;
        settings.dock = "float".into();
        assert!(store.apply(generation, Operation::SetSettings { settings }).unwrap().applied);
        let position = FloatingIslandPosition { x: 3000, y: 7200 };
        assert!(store.apply(generation, Operation::SetFloatingIslandPosition { position, monitor: None }).unwrap().applied);
        let invalid = FloatingIslandPosition { x: 10_001, y: 0 };
        assert!(!store.apply(generation, Operation::SetFloatingIslandPosition { position: invalid, monitor: None }).unwrap().applied);
        drop(store);

        let reopened = Repository::new(directory).load_snapshot().unwrap();
        assert_eq!(reopened.data.settings.dock, "float");
        assert_eq!(reopened.workspace.floating_island_position, Some(position));
    }

    #[test]
    fn manual_orders_survive_reopen_and_backup_without_stale_overwrites() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!(
                "order-{}-{}",
                std::process::id(),
                Local::now().timestamp_nanos_opt().unwrap()
            ));
        let store = Repository::new(directory.clone());
        let initial = store.load_snapshot().unwrap();
        assert!(initial.workspace.island_order.is_empty());
        let generation = initial.generation;
        let defaults = initial.data.default_categories.unwrap();
        let moved = store.apply(generation, Operation::MoveCategory {
            id: defaults.task.clone(),
            target_id: defaults.note.clone(),
            after: false,
        }).unwrap();
        assert!(moved.applied);
        assert_eq!(moved.snapshot.data.categories[0].id, defaults.task);
        for id in ["a", "b"] {
            assert!(store.apply(generation, create_entry(id, id, None)).unwrap().applied);
        }
        let expected_ids = vec!["b".to_owned(), "a".to_owned()];
        let sorted = store.apply(generation, Operation::SetIslandOrder {
            ids: expected_ids.clone(),
            expected_ids: Vec::new(),
        }).unwrap();
        assert!(sorted.applied);
        let stale = store.apply(generation, Operation::SetIslandOrder {
            ids: Vec::new(),
            expected_ids: Vec::new(),
        }).unwrap();
        assert!(!stale.applied);
        let invalid = store.apply(generation, Operation::SetIslandOrder {
            ids: vec!["missing".into()],
            expected_ids: expected_ids.clone(),
        }).unwrap();
        assert!(!invalid.applied);
        let duplicate = store.apply(generation, Operation::SetIslandOrder {
            ids: vec!["a".into(), "a".into()],
            expected_ids: expected_ids.clone(),
        }).unwrap();
        assert!(!duplicate.applied);
        for trashed in [true, false] {
            let result = store.apply(generation, Operation::SetTrashed { id: "b".into(), trashed }).unwrap();
            assert!(result.applied);
            assert_eq!(result.snapshot.workspace.island_order, expected_ids);
        }
        let backup = directory.join("order-backup.json");
        store.export_snapshot(&backup, false).unwrap();
        drop(store);
        let reopened = Repository::new(directory);
        let saved = reopened.load_snapshot().unwrap();
        assert_eq!(saved.data.categories[0].id, defaults.task);
        assert_eq!(saved.workspace.island_order, expected_ids);
        let cleared = reopened.apply(saved.generation, Operation::SetIslandOrder {
            ids: Vec::new(), expected_ids: expected_ids.clone(),
        }).unwrap();
        assert!(cleared.applied && cleared.snapshot.workspace.island_order.is_empty());
        let preview = reopened.preview_backup(&backup).unwrap();
        let restored = reopened.restore_backup(&backup, preview.generation, preview.revision).unwrap();
        assert_eq!(restored.data.categories[0].id, defaults.task);
        assert_eq!(restored.workspace.island_order, expected_ids);
    }

    #[test]
    fn legacy_uncategorized_records_and_drafts_keep_stable_defaults_across_restore() {
        use serde_json::json;
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("categories-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
        fs::create_dir_all(&directory).unwrap();
        let initial = from_legacy(AppData::default(), CalendarPreferences::default(), ReminderLedger::default()).unwrap();
        let mut legacy = serde_json::to_value(initial).unwrap();
        legacy["data"].as_object_mut().unwrap().remove("defaultCategories");
        legacy["data"]["categories"] = json!([
            {"id":"default-task", "name":"项目分类"},
            {"id":"existing-note", "name":"便签"}
        ]);
        let item = |id: &str, kind: &str, category_id: Option<&str>| json!({
            "id":id, "kind":kind, "text":id, "categoryId":category_id, "done":false, "archived":false,
            "createdAt":"2026-11-18T08:00:00+08:00", "updatedAt":"2026-11-18T08:00:00+08:00"
        });
        legacy["data"]["items"] = json!([
            item("plain", "note", None),
            item("todo", "task", None),
            item("assigned", "note", Some("default-task"))
        ]);
        legacy["data"]["drafts"] = json!({
            "main":{"text":"修改已分类","kind":"note","editingId":"assigned"},
            "island-capture":{"text":"旧快记","kind":"task"},
            "copy":{"text":"其他分类","kind":"task","categoryId":"default-task"}
        });
        let original = serde_json::to_vec(&legacy).unwrap();
        let store = Repository::new(directory.clone());
        fs::write(store.file(), &original).unwrap();
        let restored_backup = directory.join("legacy-backup.json");
        fs::write(&restored_backup, &original).unwrap();
        let loaded = store.load_snapshot().unwrap();
        let defaults = loaded.data.default_categories.as_ref().unwrap();
        assert_eq!(defaults.note, "existing-note");
        assert_eq!(defaults.task, "default-task-2");
        assert_eq!(loaded.data.categories.iter().map(|category| category.name.as_str()).collect::<Vec<_>>(),
            ["便签", "待办", "项目分类"]);
        let categories = |data: &AppData| data.items.iter().map(|item| item.category_id.clone().unwrap()).collect::<Vec<_>>();
        assert_eq!(categories(&loaded.data), ["existing-note", "default-task-2", "default-task"]);
        assert_eq!(loaded.data.drafts["main"].category_id.as_deref(), Some("default-task"));
        assert_eq!(loaded.data.drafts["island-capture"].category_id.as_deref(), Some("default-task-2"));
        assert_eq!(loaded.data.drafts["copy"].category_id.as_deref(), Some("default-task"));
        assert_eq!(fs::read(store.file()).unwrap(), original, "读取旧 v3 库不覆盖原文件");
        let saved = store.apply(loaded.generation, create_entry("new", "默认便签", None)).unwrap();
        assert!(saved.applied && saved.error.is_none());
        assert_eq!(saved.snapshot.data.items[0].category_id.as_deref(), Some("existing-note"));
        assert_eq!(fs::read(store.file().with_extension("json.bak")).unwrap(), original);
        let preview = store.preview_backup(&restored_backup).unwrap();
        assert_eq!(preview.category_count, 3);
        assert_eq!(fs::read(&restored_backup).unwrap(), original);
        let restored = store.restore_backup(&restored_backup, preview.generation, preview.revision).unwrap();
        assert_eq!(categories(&restored.data), categories(&loaded.data));
        assert_eq!(restored.data.categories.len(), 3);
        drop(store);
        let reopened = Repository::new(directory).load_snapshot().unwrap();
        assert_eq!(categories(&reopened.data), categories(&restored.data));
        assert_eq!(reopened.data.categories.len(), 3);
    }

    #[test]
    fn legacy_note_can_complete_and_move_its_own_reminder_occurrences() {
        use chrono::{Duration, TimeZone};
        let first = Local::now().date_naive() - Duration::days(3);
        let second = first + Duration::days(1);
        let first_date = first.format("%Y-%m-%d").to_string();
        let second_date = second.format("%Y-%m-%d").to_string();
        let at = |day: chrono::NaiveDate, hour| {
            Local.from_local_datetime(&day.and_hms_opt(hour, 0, 0).unwrap()).earliest().unwrap()
        };
        let now = at(first, 9);
        let mut snapshot = from_legacy(AppData::default(), CalendarPreferences::default(), ReminderLedger::default()).unwrap();
        let mut operation = create_entry("repeat", "按期处理纸笺", None);
        if let Operation::SaveEntry { schedule, .. } = &mut operation {
            *schedule = Some(Schedule {
                date: first_date.clone(), time: Some("09:00".into()), repeat: "daily".into(),
                remind: true, interval: 1, weekdays: vec![], shift_holidays: false,
            });
        }
        assert!(change(&mut snapshot, operation, now).unwrap());
        assert!(snapshot.reminders.tick(&snapshot.data, now).1);
        let due = snapshot.reminders.due(&snapshot.data);
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].item.kind, "note");
        assert!(change(&mut snapshot, Operation::ReminderAction {
            key: due[0].key.clone(), action: "complete".into(), minutes: None,
        }, now).unwrap());
        assert_eq!(snapshot.data.items[0].completed_dates, [first_date]);
        assert!(!snapshot.data.items[0].done);
        assert!(snapshot.reminders.due(&snapshot.data).is_empty());
        let shifted = OccurrenceOverride {
            date: second_date.clone(), time: Some("11:00".into()), skipped: false,
            remind: None, original_remind: None,
        };
        assert!(change(&mut snapshot, Operation::SetOccurrence {
            id: "repeat".into(), date: second_date.clone(), override_value: Some(shifted),
            expected_occurrence_revision: Some(0),
        }, now).unwrap());
        assert!(snapshot.reminders.tick(&snapshot.data, at(second, 11)).1);
        assert_eq!(snapshot.reminders.due(&snapshot.data)[0].occurrence_date, second_date);
        assert!(change(&mut snapshot, create_entry("plain", "无排期纸笺", None), now).unwrap());
        assert!(change(&mut snapshot, Operation::SetDone {id:"plain".into(), date:None, done:true}, now).unwrap());
        assert!(snapshot.data.items[0].done);
    }

    #[test]
    fn entry_history_restores_only_one_entries_content_and_survives_backup() {
        use serde_json::json;
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("entry-history-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
        let repository = Repository::new(directory.clone());
        let generation = repository.load_snapshot().unwrap().generation;
        let apply = |operation| repository.apply(generation, serde_json::from_value(operation).unwrap()).unwrap();
        let schedule = json!({"date":"2026-11-18", "time":"14:30", "repeat":"daily", "remind":true});
        let checklist = json!([{"id":"a", "text":"确认议程", "done":false}]);
        let old_style = json!([{"start":0, "end":2, "bold":true, "color":"blue"}]);
        let new_style = json!([{"start":2, "end":4, "italic":true}]);
        let created = apply(json!({
            "type":"saveEntry", "id":"review", "kind":"task", "text":"  评审旧稿  ",
            "textStyles":[{"start":2, "end":4, "bold":true, "color":"blue"}],
            "schedule":schedule, "tags":["工作"], "checklist":checklist
        }));
        assert!(created.applied && created.error.is_none());
        assert!(repository.entry_history(generation, "review").unwrap().is_empty());
        assert!(repository.apply(generation, create_entry("other", "另一条纸笺", None)).unwrap().applied);
        let edit = json!({
            "type":"saveEntry", "id":"review", "kind":"task", "text":"评审新稿", "expectedRevision":1,
            "textStyles":new_style,
            "schedule":schedule, "tags":["纪要"], "checklist":checklist
        });
        assert!(apply(edit.clone()).applied);
        assert!(apply(edit).applied); // 重复点击保存，内容相同，不增加历史。
        assert!(apply(json!({"type":"setChecklist", "id":"review", "expectedRevision":2,
            "checklist":[{"id":"a", "text":"确认议程", "done":true}]})).applied);
        assert!(apply(json!({"type":"setDone", "id":"review", "date":"2026-11-19", "done":true})).applied);
        let records = repository.entry_history(generation, "review").unwrap();
        assert_eq!(records.len(), 2);
        assert_eq!(records[0].changed_fields, vec![HistoryField::Checklist]);
        assert!(matches!(records[1].kind, HistoryKind::Created));
        assert_eq!(serde_json::to_value(&records[0]).unwrap()["changedFields"], json!(["checklist"]));
        assert!(repository.entry_history(generation, "other").unwrap().is_empty());

        let stale = apply(json!({"type":"restoreEntryHistory", "id":"review", "revision":1, "expectedRevision":3}));
        assert!(!stale.applied);
        let restore = apply(json!({"type":"restoreEntryHistory", "id":"review", "revision":1, "expectedRevision":4}));
        assert!(restore.applied && restore.error.is_none(), "{:?}", restore.error);
        let reviewed = restore.snapshot.data.items.iter().find(|item| item.id == "review").unwrap();
        assert_eq!(reviewed.text, "评审旧稿");
        assert_eq!(serde_json::to_value(&reviewed.text_styles).unwrap(), old_style);
        assert_eq!(reviewed.tags, vec!["工作"]);
        assert!(!reviewed.checklist[0].done);
        assert_eq!(reviewed.completed_dates, vec!["2026-11-19"]);
        assert_eq!(serde_json::to_value(reviewed.schedule.as_ref().unwrap()).unwrap(), schedule);
        assert_eq!(restore.snapshot.data.items.iter().find(|item| item.id == "other").unwrap().text, "另一条纸笺");

        drop(repository);
        let repository = Repository::new(directory.clone());
        let records = repository.entry_history(generation, "review").unwrap();
        assert_eq!(records.len(), 3);
        assert!(matches!(records[0].kind, HistoryKind::Restored));
        assert_eq!(records[0].text, "评审新稿");
        assert!(records[0].checklist[0].done);
        let backup = directory.join("entry-history-backup.json");
        repository.export_snapshot(&backup, false).unwrap();
        let preview = repository.preview_backup(&backup).unwrap();
        let restored = repository.restore_backup(&backup, preview.generation, preview.revision).unwrap();
        assert!(repository.entry_history(generation, "review").is_err());
        assert_eq!(repository.entry_history(restored.generation, "review").unwrap()[0].revision, 4);
        let prior = repository.apply(restored.generation, Operation::RestoreEntryHistory {
            id: "review".into(), revision: 4, expected_revision: 5,
        }).unwrap();
        assert!(prior.applied && prior.error.is_none());
        let reviewed = prior.snapshot.data.items.iter().find(|item| item.id == "review").unwrap();
        assert_eq!(reviewed.text, "评审新稿");
        assert_eq!(serde_json::to_value(&reviewed.text_styles).unwrap(), new_style);
        assert!(reviewed.checklist[0].done);
    }

    #[test]
    fn markdown_format_survives_metadata_edits_and_history_restores_legacy() {
        use serde_json::json;
        let mut snapshot = from_legacy(AppData::default(), CalendarPreferences::default(), ReminderLedger::default()).unwrap();
        let now = Local::now();
        assert!(change(&mut snapshot, create_entry("legacy", "旧纸笺\n# 原样显示", None), now).unwrap());
        let body = "旧纸笺\n## 新正文\n\n    尾部缩进  ";
        let edit = |request| serde_json::from_value(request).unwrap();
        assert!(change(&mut snapshot, edit(json!({
            "type":"saveEntry", "id":"legacy", "kind":"note", "expectedRevision":1,
            "text":body, "bodyFormat":"markdown"
        })), now).unwrap());
        assert_eq!(snapshot.data.items[0].text, body);
        assert_eq!(snapshot.data.items[0].body_format, Some(BodyFormat::Markdown));
        assert!(change(&mut snapshot, edit(json!({
            "type":"saveEntry", "id":"legacy", "kind":"note", "expectedRevision":2, "text":body, "tags":["新版"]
        })), now).unwrap());
        assert_eq!(snapshot.data.items[0].text, body);
        let bytes = serde_json::to_vec(&snapshot).unwrap();
        let mut decoded: Snapshot = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(decoded.data.items[0].body_format, Some(BodyFormat::Markdown));
        assert!(change(&mut decoded, Operation::RestoreEntryHistory {
            id: "legacy".into(), revision: 1, expected_revision: 3,
        }, now).unwrap());
        assert_eq!(decoded.data.items[0].text, "旧纸笺\n# 原样显示");
        assert_eq!(decoded.data.items[0].body_format, None);
        assert_eq!(decoded.entry_history["legacy"][0].body_format, Some(BodyFormat::Markdown));
    }

    #[test]
    fn entry_references_survive_backup_and_omitted_edits() {
        use serde_json::json;
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!("references-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
        fs::create_dir_all(&directory).unwrap();
        let repository = Repository::new(directory.clone());
        let generation = repository.load_snapshot().unwrap().generation;
        let target = "https://example.com/review#notes";
        let file = r"C:\项目\评审纪要.docx";
        let created = repository.apply(generation, serde_json::from_value(json!({
            "type": "saveEntry", "id": "review", "kind": "task", "text": "看评审纪要",
            "references": [{"kind": "url", "target": target}, {"kind": "file", "target": file}]
        })).unwrap()).unwrap();
        assert!(created.applied, "{:?}", created.error);
        let revision = created.snapshot.data.items[0].revision;
        assert_eq!(repository.entry_reference(generation, "review", 0, target).unwrap().target(), target);
        assert_eq!(repository.entry_reference(generation, "review", 1, file).unwrap().target(), file);
        assert!(repository.entry_reference(generation, "review", 0, file).is_err());
        assert!(repository.entry_reference(generation, "review", 2, file).is_err());

        let edited = repository.apply(generation, serde_json::from_value(json!({
            "type": "saveEntry", "id": "review", "kind": "task", "text": "补充纪要",
            "expectedRevision": revision
        })).unwrap()).unwrap();
        assert!(edited.applied, "{:?}", edited.error);
        assert_eq!(edited.snapshot.data.items[0].references.len(), 2);
        let backup = directory.join("backup.json");
        repository.export_snapshot(&backup, false).unwrap();

        let removed = repository.apply(generation, serde_json::from_value(json!({
            "type": "saveEntry", "id": "review", "kind": "task", "text": "补充纪要",
            "expectedRevision": edited.snapshot.data.items[0].revision,
            "references": []
        })).unwrap()).unwrap();
        assert!(removed.applied, "{:?}", removed.error);
        assert!(removed.snapshot.data.items[0].references.is_empty());
        assert!(repository.entry_reference(generation, "review", 0, target).is_err());
        let preview = repository.preview_backup(&backup).unwrap();
        assert_eq!(preview.file_reference_count, 1);
        let restored = repository.restore_backup(&backup, preview.generation, preview.revision).unwrap();
        assert!(repository.entry_reference(generation, "review", 0, target).is_err());
        assert!(repository.entry_reference(restored.generation, "review", 0, target).is_ok());
    }

    #[test]
    fn migration_conflict_and_restore_keep_authoritative_generation() {
        let directory = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!(
                "v2-{}-{}",
                std::process::id(),
                Local::now().timestamp_nanos_opt().unwrap()
            ));
        fs::create_dir_all(&directory).unwrap();
        let mut legacy = AppData::default();
        legacy.draft.text = "旧版草稿".into();
        let legacy_bytes = serde_json::to_vec(&legacy).unwrap();
        fs::write(directory.join("edgenote.json"), &legacy_bytes).unwrap();
        let repository = Repository::new(directory.clone());
        let initial = repository.load_snapshot().unwrap();
        assert_eq!(initial.data.drafts["main"].text, "旧版草稿");
        assert_eq!(
            fs::read(directory.join("edgenote.json")).unwrap(),
            legacy_bytes
        );

        let created = repository
            .apply(initial.generation, create_entry("one", "原文本", None))
            .unwrap();
        assert!(created.applied && created.error.is_none());
        let old_revision = created.snapshot.data.items[0].revision;
        let exported = directory.join("test-export.json");
        repository.export_snapshot(&exported, false).unwrap();

        let edited = repository
            .apply(
                initial.generation,
                create_entry("one", "另一窗口的内容", Some(old_revision)),
            )
            .unwrap();
        assert!(edited.applied && edited.error.is_none());
        let stale = repository
            .apply(
                initial.generation,
                create_entry("one", "过时内容", Some(old_revision)),
            )
            .unwrap();
        assert!(!stale.applied);
        assert_eq!(stale.snapshot.data.items[0].text, "另一窗口的内容");

        let preview = repository.preview_backup(&exported).unwrap();
        let newer = repository
            .apply(initial.generation, create_entry("two", "预览后新增", None))
            .unwrap();
        assert!(repository
            .restore_backup(&exported, preview.generation, preview.revision)
            .is_err());
        assert!(repository
            .restore_backup(&exported, preview.generation, newer.snapshot.revision)
            .is_err());

        let preview = repository.preview_backup(&exported).unwrap();
        let restored = repository
            .restore_backup(&exported, preview.generation, preview.revision)
            .unwrap();
        assert!(restored.generation > initial.generation);
        assert_eq!(restored.data.items.len(), 1);
        assert_eq!(restored.data.items[0].text, "原文本");
        assert!(
            !repository
                .apply(initial.generation, create_entry("three", "迟到写入", None))
                .unwrap()
                .applied
        );
        drop(repository);
        let restarted = Repository::new(directory);
        assert_eq!(
            restarted.load_snapshot().unwrap().generation,
            restored.generation
        );
    }

    #[test]
    fn v2_migration_and_backup_preserve_occurrences_drafts_and_paper() {
        use serde_json::json;
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!(
                "paid-{}-{}",
                std::process::id(),
                Local::now().timestamp_nanos_opt().unwrap()
            ));
        fs::create_dir_all(&directory).unwrap();
        let item = json!({"id":"review","kind":"task","text":"校稿","schedule":{
            "date":"2026-11-01","time":"09:00","repeat":"daily","remind":true},
            "done":false,"archived":false,"createdAt":"2026-11-01T09:00:00+08:00","updatedAt":"2026-11-01T09:00:00+08:00",
            "completedDates":["2026-11-02"],"overrides":{"2026-11-03":{"date":"2026-11-04","time":"10:00","skipped":false}}});
        let repo = Repository::new(directory.clone());
        let mut legacy = serde_json::to_value(
            from_legacy(
                AppData::default(),
                CalendarPreferences::default(),
                ReminderLedger::default(),
            )
            .unwrap(),
        )
        .unwrap();
        legacy["version"] = json!(2);
        legacy["data"]["items"] = json!([item]);
        let original = serde_json::to_vec(&legacy).unwrap();
        let old_path = directory.join("edgenote-v2.json");
        fs::write(&old_path, &original).unwrap();
        let version = repo.load_snapshot().unwrap();
        let apply = |val| {
            repo.apply(version.generation, serde_json::from_value(val).unwrap())
                .unwrap()
        };
        let occurrence = |date: &str, revision: u64, time: &str| {
            json!({"type":"setOccurrence","id":"review",
            "date":date,"expectedOccurrenceRevision":revision,"override":{"date":"2026-11-04","time":time,"skipped":false}})
        };
        assert!(apply(occurrence("2026-11-03", 0, "12:00")).applied);
        assert!(apply(occurrence("2026-11-04", 0, "13:00")).applied);
        assert!(!apply(occurrence("2026-11-03", 0, "14:00")).applied);
        assert!(apply(json!({"type":"saveDraft","id":"main","draft":{"text":"校稿","kind":"task","editingId":"review",
            "occurrenceDate":"2026-11-03","occurrenceEdit":{"date":"2026-11-05","time":"14:55","scope":"occurrence",
            "baseRevision":0,"effectiveFrom":"2026-11-03"}}})).applied);
        assert!(apply(json!({"type":"saveEntry","id":"paper","kind":"note","text":"评审纪要","tags":["评审","评审"],
            "priority":true,"checklist":[{"id":"proof","text":"核对原稿","done":true}]})).applied);
        assert!(apply(json!({"type":"setTrashed","id":"paper","trashed":true})).applied);
        let backup = directory.join("paid-backup.json");
        repo.export_snapshot(&backup, false).unwrap();
        assert!(apply(json!({"type":"setTrashed","id":"paper","trashed":false})).applied);
        let preview = repo.preview_backup(&backup).unwrap();
        let restored = repo
            .restore_backup(&backup, preview.generation, preview.revision)
            .unwrap();
        let paper = restored
            .data
            .items
            .iter()
            .find(|e| e.id == "paper")
            .unwrap();
        assert!(paper.priority && paper.trashed && paper.checklist[0].done);
        assert_eq!(paper.tags, vec!["评审"]);
        let task = restored
            .data
            .items
            .iter()
            .find(|e| e.id == "review")
            .unwrap();
        assert_eq!(task.completed_dates, vec!["2026-11-02"]);
        assert_eq!(task.overrides["2026-11-03"].time.as_deref(), Some("12:00"));
        assert_eq!(task.occurrence_revisions["2026-11-04"], 1);
        assert_eq!(
            restored.data.drafts["main"]
                .occurrence_edit
                .as_ref()
                .unwrap()
                .time,
            "14:55"
        );
        assert_eq!(fs::read(old_path).unwrap(), original);
    }

    #[test]
    fn series_edit_changes_future_dates_and_keeps_manual_exceptions() {
        let day = parse_date("2026-11-17").unwrap();
        let old = Schedule {
            date: "2026-11-15".into(),
            time: Some("09:00".into()),
            repeat: "daily".into(),
            remind: true,
            interval: 1,
            weekdays: vec![],
            shift_holidays: false,
        };
        let mut item: Item = serde_json::from_value(serde_json::json!({
            "id": "task", "kind": "task", "text": "喝水", "done": false,
            "archived": false, "createdAt": "2026-11-15T00:00:00Z",
            "updatedAt": "2026-11-15T00:00:00Z", "schedule": old,
            "completedDates": ["2026-11-16"],
            "overrides": {"2026-11-19": {"date":"2026-11-23","time":"16:00","skipped":false}}
        }))
        .unwrap();
        let next = Schedule {
            date: "2026-11-17".into(),
            time: Some("10:00".into()),
            repeat: "weekly".into(),
            remind: true,
            interval: 1,
            weekdays: vec![],
            shift_holidays: false,
        };
        change_schedule(&mut item, &mut Vec::new(), Some(next), Some("2026-11-17"), day).unwrap();
        assert_eq!(
            rule_for_date(&item, parse_date("2026-11-16").unwrap())
                .unwrap()
                .repeat,
            "daily"
        );
        assert_eq!(rule_for_date(&item, day).unwrap().repeat, "weekly");
        assert!(rule_for_date(&item, parse_date("2026-11-19").unwrap()).is_none());
        assert_eq!(item.overrides["2026-11-19"].date, "2026-11-23");
        assert_eq!(item.completed_dates, ["2026-11-16"]);
    }

    #[test]
    fn rescue_exports_working_copy_when_atomic_save_is_blocked() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!(
                "rescue-{}-{}",
                std::process::id(),
                Local::now().timestamp_nanos_opt().unwrap()
            ));
        let store = Repository::new(directory.clone());
        let initial = store.load_snapshot().unwrap();
        let original = fs::read(store.file()).unwrap();
        // 在隔离目录中让原子替换的备份路径成为目录，阻断落盘。
        fs::create_dir(directory.join("edgenote-v3.json.bak")).unwrap();
        let result = store
            .apply(
                initial.generation,
                create_entry("rescue", "仅在工作快照", None),
            )
            .unwrap();
        assert!(result.applied);
        assert!(result.snapshot.save_error.is_some());
        assert!(result.snapshot.saved_revision < result.snapshot.revision);
        assert_eq!(fs::read(store.file()).unwrap(), original);
        assert!(store
            .export_snapshot(&directory.join("normal.json"), false)
            .is_err());
        let recovery = directory.join("rescue.json");
        store.export_snapshot(&recovery, true).unwrap();
        let exported = decode(&fs::read(recovery).unwrap(), false).unwrap().0;
        assert_eq!(exported.data.items[0].text, "仅在工作快照");
    }

    #[test]
    fn backup_write_failure_does_not_publish_partial_file_or_replace_existing_file() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!(
                "backup-write-{}-{}",
                std::process::id(),
                Local::now().timestamp_nanos_opt().unwrap()
            ));
        fs::create_dir_all(&directory).unwrap();
        let target = directory.join("backup.json");
        let result = write_new(&target, |output| {
            output.write_all(b"incomplete")?;
            Err(io::Error::other("验收模拟写入中断"))
        });
        assert!(result.is_err());
        assert!(!target.exists());
        fs::write(&target, b"original").unwrap();
        let result = write_new(&target, |output| output.write_all(b"new"));
        assert!(result.is_err());
        assert_eq!(fs::read(&target).unwrap(), b"original");
    }

    #[test]
    #[ignore = "写入三个超过 256 MiB 的完整 JSON 文件，用于发布容量验收"]
    fn library_larger_than_old_byte_limit_roundtrips_without_losing_history() {
        const OLD_LIMIT: u64 = 256 * 1024 * 1024;
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!(
                "large-library-{}-{}",
                std::process::id(),
                Local::now().timestamp_nanos_opt().unwrap()
            ));
        {
            let store = Repository::new(directory.clone());
            let initial = store.load_snapshot().unwrap();
            let mut fixture = store
                .apply(initial.generation, create_entry("large-library", "纸笺", None))
                .unwrap()
                .snapshot;
            let template = fixture.data.items.pop().unwrap();
            let versions: Arc<Vec<HistoryRecord>> = Arc::new(
                (1..=ENTRY_HISTORY_LIMIT as u64)
                    .rev()
                    .map(|revision| HistoryRecord {
                        revision,
                        saved_at: template.updated_at.clone(),
                        kind: HistoryKind::Edited,
                        changed_fields: vec![HistoryField::Text],
                        text: "a".repeat(20_000),
                        text_styles: Vec::new(),
                        body_format: None,
                        tags: Vec::new(),
                        checklist: Vec::new(),
                    })
                    .collect(),
            );
            let history = Arc::make_mut(&mut fixture.entry_history);
            history.clear();
            for index in 0..450 {
                let mut item = template.clone();
                item.id = format!("capacity-{index}");
                item.revision = 31;
                history.insert(item.id.clone(), Arc::clone(&versions));
                fixture.data.items.push(item);
            }
            fixture.revision = 100;
            validate_snapshot(&fixture).unwrap();
            validate_entry_history(&fixture).unwrap();
            Repository::persist(&directory, &mut fixture);
            assert!(fixture.save_error.is_none(), "{:?}", fixture.save_error);
            assert_eq!(fixture.saved_revision, fixture.revision);
            assert!(store.file().metadata().unwrap().len() > OLD_LIMIT);
        }
        let exported = directory.join("exported.json");
        {
            let store = Repository::new(directory.clone());
            let reopened = store.load_snapshot().unwrap();
            assert_eq!(reopened.data.items.len(), 450);
            assert_eq!(reopened.entry_history.len(), 450);
            store.export_snapshot(&exported, false).unwrap();
            assert!(exported.metadata().unwrap().len() > OLD_LIMIT);
        }
        let target = directory.join("restored");
        {
            let store = Repository::new(target.clone());
            let preview = store.preview_backup(&exported).unwrap();
            assert_eq!(preview.item_count, 450);
            let restored = store.restore_backup(&exported, preview.generation, preview.revision).unwrap();
            assert_eq!(restored.entry_history.len(), 450);
            assert!(store.file().metadata().unwrap().len() > OLD_LIMIT);
        }
        let restored = Repository::new(target).load_snapshot().unwrap();
        assert_eq!(restored.data.items.len(), 450);
        assert_eq!(restored.entry_history["capacity-449"].len(), ENTRY_HISTORY_LIMIT);
        assert_eq!(restored.entry_history["capacity-449"][29].text.len(), 20_000);
    }

    #[test]
    fn unknown_schema_and_invalid_layout_are_rejected_without_writing() {
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!(
                "unknown-{}-{}",
                std::process::id(),
                Local::now().timestamp_nanos_opt().unwrap()
            ));
        let store = Repository::new(directory.clone());
        let initial = store.load_snapshot().unwrap();
        let original = fs::read(store.file()).unwrap();
        let input = directory.join("import.json");
        fs::write(&input, br#"{"version":99}"#).unwrap();
        assert!(store.preview_backup(&input).is_err());
        assert!(store
            .restore_backup(&input, initial.generation, initial.revision)
            .is_err());

        let mut broken = initial.clone();
        broken.workspace.current_entry_id = Some("missing".into());
        fs::write(&input, serde_json::to_vec(&broken).unwrap()).unwrap();
        assert!(store.preview_backup(&input).is_err());
        assert_eq!(fs::read(store.file()).unwrap(), original);

        fs::write(store.file(), br#"{"version":99}"#).unwrap();
        drop(store);
        let reopened = Repository::new(directory);
        assert!(reopened.load_snapshot().is_err());
        assert!(reopened
            .apply(initial.generation, create_entry("no", "不应覆盖", None))
            .is_err());
        assert_eq!(fs::read(reopened.file()).unwrap(), br#"{"version":99}"#);
    }

    #[test]
    fn future_reminder_toggle_keeps_prior_occurrences_and_immediate_restart_recovers_same_receipt()
    {
        use chrono::{Duration, TimeZone};
        let today = parse_date("2026-11-17").unwrap();
        let starts = parse_date("2026-11-20").unwrap();
        let at = |day: chrono::NaiveDate, minute| {
            Local
                .from_local_datetime(&day.and_hms_opt(9, minute, 0).unwrap())
                .earliest()
                .unwrap()
        };
        let enabled = Schedule {
            date: "2026-11-17".into(),
            time: Some("09:00".into()),
            repeat: "daily".into(),
            remind: true,
            interval: 1,
            weekdays: vec![],
            shift_holidays: false,
        };
        let disabled = Schedule {
            remind: false,
            ..enabled.clone()
        };
        let mut data = AppData::default();
        data.items.push(
            serde_json::from_value(serde_json::json!({
                "id": "task", "kind": "task", "text": "周报", "done": false, "archived": false,
                "createdAt": "2026-11-17T00:00:00Z", "updatedAt": "2026-11-17T00:00:00Z",
                "schedule": enabled
            }))
            .unwrap(),
        );
        change_schedule(
            &mut data.items[0],
            &mut data.completion_records,
            Some(disabled.clone()),
            Some("2026-11-20"),
            today,
        )
        .unwrap();
        let mut ledger = ReminderLedger::default();
        for offset in 0..3 {
            let day = today + Duration::days(offset);
            assert!(
                ledger.tick(&data, at(day, 0)).1,
                "生效日前第 {offset} 天仍应提醒"
            );
        }
        assert_eq!(ledger.receipts.len(), 3);
        assert_eq!(ledger.tick(&data, at(starts, 0)), (false, false));
        assert!(ledger
            .receipts
            .iter()
            .all(|receipt| receipt.status == "pending"));

        change_schedule(
            &mut data.items[0],
            &mut data.completion_records,
            Some(enabled.clone()),
            Some("2026-11-20"),
            starts,
        )
        .unwrap();
        assert!(ledger.tick(&data, at(starts, 1)).1);
        let same_day = ledger.receipts.last_mut().unwrap();
        let receipt_id = same_day.key.clone();
        same_day.status = "snoozed".into();
        same_day.snooze_until = Some(at(starts, 6).timestamp());
        change_schedule(
            &mut data.items[0],
            &mut data.completion_records,
            Some(disabled),
            Some("2026-11-20"),
            starts,
        )
        .unwrap();
        assert!(!ledger.tick(&data, at(starts, 2)).1);
        assert_eq!(ledger.receipts.last().unwrap().status, "cancelled");
        change_schedule(
            &mut data.items[0],
            &mut data.completion_records,
            Some(enabled),
            Some("2026-11-20"),
            starts,
        )
        .unwrap();
        assert!(!ledger.tick(&data, at(starts, 5)).1);
        assert!(ledger.tick(&data, at(starts, 6)).1);
        assert_eq!(ledger.receipts.len(), 4);
        assert_eq!(ledger.receipts.last().unwrap().key, receipt_id);
    }

    #[test]
    fn zip_backup_roundtrips_snapshot_and_attachments() {
        let stamp = Local::now().timestamp_nanos_opt().unwrap();
        let src_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work")
            .join(format!("edgenote-zip-backup-src-{stamp}"));
        let dst_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work")
            .join(format!("edgenote-zip-backup-dst-{stamp}"));
        let store = Repository::new(src_dir.clone());
        let initial = store.load_snapshot().unwrap();
        let png_used: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];
        let png_orphan: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 9, 8, 7, 6];
        let used_url = crate::attachments::store_image_bytes(&src_dir, &png_used).unwrap();
        let orphan_url = crate::attachments::store_image_bytes(&src_dir, &png_orphan).unwrap();
        let used_name = used_url.strip_prefix("edgenote-asset://").unwrap().to_string();
        let orphan_name = orphan_url.strip_prefix("edgenote-asset://").unwrap().to_string();

        let created = store
            .apply(
                initial.generation,
                create_entry("pic-note", &format!("封面图\n![cover]({used_url})"), None),
            )
            .unwrap();
        assert!(created.error.is_none());

        let zip_path = src_dir.join("full-backup.zip");
        store.export_snapshot(&zip_path, false).unwrap();
        assert!(zip_path.is_file());

        let target = Repository::new(dst_dir.clone());
        let target_initial = target.load_snapshot().unwrap();
        let preview = target.preview_backup(&zip_path).unwrap();
        assert!(preview.item_count >= 1);

        let restored = target
            .restore_backup(&zip_path, target_initial.generation, target_initial.revision)
            .unwrap();
        assert!(restored.data.items.iter().any(|item| item.id == "pic-note"));
        assert_eq!(
            fs::read(dst_dir.join("attachments").join(&used_name)).unwrap(),
            png_used
        );
        assert!(
            !dst_dir.join("attachments").join(&orphan_name).exists(),
            "未被引用的孤儿图片不应被打包进备份"
        );
    }

    #[test]
    fn delete_entry_and_empty_trash_purge_related_state_and_unblock_category_delete() {
        let stamp = Local::now().timestamp_nanos_opt().unwrap();
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work")
            .join(format!("edgenote-empty-trash-{stamp}"));
        let store = Repository::new(dir);
        let initial = store.load_snapshot().unwrap();
        let gen = initial.generation;

        let cat = store
            .apply(
                gen,
                Operation::SaveCategory {
                    id: "temp-cat".into(),
                    name: "临时分组".into(),
                },
            )
            .unwrap();
        assert!(cat.applied);
        let e1 = store
            .apply(
                gen,
                serde_json::from_value(serde_json::json!({
                    "type": "saveEntry", "id": "t1", "kind": "note",
                    "text": "待彻底删除一", "categoryId": "temp-cat"
                }))
                .unwrap(),
            )
            .unwrap();
        let e2 = store
            .apply(
                gen,
                serde_json::from_value(serde_json::json!({
                    "type": "saveEntry", "id": "t2", "kind": "note",
                    "text": "待彻底删除二", "categoryId": "temp-cat"
                }))
                .unwrap(),
            )
            .unwrap();
        assert!(e1.applied && e2.applied);

        // 未入废纸篓前拒绝直接彻底删除
        let blocked_del = store
            .apply(gen, Operation::DeleteEntry { id: "t1".into() })
            .unwrap();
        assert!(!blocked_del.applied && blocked_del.error.is_some());

        // 移入废纸篓后，删除分类仍受保护；彻底清空废纸篓后即可顺畅删除分类
        store
            .apply(gen, Operation::SetTrashed { id: "t1".into(), trashed: true })
            .unwrap();
        store
            .apply(gen, Operation::SetTrashed { id: "t2".into(), trashed: true })
            .unwrap();
        let blocked_cat = store
            .apply(gen, Operation::DeleteCategory { id: "temp-cat".into() })
            .unwrap();
        assert!(!blocked_cat.applied && blocked_cat.error.is_some());

        let del1 = store
            .apply(gen, Operation::DeleteEntry { id: "t1".into() })
            .unwrap();
        assert!(del1.applied);
        assert!(!del1.snapshot.data.items.iter().any(|i| i.id == "t1"));
        assert!(del1.snapshot.data.items.iter().any(|i| i.id == "t2"));

        let emptied = store.apply(gen, Operation::EmptyTrash).unwrap();
        assert!(emptied.applied);
        assert!(!emptied.snapshot.data.items.iter().any(|i| i.trashed));

        let cat_del = store
            .apply(gen, Operation::DeleteCategory { id: "temp-cat".into() })
            .unwrap();
        assert!(cat_del.applied);
    }

    #[test]
    fn completing_entries_from_set_done_and_reminder_credits_spirit_stats() {
        let stamp = Local::now().timestamp_nanos_opt().unwrap();
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work")
            .join(format!("edgenote-spirit-credit-{stamp}"));
        let store = Repository::new(dir);
        let initial = store.load_snapshot().unwrap();
        let gen = initial.generation;

        let mut settings = initial.data.settings.clone();
        settings.floating_ball_spirit = true;
        store
            .apply(gen, Operation::SetSettings { settings })
            .unwrap();
        store
            .apply(gen, create_entry("s1", "工作台勾选待办", None))
            .unwrap();

        let done_res = store
            .apply(
                gen,
                Operation::SetDone {
                    id: "s1".into(),
                    date: None,
                    done: true,
                },
            )
            .unwrap();
        assert!(done_res.applied);
        assert_eq!(
            done_res
                .snapshot
                .data
                .settings
                .spirit_stats
                .as_ref()
                .map(|s| s.total_completed),
            Some(1)
        );

        // 幂等重复完成不递增 revision 且不会重复加分
        let repeat = store
            .apply(
                gen,
                Operation::SetDone {
                    id: "s1".into(),
                    date: None,
                    done: true,
                },
            )
            .unwrap();
        assert_eq!(repeat.snapshot.revision, done_res.snapshot.revision);
        // 取消再勾选同一事项不会刷分（credited_completions 防刷去重）
        store
            .apply(gen, Operation::SetDone { id: "s1".into(), date: None, done: false })
            .unwrap();
        let refarm = store
            .apply(gen, Operation::SetDone { id: "s1".into(), date: None, done: true })
            .unwrap();
        assert!(refarm.applied);
        assert_eq!(
            refarm.snapshot.data.settings.spirit_stats.as_ref().map(|s| s.total_completed),
            Some(1)
        );

        // 原子记录摸头与专注时长，不覆盖其他设置字段
        let act = store
            .apply(gen, Operation::RecordSpiritActivity { pets: Some(3), focus_minutes: Some(25) })
            .unwrap();
        assert!(act.applied);
        let stats = act.snapshot.data.settings.spirit_stats.as_ref().unwrap();
        assert_eq!(stats.total_pets, 3);
        assert_eq!(stats.total_focus_minutes, 25);
        assert_eq!(stats.total_completed, 1);

        // 历史已完成待办同步幂等且不重复叠加
        store.apply(gen, create_entry("s2", "历史已完成", None)).unwrap();
        let mut off = act.snapshot.data.settings.clone();
        off.floating_ball_spirit = false;
        store.apply(gen, Operation::SetSettings { settings: off }).unwrap();
        store.apply(gen, Operation::SetDone { id: "s2".into(), date: None, done: true }).unwrap();
        let synced = store.apply(gen, Operation::SyncSpiritHistory).unwrap();
        assert!(synced.applied);
        assert_eq!(
            synced.snapshot.data.settings.spirit_stats.as_ref().map(|s| s.total_completed),
            Some(2)
        );
        let synced_again = store.apply(gen, Operation::SyncSpiritHistory).unwrap();
        assert_eq!(synced_again.snapshot.revision, synced.snapshot.revision);
        assert_eq!(
            synced_again.snapshot.data.settings.spirit_stats.as_ref().map(|s| s.total_completed),
            Some(2)
        );
    }
}
