use crate::repository::{Mutation, Operation};
use crate::{aux_windows, ensure_not_restoring, windowing, Runtime};
use serde::Serialize;
use std::collections::BTreeMap;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

#[derive(Default)]
pub(crate) struct EntryEditClaims {
    generation: u64,
    revision: u64,
    labels: BTreeMap<String, String>,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum EditorKind {
    Workbench,
    Note,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EntryEditOwners {
    generation: u64,
    revision: u64,
    owners: BTreeMap<String, EditorKind>,
}

impl EditorKind {
    fn for_label(label: &str) -> Self {
        if label == "workbench" {
            Self::Workbench
        } else {
            Self::Note
        }
    }

    fn occupied_message(self) -> String {
        match self {
            Self::Workbench => "这项正在纸笺中心编辑，请先在那里保存或退出编辑。".into(),
            Self::Note => "这项正在编辑正文，请先在正文窗口保存或退出编辑。".into(),
        }
    }
}

impl EntryEditClaims {
    pub(crate) fn sync_generation(&mut self, generation: u64) -> bool {
        if self.generation == generation {
            return false;
        }
        self.generation = generation;
        self.revision = 0;
        self.labels.clear();
        true
    }

    pub(crate) fn snapshot(&self) -> EntryEditOwners {
        EntryEditOwners {
            generation: self.generation,
            revision: self.revision,
            owners: self
                .labels
                .iter()
                .map(|(id, label)| (id.clone(), EditorKind::for_label(label)))
                .collect(),
        }
    }

    fn conflict(&self, generation: u64, id: &str, source: &str) -> Option<EditorKind> {
        if self.generation != generation {
            return None;
        }
        self.labels
            .get(id)
            .filter(|current| current.as_str() != source)
            .map(|label| EditorKind::for_label(label))
    }

    pub(crate) fn claim(
        &mut self,
        generation: u64,
        id: &str,
        label: &str,
    ) -> Result<Option<EntryEditOwners>, EditorKind> {
        self.sync_generation(generation);
        if let Some(kind) = self.conflict(generation, id, label) {
            return Err(kind);
        }
        if self.labels.contains_key(id) {
            return Ok(None);
        }
        self.labels.insert(id.to_owned(), label.to_owned());
        self.revision += 1;
        Ok(Some(self.snapshot()))
    }

    pub(crate) fn has_window_claims(&self, label: &str) -> bool {
        self.labels.values().any(|owner| owner == label)
    }
}

pub(crate) fn emit_owners(app: &AppHandle, owners: EntryEditOwners) {
    let _ = app.emit("entry-edit-owners-changed", owners);
}

#[tauri::command]
pub(crate) async fn claim_entry_edit(
    source: WebviewWindow,
    id: String,
    generation: u64,
    app: AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let label = source.label();
        if label != "workbench"
            && aux_windows::note_for_label(label).as_deref() != Some(id.as_str())
        {
            return Err("请在该纸笺的正文窗口或纸笺中心中编辑。".into());
        }
        let changed = {
            // 与原生显隐共用窗口序列，避免隐藏后才接受在途的编辑申请。
            let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
            ensure_not_restoring(&runtime)?;
            if !windowing::window_visible(&source) {
                return Err("请先打开编辑窗口。".into());
            }
            let mut claims = runtime
                .entry_edit_claims
                .lock()
                .map_err(|_| "编辑状态暂不可用")?;
            let snapshot = runtime.store.load_snapshot()?;
            if snapshot.generation != generation {
                return Err("数据已恢复，请重新打开纸笺。".into());
            }
            if !snapshot.data.items.iter().any(|item| {
                item.id == id && !item.trashed && (label == "workbench" || !item.archived)
            }) {
                return Err("这张纸笺当前不可编辑。".into());
            }
            claims
                .claim(generation, &id, label)
                .map_err(EditorKind::occupied_message)?
        };
        if let Some(owners) = changed {
            emit_owners(&app, owners);
        }
        Ok(())
    })
    .await
    .map_err(|error| format!("无法开始编辑：{error}"))?
}

#[tauri::command]
pub(crate) async fn release_entry_edit(
    source: WebviewWindow,
    id: String,
    generation: u64,
    app: AppHandle,
) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let changed = {
        let mut claims = runtime
            .entry_edit_claims
            .lock()
            .map_err(|_| "编辑状态暂不可用")?;
        if claims.generation != generation
            || claims.labels.get(&id).map(String::as_str) != Some(source.label())
        {
            return Ok(());
        }
        claims.labels.remove(&id);
        claims.revision += 1;
        claims.snapshot()
    };
    emit_owners(&app, changed);
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_entry_edit_owners(
    runtime: State<'_, Runtime>,
) -> Result<EntryEditOwners, String> {
    let mut claims = runtime
        .entry_edit_claims
        .lock()
        .map_err(|_| "编辑状态暂不可用")?;
    claims.sync_generation(runtime.store.load_snapshot()?.generation);
    Ok(claims.snapshot())
}

pub(crate) fn release_window_edits(app: &AppHandle, label: &str) -> Option<EntryEditOwners> {
    let runtime = app.state::<Runtime>();
    let mut claims = runtime.entry_edit_claims.lock().ok()?;
    let before = claims.labels.len();
    claims.labels.retain(|_, owner| owner.as_str() != label);
    if claims.labels.len() == before {
        return None;
    }
    claims.revision += 1;
    Some(claims.snapshot())
}

pub(crate) fn apply_entry_operation(
    runtime: &Runtime,
    source: &str,
    generation: u64,
    operation: Operation,
) -> Result<Mutation, String> {
    let id = match &operation {
        Operation::SaveEntry { id, .. }
        | Operation::SetChecklist { id, .. }
        | Operation::RestoreEntryHistory { id, .. } => id,
        Operation::SetOccurrence { id, .. } if source == "workbench" => id,
        _ => return runtime.store.apply(generation, operation),
    };
    let claims = runtime
        .entry_edit_claims
        .lock()
        .map_err(|_| "编辑状态暂不可用")?;
    if let Some(kind) = claims.conflict(generation, id, source) {
        return Ok(Mutation {
            snapshot: runtime.store.load_snapshot()?,
            error: Some(kind.occupied_message()),
            applied: false,
        });
    }
    // 占用检查和写入在同一临界区，防止刚开始编辑的另一窗口被并发写入。
    runtime.store.apply(generation, operation)
}
