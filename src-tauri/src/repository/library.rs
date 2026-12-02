use super::{
    copy_original, next_revision, pause_snapshot, write_recovery, write_snapshot, Repository,
    Snapshot, State,
};
use crate::auxiliary;
use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

const SELECTION_FILE: &str = "edgenote-library.json";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum LibraryFormat {
    Empty,
    V1,
    V2,
    V3,
}

impl LibraryFormat {
    fn file_name(self) -> &'static str {
        match self {
            Self::Empty => "",
            Self::V1 => "edgenote.json",
            Self::V2 => "edgenote-v2.json",
            Self::V3 => "edgenote-v3.json",
        }
    }

    fn version(self) -> u32 {
        match self {
            Self::Empty => 0,
            Self::V1 => 1,
            Self::V2 => 2,
            Self::V3 => 3,
        }
    }

    pub(super) fn needs_migration(self) -> bool {
        self != Self::V3
    }
}

#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Selection {
    active: Option<PathBuf>,
    previous: Option<PathBuf>,
    backup: Option<PathBuf>,
}

#[derive(Default)]
pub(super) struct LibraryState {
    selection: Option<Selection>,
    lock: Option<File>,
    pending: Option<PendingLibrary>,
    preview_sequence: u64,
}

struct PendingLibrary {
    token: u64,
    target: PathBuf,
    format: LibraryFormat,
    fingerprint: [u8; 32],
    rollback: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryInfo {
    pub active_path: String,
    pub previous_path: Option<String>,
    pub backup_path: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPreview {
    pub token: u64,
    pub current_path: String,
    pub target_path: String,
    pub version: u32,
    pub item_count: usize,
    pub note_count: usize,
    pub task_count: usize,
    pub category_count: usize,
    pub draft_count: usize,
    pub rollback: bool,
}

impl LibraryState {
    fn selection(&mut self, root: &Path) -> Result<&Selection, String> {
        if self.selection.is_none() {
            self.selection = Some(read_selection(root)?);
        }
        Ok(self.selection.as_ref().unwrap())
    }

    pub(super) fn active_directory<'a>(&'a self, root: &'a Path) -> &'a Path {
        self.selection
            .as_ref()
            .and_then(|selection| selection.active.as_deref())
            .unwrap_or(root)
    }

    pub(super) fn has_selection(&self) -> bool {
        self.selection
            .as_ref()
            .is_some_and(|selection| selection.active.is_some())
    }

    pub(super) fn mount(&mut self, root: &Path) -> Result<(), String> {
        if self.lock.is_some() {
            return Ok(());
        }
        let selection = self.selection(root)?.clone();
        if selection.active.is_none() {
            fs::create_dir_all(root).map_err(|error| format!("无法访问数据目录：{error}"))?;
        }
        let lock = lock_directory(self.active_directory(root))?;
        if read_selection(root)? != selection {
            return Err("数据目录选择已发生变化，请重新打开悬笺。".into());
        }
        self.lock = Some(lock);
        Ok(())
    }
}

impl Repository {
    pub fn library_info(&self) -> Result<LibraryInfo, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        let selection = state.library.selection(&self.directory)?.clone();
        let error = state.load_error.as_ref().cloned().or_else(|| {
            state
                .current
                .as_ref()
                .and_then(|snapshot| snapshot.save_error.clone())
        });
        Ok(LibraryInfo {
            active_path: display_path(state.library.active_directory(&self.directory)),
            previous_path: selection.previous.as_deref().map(display_path),
            backup_path: selection.backup.as_deref().map(display_path),
            error,
        })
    }

    pub fn preview_library(&self, path: &Path) -> Result<LibraryPreview, String> {
        let picked =
            fs::canonicalize(path).map_err(|error| format!("无法访问所选数据文件：{error}"))?;
        let target = picked
            .parent()
            .ok_or("无法确定旧库的数据目录。")?
            .to_path_buf();
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        state.library.selection(&self.directory)?;
        self.preview_directory(&mut state, target, Some(&picked), false)
    }

    pub fn preview_library_rollback(&self) -> Result<LibraryPreview, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        let previous = state
            .library
            .selection(&self.directory)?
            .previous
            .clone()
            .ok_or("没有可回退的数据目录。")?;
        let target = fs::canonicalize(previous)
            .map_err(|error| format!("无法访问上一个数据目录：{error}"))?;
        self.preview_directory(&mut state, target, None, true)
    }

    fn preview_directory(
        &self,
        state: &mut State,
        target: PathBuf,
        picked: Option<&Path>,
        rollback: bool,
    ) -> Result<LibraryPreview, String> {
        let current = state.library.active_directory(&self.directory);
        if same_directory(&target, current) {
            return Err("该目录已经在使用。".into());
        }
        let (candidate, format) = Self::read_initial(&target, true)?;
        if let Some(picked) = picked {
            let main = fs::canonicalize(target.join(format.file_name()))
                .map_err(|error| format!("无法确认所选主数据文件：{error}"))?;
            if picked != main {
                return Err(format!(
                    "请选择该目录当前使用的主数据文件 {}。",
                    format.file_name()
                ));
            }
        }
        let token = next_revision(state.library.preview_sequence)?;
        let items = &candidate.data.items;
        let preview = LibraryPreview {
            token,
            current_path: display_path(current),
            target_path: display_path(&target),
            version: format.version(),
            item_count: items.len(),
            note_count: items.iter().filter(|item| item.kind == "note").count(),
            task_count: items.iter().filter(|item| item.kind == "task").count(),
            category_count: candidate.data.categories.len(),
            draft_count: candidate.data.drafts.len() + candidate.workspace.settings_drafts.len(),
            rollback,
        };
        state.library.pending = Some(PendingLibrary {
            token,
            target,
            format,
            fingerprint: snapshot_fingerprint(&candidate)?,
            rollback,
        });
        state.library.preview_sequence = token;
        Ok(preview)
    }

    pub fn switch_library(&self, token: u64) -> Result<Snapshot, String> {
        let mut state = self.state.lock().map_err(|_| "数据暂时不可用。")?;
        let selection = state.library.selection(&self.directory)?.clone();
        if read_selection(&self.directory)? != selection {
            return Err("数据目录选择已发生变化，请重新打开悬笺。".into());
        }
        let pending = state
            .library
            .pending
            .as_ref()
            .filter(|pending| pending.token == token)
            .ok_or("请重新预览要使用的数据目录。")?;
        let target = pending.target.clone();
        let rollback = pending.rollback;
        let selected_format = pending.format;
        let _ = self.load(&mut state);
        let target_lock = lock_directory(&target)?;
        let (mut next, format) = Self::read_initial(&target, true)?;
        let pending = state.library.pending.as_ref().unwrap();
        if format != selected_format
            || snapshot_fingerprint(&next)? != pending.fingerprint
        {
            return Err("旧库在预览后发生了变化，请重新预览。".into());
        }
        let target_file = target.join("edgenote-v3.json");
        if !format.needs_migration() {
            OpenOptions::new()
                .write(true)
                .open(&target_file)
                .map_err(|error| format!("所选库的主数据文件无法写入：{error}"))?;
        }

        let current_directory = state
            .library
            .active_directory(&self.directory)
            .to_path_buf();
        let backup_directory = self.directory.join("library-backups");
        let _recovery_lock = if rollback && state.library.lock.is_none() {
            match open_directory_lock(&current_directory) {
                Ok(lock) => Some(lock),
                Err(error) if is_sharing_violation(&error) => {
                    return Err("当前数据目录仍在使用，请退出另一个悬笺后重试。".into());
                }
                Err(_) => None,
            }
        } else {
            None
        };
        if read_selection(&self.directory)? != selection {
            return Err("数据目录选择已发生变化，请重新打开悬笺。".into());
        }
        let backup = if let Some(current) = &state.current {
            if current.save_error.is_some() || current.saved_revision != current.revision {
                return Err("当前库还有未保存的内容，请先保存或导出救援文件。".into());
            }
            let mut backup = current.clone();
            pause_snapshot(&mut backup);
            fs::create_dir_all(&backup_directory)
                .map_err(|error| format!("无法创建切换前备份目录：{error}"))?;
            write_recovery(
                &backup_directory,
                "before-switch",
                |output| write_snapshot(output, &backup),
            )?
        } else {
            if !rollback {
                return Err("当前库无法安全备份，请从备份恢复或回退上一个目录。".into());
            }
            backup_unavailable(
                &current_directory,
                &backup_directory,
                selection.backup.as_deref(),
            )?
        };

        if let Some(current) = &state.current {
            if current
                .focus
                .as_ref()
                .is_some_and(|focus| focus.status == "running")
            {
                // Consolidate the running timer in the original library before releasing its lock.
                let mut checkpoint = current.clone();
                checkpoint.revision = next_revision(checkpoint.revision)?;
                Self::persist(&current_directory, &mut checkpoint);
                if let Some(error) = checkpoint.save_error {
                    return Err(format!("无法保存当前专注进度：{error}"));
                }
                state.focus_checkpoint = checkpoint.focus.as_ref().unwrap().elapsed_seconds;
                state.current = Some(checkpoint);
            }
        }

        let was_running = next
            .focus
            .as_ref()
            .is_some_and(|focus| focus.status == "running");
        let current_generation = state
            .current
            .as_ref()
            .map_or(0, |current| current.generation);
        next.generation = next_revision(current_generation.max(next.generation))?;
        next.data.start_completion_tracking(Local::now().date_naive());
        if was_running {
            next.revision = next_revision(next.revision)?;
        }
        pause_snapshot(&mut next);
        next.saved_revision = next.revision;
        next.save_error = None;
        if format.needs_migration() || was_running {
            auxiliary::write(&target_file, &next)
                .map_err(|error| format!("无法接续旧库，旧数据文件已保留：{error}"))?;
        }
        let new_selection = Selection {
            active: Some(target),
            previous: if rollback {
                None
            } else {
                Some(current_directory)
            },
            backup: Some(backup),
        };
        auxiliary::write(&self.directory.join(SELECTION_FILE), &new_selection)
            .map_err(|error| format!("切换记录未保存，仍在使用原目录：{error}"))?;

        state.library.selection = Some(new_selection);
        state.library.lock = Some(target_lock);
        state.library.pending = None;
        state.current = Some(next.clone());
        state.load_error = None;
        state.preview = None;
        state.presented = false;
        state.focus_clock = None;
        state.focus_checkpoint = 0;
        Ok(next)
    }
}

fn read_selection(root: &Path) -> Result<Selection, String> {
    let file = root.join(SELECTION_FILE);
    let selection: Selection =
        auxiliary::read(&file).map_err(|error| format!("无法读取数据目录选择记录：{error}"))?;
    if selection.active.is_none()
        && file
            .try_exists()
            .map_err(|error| format!("无法检查数据目录选择记录：{error}"))?
    {
        return Err("数据目录选择记录缺少正在使用的目录。".into());
    }
    if [
        selection.active.as_deref(),
        selection.previous.as_deref(),
        selection.backup.as_deref(),
    ]
    .into_iter()
    .flatten()
    .any(|path| !path.is_absolute())
    {
        return Err("数据目录选择记录包含无效路径。".into());
    }
    Ok(selection)
}

fn snapshot_fingerprint(snapshot: &Snapshot) -> Result<[u8; 32], String> {
    let mut hash = Sha256::new();
    {
        let mut output = BufWriter::new(&mut hash);
        serde_json::to_writer(&mut output, snapshot).map_err(|error| error.to_string())?;
        output.flush().map_err(|error| error.to_string())?;
    }
    Ok(hash.finalize().into())
}

fn same_directory(a: &Path, b: &Path) -> bool {
    a == b || fs::canonicalize(b).is_ok_and(|canonical| a == canonical)
}

fn display_path(path: &Path) -> String {
    let path = path.to_string_lossy();
    if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if path.as_bytes().get(5) == Some(&b':') {
        path.strip_prefix(r"\\?\").unwrap_or(&path).into()
    } else {
        path.into_owned()
    }
}

fn open_directory_lock(path: &Path) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0);
    }
    options.open(path.join("edgenote.lock"))
}

fn lock_directory(path: &Path) -> Result<File, String> {
    open_directory_lock(path).map_err(|error| {
        if is_sharing_violation(&error) {
            "数据目录仍在使用，请退出另一个悬笺后重试。".into()
        } else {
            format!("无法访问数据目录 {}：{error}", display_path(path))
        }
    })
}

fn is_sharing_violation(error: &std::io::Error) -> bool {
    error.raw_os_error() == Some(windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION as i32)
}

fn backup_unavailable(
    directory: &Path,
    backup_directory: &Path,
    last_backup: Option<&Path>,
) -> Result<PathBuf, String> {
    let mut first = None;
    for name in [
        "edgenote-v3.json",
        "edgenote-v2.json",
        "edgenote.json",
        "calendar-preferences.json",
        "reminders.json",
    ] {
        let original = directory.join(name);
        for file in [original.clone(), original.with_extension("json.bak")] {
            if let Some(saved) = copy_original(&file, backup_directory, "before-switch-original")? {
                first.get_or_insert(saved);
            }
        }
    }
    first
        .or_else(|| {
            last_backup
                .filter(|path| path.is_file())
                .map(Path::to_path_buf)
        })
        .ok_or_else(|| "无法读取当前库，也找不到上次切换的备份。".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repository::Operation;
    use crate::storage::AppData;
    use chrono::Local;
    use serde_json::json;

    fn test_directory() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work/rust-tests")
            .join(format!(
                "library-{}-{}",
                std::process::id(),
                Local::now().timestamp_nanos_opt().unwrap()
            ))
    }

    fn legacy(directory: &Path, text: &str) -> PathBuf {
        fs::create_dir_all(directory).unwrap();
        let mut data = AppData::default();
        data.items.push(
            serde_json::from_value(json!({
                "id": "old", "kind": "note", "text": text, "done": false, "archived": false,
                "createdAt": "2026-11-18T06:00:00+08:00", "updatedAt": "2026-11-18T06:00:00+08:00"
            }))
            .unwrap(),
        );
        let path = directory.join("edgenote.json");
        fs::write(&path, serde_json::to_vec(&data).unwrap()).unwrap();
        path
    }

    fn create(repository: &Repository, generation: u64, id: &str) {
        let operation: Operation = serde_json::from_value(json!({
            "type": "saveEntry", "id": id, "kind": "task", "text": id,
        }))
        .unwrap();
        let result = repository.apply(generation, operation).unwrap();
        assert!(
            result.applied && result.error.is_none(),
            "{:?}",
            result.error
        );
    }

    #[test]
    fn switches_and_rolls_back_without_overwriting_either_library() {
        let case = test_directory();
        let root = case.join("main");
        let old = case.join("old");
        let source = legacy(&old, "旧库正文");
        let original = fs::read(&source).unwrap();
        let repository = Repository::new(root.clone());
        let initial = repository.load_snapshot().unwrap();
        let preview = repository.preview_library(&source).unwrap();
        assert_eq!(
            (preview.version, preview.note_count, preview.task_count),
            (1, 1, 0)
        );
        assert!(!old.join("edgenote-v3.json").exists());
        assert!(!old.join("edgenote.lock").exists());
        create(&repository, initial.generation, "确认前新写入");

        let switched = repository.switch_library(preview.token).unwrap();
        assert!(switched.generation > initial.generation);
        assert_eq!(switched.data.items[0].text, "旧库正文");
        let selection = read_selection(&root).unwrap();
        let backup: Snapshot =
            serde_json::from_slice(&fs::read(selection.backup.unwrap()).unwrap()).unwrap();
        assert_eq!(backup.data.items[0].text, "确认前新写入");
        assert_eq!(fs::read(&source).unwrap(), original);
        assert!(repository.switch_library(preview.token).is_err());
        assert!(repository.preview_library(&source).is_err());
        create(&repository, switched.generation, "旧库继续写");

        let rollback = repository.preview_library_rollback().unwrap();
        let restored = repository.switch_library(rollback.token).unwrap();
        assert_eq!(restored.data.items[0].text, "确认前新写入");
        assert!(restored.generation > switched.generation);
        assert!(repository.preview_library_rollback().is_err());
        assert!(repository.switch_library(rollback.token).is_err());
        drop(repository);
        let reopened = Repository::new(root);
        assert_eq!(
            reopened.load_snapshot().unwrap().data.items[0].text,
            "确认前新写入"
        );
        let wrong_file = reopened.preview_library(&source).err().unwrap();
        assert!(wrong_file.contains("主数据文件 edgenote-v3.json"));
        let previous = Repository::new(old);
        assert!(previous
            .load_snapshot()
            .unwrap()
            .data
            .items
            .iter()
            .any(|item| item.id == "旧库继续写"));
    }

    #[test]
    fn switching_keeps_each_libraries_own_focus_checkpoint() {
        let case = test_directory();
        let root = case.join("main");
        let target = case.join("other");
        let start = |directory: &Path, elapsed| {
            let repository = Repository::new(directory.to_path_buf());
            let generation = repository.load_snapshot().unwrap().generation;
            create(&repository, generation, "focus");
            let result = repository.apply(generation, Operation::SetFocus {
                action: "start".into(), entry_id: Some("focus".into()), minutes: Some(25),
            }).unwrap();
            assert!(result.applied && result.error.is_none());
            repository.state.lock().unwrap().focus_clock = Some((crate::windowing::awake_ticks(), elapsed));
            assert!(repository.tick(Local::now()).unwrap().focus_changed);
            repository
        };
        let original = start(&root, 10);
        drop(start(&target, 20));

        let preview = original.preview_library(&target.join("edgenote-v3.json")).unwrap();
        let switched = original.switch_library(preview.token).unwrap().focus.unwrap();
        assert_eq!((switched.status.as_str(), switched.elapsed_seconds), ("paused", 20));
        let source = super::super::read_snapshot(&root.join("edgenote-v3.json"), false)
            .unwrap().unwrap().0;
        assert_eq!(source.focus.unwrap().elapsed_seconds, 10);
        let rollback = original.preview_library_rollback().unwrap();
        let restored = original.switch_library(rollback.token).unwrap().focus.unwrap();
        assert_eq!((restored.status.as_str(), restored.elapsed_seconds), ("paused", 10));
    }

    #[test]
    fn changed_candidate_or_failed_backup_leaves_original_active() {
        let case = test_directory();
        let root = case.join("main");
        let old = case.join("old");
        let source = legacy(&old, "第一次预览");
        let repository = Repository::new(root.clone());
        let original = repository.load_snapshot().unwrap();
        let preview = repository.preview_library(&source).unwrap();
        legacy(&old, "预览后修改");
        assert!(repository
            .switch_library(preview.token)
            .unwrap_err()
            .contains("发生了变化"));
        assert!(!root.join("library-backups").exists());
        assert!(!old.join("edgenote-v3.json").exists());
        let updated = repository.preview_library(&source).unwrap();
        fs::write(root.join("library-backups"), "阻断生成备份").unwrap();
        assert!(repository
            .switch_library(updated.token)
            .unwrap_err()
            .contains("备份目录"));
        assert!(!root.join(SELECTION_FILE).exists());
        assert!(!old.join("edgenote-v3.json").exists());
        assert_eq!(
            repository.load_snapshot().unwrap().generation,
            original.generation
        );
    }

    #[test]
    fn failed_selection_commit_preserves_existing_library_and_rollback_target() {
        let case = test_directory();
        let root = case.join("main");
        let old = case.join("old");
        let source = legacy(&old, "旧库正文");
        let repository = Repository::new(root.clone());
        let initial = repository.load_snapshot().unwrap();
        create(&repository, initial.generation, "原库待办");
        let preview = repository.preview_library(&source).unwrap();
        let switched = repository.switch_library(preview.token).unwrap();
        let before = fs::read(root.join(SELECTION_FILE)).unwrap();
        fs::create_dir(root.join(SELECTION_FILE).with_extension("json.bak")).unwrap();
        let rollback = repository.preview_library_rollback().unwrap();
        let error = repository.switch_library(rollback.token).unwrap_err();
        assert!(error.contains("切换记录未保存"));
        assert_eq!(fs::read(root.join(SELECTION_FILE)).unwrap(), before);
        assert_eq!(
            repository.load_snapshot().unwrap().generation,
            switched.generation
        );
        assert!(repository.library_info().unwrap().previous_path.is_some());
    }

    #[cfg(windows)]
    #[test]
    fn locked_or_read_only_target_is_not_selected() {
        let case = test_directory();
        let root = case.join("main");
        let old = case.join("old");
        let repository = Repository::new(root.clone());
        repository.load_snapshot().unwrap();
        let duplicate = Repository::new(root.clone());
        assert!(duplicate.load_snapshot().unwrap_err().contains("仍在使用"));
        let same = repository.preview_library(&root.join(".").join("edgenote-v3.json"));
        assert!(same.err().unwrap().contains("已经在使用"));

        let old_repository = Repository::new(old.clone());
        old_repository.load_snapshot().unwrap();
        let target_file = old.join("edgenote-v3.json");
        let preview = repository.preview_library(&target_file).unwrap();
        assert!(repository
            .switch_library(preview.token)
            .unwrap_err()
            .contains("仍在使用"));
        drop(old_repository);

        let original_permissions = fs::metadata(&target_file).unwrap().permissions();
        let mut read_only = original_permissions.clone();
        read_only.set_readonly(true);
        fs::set_permissions(&target_file, read_only).unwrap();
        let error = repository.switch_library(preview.token).unwrap_err();
        fs::set_permissions(&target_file, original_permissions).unwrap();
        assert!(error.contains("无法写入"));
        assert!(!root.join(SELECTION_FILE).exists());
        assert!(!root.join("library-backups").exists());
    }

    #[test]
    fn incomplete_selection_record_does_not_create_a_default_library() {
        let case = test_directory();
        fs::create_dir_all(&case).unwrap();
        let record = case.join(SELECTION_FILE);
        fs::write(record.with_extension("json.bak"), "{}").unwrap();
        let missing = Repository::new(case.clone());
        assert!(missing.load_snapshot().unwrap_err().contains("选择记录"));
        assert!(!case.join("edgenote-v3.json").exists());
        drop(missing);

        fs::write(&record, "{}").unwrap();
        let corrupt = Repository::new(case.clone());
        assert!(corrupt
            .load_snapshot()
            .unwrap_err()
            .contains("缺少正在使用的目录"));
        assert_eq!(fs::read_to_string(&record).unwrap(), "{}");
        assert!(!case.join("edgenote-v3.json").exists());
    }

    #[test]
    fn missing_active_library_cannot_create_empty_data_and_can_roll_back() {
        let case = test_directory();
        let root = case.join("main");
        let target = case.join("missing-selected-library");
        let repository = Repository::new(root.clone());
        let initial = repository.load_snapshot().unwrap();
        create(&repository, initial.generation, "原有待办");
        let backup = root.join("test-before-switch.json");
        repository.export_snapshot(&backup, false).unwrap();
        drop(repository);
        auxiliary::write(
            &root.join(SELECTION_FILE),
            &Selection {
                active: Some(target.clone()),
                previous: Some(root.clone()),
                backup: Some(backup),
            },
        )
        .unwrap();
        let repository = Repository::new(root);
        assert!(repository.load_snapshot().is_err());
        assert!(!target.exists());
        assert!(repository.library_info().unwrap().error.is_some());
        let preview = repository.preview_library_rollback().unwrap();
        assert_eq!(
            repository.switch_library(preview.token).unwrap().data.items[0].id,
            "原有待办"
        );
        assert!(!target.exists());
    }
}
