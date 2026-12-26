use base64::Engine;
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

mod remote;
use remote::{PtySession, RemoteHub, SessionMeta};
mod applog;
mod cli_detect;
mod instance_lock;
mod native_esc;
mod orchestra;
mod project_memory;
mod project_sessions;
mod proxy_settings;
mod safe_file;
mod session_budget;
mod shared_memory;
mod terminal_launch;
mod video_preview;
mod worktree;

/// 手机端远程服务监听端口（局域网）。
const REMOTE_PORT: u16 = 8787;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    #[serde(alias = "local_path")]
    pub local_path: String,
    #[serde(default, alias = "remote_url")]
    pub remote_url: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub machine: String,
    #[serde(default)]
    pub server_id: String,
    #[serde(default)]
    pub group: String,
    #[serde(default, alias = "created_at")]
    pub created_at: String,
    #[serde(default, alias = "updated_at")]
    pub updated_at: String,
}

/// 片段的定时发送配置（前端定时器读它，到点把片段注入当前终端并回车）。
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    /// "interval"（每 N 分钟）| "daily"（每天 HH:MM）
    pub mode: String,
    /// interval 模式：间隔分钟数
    #[serde(default)]
    pub interval_min: u32,
    /// daily 模式：每天发送时刻 "HH:MM"
    #[serde(default)]
    pub time: String,
    /// 是否启用（可暂停而不丢配置）
    #[serde(default)]
    pub enabled: bool,
}

/// Prompt/Snippet 库：可复用的指令片段，一键注入当前终端，可选定时发送。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub title: String,
    pub content: String,
    #[serde(default, alias = "created_at")]
    pub created_at: String,
    /// 可选定时发送配置（None = 不定时）
    #[serde(default)]
    pub schedule: Option<Schedule>,
}

#[derive(Debug, Serialize, Deserialize)]
struct AppState {
    projects: Vec<Project>,
    #[serde(default)]
    snippets: Vec<Snippet>,
    data_path: PathBuf,
    snippet_path: PathBuf,
}

/// 原子写：写同目录临时文件 + fsync，再 rename 覆盖目标。
/// rename 在同一分区是原子操作——崩溃/断电后要么是旧文件、要么是新文件，
/// 绝不会出现写到一半的半截文件（旧版 fs::write 先清空再写，中途被 kill 会损坏整文件）。
pub(crate) fn atomic_write(path: &PathBuf, data: &[u8]) -> std::io::Result<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("data");
    let tmp = parent.join(format!(".{name}.{}.tmp", Uuid::new_v4()));
    let result = (|| {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        // 数据文件可能有代理凭据/项目路径等内容，仅本人可读写（失败不阻断写入）。
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = f.set_permissions(fs::Permissions::from_mode(0o600));
        }
        f.write_all(data)?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, path)?;
        #[cfg(unix)]
        fs::File::open(parent)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// 数据目录：优先用隐藏目录 ~/.roster/，避免清理软件误删。
/// 首次启动依次从 ~/.vibe-coding-manage/、旧 Application Support 目录迁移。
static DEVELOPMENT_INSTANCE: OnceLock<bool> = OnceLock::new();

fn development_instance() -> bool {
    DEVELOPMENT_INSTANCE.get().copied().unwrap_or(false)
}

fn instance_data_dir(home: &Path, development: bool) -> PathBuf {
    home.join(if development {
        ".roster-dev"
    } else {
        ".roster"
    })
}

fn preferred_data_dir() -> PathBuf {
    instance_data_dir(
        &dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")),
        development_instance(),
    )
}

fn release_data_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".roster")
}

/// 本次进程实际使用的数据目录。正常是新隐藏目录；若首次迁移失败，则本次运行
/// 回退旧目录，避免加载空数据后又把空表写进新目录。下次启动仍会重试迁移。
static ACTIVE_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

pub(crate) fn data_dir() -> PathBuf {
    ACTIVE_DATA_DIR
        .get()
        .cloned()
        .unwrap_or_else(preferred_data_dir)
}

/// 更名前的隐藏目录（v1.2.13–v1.2.18）。
fn previous_hidden_data_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".vibe-coding-manage")
}

/// 更早的数据目录（清理软件常扫的 ~/Library/Application Support/）。
fn oldest_legacy_data_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("vibe-coding-manage"))
}

fn previous_data_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![previous_hidden_data_dir()];
    if let Some(oldest) = oldest_legacy_data_dir() {
        dirs.push(oldest);
    }
    dirs
}

fn copy_file_if_missing(src: &Path, dst: &Path) -> std::io::Result<()> {
    if dst.exists() {
        return Ok(());
    }
    let tmp = dst.with_extension("migrating");
    if tmp.exists() {
        fs::remove_file(&tmp)?;
    }
    fs::copy(src, &tmp)?;
    fs::rename(tmp, dst)
}

fn copy_dir_missing(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let source = entry.path();
        let target = dst.join(entry.file_name());
        let ty = entry.file_type()?;
        if ty.is_dir() {
            copy_dir_missing(&source, &target)?;
        } else if ty.is_file() {
            copy_file_if_missing(&source, &target)?;
        } else {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("迁移目录包含不支持的特殊文件：{}", source.display()),
            ));
        }
    }
    Ok(())
}

/// 从指定旧目录迁移到新目录。只有全部复制成功后才写完成标记；目录使用可重试的
/// 逐项复制而非 rename，迁移中断后可安全补齐，也始终保留旧目录作为恢复来源。
/// 核心文件包括 projects.json、servers.json、snippets.json、
/// term-themes.json、proxy-settings.json，以及 theme-images/、logs/ 和用量缓存。
fn migrate_legacy_data_between(old: &Path, new: &Path) -> std::io::Result<()> {
    let marker = new.join(".migrated-from-legacy");
    if marker.exists() {
        return Ok(());
    }
    fs::create_dir_all(new)?;
    copy_dir_missing(old, new)?;
    atomic_write(&marker, b"ok")
}

fn migrate_backup_dir_if_needed() {
    let new = preferred_data_dir().with_file_name("roster-backups");
    let old = previous_hidden_data_dir().with_file_name("vibe-coding-manage-backups");
    if !old.is_dir() || new.exists() {
        return;
    }
    if let Err(e) = copy_dir_missing(&old, &new) {
        crate::log_error!("迁移旧备份目录失败：{e}");
    }
}

/// 初始化进程级数据目录。迁移失败时继续使用旧目录，既不写完成标记，也不允许
/// 当前进程把空数据保存到新目录；下次启动会再次尝试迁移。
fn initialize_data_dir() -> PathBuf {
    let preferred = preferred_data_dir();
    if development_instance() {
        if let Err(error) = seed_development_projects(&release_data_dir(), &preferred) {
            crate::log_warn!("开发版项目列表初始化失败：{error}");
        }
        // Never migrate or fall back to production storage for a dev instance.
        return preferred;
    }
    if preferred.join(".migrated-from-legacy").exists() {
        migrate_backup_dir_if_needed();
        return preferred;
    }
    for old in previous_data_dirs() {
        if !old.is_dir() || old == preferred {
            continue;
        }
        return match migrate_legacy_data_between(&old, &preferred) {
            Ok(()) => {
                migrate_backup_dir_if_needed();
                preferred
            }
            Err(e) => {
                crate::log_error!(
                    "迁移旧数据目录失败，将继续使用旧目录 {}：{e}",
                    old.display()
                );
                old
            }
        };
    }
    preferred
}

/// 备份根目录：跟数据目录同级的 *独立* 目录。
/// 故意放在数据目录外面——一旦数据目录整体被清理工具删除/误删，
/// 备份仍然存活，可手动拷回恢复。
fn backup_root_dir() -> PathBuf {
    data_dir().with_file_name(if development_instance() {
        "roster-dev-backups"
    } else {
        "roster-backups"
    })
}

/// One-time read-only seed of the project list. Never import terminal layouts,
/// scheduled snippets, credentials or caches from the running production app.
fn seed_development_projects(release: &Path, development: &Path) -> Result<(), String> {
    fs::create_dir_all(development).map_err(|e| e.to_string())?;
    let marker = development.join(".seeded-projects");
    if marker.exists() {
        return Ok(());
    }
    let target = development.join("projects.json");
    let source = release.join("projects.json");
    if !target.exists() && source.exists() {
        let bytes = read_binary_file_bounded(&source, 8 * 1024 * 1024, "项目列表超过 8MB")?;
        let _: Vec<Project> = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        atomic_write(&target, &bytes).map_err(|e| e.to_string())?;
    }
    atomic_write(&marker, b"ok").map_err(|e| e.to_string())
}

/// 当前已存在的 3 个核心数据文件（仅返回磁盘上真实存在的）。
fn existing_data_files() -> Vec<(PathBuf, String)> {
    let f = |n: &str| data_dir().join(n);
    let pairs = [
        (f("projects.json"), "projects".to_string()),
        (f("snippets.json"), "snippets".to_string()),
    ];
    pairs.into_iter().filter(|(p, _)| p.exists()).collect()
}

/// 快照当前全部数据文件到 `backups/<YYYY-MM-DD>/`，保留最近 30 天。
/// 每天首次调用时才会真拷贝（同一天已有当日快照则跳过）。
fn snapshot_data_files() {
    let stamp = chrono::Local::now().format("%Y-%m-%d").to_string();
    let dir = backup_root_dir().join(&stamp);
    if dir.is_dir()
        && existing_data_files()
            .iter()
            .all(|(_, name)| dir.join(format!("{name}.json")).exists())
    {
        return; // 今日已有完整快照
    }
    if let Err(e) = fs::create_dir_all(&dir) {
        crate::log_warn!("创建每日备份目录失败：{e}");
        return;
    }
    for (path, name) in existing_data_files() {
        let dest = dir.join(format!("{name}.json"));
        if !dest.exists() {
            if let Err(e) = copy_file_if_missing(&path, &dest) {
                crate::log_warn!("备份 {:?} 失败：{e}", path.file_name().unwrap_or_default());
            }
        }
    }
    // 裁剪：只保留最近 30 天
    if let Ok(read) = fs::read_dir(backup_root_dir()) {
        let mut days: Vec<PathBuf> = read
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.is_dir())
            .collect();
        days.sort();
        while days.len() > 30 {
            let oldest = days.remove(0);
            let _ = fs::remove_dir_all(oldest);
        }
    }
}

/// 备份某数据文件（覆盖写之前调用）：把现有文件拷贝为 `<name>.prev.json`，
/// 只保留最近一份，防止上一次「正常」的数据被空/坏数据盖掉后无法找回。
fn backup_prev(path: &Path, name: &str) {
    if path.exists() {
        let dest = path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(format!("{name}.prev.json"));
        let result = fs::read(path).and_then(|data| atomic_write(&dest, &data));
        if let Err(e) = result {
            crate::log_warn!("创建 {name}.prev.json 失败：{e}");
        }
    }
}

/// 加载 JSON 数据。解析失败时把损坏文件备份成 `*.bad`（避免随后的保存把它覆盖、
/// 导致可恢复的数据彻底丢失），再返回默认空值。空文件视为默认值、不报错。
pub(crate) fn load_json_or_backup<T: serde::de::DeserializeOwned + Default>(path: &PathBuf) -> T {
    if !path.exists() {
        return T::default();
    }
    let Some(data) = read_regular_text_capped(path, MAX_STATE_JSON_SIZE) else {
        crate::log_error!(
            "读取 {:?} 失败：不是普通文件或超过 {} MiB 上限",
            path.file_name().unwrap_or_default(),
            MAX_STATE_JSON_SIZE / 1024 / 1024
        );
        return T::default();
    };
    if data.trim().is_empty() {
        return T::default();
    }
    match serde_json::from_str::<T>(&data) {
        Ok(v) => v,
        Err(e) => {
            // 带时间戳命名，避免二次损坏覆盖掉上一份含可恢复数据的备份
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
            let bad = path.with_extension(format!("{stamp}.bad"));
            let _ = fs::copy(path, &bad);
            crate::log_error!(
                "解析 {:?} 失败：{e}；已备份损坏文件到 {:?}",
                path.file_name().unwrap_or_default(),
                bad.file_name().unwrap_or_default()
            );
            T::default()
        }
    }
}

impl AppState {
    fn new(data_dir: &Path) -> Self {
        fs::create_dir_all(data_dir).ok();
        // 数据目录含代理凭据、日志与项目路径：收紧到仅本人可访问（失败不阻断启动）。
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(data_dir, fs::Permissions::from_mode(0o700));
        }
        snapshot_data_files();

        let data_path = data_dir.join("projects.json");
        let projects: Vec<Project> = load_json_or_backup(&data_path);

        let snippet_path = data_dir.join("snippets.json");
        let snippets = load_json_or_backup(&snippet_path);

        Self {
            projects,
            snippets,
            data_path,
            snippet_path,
        }
    }

    fn save_projects_value(&self, projects: &[Project]) -> Result<(), String> {
        let data = serde_json::to_string_pretty(projects).map_err(|e| e.to_string())?;
        backup_prev(&self.data_path, "projects");
        atomic_write(&self.data_path, data.as_bytes()).map_err(|e| {
            crate::log_error!("写 projects.json 失败：{e}");
            e.to_string()
        })
    }

    fn save_snippets_value(&self, snippets: &[Snippet]) -> Result<(), String> {
        let data = serde_json::to_string_pretty(snippets).map_err(|e| e.to_string())?;
        backup_prev(&self.snippet_path, "snippets");
        atomic_write(&self.snippet_path, data.as_bytes()).map_err(|e| {
            crate::log_error!("写 snippets.json 失败：{e}");
            e.to_string()
        })
    }
}

/// 对话工作台只能用已保存项目的 ID 定位目录，不能信任前端传来的路径。
fn saved_project_path(projects: &[Project], project_id: &str) -> Result<String, String> {
    projects
        .iter()
        .find(|project| project.id == project_id)
        .map(|project| project.local_path.clone())
        .ok_or_else(|| "找不到这个项目，请刷新后重试".to_string())
}

#[tauri::command]
fn get_projects(state: State<Mutex<AppState>>) -> Result<Vec<Project>, String> {
    let state = state.lock().map_err(|e| e.to_string())?;
    Ok(state.projects.clone())
}

// Tauri IPC 直接按前端表单字段解包，保留具名参数可避免额外嵌套和协议变更。
#[allow(clippy::too_many_arguments)]
#[tauri::command]
fn add_project(
    state: State<Mutex<AppState>>,
    name: String,
    local_path: String,
    remote_url: String,
    description: String,
    machine: Option<String>,
    server_id: Option<String>,
    group: String,
) -> Result<Project, String> {
    let mut state = state.lock().map_err(|e| e.to_string())?;

    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let project = Project {
        id: Uuid::new_v4().to_string(),
        name,
        local_path,
        remote_url,
        description,
        machine: machine.unwrap_or_default(),
        server_id: server_id.unwrap_or_default(),
        group,
        created_at: now.clone(),
        updated_at: now,
    };

    let mut projects = state.projects.clone();
    projects.push(project.clone());
    state.save_projects_value(&projects)?;
    state.projects = projects;

    Ok(project)
}

// Tauri IPC 直接按前端表单字段解包，保留具名参数可避免额外嵌套和协议变更。
#[allow(clippy::too_many_arguments)]
#[tauri::command]
fn update_project(
    state: State<Mutex<AppState>>,
    id: String,
    name: String,
    local_path: String,
    remote_url: String,
    description: String,
    machine: Option<String>,
    server_id: Option<String>,
    group: String,
) -> Result<Project, String> {
    let mut state = state.lock().map_err(|e| e.to_string())?;

    let index = state
        .projects
        .iter()
        .position(|p| p.id == id)
        .ok_or_else(|| "Project not found".to_string())?;

    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let existing = &state.projects[index];
    let project = Project {
        id: id.clone(),
        name,
        local_path,
        remote_url,
        description,
        machine: machine.unwrap_or_else(|| existing.machine.clone()),
        server_id: server_id.unwrap_or_else(|| existing.server_id.clone()),
        group,
        created_at: existing.created_at.clone(),
        updated_at: now,
    };

    let mut projects = state.projects.clone();
    projects[index] = project.clone();
    state.save_projects_value(&projects)?;
    state.projects = projects;

    Ok(project)
}

#[tauri::command]
fn delete_project(state: State<Mutex<AppState>>, id: String) -> Result<(), String> {
    let mut state = state.lock().map_err(|e| e.to_string())?;
    let mut projects = state.projects.clone();
    projects.retain(|p| p.id != id);
    state.save_projects_value(&projects)?;
    state.projects = projects;
    Ok(())
}

/// 重命名分组：把该组下所有项目的 group 字段批量改名（分组无独立实体，靠 group 字段聚合）。
#[tauri::command]
fn rename_group(state: State<Mutex<AppState>>, old: String, new: String) -> Result<(), String> {
    let mut state = state.lock().map_err(|e| e.to_string())?;
    let mut projects = state.projects.clone();
    for p in &mut projects {
        if p.group == old {
            p.group = new.clone();
        }
    }
    state.save_projects_value(&projects)?;
    state.projects = projects;
    Ok(())
}

fn background_command(program: &str) -> std::process::Command {
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// 验证文件树/预览/打开目录的目标路径必须位于已保存项目或当前活跃终端目录内，
/// 返回 `(canonical_root, canonical_target)`，防止主 WebView 越界访问任意系统路径。
fn scoped_workspace_path(
    app_state: &AppState,
    term_state: &TerminalState,
    path: &str,
) -> Result<(PathBuf, PathBuf), String> {
    let target = fs::canonicalize(Path::new(path)).map_err(|e| e.to_string())?;
    let mut roots: Vec<PathBuf> = app_state
        .projects
        .iter()
        .filter_map(|project| fs::canonicalize(&project.local_path).ok())
        .collect();
    if let Ok(metas) = term_state.hub.metas.lock() {
        let home = dirs::home_dir().and_then(|h| fs::canonicalize(h).ok());
        for meta in metas.values() {
            if meta.cwd.trim().is_empty() {
                continue;
            }
            if let Ok(canon) = fs::canonicalize(&meta.cwd) {
                // 不把整个家目录或文件系统根当作宽松访问白名单。
                if canon.parent().is_none() || home.as_ref().is_some_and(|h| h == &canon) {
                    continue;
                }
                if !roots.contains(&canon) {
                    roots.push(canon);
                }
            }
        }
    }
    if let Some(root) = roots
        .into_iter()
        .find(|root| target == *root || target.starts_with(root))
    {
        Ok((root, target))
    } else {
        Err("只能访问已保存项目或活跃终端工作区内的路径".into())
    }
}

#[tauri::command]
async fn open_folder(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
) -> Result<(), String> {
    let (_, target) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    if !target.is_dir() {
        return Err("只能打开存在的文件夹".into());
    }
    tauri::async_runtime::spawn_blocking(move || opener::open(&target).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_folder_dialog() -> Result<String, String> {
    let folder = rfd::FileDialog::new()
        .set_title("选择项目文件夹")
        .pick_folder()
        .ok_or_else(|| "未选择文件夹".to_string())?;

    Ok(folder.to_string_lossy().to_string())
}

#[tauri::command]
fn get_snippets(state: State<Mutex<AppState>>) -> Result<Vec<Snippet>, String> {
    let state = state.lock().map_err(|e| e.to_string())?;
    Ok(state.snippets.clone())
}

/// 整表保存（前端管理增删改后回写）。给缺 id / created_at 的项补齐。
#[tauri::command]
fn save_snippets(
    state: State<Mutex<AppState>>,
    snippets: Vec<Snippet>,
) -> Result<Vec<Snippet>, String> {
    let mut state = state.lock().map_err(|e| e.to_string())?;
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let snippets: Vec<Snippet> = snippets
        .into_iter()
        .map(|mut s| {
            if s.id.is_empty() {
                s.id = Uuid::new_v4().to_string();
            }
            if s.created_at.is_empty() {
                s.created_at = now.clone();
            }
            s
        })
        .collect();
    state.save_snippets_value(&snippets)?;
    state.snippets = snippets.clone();
    Ok(snippets)
}

// ===== 终端 DIY 主题：整表读写 term-themes.json（仿片段库），背景图拷入 appdata/theme-images/ =====

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermTheme {
    pub id: String,
    pub name: String,
    /// 基础配色 key：guofeng / sakura / neon-rain / classic / homebrew（xterm 调色板来源）
    pub base: String,
    /// 背景图："" 无图；"builtin:<path>" 内置资源；"file:<name>" 用户上传（appdata/theme-images/）
    #[serde(default)]
    pub image: String,
    /// 遮罩浓度 0~0.7
    #[serde(default)]
    pub dim: f64,
    /// 遮罩色 "r, g, b"
    #[serde(default)]
    pub tint: String,
    /// 是否启用与 base 对应的主题点击粒子特效
    #[serde(default)]
    pub click_fx: bool,
    /// 菜单缩略图标路径（""=菜单用背景图缩略图兜底）。预装主题用它保留专属图标。
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub created_at: String,
}

fn term_theme_path() -> PathBuf {
    data_dir().join("term-themes.json")
}

/// 主题表不在 AppState 里（那是项目/服务器数据），整表读改写仍需互斥，
/// 避免两次并发保存都基于旧快照，后完成的一次覆盖先完成的修改。
struct TermThemeLock(Mutex<()>);

fn theme_image_dir() -> PathBuf {
    data_dir().join("theme-images")
}

#[tauri::command]
fn get_term_themes(lock: State<TermThemeLock>) -> Result<Vec<TermTheme>, String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    Ok(load_json_or_backup(&term_theme_path()))
}

/// 整表保存（前端管理增删改后回写）。给缺 id / created_at 的项补齐。
#[tauri::command]
fn save_term_themes(
    lock: State<TermThemeLock>,
    themes: Vec<TermTheme>,
) -> Result<Vec<TermTheme>, String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let themes: Vec<TermTheme> = themes
        .into_iter()
        .map(|mut t| {
            if t.id.is_empty() {
                t.id = Uuid::new_v4().to_string();
            }
            if t.created_at.is_empty() {
                t.created_at = now.clone();
            }
            t
        })
        .collect();
    let data = serde_json::to_string_pretty(&themes).map_err(|e| e.to_string())?;
    atomic_write(&term_theme_path(), data.as_bytes()).map_err(|e| {
        crate::log_error!("写 term-themes.json 失败：{e}");
        e.to_string()
    })?;
    Ok(themes)
}

/// 选一张背景图并拷入 appdata/theme-images/（原图不动），返回存储文件名。
#[tauri::command]
fn pick_theme_image() -> Result<Option<String>, String> {
    let Some(src) = rfd::FileDialog::new()
        .set_title("选择主题背景图")
        .add_filter("图片", &["png", "jpg", "jpeg", "webp"])
        .pick_file()
    else {
        return Ok(None);
    };
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let dir = theme_image_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("创建主题图目录失败：{e}"))?;
    let name = format!("{}.{ext}", Uuid::new_v4());
    let bytes = read_binary_file_bounded(&src, MAX_THEME_IMAGE_SIZE, "主题图片过大（>16MB）")?;
    atomic_write(&dir.join(&name), &bytes).map_err(|e| format!("拷贝背景图失败：{e}"))?;
    crate::log_info!("主题背景图已导入：{name}（来自 {src:?}）");
    Ok(Some(name))
}

fn is_safe_theme_image_name(name: &str) -> bool {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains(':') {
        return false;
    }
    let mut comps = Path::new(name).components();
    matches!(
        (comps.next(), comps.next()),
        (Some(std::path::Component::Normal(_)), None)
    )
}

/// 读取已导入的主题背景图，返回 data URL（前端直接用作 background-image）。
#[tauri::command]
async fn load_theme_image(name: String) -> Result<String, String> {
    // 防目录穿越与 Windows 盘符前缀（如 `D:foo.png`）：只允许单个普通文件名
    if !is_safe_theme_image_name(&name) {
        return Err("非法文件名".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = theme_image_dir().join(&name);
        let bytes = read_binary_file_bounded(&path, MAX_THEME_IMAGE_SIZE, "主题图片过大（>16MB）")
            .map_err(|e| format!("读取背景图失败：{e}"))?;
        let mime = match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            _ => "image/png",
        };
        use base64::Engine as _;
        Ok(format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedProject {
    pub name: String,
    pub path: String,
    pub remote_url: String,
    pub group: String,
}

#[tauri::command]
async fn scan_directory(path: String) -> Result<Vec<ScannedProject>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = std::path::Path::new(&path);
        if !dir.is_dir() {
            return Err("路径不是目录".to_string());
        }

        let dir_name = dir
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();

        let mut results = Vec::new();

        // 检查当前目录是否本身就是 git 仓库
        if dir.join(".git").exists() {
            let remote = read_git_remote(dir);
            results.push(ScannedProject {
                name: dir_name.clone(),
                path: dir.to_string_lossy().to_string(),
                remote_url: remote,
                group: String::new(),
            });
            return Ok(results);
        }

        // 扫描子目录
        let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let entry_path = entry.path();
            if !entry_path.is_dir() {
                continue;
            }
            // 跳过隐藏目录
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            if entry_path.join(".git").exists() {
                let remote = read_git_remote(&entry_path);
                results.push(ScannedProject {
                    name,
                    path: entry_path.to_string_lossy().to_string(),
                    remote_url: remote,
                    group: dir_name.clone(),
                });
            }
        }

        results.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn read_git_remote(repo_path: &std::path::Path) -> String {
    let config_path = repo_path.join(".git").join("config");
    let content = match read_regular_text_capped(&config_path, MAX_SUMMARY_TEXT_SIZE) {
        Some(c) => c,
        None => return String::new(),
    };
    // 简单解析 git config 找 remote "origin" 的 url
    let mut in_origin = false;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed == "[remote \"origin\"]" {
            in_origin = true;
            continue;
        }
        if in_origin && trimmed.starts_with('[') {
            break;
        }
        if in_origin {
            if let Some(url) = trimmed.strip_prefix("url = ") {
                return url.trim().to_string();
            }
            if let Some(url) = trimmed.strip_prefix("url=") {
                return url.trim().to_string();
            }
        }
    }
    String::new()
}

#[tauri::command]
fn open_pick_directory() -> Result<String, String> {
    let dir = rfd::FileDialog::new()
        .set_title("选择要扫描的目录")
        .pick_folder()
        .ok_or_else(|| "未选择目录".to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

// ========== 文件树 / 文件预览 ==========

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntryInfo {
    name: String,
    path: String,
    is_dir: bool,
}

/// 列出目录直接子项（懒加载用），目录在前、再按名称不区分大小写排序。
fn list_dir_entries(dir: &Path) -> Result<Vec<DirEntryInfo>, String> {
    if !dir.is_dir() {
        return Err("路径不是目录".to_string());
    }
    let mut result = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        // 符号链接一律不列出：顺着链接能翻到项目外（对话工作台的
        // project_files 也是同样口径）。
        match entry.file_type() {
            Ok(kind) if kind.is_symlink() => continue,
            Ok(_) => {}
            Err(_) => continue,
        }
        let p = entry.path();
        result.push(DirEntryInfo {
            name: entry.file_name().to_string_lossy().to_string(),
            path: p.to_string_lossy().to_string(),
            is_dir: p.is_dir(),
        });
    }
    result.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(result)
}

#[tauri::command]
async fn list_dir(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
) -> Result<Vec<DirEntryInfo>, String> {
    let (_, target) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    tauri::async_runtime::spawn_blocking(move || list_dir_entries(&target))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Default)]
struct EditorExitGuard {
    allow_exit: AtomicBool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileContent {
    content: String,
    truncated: bool,
    size: u64,
    editable: bool,
    edit_reason: Option<String>,
    line_ending: String,
    utf8_bom: bool,
}

const MAX_TEXT_FILE_SIZE: u64 = 1024 * 1024;
const MAX_IMAGE_FILE_SIZE: u64 = 16 * 1024 * 1024;
const MAX_PDF_FILE_SIZE: u64 = 32 * 1024 * 1024;
const MAX_THEME_IMAGE_SIZE: u64 = 16 * 1024 * 1024;

fn split_utf8_bom(bytes: &[u8]) -> (bool, &[u8]) {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        (true, &bytes[3..])
    } else {
        (false, bytes)
    }
}

fn detect_line_ending(text: &str) -> String {
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count().saturating_sub(crlf);
    let cr = text.matches('\r').count().saturating_sub(crlf);
    let kinds = usize::from(crlf > 0) + usize::from(lf > 0) + usize::from(cr > 0);
    if kinds > 1 {
        "mixed"
    } else if crlf > 0 {
        "crlf"
    } else if cr > 0 {
        "cr"
    } else {
        "lf"
    }
    .to_string()
}

/// 从同一个已打开的文件句柄读取，最多保留 `limit` 字节；额外读取 1 字节用来
/// 捕获“检查大小后文件又增长”的竞争，避免对变化中的文件进行无界分配。
fn read_file_bounded(p: &Path, limit: u64) -> Result<(Vec<u8>, u64, bool), String> {
    let file = fs::File::open(p).map_err(|e| e.to_string())?;
    let metadata_size = file.metadata().map_err(|e| e.to_string())?.len();
    let mut bytes = Vec::with_capacity((metadata_size.min(limit) as usize).saturating_add(1));
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    let observed_size = metadata_size.max(bytes.len() as u64);
    let truncated = observed_size > limit || bytes.len() as u64 > limit;
    if bytes.len() as u64 > limit {
        bytes.truncate(limit as usize);
    }
    Ok((bytes, observed_size, truncated))
}

/// 从同一个已打开句柄完成类型、大小检查和有界读取，避免 metadata 与 fs::read
/// 之间文件被替换或增长，绕过预览内存上限。
fn read_binary_file_bounded(p: &Path, limit: u64, too_large: &str) -> Result<Vec<u8>, String> {
    // 先查类型再 open：直接 open 一个 FIFO 会阻塞在打开上（没有写端时永不返回），
    // 把 IPC 线程挂死。symlink_metadata 不跟随符号链接，只放行普通文件。
    let precheck = fs::symlink_metadata(p).map_err(|e| e.to_string())?;
    if !precheck.file_type().is_file() {
        return Err("不是文件".to_string());
    }
    let file = fs::File::open(p).map_err(|e| e.to_string())?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err("不是文件".to_string());
    }
    if metadata.len() > limit {
        return Err(too_large.to_string());
    }
    let mut bytes = Vec::with_capacity(metadata.len().min(limit) as usize + 1);
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit {
        return Err(too_large.to_string());
    }
    Ok(bytes)
}

const MAX_STATE_JSON_SIZE: u64 = 16 * 1024 * 1024;
const MAX_SUMMARY_TEXT_SIZE: u64 = 512 * 1024;

/// 内部辅助读取（CLAUDE.md 摘要、项目 settings、git config、状态 JSON 等）：
/// 拒绝符号链接与非普通文件，超过上限按读取失败处理。项目目录来自任意仓库，
/// 不能让它决定我们要分配多少内存（FIFO 还会把线程挂住）。
fn read_regular_text_capped(path: &Path, limit: u64) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() > limit {
        return None;
    }
    let file = fs::File::open(path).ok()?;
    let mut bytes = Vec::with_capacity(meta.len().min(limit) as usize + 1);
    file.take(limit + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > limit {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn read_text_file(p: &Path) -> Result<FileContent, String> {
    if !p.is_file() {
        return Err("不是文件".to_string());
    }
    let (bytes, size, truncated) = read_file_bounded(p, MAX_TEXT_FILE_SIZE)?;
    if bytes.contains(&0) {
        return Err("二进制文件，无法预览".to_string());
    }
    let (utf8_bom, text_bytes) = split_utf8_bom(&bytes);
    let utf8 = std::str::from_utf8(text_bytes);
    let read_only = fs::metadata(p)
        .map_err(|e| e.to_string())?
        .permissions()
        .readonly();
    let content = String::from_utf8_lossy(text_bytes).to_string();
    let line_ending = detect_line_ending(&content);
    let edit_reason = if truncated {
        Some("文件超过 1MB，只能预览前 1MB".to_string())
    } else if utf8.is_err() {
        Some("文件不是 UTF-8 编码，为避免损坏仅支持预览".to_string())
    } else if line_ending == "mixed" {
        Some("文件包含混合换行符，为避免整文件换行格式被改写，仅支持预览".to_string())
    } else if read_only {
        Some("文件为只读，无法保存修改".to_string())
    } else {
        None
    };
    Ok(FileContent {
        line_ending,
        content,
        truncated,
        size,
        editable: edit_reason.is_none(),
        edit_reason,
        utf8_bom,
    })
}

/// 读取文本文件内容预览：>1MB 截断，含 NUL 字节判为二进制拒绝。
/// 可编辑性、换行符和 UTF-8 BOM 一并返回，前端保存时据此保持原格式。
#[tauri::command]
async fn read_file(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
) -> Result<FileContent, String> {
    let (_, target) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    tauri::async_runtime::spawn_blocking(move || read_text_file(&target))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "macos")]
fn copy_file_metadata(path: &Path, temp: &tempfile::NamedTempFile) -> Result<(), String> {
    use std::os::fd::AsRawFd;

    let source = fs::File::open(path).map_err(|e| e.to_string())?;
    // COPYFILE_METADATA 包含 stat、ACL 与扩展属性；随后写入正文会自然刷新 mtime。
    let result = unsafe {
        libc::fcopyfile(
            source.as_raw_fd(),
            temp.as_file().as_raw_fd(),
            std::ptr::null_mut(),
            libc::COPYFILE_METADATA,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(format!(
            "无法保留文件元数据，已停止保存: {}",
            std::io::Error::last_os_error()
        ))
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn copy_file_metadata(path: &Path, temp: &tempfile::NamedTempFile) -> Result<(), String> {
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::MetadataExt;
    use xattr::FileExt;

    let source = fs::File::open(path).map_err(|e| e.to_string())?;
    let metadata = source.metadata().map_err(|e| e.to_string())?;
    let temp_meta = temp.as_file().metadata().map_err(|e| e.to_string())?;
    if temp_meta.uid() != metadata.uid() || temp_meta.gid() != metadata.gid() {
        let result =
            unsafe { libc::fchown(temp.as_file().as_raw_fd(), metadata.uid(), metadata.gid()) };
        if result != 0 {
            return Err(format!(
                "无法保留文件所有者或用户组，已停止保存: {}",
                std::io::Error::last_os_error()
            ));
        }
    }
    // fchown 可能清除 setuid/setgid 位，因此所有者复制后再恢复完整权限。
    temp.as_file()
        .set_permissions(metadata.permissions())
        .map_err(|e| format!("无法保留文件权限，已停止保存: {e}"))?;
    let xattrs = match source.list_xattr() {
        Ok(list) => Some(list),
        Err(e) if matches!(e.raw_os_error(), Some(libc::EOPNOTSUPP | libc::ENOTSUP)) => None,
        Err(e) => return Err(format!("无法读取文件扩展属性，已停止保存: {e}")),
    };
    if let Some(names) = xattrs {
        for name in names {
            // 非特权进程仅复制 user.* 扩展属性，跳过 security.selinux 等内核命名空间，避免 SELinux 上保存失败。
            if !name.to_string_lossy().starts_with("user.") {
                continue;
            }
            if let Some(value) = source
                .get_xattr(&name)
                .map_err(|e| format!("无法读取文件扩展属性，已停止保存: {e}"))?
            {
                if let Err(e) = temp.as_file().set_xattr(&name, &value) {
                    if !matches!(e.raw_os_error(), Some(libc::EOPNOTSUPP | libc::ENOTSUP)) {
                        return Err(format!("无法保留文件扩展属性，已停止保存: {e}"));
                    }
                }
            }
        }
    }
    Ok(())
}

#[cfg(windows)]
fn copy_file_metadata(_path: &Path, _temp: &tempfile::NamedTempFile) -> Result<(), String> {
    // ReplaceFileW 会在最终替换时继承目标文件的 ACL、属性和命名流。
    Ok(())
}

#[cfg(not(any(unix, windows)))]
fn copy_file_metadata(path: &Path, temp: &tempfile::NamedTempFile) -> Result<(), String> {
    let permissions = fs::metadata(path).map_err(|e| e.to_string())?.permissions();
    temp.as_file()
        .set_permissions(permissions)
        .map_err(|e| format!("无法保留文件权限，已停止保存: {e}"))
}

#[cfg(windows)]
fn persist_temp_file(temp: tempfile::NamedTempFile, path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;

    let temp_path = temp.into_temp_path();
    let target_wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let temp_wide: Vec<u16> = temp_path.as_os_str().encode_wide().chain(Some(0)).collect();
    let result = unsafe {
        ReplaceFileW(
            target_wide.as_ptr(),
            temp_wide.as_ptr(),
            std::ptr::null(),
            0,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if result == 0 {
        Err(format!("替换文件失败: {}", std::io::Error::last_os_error()))
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn persist_temp_file(temp: tempfile::NamedTempFile, path: &Path) -> Result<(), String> {
    temp.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

/// 同目录临时文件落盘后再替换目标：避免崩溃时只留下半截内容，并尽可能完整
/// 保留原文件的权限、所有者、ACL、扩展属性及平台元数据。
pub(crate) fn atomic_replace_file(
    path: &Path,
    data: &[u8],
    expected_current: &[u8],
) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "无法确定文件所在目录".to_string())?;
    let mut temp = tempfile::Builder::new()
        .prefix(".vcm-edit-")
        .tempfile_in(parent)
        .map_err(|e| e.to_string())?;
    copy_file_metadata(path, &temp)?;
    temp.as_file_mut()
        .write_all(data)
        .map_err(|e| e.to_string())?;
    temp.as_file_mut().sync_all().map_err(|e| e.to_string())?;
    // 临时文件准备期间目标仍可能被外部改动，替换前再核对一次以缩小竞争窗口。
    let (latest, _, latest_truncated) = read_file_bounded(path, MAX_TEXT_FILE_SIZE)?;
    if latest_truncated || latest != expected_current {
        return Err("文件已被其他程序修改；为避免覆盖，请取消编辑后重新打开".to_string());
    }
    persist_temp_file(temp, path)?;
    // Unix 上再同步目录项；不支持目录 fsync 的平台无需阻止正常保存。
    #[cfg(unix)]
    {
        let _ = fs::File::open(parent).and_then(|dir| dir.sync_all());
    }
    Ok(())
}

/// 保存 UTF-8 文本文件。保存前和原子替换前逐字节核对打开时的内容，尽力检测
/// 终端、Git 或其他编辑器在此期间写入的新版本。
fn write_text_file(
    target: &Path,
    content: String,
    expected_content: String,
    utf8_bom: bool,
) -> Result<FileContent, String> {
    if !target.is_file() {
        return Err("不是文件".to_string());
    }
    let metadata = fs::metadata(target).map_err(|e| e.to_string())?;
    if metadata.len() > MAX_TEXT_FILE_SIZE {
        return Err("文件超过 1MB，不能在应用内编辑".to_string());
    }
    if metadata.permissions().readonly() {
        return Err("文件为只读，无法保存修改".to_string());
    }

    let (current_bytes, _, current_truncated) = read_file_bounded(target, MAX_TEXT_FILE_SIZE)?;
    if current_truncated {
        return Err("文件超过 1MB，不能在应用内编辑".to_string());
    }
    if current_bytes.contains(&0) {
        return Err("二进制文件不能作为文本保存".to_string());
    }
    let (current_bom, current_text_bytes) = split_utf8_bom(&current_bytes);
    let current_text = std::str::from_utf8(current_text_bytes)
        .map_err(|_| "文件已变为非 UTF-8 编码，已停止保存".to_string())?;
    if current_bom != utf8_bom || current_text != expected_content {
        return Err("文件已被其他程序修改；为避免覆盖，请取消编辑后重新打开".to_string());
    }
    if content.as_bytes().contains(&0) {
        return Err("文本内容不能包含 NUL 字节".to_string());
    }

    let mut encoded = Vec::with_capacity(content.len() + usize::from(utf8_bom) * 3);
    if utf8_bom {
        encoded.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    }
    encoded.extend_from_slice(content.as_bytes());
    if encoded.len() as u64 > MAX_TEXT_FILE_SIZE {
        return Err("编辑后的文件超过 1MB，未保存".to_string());
    }

    atomic_replace_file(target, &encoded, &current_bytes)?;
    read_text_file(target)
}

#[tauri::command]
async fn write_file(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
    content: String,
    expected_content: String,
    utf8_bom: bool,
) -> Result<FileContent, String> {
    let (_, target) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        write_text_file(&target, content, expected_content, utf8_bom)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn confirm_app_exit(app: AppHandle, state: State<'_, EditorExitGuard>) {
    state.allow_exit.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// 原生窗口关闭会在窗口销毁后触发应用 ExitRequested。先由前端用本地编辑器状态
/// 做完判断，再放行这一次退出，避免异步 dirty IPC 与 Cmd+Q 之间的竞态。
#[tauri::command]
fn confirm_window_close(state: State<'_, EditorExitGuard>) {
    state.allow_exit.store(true, Ordering::SeqCst);
}

fn read_opened_file_bounded(
    file: fs::File,
    limit: u64,
    too_large: &str,
) -> Result<Vec<u8>, String> {
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err("不是文件".to_string());
    }
    if metadata.len() > limit {
        return Err(too_large.to_string());
    }
    let mut bytes = Vec::with_capacity(metadata.len().min(limit) as usize + 1);
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit {
        return Err(too_large.to_string());
    }
    Ok(bytes)
}

/// 读取图片文件 → base64 data URL（供 <img> 直接显示）。>16MB 拒绝，仅允许已登记工作区内图片后缀。
#[tauri::command]
async fn read_image(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
) -> Result<String, String> {
    let (root, target) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let ext = target
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let mime = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "bmp" => "image/bmp",
            "ico" => "image/x-icon",
            "svg" => "image/svg+xml",
            "avif" => "image/avif",
            _ => return Err("不支持的图片格式".into()),
        };
        let file = safe_file::open_project_regular_file(&root, &target)?;
        let bytes = read_opened_file_bounded(file, MAX_IMAGE_FILE_SIZE, "图片过大（>16MB）")?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        Ok(format!("data:{};base64,{}", mime, b64))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 读取工作区内二进制文件 → base64（供前端转 Blob 显示，如 PDF）。>32MB 拒绝。
#[tauri::command]
async fn read_binary_base64(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
) -> Result<String, String> {
    let (root, target) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let file = safe_file::open_project_regular_file(&root, &target)?;
        let bytes = read_opened_file_bounded(file, MAX_PDF_FILE_SIZE, "文件过大（>32MB）")?;
        Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_project_video(
    state: State<'_, Mutex<AppState>>,
    previews: State<'_, video_preview::VideoPreviews>,
    project_id: String,
    path: String,
) -> Result<video_preview::VideoSource, String> {
    let project = {
        let state = state.lock().map_err(|_| "项目状态不可用")?;
        saved_project_path(&state.projects, &project_id)?
    };
    previews.open(project, path).await
}

#[tauri::command]
fn close_project_video(previews: State<'_, video_preview::VideoPreviews>, token: String) {
    previews.close(&token);
}

/// 把工作区内的文件/子文件夹移到系统废纸篓（禁止误删项目根目录）。
#[tauri::command]
async fn trash_path(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
) -> Result<(), String> {
    let (root, target) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    if target == root {
        return Err("不能把项目根目录移到废纸篓".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if !target.exists() {
            return Err("路径不存在".to_string());
        }
        trash::delete(&target).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ========== 项目 Git 状态徽标 ==========

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitStatus {
    path: String,
    /// 是否是 git 仓库
    is_repo: bool,
    /// 当前分支名（detached 时为 "(detached)"）
    branch: String,
    /// 相对上游领先 / 落后的提交数
    ahead: u32,
    behind: u32,
    /// 已追踪文件的改动数（暂存 + 未暂存 + 冲突）
    changed: u32,
    /// 未追踪文件数
    untracked: u32,
    /// 工作区是否有改动
    dirty: bool,
    /// 执行 git 出错（如 git 不在 PATH）
    error: bool,
}

impl GitStatus {
    fn empty(path: String) -> Self {
        GitStatus {
            path,
            is_repo: false,
            branch: String::new(),
            ahead: 0,
            behind: 0,
            changed: 0,
            untracked: 0,
            dirty: false,
            error: false,
        }
    }
}

fn has_git_ancestor(dir: &Path) -> bool {
    let mut cur = Some(dir);
    while let Some(p) = cur {
        if p.join(".git").exists() {
            return true;
        }
        cur = p.parent();
    }
    false
}

/// 扫描单个仓库的 git 状态与改动文件列表。
/// 用 `--no-optional-locks status --porcelain=v2 --branch` 一次拿全，避免和终端里的 git 写命令争抢 `.git/index.lock`。
fn git_status_and_files(path: &str) -> (GitStatus, Vec<ChangedFile>, u32) {
    let mut st = GitStatus::empty(path.to_string());
    let mut files = Vec::new();
    let mut total_files = 0usize;
    let p = std::path::Path::new(path);
    if !p.is_dir() || !has_git_ancestor(p) {
        return (st, files, 0);
    }
    st.is_repo = true;
    let out = background_command("git")
        .arg("-C")
        .arg(path)
        .args([
            "--no-optional-locks",
            "-c",
            "core.quotePath=false",
            "status",
            "--porcelain=v2",
            "--branch",
        ])
        .output();
    let out = match out {
        Ok(o) if o.status.success() => o,
        _ => {
            st.error = true;
            return (st, files, 0);
        }
    };
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("# branch.head ") {
            st.branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for tok in rest.split_whitespace() {
                if let Some(n) = tok.strip_prefix('+') {
                    st.ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = tok.strip_prefix('-') {
                    st.behind = n.parse().unwrap_or(0);
                }
            }
        } else if let Some(rest) = line.strip_prefix("1 ") {
            st.changed += 1;
            total_files += 1;
            if files.len() < 100 {
                // `1 XY sub mH mI mW hH hI <path>`（第 8 个空格后为完整路径，支持含空格文件名）
                let mut parts = rest.splitn(8, ' ');
                let xy = parts.next().unwrap_or("M").replace('.', "");
                if let Some(rel) = parts.nth(6) {
                    files.push(ChangedFile {
                        status: if xy.is_empty() { "M".into() } else { xy },
                        path: rel.to_string(),
                    });
                }
            }
        } else if let Some(rest) = line.strip_prefix("2 ") {
            st.changed += 1;
            total_files += 1;
            if files.len() < 100 {
                // `2 XY sub mH mI mW hH hI Xscore <path>\t<origPath>`
                let mut parts = rest.splitn(9, ' ');
                let xy = parts.next().unwrap_or("R").replace('.', "");
                if let Some(paths) = parts.nth(7) {
                    let rel = paths.split('\t').next().unwrap_or(paths);
                    files.push(ChangedFile {
                        status: if xy.is_empty() { "R".into() } else { xy },
                        path: rel.to_string(),
                    });
                }
            }
        } else if let Some(rest) = line.strip_prefix("u ") {
            st.changed += 1;
            total_files += 1;
            if files.len() < 100 {
                let mut parts = rest.splitn(10, ' ');
                let xy = parts.next().unwrap_or("U").replace('.', "");
                if let Some(rel) = parts.nth(8) {
                    files.push(ChangedFile {
                        status: if xy.is_empty() { "U".into() } else { xy },
                        path: rel.to_string(),
                    });
                }
            }
        } else if let Some(rel) = line.strip_prefix("? ") {
            st.untracked += 1;
            total_files += 1;
            if files.len() < 100 {
                files.push(ChangedFile {
                    status: "??".into(),
                    path: rel.to_string(),
                });
            }
        }
    }
    st.dirty = st.changed > 0 || st.untracked > 0;
    let more = total_files.saturating_sub(files.len()) as u32;
    (st, files, more)
}

fn git_status_one(path: &str) -> GitStatus {
    git_status_and_files(path).0
}

/// 取某目录的当前 git 分支（终端标签显示用）。不预判 .git——交给 git 自己向上找仓库，
/// 兼容仓库子目录。非 git / 出错 / 分离 HEAD → 空串（前端据此隐藏徽标）。
#[tauri::command]
async fn git_branch(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if path.is_empty() || !std::path::Path::new(&path).is_dir() {
            return String::new();
        }
        let out = background_command("git")
            .arg("-C")
            .arg(&path)
            .args(["--no-optional-locks", "branch", "--show-current"])
            .output();
        match out {
            Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).trim().to_string(),
            _ => String::new(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

/// 批量扫描多个项目路径的 git 状态。整体在 spawn_blocking 里跑（绝不阻塞主线程），
/// 内部按批并发（每批一线程），限制并发量避免项目极多时一次性 fork 上百个 git 进程。
#[tauri::command]
async fn git_status_batch(paths: Vec<String>) -> Result<Vec<GitStatus>, String> {
    const MAX_CONCURRENT: usize = 12;
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::with_capacity(paths.len());
        for chunk in paths.chunks(MAX_CONCURRENT) {
            let handles: Vec<_> = chunk
                .iter()
                .cloned()
                .map(|path| std::thread::spawn(move || git_status_one(&path)))
                .collect();
            for h in handles {
                out.push(h.join().unwrap_or_else(|_| {
                    let mut s = GitStatus::empty(String::new());
                    s.error = true;
                    s
                }));
            }
        }
        out
    })
    .await
    .map_err(|e| e.to_string())
}

// ========== 项目"恢复现场" ==========

#[derive(Clone, Serialize)]
struct Commit {
    hash: String,
    subject: String,
    /// 相对时间，如 "2 hours ago"（git 自带）
    rel: String,
}

#[derive(Clone, Serialize)]
struct ChangedFile {
    /// porcelain 两字符状态码去空格后的值（M / A / D / R / ?? 等）
    status: String,
    path: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectContext {
    is_repo: bool,
    branch: String,
    ahead: u32,
    behind: u32,
    changed: u32,
    untracked: u32,
    dirty: bool,
    /// 最近提交（最多 5 条）
    commits: Vec<Commit>,
    /// 改动文件（最多 20 条）
    files: Vec<ChangedFile>,
    /// 还有多少改动文件未列出（files 截断后的剩余数）
    files_more: u32,
    /// CLAUDE.md 摘要（前若干字符；无则空）
    claude_md: String,
    /// 项目目录是否存在
    exists: bool,
}

fn read_claude_md(dir: &std::path::Path) -> String {
    let candidates = [dir.join("CLAUDE.md"), dir.join(".claude").join("CLAUDE.md")];
    for c in candidates {
        if let Some(text) = read_regular_text_capped(&c, MAX_SUMMARY_TEXT_SIZE) {
            // 取前若干非空行，拼成摘要，最长 ~500 字符
            let mut out = String::new();
            for line in text.lines() {
                let l = line.trim_end();
                if out.is_empty() && l.trim().is_empty() {
                    continue; // 跳过开头空行
                }
                out.push_str(l);
                out.push('\n');
                if out.chars().count() >= 500 {
                    break;
                }
            }
            return out.trim_end().to_string();
        }
    }
    String::new()
}

/// 聚合一个项目的"现场"：git 概览 + 最近提交 + 改动文件 + CLAUDE.md 摘要。
#[tauri::command]
async fn project_context(path: String) -> Result<ProjectContext, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = std::path::Path::new(&path);
        let mut ctx = ProjectContext {
            is_repo: false,
            branch: String::new(),
            ahead: 0,
            behind: 0,
            changed: 0,
            untracked: 0,
            dirty: false,
            commits: Vec::new(),
            files: Vec::new(),
            files_more: 0,
            claude_md: String::new(),
            exists: dir.is_dir(),
        };
        if !ctx.exists {
            return ctx;
        }
        ctx.claude_md = read_claude_md(dir);

        // git 概览与改动文件一次拿全，省掉重复 fork `git status`
        let (st, files, files_more) = git_status_and_files(&path);
        ctx.is_repo = st.is_repo;
        ctx.branch = st.branch;
        ctx.ahead = st.ahead;
        ctx.behind = st.behind;
        ctx.changed = st.changed;
        ctx.untracked = st.untracked;
        ctx.dirty = st.dirty;
        ctx.files = files;
        ctx.files_more = files_more;

        if ctx.is_repo {
            // 最近提交
            if let Ok(out) = background_command("git")
                .arg("-C")
                .arg(&path)
                .args([
                    "--no-optional-locks",
                    "log",
                    "-n",
                    "5",
                    "--pretty=format:%h%x1f%s%x1f%cr",
                ])
                .output()
            {
                if out.status.success() {
                    for line in String::from_utf8_lossy(&out.stdout).lines() {
                        let mut parts = line.split('\u{1f}');
                        if let (Some(h), Some(s), Some(r)) =
                            (parts.next(), parts.next(), parts.next())
                        {
                            ctx.commits.push(Commit {
                                hash: h.to_string(),
                                subject: s.to_string(),
                                rel: r.to_string(),
                            });
                        }
                    }
                }
            }
        }
        ctx
    })
    .await
    .map_err(|e| e.to_string())
}

// ========== 终端会话上下文用量（Claude 会话当前上下文占比）==========

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ContextUsage {
    /// 是否找到该项目的 Claude 会话 transcript
    ok: bool,
    /// 当前上下文占比 0-100
    percent: u32,
    /// 当前上下文 token 数（input + cache_read + cache_creation）
    tokens: u64,
    /// 模型上下文上限
    limit: u64,
}

/// 认不出模型时的兜底上限。取 1M 而不是 200k：Claude Code 当前的默认模型
/// （Opus 5 / Sonnet 5）都是 1M 原生窗口，猜小了会让所有会话都显示 100%。
const DEFAULT_CONTEXT_WINDOW: u64 = 1_000_000;
const LEGACY_CONTEXT_WINDOW: u64 = 200_000;
const CONTEXT_WINDOW_ENV: &str = "CLAUDE_CODE_MAX_CONTEXT_TOKENS";

/// 按 transcript 里记的模型名推断上下文上限。
///
/// 这一档比写死一个常量稳：上限本来就是跟模型走的。Claude 官方 changelog 里
/// Opus 5、Sonnet 5 与 Opus 4.8 都是 1M；Claude 3 和较早的 4.x 仍是 200k。
/// 认不出的模型交给 `DEFAULT_CONTEXT_WINDOW`——按当前默认模型算，不按最老的算。
///
/// 上限写死过一次 200k，结果模型换代后每个会话都显示 100%（Claude Code 自己也
/// 修过同样的症状）。所以别再把某个数字当常量，先看模型。
/// 已知的上下文档位，从小到大。
const KNOWN_CONTEXT_WINDOWS: [u64; 2] = [LEGACY_CONTEXT_WINDOW, 1_000_000];

/// 观测到的 token 数超过推断上限时，抬到装得下的那一档。
///
/// 这是对「写死常量会过时」的自愈：模型表没跟上新模型时，真实数据会把它纠正过来。
/// 只在已知档位之间抬——不凭空造窗口；超过最大已知档位说明是真的溢出，如实显示。
fn raise_context_window_to_fit(guess: u64, tokens: u64) -> u64 {
    if tokens <= guess {
        return guess;
    }
    KNOWN_CONTEXT_WINDOWS
        .into_iter()
        .find(|tier| *tier >= tokens)
        .unwrap_or(guess.max(KNOWN_CONTEXT_WINDOWS[KNOWN_CONTEXT_WINDOWS.len() - 1]))
}

fn context_window_for_model(model: &str) -> Option<u64> {
    let model = model.trim().to_ascii_lowercase();
    if model.is_empty() {
        return None;
    }
    // 名字里明写 1m 的（如 `claude-sonnet-4-5-1m`）直接认。
    if model.contains("-1m") || model.contains("[1m]") {
        return Some(1_000_000);
    }
    for prefix in [
        "claude-opus-5",
        "claude-sonnet-5",
        "opus-5",
        "sonnet-5",
        // Opus 4.8 已是原生 1M；canonical model id 不一定带 `[1m]`。
        "claude-opus-4-8",
        "opus-4-8",
    ] {
        if model.contains(prefix) {
            return Some(1_000_000);
        }
    }
    for prefix in [
        "claude-3", "claude-4", "opus-4", "sonnet-4", "haiku-4", "haiku-3",
    ] {
        if model.contains(prefix) {
            return Some(LEGACY_CONTEXT_WINDOW);
        }
    }
    None
}

fn parse_context_window_value(value: &str) -> Option<u64> {
    let trimmed = value.trim();
    let value = if trimmed.contains([',', '_']) {
        std::borrow::Cow::Owned(trimmed.replace([',', '_'], ""))
    } else {
        std::borrow::Cow::Borrowed(trimmed)
    };
    let (number, multiplier) = match value.as_bytes().last()?.to_ascii_lowercase() {
        b'k' => (&value[..value.len() - 1], 1_000_f64),
        b'm' => (&value[..value.len() - 1], 1_000_000_f64),
        b'0'..=b'9' => (value.as_ref(), 1_f64),
        _ => return None,
    };
    let parsed = number.parse::<f64>().ok()?;
    (parsed.is_finite() && parsed > 0.0)
        .then(|| (parsed * multiplier).round() as u64)
        .filter(|&n| n > 0)
}

fn context_window_from_settings_json(json: &str) -> Option<u64> {
    let settings: serde_json::Value = serde_json::from_str(json).ok()?;
    let value = settings.get("env")?.get(CONTEXT_WINDOW_ENV)?;
    match value {
        serde_json::Value::String(s) => parse_context_window_value(s),
        serde_json::Value::Number(n) => n.as_u64().filter(|&v| v > 0),
        _ => None,
    }
}

fn context_window_from_settings(path: &std::path::Path) -> Option<u64> {
    read_regular_text_capped(path, MAX_SUMMARY_TEXT_SIZE)
        .and_then(|json| context_window_from_settings_json(&json))
}

fn claude_user_config_dir() -> Option<PathBuf> {
    std::env::var("CLAUDE_CONFIG_DIR")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".claude")))
}

/// 读取 Claude Code 当前配置的上下文窗口。进程环境优先；项目本地/共享设置随后；
/// 最后读取用户设置（同时兼容字符串与数字配置）。只读配置，不注入或覆盖用户已有的 statusLine。
fn configured_context_window(cwd: &str) -> Option<u64> {
    if let Ok(value) = std::env::var(CONTEXT_WINDOW_ENV) {
        if let Some(limit) = parse_context_window_value(&value) {
            return Some(limit);
        }
    }

    let project = PathBuf::from(cwd).join(".claude");
    for name in ["settings.local.json", "settings.json"] {
        if let Some(limit) = context_window_from_settings(&project.join(name)) {
            return Some(limit);
        }
    }

    claude_user_config_dir()
        .and_then(|dir| context_window_from_settings(&dir.join("settings.json")))
}

#[tauri::command]
async fn ensure_project_memory(path: String) -> Result<project_memory::ProjectMemoryState, String> {
    tauri::async_runtime::spawn_blocking(move || project_memory::ensure_project_memory(&path))
        .await
        .map_err(|e| e.to_string())?
}

fn shared_memory_project(app: &AppHandle, id: &str) -> Result<String, String> {
    let state = app.state::<Mutex<AppState>>();
    let state = state.lock().map_err(|e| e.to_string())?;
    let path = saved_project_path(&state.projects, id)?;
    let paths = state
        .projects
        .iter()
        .map(|p| p.local_path.clone())
        .collect::<Vec<_>>();
    drop(state);
    shared_memory::validate_scope(&dirs::home_dir().ok_or("找不到用户目录")?, &path, &paths)?;
    Ok(path)
}

#[tauri::command]
async fn shared_memory_initialize(
    app: AppHandle,
    enabled_project_ids: Vec<String>,
    legacy_present: bool,
) -> Result<(), String> {
    if enabled_project_ids.len() > 2000 {
        return Err("旧记忆配置过大".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<AppState>>();
        let projects = state
            .lock()
            .map_err(|e| e.to_string())?
            .projects
            .iter()
            .map(|p| (p.id.clone(), p.local_path.clone()))
            .collect::<Vec<_>>();
        let lock = app.state::<shared_memory::SharedMemoryState>();
        let _guard = lock.0.lock().map_err(|e| e.to_string())?;
        shared_memory::initialize(&data_dir(), &projects, &enabled_project_ids, legacy_present)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn shared_memory_state(
    app: AppHandle,
    project_id: String,
) -> Result<shared_memory::MemoryState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = shared_memory_project(&app, &project_id)?;
        let home = dirs::home_dir().ok_or("找不到用户目录")?;
        let lock = app.state::<shared_memory::SharedMemoryState>();
        let _guard = lock.0.lock().map_err(|e| e.to_string())?;
        shared_memory::state(&data_dir(), &home, &path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn shared_memory_set_enabled(
    app: AppHandle,
    project_id: String,
    enabled: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = shared_memory_project(&app, &project_id)?;
        let lock = app.state::<shared_memory::SharedMemoryState>();
        let _guard = lock.0.lock().map_err(|e| e.to_string())?;
        if enabled {
            let mounted = project_memory::ensure_project_memory(&path)?;
            if !mounted.mounted || !mounted.warning.is_empty() {
                return Err(if mounted.warning.is_empty() {
                    "项目记忆未能挂载".into()
                } else {
                    mounted.warning
                });
            }
            shared_memory::set_enabled(&data_dir(), &path, true)?;
        } else {
            // Stopping future injection must remain possible even if a legacy
            // workspace pointer is damaged or its instruction file is read-only.
            shared_memory::set_enabled(&data_dir(), &path, false)?;
            if project_memory::detach_project_memory(&path).is_err() {
                crate::log_warn!("共享记忆已关闭，但旧项目记忆指引未能完全解除");
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn shared_memory_read(
    app: AppHandle,
    project_id: String,
    name: String,
) -> Result<shared_memory::Document, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = shared_memory_project(&app, &project_id)?;
        let home = dirs::home_dir().ok_or("找不到用户目录")?;
        let lock = app.state::<shared_memory::SharedMemoryState>();
        let _guard = lock.0.lock().map_err(|e| e.to_string())?;
        shared_memory::read(&home, &path, &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn shared_memory_save(
    app: AppHandle,
    project_id: String,
    name: String,
    content: String,
    expected: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = shared_memory_project(&app, &project_id)?;
        let home = dirs::home_dir().ok_or("找不到用户目录")?;
        let lock = app.state::<shared_memory::SharedMemoryState>();
        let _guard = lock.0.lock().map_err(|e| e.to_string())?;
        shared_memory::save(&home, &path, &name, &content, expected.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn shared_memory_backups(
    app: AppHandle,
    project_id: String,
    name: String,
) -> Result<Vec<shared_memory::BackupInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = shared_memory_project(&app, &project_id)?;
        shared_memory::backups(&dirs::home_dir().ok_or("找不到用户目录")?, &path, &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn shared_memory_read_backup(
    app: AppHandle,
    project_id: String,
    name: String,
    backup_id: String,
) -> Result<shared_memory::Document, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = shared_memory_project(&app, &project_id)?;
        shared_memory::read_backup(
            &dirs::home_dir().ok_or("找不到用户目录")?,
            &path,
            &name,
            &backup_id,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn detach_project_memory(path: String) -> Result<project_memory::ProjectMemoryState, String> {
    tauri::async_runtime::spawn_blocking(move || project_memory::detach_project_memory(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_project_sessions(path: String) -> Result<project_sessions::ProjectHistory, String> {
    tauri::async_runtime::spawn_blocking(move || project_sessions::list_project_history(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn preview_project_session(
    path: String,
    tool: String,
    id: String,
) -> Result<project_sessions::ProjectHistoryPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        project_sessions::preview_project_session(&path, &tool, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn preview_session_handoff(
    path: String,
    source_tool: String,
    id: String,
) -> Result<project_sessions::SessionHandoffPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        project_sessions::preview_session_handoff(&path, &source_tool, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_project_session(path: String, tool: String, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        project_sessions::delete_project_session(&path, &tool, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ensure_orchestra(path: String) -> Result<orchestra::OrchestraState, String> {
    tauri::async_runtime::spawn_blocking(move || orchestra::ensure_orchestra(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn write_orchestra_file(
    path: String,
    name: String,
    content: String,
) -> Result<orchestra::OrchestraState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        orchestra::write_orchestra_file(&path, &name, &content)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_orchestra_file(path: String, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || orchestra::read_orchestra_file(&path, &name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn write_session_handoff(
    path: String,
    content: String,
) -> Result<orchestra::SessionHandoffFile, String> {
    tauri::async_runtime::spawn_blocking(move || orchestra::write_session_handoff(&path, &content))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_proxy_settings() -> proxy_settings::ProxySettings {
    proxy_settings::load_settings()
}

#[tauri::command]
fn save_proxy_settings(
    lock: State<proxy_settings::ProxySettingsLock>,
    settings: proxy_settings::ProxySettings,
) -> Result<proxy_settings::ProxySettings, String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    proxy_settings::save_settings(settings)
}

#[tauri::command]
fn get_proxy_shell_hook() -> proxy_settings::ProxyShellHook {
    proxy_settings::shell_hook()
}

/// 找某项目对应的 Claude transcript 目录：复用 `project_sessions` 已验证的目录匹配逻辑
/// （兼容非 ASCII 路径编码差异并跳过项目记忆建出的空壳目录）。
fn find_claude_project_dir(cwd: &str) -> Option<PathBuf> {
    project_sessions::find_claude_project_dir_for_cwd(cwd)
}

fn newest_jsonl(dir: &std::path::Path) -> Option<PathBuf> {
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in fs::read_dir(dir).ok()?.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) != Some("jsonl") {
            continue;
        }
        // 单个条目读不到 mtime 不能让整个搜索失败：跳过它，继续看别的候选。
        let Ok(mtime) = entry.metadata().and_then(|m| m.modified()) else {
            continue;
        };
        if best.as_ref().map(|(t, _)| mtime > *t).unwrap_or(true) {
            best = Some((mtime, p));
        }
    }
    best.map(|(_, p)| p)
}

fn strip_terminal_sequences(s: &str) -> std::borrow::Cow<'_, str> {
    if !s.as_bytes().contains(&0x1b) {
        return std::borrow::Cow::Borrowed(s);
    }
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != 0x1b {
            out.push(bytes[i]);
            i += 1;
            continue;
        }
        i += 1;
        match bytes.get(i).copied() {
            Some(b'[') => {
                i += 1;
                while i < bytes.len() {
                    let b = bytes[i];
                    i += 1;
                    if (0x40..=0x7e).contains(&b) {
                        break;
                    }
                }
            }
            Some(b']') => {
                i += 1;
                while i < bytes.len() {
                    if bytes[i] == 0x07 {
                        i += 1;
                        break;
                    }
                    if bytes[i] == 0x1b && bytes.get(i + 1) == Some(&b'\\') {
                        i += 2;
                        break;
                    }
                    i += 1;
                }
            }
            Some(_) => i += 1,
            None => break,
        }
    }
    std::borrow::Cow::Owned(String::from_utf8_lossy(&out).into_owned())
}

/// 从 Claude Code 的终端输出探上下文窗口。兼容启动横幅的 `(1M context)`、
/// 新版的 `353k context`，以及 `/context` 的 `225.8k/353k tokens`。
fn detect_context_window(s: &str) -> Option<u64> {
    let lower = strip_terminal_sequences(s).to_ascii_lowercase();

    // `/context` 的分母最明确，优先取最后一次完整的 `已用/上限 tokens`。
    for (idx, _) in lower.rmatch_indices(" token") {
        let head = lower[..idx].trim_end();
        let Some(slash) = head.rfind('/') else {
            continue;
        };
        let candidate = head[slash + 1..].split_whitespace().next().unwrap_or("");
        if let Some(limit) = parse_context_window_value(candidate) {
            return Some(limit);
        }
    }

    // 启动横幅。括号只是 UI 样式，不参与协议判断。
    for marker in [" context", " window"] {
        for (idx, _) in lower.rmatch_indices(marker) {
            let head = lower[..idx].trim_end();
            let candidate = head
                .rsplit(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | ',' | '_' | 'k' | 'm')))
                .next()
                .unwrap_or("");
            if let Some(limit) = parse_context_window_value(candidate) {
                return Some(limit);
            }
        }
    }
    None
}

/// 读文件尾部至多 max 字节；从尾部第一个换行之后返回，避免截断出半截行。
/// 文件不超过 max 则整读。用于 transcript 这类「只关心最近记录」的大文件，免整读进内存。
fn context_percent(tokens: u64, limit: u64) -> u32 {
    if limit == 0 {
        return 0;
    }
    ((tokens as f64 / limit as f64) * 100.0).round().min(100.0) as u32
}

fn read_file_tail(path: &PathBuf, max: u64) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if len <= max {
        let mut s = String::new();
        f.read_to_string(&mut s).ok()?;
        return Some(s);
    }
    f.seek(SeekFrom::Start(len - max)).ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    // 丢掉可能被截断的首行残片（从第一个换行之后开始）
    let start = buf
        .iter()
        .position(|&b| b == b'\n')
        .map(|i| i + 1)
        .unwrap_or(0);
    Some(String::from_utf8_lossy(&buf[start..]).into_owned())
}

/// 估算某 Claude 会话的当前上下文占比。
/// 分母（窗口大小）：会话缓存 → Claude Code 当前生效配置 → 终端输出 → 标准 200k 兜底。
/// 分子：读该项目最新 transcript 最后一条带 usage 的消息，
///   context ≈ input + cache_read + cache_creation tokens。
#[tauri::command]
async fn context_usage(
    state: State<'_, TerminalState>,
    id: String,
    cwd: String,
    started_at: u64,
) -> Result<ContextUsage, String> {
    // 只在持锁期间复制缓存，终端文本解析和配置文件 I/O 都放到阻塞线程。
    let cached_limit = state
        .ctx_window
        .lock()
        .ok()
        .and_then(|m| m.get(&id).copied());
    let scrollback = if cached_limit.is_none() {
        state.hub.scrollback_snapshot(&id)
    } else {
        None
    };
    let ctx_window = state.ctx_window.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let resolved_limit = cached_limit.or_else(|| {
            configured_context_window(&cwd).or_else(|| {
                scrollback
                    .as_deref()
                    .and_then(|buf| detect_context_window(&String::from_utf8_lossy(buf)))
            })
        });
        if cached_limit.is_none() {
            if let Some(limit) = resolved_limit {
                if let Ok(mut limits) = ctx_window.lock() {
                    limits.insert(id.clone(), limit);
                }
            }
        }

        let fallback_limit = resolved_limit.unwrap_or(DEFAULT_CONTEXT_WINDOW);
        let mut cu = ContextUsage {
            ok: false,
            percent: 0,
            tokens: 0,
            limit: fallback_limit,
        };
        let Some(dir) = find_claude_project_dir(&cwd) else {
            return cu;
        };
        let Some(jsonl) = newest_jsonl(&dir) else {
            return cu;
        };
        // 只认「本会话开始之后」修改过的 transcript：新会话发第一句前还没有自己的
        // transcript，最新那个是上一个会话——此时上下文应为 0，别拿旧会话的数充数。
        let mtime_ms = fs::metadata(&jsonl)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if mtime_ms + 2000 < started_at {
            cu.ok = true; // 本会话尚无上下文
            return cu;
        }
        // transcript 可能达数十 MB；最近一条 usage 几乎总在文件尾部——先只读尾部 512KB 扫，
        // 命中就用；没命中（罕见：尾部恰好没有带 usage 的助手消息）再整读兜底，
        // 避免每次轮询都把整份文件读进内存。
        // 同一行既有 usage 也有模型名：上限跟模型走，别让它和 token 数脱节。
        let scan = |text: &str| -> Option<(u64, String)> {
            for line in text.lines().rev() {
                let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
                    continue;
                };
                let Some(usage) = v.pointer("/message/usage") else {
                    continue;
                };
                let g = |k: &str| usage.get(k).and_then(|x| x.as_u64()).unwrap_or(0);
                let tokens = g("input_tokens")
                    + g("cache_read_input_tokens")
                    + g("cache_creation_input_tokens");
                if tokens > 0 {
                    let model = v
                        .pointer("/message/model")
                        .and_then(|x| x.as_str())
                        .unwrap_or_default()
                        .to_string();
                    return Some((tokens, model));
                }
            }
            None
        };
        let found = read_file_tail(&jsonl, 512 * 1024)
            .as_deref()
            .and_then(scan)
            .or_else(|| {
                read_file_tail(&jsonl, 4 * 1024 * 1024)
                    .as_deref()
                    .and_then(scan)
            });
        if let Some((tokens, model)) = found {
            // 显式配置（环境变量 / `/context` 里的分母）最权威；没有就按模型推断，
            // 再不行才用兜底常量。无论哪一档，观测到的 token 超过它都说明这个值
            // 过时/错了（一个会话装不下超过自己窗口的 token），抬到装得下的已知档
            // ——否则缓存里的小值会让占比永远顶在 100%（v1.2.x 写死 200k 的老毛病，
            // 只是换成了"缓存写死"）。只在已知档位之间抬，不凭空造窗口。
            let limit = raise_context_window_to_fit(
                match resolved_limit {
                    Some(explicit) => explicit,
                    None => context_window_for_model(&model).unwrap_or(DEFAULT_CONTEXT_WINDOW),
                },
                tokens,
            );
            // 抬过之后写回缓存，后续轮询不再拿旧的小值重新算。
            if resolved_limit
                .map(|current| limit > current)
                .unwrap_or(false)
            {
                if let Ok(mut limits) = ctx_window.lock() {
                    limits.insert(id, limit);
                }
            }
            cu.ok = true;
            cu.tokens = tokens;
            cu.limit = limit;
            cu.percent = context_percent(tokens, limit);
        }
        cu
    })
    .await
    .map_err(|e| e.to_string())
}

// ========== 内置终端（PTY）==========

// ===== 会话状态感知（"AI 跑完/在等你"检测）=====
// 思路：reader 线程记录每会话的输出活动；监控线程每秒扫描——
// 一个会话"活跃输出了一阵后突然安静超过阈值"即判定为需要用户关注，emit `terminal-attention`。
// 启发式过滤掉空 shell 打印提示符这类"瞬时单次输出"（不是干活），只在持续输出后变静默才报。

/// 静默多久判定为"等待关注"
const ATTENTION_IDLE_SECS: u64 = 5;
/// 活跃输出至少持续这么久（毫秒）才算"干过活"——过滤瞬时提示符
const ATTENTION_MIN_BURST_MS: u128 = 1500;
/// 或：单段输出累计这么多字节也算干过活（捕捉一次性大输出，如构建日志/长回答）
const ATTENTION_MIN_BYTES: usize = 2000;

/// 单个会话的输出活动追踪。
struct Activity {
    /// 最近一次产生输出的时刻
    last_output: Instant,
    /// 当前这段活跃输出的起点（busy 由 false→true 时重置）
    burst_start: Instant,
    /// 当前活跃段累计字节
    burst_bytes: usize,
    /// 自上次通知后是否有新输出（true = 有待消费的活跃）
    busy: bool,
    /// 本段活跃是否已通知过（避免重复报）
    notified: bool,
    name: String,
    tool: String,
}

/// 推给前端的"需要关注"事件。
#[derive(Clone, Serialize)]
struct AttentionEvent {
    id: String,
    name: String,
    tool: String,
}

type ActivityMap = Arc<Mutex<HashMap<String, Activity>>>;

/// 终端状态：持有共享的 RemoteHub（会话表 / 滚动缓存 / 广播通道 / PIN）。
/// 桌面命令与内嵌的手机端服务都操作同一个 hub（克隆即共享 Arc）。
struct TerminalState {
    hub: RemoteHub,
    /// 本进程内已经使用或正在创建的会话 ID。成功创建后也不复用，避免旧 reader
    /// 线程的迟到 EOF 清理掉同 ID 的新会话。
    used_ids: Arc<Mutex<HashSet<String>>>,
    /// 各会话输出活动追踪（reader 线程写、监控线程读）
    activity: ActivityMap,
    /// 各会话探测到的上下文窗口大小（终端输出或 Claude Code 生效配置，按会话缓存，
    /// 避免启动信息被滚出 scrollback 后丢失）
    ctx_window: Arc<Mutex<HashMap<String, u64>>>,
}

impl Default for TerminalState {
    fn default() -> Self {
        Self {
            hub: RemoteHub::new(REMOTE_PORT),
            used_ids: Arc::new(Mutex::new(HashSet::new())),
            activity: Arc::new(Mutex::new(HashMap::new())),
            ctx_window: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

/// 从单段 PTY 输出检测“等待关注”即时信号（OSC 9 / 99 / 777 通知或裸 BEL `\x07`）。
/// 忽略关闭 OSC 0/1/2/7/10/11/133（标题/目录/配色）序列所用的 `\x07` 终止符，避免把普通提示符误判为响铃。
/// 返回 `(has_explicit_osc_notify, has_bare_bell)`。
fn detect_terminal_attention_signal(chunk: &[u8]) -> (bool, bool) {
    let mut has_osc_notify = false;
    let mut has_bare_bell = false;
    let mut i = 0;
    while i < chunk.len() {
        if chunk[i] == 0x1b && i + 1 < chunk.len() && chunk[i + 1] == b']' {
            // 扫描 OSC 代码（`ESC ] <code> ; ... (BEL | ESC \)`）
            let code_start = i + 2;
            let mut j = code_start;
            while j < chunk.len() && chunk[j].is_ascii_digit() {
                j += 1;
            }
            let code = &chunk[code_start..j];
            if j < chunk.len() && chunk[j] == b';' {
                if code == b"9" || code == b"99" || code == b"777" {
                    has_osc_notify = true;
                }
                // 跳过此 OSC 直到 BEL 或 ST (`ESC \`)，其终止 BEL 不算裸响铃
                j += 1;
                while j < chunk.len() {
                    if chunk[j] == 0x07 {
                        j += 1;
                        break;
                    }
                    if chunk[j] == 0x1b && j + 1 < chunk.len() && chunk[j + 1] == b'\\' {
                        j += 2;
                        break;
                    }
                    j += 1;
                }
                i = j;
                continue;
            }
        }
        if chunk[i] == 0x07 {
            has_bare_bell = true;
        }
        i += 1;
    }
    (has_osc_notify, has_bare_bell)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitFileDiff {
    path: String,
    full_path: String,
    status: String,
    diff: String,
    binary: bool,
    truncated: bool,
    additions: u32,
    deletions: u32,
}

const MAX_GIT_DIFF_BYTES: usize = 512 * 1024;
const MAX_CLIPBOARD_IMAGE_BYTES: usize = 16 * 1024 * 1024;
const MAX_CLIPBOARD_CACHE_BYTES: u64 = 50 * 1024 * 1024;
const CLIPBOARD_CACHE_TTL_SECS: u64 = 24 * 60 * 60;

fn validate_git_rel_path(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.starts_with('/')
        || trimmed.starts_with('\\')
        || trimmed.contains('\0')
    {
        return Err("文件路径不合法".into());
    }
    for comp in Path::new(trimmed).components() {
        if !matches!(comp, std::path::Component::Normal(_)) {
            return Err("文件路径不能包含上级或根路径".into());
        }
    }
    Ok(trimmed.to_string())
}

fn count_diff_stats(diff: &str) -> (u32, u32) {
    let mut additions = 0u32;
    let mut deletions = 0u32;
    for line in diff.lines() {
        if line.starts_with("+++") || line.starts_with("---") {
            continue;
        }
        if line.starts_with('+') {
            additions = additions.saturating_add(1);
        } else if line.starts_with('-') {
            deletions = deletions.saturating_add(1);
        }
    }
    (additions, deletions)
}

fn build_untracked_file_diff(repo_root: &Path, rel_path: &str) -> Result<GitFileDiff, String> {
    let target = repo_root.join(rel_path);
    let mut file = safe_file::open_project_regular_file(repo_root, &target)?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    let limit = MAX_GIT_DIFF_BYTES as u64;
    Read::take(&mut file, limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    let truncated = (bytes.len() as u64) > limit || meta.len() > limit;
    if bytes.len() > MAX_GIT_DIFF_BYTES {
        bytes.truncate(MAX_GIT_DIFF_BYTES);
    }
    if bytes.iter().take(8192).any(|&b| b == 0) {
        return Ok(GitFileDiff {
            path: rel_path.to_string(),
            full_path: target.to_string_lossy().into_owned(),
            status: "??".into(),
            diff: String::new(),
            binary: true,
            truncated: false,
            additions: 0,
            deletions: 0,
        });
    }
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    let mut diff = format!(
        "diff --git a/{rel_path} b/{rel_path}\nnew file mode 100644\n--- /dev/null\n+++ b/{rel_path}\n@@ -0,0 +1,{} @@\n",
        lines.len()
    );
    for line in &lines {
        diff.push('+');
        diff.push_str(line);
        diff.push('\n');
    }
    Ok(GitFileDiff {
        path: rel_path.to_string(),
        full_path: target.to_string_lossy().into_owned(),
        status: "??".into(),
        diff,
        binary: false,
        truncated,
        additions: lines.len() as u32,
        deletions: 0,
    })
}

fn compute_git_file_diff(cwd: &Path, rel_path: &str) -> Result<GitFileDiff, String> {
    let rel = validate_git_rel_path(rel_path)?;
    if !cwd.is_dir() || !has_git_ancestor(cwd) {
        return Err("当前目录不是 Git 仓库".into());
    }
    let top_out = background_command("git")
        .arg("-C")
        .arg(cwd)
        .args(["--no-optional-locks", "rev-parse", "--show-toplevel"])
        .output()
        .map_err(|e| e.to_string())?;
    if !top_out.status.success() {
        return Err("当前目录不是 Git 仓库".into());
    }
    let repo_root = PathBuf::from(String::from_utf8_lossy(&top_out.stdout).trim());
    let has_head = background_command("git")
        .arg("-C")
        .arg(&repo_root)
        .args([
            "--no-optional-locks",
            "rev-parse",
            "--verify",
            "--quiet",
            "HEAD",
        ])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    let mut args = vec!["--no-optional-locks", "-c", "core.quotePath=false", "diff"];
    if has_head {
        args.push("HEAD");
    }
    args.extend(["--unified=3", "--no-color", "--", &rel]);
    let out = background_command("git")
        .arg("-C")
        .arg(&repo_root)
        .args(args)
        .output()
        .map_err(|e| e.to_string())?;
    let mut raw = if out.status.success() {
        out.stdout
    } else {
        Vec::new()
    };

    // 若 HEAD diff 为空，尝试未跟踪文件（或初始仓库尚未提交的暂存文件）
    if raw.is_empty() {
        let cached_out = background_command("git")
            .arg("-C")
            .arg(&repo_root)
            .args([
                "--no-optional-locks",
                "-c",
                "core.quotePath=false",
                "diff",
                "--cached",
                "--unified=3",
                "--no-color",
                "--",
                &rel,
            ])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| o.stdout)
            .unwrap_or_default();
        if !cached_out.is_empty() {
            raw = cached_out;
        } else if repo_root.join(&rel).is_file() {
            return build_untracked_file_diff(&repo_root, &rel);
        }
    }

    let truncated = raw.len() > MAX_GIT_DIFF_BYTES;
    if truncated {
        raw.truncate(MAX_GIT_DIFF_BYTES);
    }
    let text = String::from_utf8_lossy(&raw).into_owned();
    let binary = text.contains("Binary files ") && text.contains(" differ");
    let (additions, deletions) = if binary {
        (0, 0)
    } else {
        count_diff_stats(&text)
    };
    let full_path = repo_root.join(&rel).to_string_lossy().into_owned();
    Ok(GitFileDiff {
        path: rel,
        full_path,
        status: "M".into(),
        diff: if binary { String::new() } else { text },
        binary,
        truncated,
        additions,
        deletions,
    })
}

#[tauri::command]
async fn git_file_diff(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    cwd: String,
    rel_path: String,
) -> Result<GitFileDiff, String> {
    let (_, target_dir) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &cwd)?
    };
    tauri::async_runtime::spawn_blocking(move || compute_git_file_diff(&target_dir, &rel_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_worktree_list(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
) -> Result<Vec<worktree::GitWorktreeInfo>, String> {
    let (_, target_dir) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    tauri::async_runtime::spawn_blocking(move || worktree::list_worktrees(&target_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_worktree_create(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    path: String,
    branch: String,
    base: Option<String>,
) -> Result<worktree::GitWorktreeCreateResult, String> {
    let (_, target_dir) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &path)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        worktree::create_worktree(&target_dir, &branch, base.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_worktree_remove(
    state: State<'_, Mutex<AppState>>,
    term_state: State<'_, TerminalState>,
    repo_path: String,
    worktree_path: String,
    force: bool,
) -> Result<(), String> {
    let (_, target_dir) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        scoped_workspace_path(&guard, &term_state, &repo_path)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        worktree::remove_worktree(&target_dir, &worktree_path, force)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn validate_image_magic(ext: &str, bytes: &[u8]) -> bool {
    match ext {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => {
            bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF
        }
        "webp" => bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        _ => false,
    }
}

fn prune_clipboard_dir(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let now = std::time::SystemTime::now();
    let mut files: Vec<(PathBuf, u64, std::time::SystemTime)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let modified = meta.modified().unwrap_or(UNIX_EPOCH);
        if now
            .duration_since(modified)
            .map(|age| age.as_secs() > CLIPBOARD_CACHE_TTL_SECS)
            .unwrap_or(false)
        {
            let _ = fs::remove_file(&path);
            continue;
        }
        files.push((path, meta.len(), modified));
    }
    let mut total: u64 = files.iter().map(|(_, len, _)| *len).sum();
    if total <= MAX_CLIPBOARD_CACHE_BYTES {
        return;
    }
    files.sort_by_key(|(_, _, modified)| *modified);
    for (path, len, _) in files {
        if total <= MAX_CLIPBOARD_CACHE_BYTES {
            break;
        }
        if fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(len);
        }
    }
}

fn save_clipboard_image_in_dir(
    dir: &Path,
    base64_data: &str,
    raw_ext: &str,
) -> Result<String, String> {
    let ext = match raw_ext
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "png",
        "jpg" | "jpeg" => "jpg",
        "webp" => "webp",
        _ => return Err("只支持 png、jpg、webp 剪贴板图片".into()),
    };
    if base64_data.len() > (MAX_CLIPBOARD_IMAGE_BYTES * 4 / 3 + 16) {
        return Err("剪贴板图片超过 16MB 上限".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|_| "剪贴板图片数据无效".to_string())?;
    if bytes.is_empty() || bytes.len() > MAX_CLIPBOARD_IMAGE_BYTES {
        return Err("剪贴板图片大小不合法".into());
    }
    if !validate_image_magic(ext, &bytes) {
        return Err("剪贴板图片格式校验失败".into());
    }
    fs::create_dir_all(dir).map_err(|e| format!("创建剪贴板目录失败：{e}"))?;
    prune_clipboard_dir(dir);
    let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let short_id = &Uuid::new_v4().simple().to_string()[..8];
    let dest = dir.join(format!("clip-{ts}-{short_id}.{ext}"));
    atomic_write(&dest, &bytes).map_err(|e| format!("保存剪贴板图片失败：{e}"))?;
    Ok(dest.to_string_lossy().into_owned())
}

#[tauri::command]
async fn save_clipboard_image(base64_data: String, ext: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir().join("clipboard");
        save_clipboard_image_in_dir(&dir, &base64_data, &ext)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 监控线程：每秒扫描所有会话，把"活跃后静默超阈值"的会话报给前端。
fn monitor_attention(app: AppHandle, activity: ActivityMap, hub: RemoteHub) {
    let idle = Duration::from_secs(ATTENTION_IDLE_SECS);
    loop {
        std::thread::sleep(Duration::from_millis(1000));
        let mut fire: Vec<AttentionEvent> = Vec::new();
        let mut idle_cleared: Vec<String> = Vec::new();
        if let Ok(mut map) = activity.lock() {
            let now = Instant::now();
            for (id, a) in map.iter_mut() {
                if !a.busy || a.notified {
                    continue;
                }
                if now.duration_since(a.last_output) < idle {
                    continue;
                }
                let burst_ms = a.last_output.duration_since(a.burst_start).as_millis();
                let qualifies =
                    burst_ms >= ATTENTION_MIN_BURST_MS || a.burst_bytes >= ATTENTION_MIN_BYTES;
                // 不管够不够格，这段活跃都已结束 → 消费掉，等下一段新输出再重新计
                a.busy = false;
                if qualifies {
                    a.notified = true;
                    fire.push(AttentionEvent {
                        id: id.clone(),
                        name: a.name.clone(),
                        tool: a.tool.clone(),
                    });
                } else {
                    idle_cleared.push(id.clone());
                }
            }
        }
        for id in idle_cleared {
            hub.set_session_activity(&id, false, false);
        }
        for ev in fire {
            hub.set_session_activity(&ev.id, false, true);
            let _ = app.emit("terminal-attention", ev);
        }
    }
}

#[derive(Clone, Serialize)]
struct TerminalOutput {
    id: String,
    /// base64 编码的原始字节（避免 UTF-8 切断转义序列 / 多字节字符）
    data: String,
}

/// 一个可访问地址（带网络类型标注 + 扫码用二维码）。
#[derive(Clone, Serialize)]
struct RemoteAddr {
    /// 网络类型："局域网" / "其他"
    kind: String,
    ip: String,
    url: String,
    /// 二维码 SVG（编码 url?k=PIN，扫码即自动带 PIN 登录）
    qr: String,
}

/// 手机端连接信息，桌面 UI 展示给用户。
#[derive(Clone, Serialize)]
struct RemoteInfo {
    addrs: Vec<RemoteAddr>,
    port: u16,
    pin: String,
}

/// 创建一个新的终端会话，在 `cwd` 起一个登录 shell，并把输出流式推到前端。
fn validate_terminal_cwd(cwd: &str) -> Result<(), String> {
    if cwd.is_empty() || std::path::Path::new(cwd).is_dir() {
        return Ok(());
    }
    Err(format!("终端工作目录不存在或不可访问：{cwd}"))
}

fn validate_terminal_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("终端会话 ID 非法".to_string());
    }
    Ok(())
}

struct TerminalIdReservation {
    used_ids: Arc<Mutex<HashSet<String>>>,
    id: String,
    committed: bool,
}

impl TerminalIdReservation {
    fn reserve(used_ids: Arc<Mutex<HashSet<String>>>, id: &str) -> Result<Self, String> {
        validate_terminal_id(id)?;
        let mut ids = used_ids.lock().map_err(|e| e.to_string())?;
        if !ids.insert(id.to_string()) {
            return Err("终端会话 ID 已存在或已使用".to_string());
        }
        drop(ids);
        Ok(Self {
            used_ids,
            id: id.to_string(),
            committed: false,
        })
    }

    fn commit(mut self) {
        self.committed = true;
    }
}

impl Drop for TerminalIdReservation {
    fn drop(&mut self) {
        if !self.committed {
            if let Ok(mut ids) = self.used_ids.lock() {
                ids.remove(&self.id);
            }
        }
    }
}

// Tauri IPC 直接按终端创建参数解包，保留具名参数可避免前端协议变更。
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn terminal_create(
    app: AppHandle,
    state: State<'_, TerminalState>,
    id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    name: Option<String>,
    tool: Option<String>,
    initial_prompt: Option<String>,
) -> Result<(), String> {
    let hub = state.hub.clone();
    let activity = state.activity.clone();
    let ctx_window = state.ctx_window.clone();
    let used_ids = state.used_ids.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // 不允许无效项目路径静默回退到应用默认目录，否则 `codex resume --last`
        // 可能按错误 cwd 接入另一个项目的最近会话。
        validate_terminal_cwd(&cwd)?;
        let id_reservation = TerminalIdReservation::reserve(used_ids, &id)?;
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(1),
                cols: cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;

        // 选 shell：Unix 用用户默认 shell 的登录交互模式（加载 PATH/别名）；Windows 用 PowerShell
        let mut cmd = if let Some(prompt) = initial_prompt.as_deref() {
            terminal_launch::initial_cli_command(tool.as_deref().unwrap_or(""), prompt, &cwd)?
        } else {
            #[cfg(not(target_os = "windows"))]
            {
                let shell = std::env::var("SHELL")
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "/bin/bash".to_string());
                let mut command = CommandBuilder::new(&shell);
                command.arg("-l");
                command
            }
            #[cfg(target_os = "windows")]
            {
                CommandBuilder::new("powershell.exe")
            }
        };

        if !cwd.is_empty() {
            cmd.cwd(&cwd);
        }
        cmd.env("TERM", "xterm-256color");
        let proxy = proxy_settings::apply_to_command(&mut cmd);

        let mut child = pair.slave.spawn_command(cmd).map_err(|e| {
            crate::log_error!(
                "终端 spawn 失败（id={id} tool={}）：{e}",
                tool.as_deref().unwrap_or("")
            );
            e.to_string()
        })?;
        // slave 句柄在 spawn 后即可释放，否则子进程退出时读端不会收到 EOF
        drop(pair.slave);
        crate::log_info!(
            "终端已创建：id={id} tool={} cwd={} proxy={}",
            tool.as_deref().unwrap_or(""),
            if cwd.is_empty() {
                "(默认)"
            } else {
                cwd.as_str()
            },
            if proxy.enabled && !proxy.url.is_empty() {
                proxy_settings::redact_proxy_url(&proxy.url)
            } else {
                "off".into()
            }
        );

        let mut reader = match pair.master.try_clone_reader() {
            Ok(reader) => reader,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e.to_string());
            }
        };
        let writer = match pair.master.take_writer() {
            Ok(writer) => writer,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e.to_string());
            }
        };
        let pty_session = PtySession {
            master: pair.master,
            writer: Arc::new(Mutex::new(writer)),
            child,
        };

        // 后台线程持续读 PTY 输出：base64 后同时推给桌面窗口（Tauri 事件）和手机端（WS 广播 + 滚动缓存）
        let sess_name = name.unwrap_or_else(|| id.clone());
        let sess_tool = tool.unwrap_or_default();

        {
            let mut activity_map = activity.lock().map_err(|e| e.to_string())?;
            let mut metas = hub.metas.lock().map_err(|e| e.to_string())?;
            let mut sessions = hub.sessions.lock().map_err(|e| e.to_string())?;
            let now = Instant::now();
            activity_map.insert(
                id.clone(),
                Activity {
                    last_output: now,
                    burst_start: now,
                    burst_bytes: 0,
                    busy: false,
                    notified: false,
                    name: sess_name.clone(),
                    tool: sess_tool.clone(),
                },
            );
            metas.insert(
                id.clone(),
                SessionMeta {
                    id: id.clone(),
                    name: sess_name.clone(),
                    tool: sess_tool.clone(),
                    cwd: cwd.clone(),
                    busy: false,
                    attention: false,
                },
            );
            sessions.insert(id.clone(), pty_session);
        }
        id_reservation.commit();

        let app_evt = app.clone();
        let sid = id.clone();
        let hub_evt = hub;
        let act_evt = activity;
        let ctxwin_evt = ctx_window;
        let exit_tool = sess_tool;
        std::thread::spawn(move || {
            let started_at = Instant::now();
            let mut read_error = None;
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let chunk = &buf[..n];
                        // 同一块只 base64 一次，桌面事件与手机端广播共用（手机没连也只编这一次）
                        let data = base64::engine::general_purpose::STANDARD.encode(chunk);
                        let _ = app_evt.emit(
                            "terminal-output",
                            TerminalOutput {
                                id: sid.clone(),
                                data: data.clone(),
                            },
                        );
                        hub_evt.publish(&sid, chunk, data);
                        let (osc_notify, bare_bell) = detect_terminal_attention_signal(chunk);
                        let mut instant_attention: Option<AttentionEvent> = None;
                        let mut is_busy = true;
                        // 记录输出活动：新一段活跃则重置起点；持续输出则累加；检测到 OSC 通知或活跃后裸 BEL 则立即提醒。
                        if let Ok(mut map) = act_evt.lock() {
                            if let Some(a) = map.get_mut(&sid) {
                                let now = Instant::now();
                                let had_activity = a.busy || a.burst_bytes >= 64;
                                if osc_notify || (bare_bell && had_activity && !a.notified) {
                                    a.busy = false;
                                    a.notified = true;
                                    a.last_output = now;
                                    is_busy = false;
                                    instant_attention = Some(AttentionEvent {
                                        id: sid.clone(),
                                        name: a.name.clone(),
                                        tool: a.tool.clone(),
                                    });
                                } else {
                                    if !a.busy {
                                        a.burst_start = now;
                                        a.burst_bytes = 0;
                                    }
                                    a.busy = true;
                                    a.notified = false;
                                    a.last_output = now;
                                    a.burst_bytes += n;
                                }
                            }
                        }
                        if let Some(ev) = instant_attention {
                            hub_evt.set_session_activity(&sid, false, true);
                            let _ = app_evt.emit("terminal-attention", ev);
                        } else {
                            hub_evt.set_session_activity(&sid, is_busy, false);
                        }
                    }
                    Err(error) => {
                        read_error = Some(error.to_string());
                        break;
                    }
                }
            }
            // 主动 close 会先从 sessions 移除；仍存在说明是子进程自己退出或读取异常。
            let unexpected_exit = hub_evt
                .sessions
                .lock()
                .map(|map| map.contains_key(&sid))
                .unwrap_or(false);
            let elapsed_ms = started_at.elapsed().as_millis();
            if let Some(err) = read_error {
                if unexpected_exit {
                    crate::log_warn!(
                        "终端读取异常退出：id={sid} tool={exit_tool} elapsed={elapsed_ms}ms error={err}"
                    );
                }
            } else if unexpected_exit && elapsed_ms < 10_000 {
                crate::log_warn!(
                    "终端会话较快退出：id={sid} tool={exit_tool} elapsed={elapsed_ms}ms（EOF）"
                );
            }
            let _ = app_evt.emit("terminal-exit", &sid);
            hub_evt.mark_exit(&sid);
            if let Ok(mut map) = act_evt.lock() {
                map.remove(&sid);
            }
            if let Ok(mut map) = ctxwin_evt.lock() {
                map.remove(&sid);
            }
        });

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 把前端的键入（已是 UTF-8 文本）写进对应会话的 PTY。
#[tauri::command]
async fn terminal_write(
    state: State<'_, TerminalState>,
    id: String,
    data: String,
) -> Result<(), String> {
    // 只在锁内取出该会话的 writer 句柄（clone Arc，廉价），随即释放全局 sessions 锁，
    // 再做可能阻塞的 write_all/flush——否则向「暂不读 stdin 的前台程序」灌大段内容时，
    // 阻塞的写会一直攥着全局锁，把 create/resize/close 所有会话（含关掉这个卡住的）全楔死。
    // 写入放 spawn_blocking：这个命令是每次键入都会走的，同步命令阻塞的是 IPC 线程。
    let writer = {
        let sessions = state.hub.sessions.lock().map_err(|e| e.to_string())?;
        sessions.get(&id).ok_or("会话不存在")?.writer.clone()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut w = writer.lock().map_err(|e| e.to_string())?;
        w.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 终端尺寸变化时同步 PTY 窗口大小（让 TUI 正确换行）。
#[tauri::command]
fn terminal_resize(
    state: State<TerminalState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = state.hub.sessions.lock().map_err(|e| e.to_string())?;
    let session = sessions.get(&id).ok_or("会话不存在")?;
    session
        .master
        .resize(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 关闭并清理一个会话（杀掉子进程）。放到 blocking 池避免 child.wait() 阻塞主 UI 线程。
#[tauri::command]
async fn terminal_close(state: State<'_, TerminalState>, id: String) -> Result<(), String> {
    let hub = state.hub.clone();
    let activity = state.activity.clone();
    let ctx_window = state.ctx_window.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // 三个表（sessions/metas/scrollback）统一在 cleanup_session 里清，
        // 与 reader 线程 EOF 路径（mark_exit）共用同一处逻辑，避免漏删某个表泄漏。
        drop(hub.cleanup_session(&id));
        if let Ok(mut map) = activity.lock() {
            map.remove(&id);
        }
        if let Ok(mut map) = ctx_window.lock() {
            map.remove(&id);
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 发系统级桌面通知（"会话状态感知"用：AI 跑完/在等你时叫回用户）。
/// 由前端在判定窗口失焦/不在当前标签时调用，避免你正盯着看还弹通知。
#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

/// 把一个 IPv4 分类为「局域网」/「其他」；返回 None 表示该地址不适合展示
/// （回环、链路本地，以及 Tailscale/CGNAT 100.64.0.0/10——先不接 Tailscale，直接排除）。
fn classify_ipv4(ip: std::net::Ipv4Addr) -> Option<&'static str> {
    if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() {
        return None;
    }
    let o = ip.octets();
    // Tailscale 100.64.0.0/10：服务本来就放行（require_private_peer），列出来手机在外面也能扫码连。
    if o[0] == 100 && (64..=127).contains(&o[1]) {
        return Some("Tailscale");
    }
    if o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1])) || (o[0] == 192 && o[1] == 168) {
        return Some("局域网");
    }
    Some("其他")
}

/// 把字符串编码成二维码 SVG（深蓝点 + 白底，留白边便于扫描）。
fn make_qr_svg(data: &str) -> String {
    use qrcode::render::svg;
    match qrcode::QrCode::new(data.as_bytes()) {
        Ok(code) => code
            .render::<svg::Color>()
            .min_dimensions(168, 168)
            .quiet_zone(true)
            .dark_color(svg::Color("#0f172a"))
            .light_color(svg::Color("#ffffff"))
            .build(),
        Err(_) => String::new(),
    }
}

/// 生成 6 位随机 PIN（取 UUID 前 4 字节 mod 1_000_000，左补零）。
fn random_pin() -> String {
    let b = Uuid::new_v4().into_bytes();
    format!(
        "{:06}",
        u32::from_le_bytes([b[0], b[1], b[2], b[3]]) % 1_000_000
    )
}

/// 按需启动手机端服务：用户首次打开「手机远程」面板时才生成随机 PIN 并绑定端口。
/// 绑定失败会返回错误并复位状态，避免界面展示无效二维码。
async fn ensure_remote_started(hub: &remote::RemoteHub) -> Result<(), String> {
    if hub.start_if_needed() {
        let pin = random_pin();
        if let Ok(mut t) = hub.token.lock() {
            *t = pin;
        }
        remote::start_server(hub.clone()).await?;
        // 记端口（对外暴露事件值得留痕）；PIN 属敏感信息，绝不入日志
        crate::log_info!("手机远程服务已启动，监听端口 {}（PIN 不记录）", hub.port);
    }
    Ok(())
}

/// 返回手机端连接信息（局域网地址 + PIN），桌面 UI 展示。
/// 枚举所有网卡，局域网地址排前面；多网卡（有线/WiFi）全部列出供选择。
#[tauri::command]
async fn terminal_remote_info(state: State<'_, TerminalState>) -> Result<RemoteInfo, String> {
    ensure_remote_started(&state.hub).await?;
    let port = state.hub.port;
    let pin = state
        .hub
        .token
        .lock()
        .map(|t| t.clone())
        .unwrap_or_default();

    tauri::async_runtime::spawn_blocking(move || {
        let mut addrs: Vec<RemoteAddr> = Vec::new();
        if let Ok(ifaces) = local_ip_address::list_afinet_netifas() {
            for (_name, ip) in ifaces {
                if let std::net::IpAddr::V4(v4) = ip {
                    if let Some(kind) = classify_ipv4(v4) {
                        let s = v4.to_string();
                        if addrs.iter().any(|a| a.ip == s) {
                            continue; // 去重
                        }
                        let url = format!("http://{s}:{port}");
                        // 二维码编码 url?k=PIN，手机扫码打开即自动登录
                        let qr = make_qr_svg(&format!("{url}/?k={pin}"));
                        addrs.push(RemoteAddr {
                            kind: kind.to_string(),
                            url,
                            ip: s,
                            qr,
                        });
                    }
                }
            }
        }
        // 局域网优先，其次 Tailscale
        addrs.sort_by_key(|a| match a.kind.as_str() {
            "局域网" => 0,
            "Tailscale" => 1,
            _ => 2,
        });

        RemoteInfo { addrs, port, pin }
    })
    .await
    .map_err(|e| e.to_string())
}

/// 关闭「手机远程」面板时调用：真正停掉服务（清空 PIN、踢掉所有已连接的手机、
/// 停止监听），而不是只隐藏桌面 UI。下次打开面板会重新生成新 PIN 并按需监听。
#[tauri::command]
fn terminal_remote_stop(state: State<TerminalState>) {
    state.hub.stop();
    crate::log_info!("手机远程服务已停止");
}

/// 探测本机 PATH 上已安装的登记 CLI。优先当前进程 PATH，登录壳仅补充 nvm / Homebrew。
#[tauri::command]
async fn list_installed_clis(names: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || cli_detect::list_installed_cli_names(&names))
        .await
        .unwrap_or_default()
}

/// `.sh` 快捷命令依赖 Bash；仅探测可用性，不执行用户脚本。
#[tauri::command]
async fn has_bash() -> bool {
    tauri::async_runtime::spawn_blocking(|| {
        background_command("bash")
            .arg("--version")
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    })
    .await
    .unwrap_or(false)
}

/// 用系统默认浏览器打开一个 URL（如引导去 nodejs.org 装 Node）。
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    // 前端已按 ^https?:// 过滤，这里兜底：命令层不把任意 scheme（file:/自定义协议）
    // 交给系统 opener，防止未来新增调用点或前端被注入时放大。
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("只允许打开 http/https 链接".into());
    }
    opener::open(trimmed).map_err(|e| e.to_string())
}

/// 打开日志文件（供托盘菜单排查问题用）。文件不存在则先建空文件再打开。
fn open_log() -> Result<(), String> {
    let path = applog::log_path();
    if !path.exists() {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).ok();
        }
        std::fs::write(&path, b"").map_err(|e| e.to_string())?;
    }
    opener::open(&path).map_err(|e| e.to_string())
}

/// 供前端写日志（未捕获异常 / 关键 catch 转发到同一份 app.log）。
#[tauri::command]
fn app_log(level: String, msg: String) {
    // 前端消息做长度上限：日志是只写接口，但不能让它被用来无限撑大 app.log。
    let msg: String = msg.chars().take(8 * 1024).collect();
    match level.as_str() {
        "error" => applog::error(&format!("[前端] {msg}")),
        "warn" => applog::warn(&format!("[前端] {msg}")),
        _ => applog::info(&format!("[前端] {msg}")),
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn app_exit_is_confirmed(app: &AppHandle) -> bool {
    let state = app.state::<EditorExitGuard>();
    state.allow_exit.load(Ordering::SeqCst)
}

fn request_app_quit_confirmation(app: &AppHandle) {
    show_main_window(app);
    let _ = app.emit("app-quit-requested", ());
}

const COMPANION_WEBVIEW_LABEL: &str = "companion-webview";

/// The companion WebView may follow normal HTTPS redirects, but it must never
/// navigate its top-level document to file/data/javascript or public HTTP URLs.
/// Other application WebViews keep their existing navigation behavior.
fn companion_navigation_policy<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("companion_navigation_policy")
        .on_navigation(|webview, url| {
            if webview.label() != COMPANION_WEBVIEW_LABEL {
                return true;
            }

            if !url.username().is_empty() || url.password().is_some() {
                return false;
            }
            if url.scheme() == "https" {
                return true;
            }
            if url.scheme() != "http" {
                return false;
            }
            matches!(
                url.host_str().map(|host| host.trim_end_matches('.')),
                Some("localhost" | "127.0.0.1" | "::1" | "[::1]")
            )
        })
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let _ = DEVELOPMENT_INSTANCE.set(context.config().identifier == "com.lucky.roster.dev");
    let app_name = if development_instance() {
        "Roster Dev"
    } else {
        "Roster"
    };
    let preferred = preferred_data_dir();
    let _instance_lock = match instance_lock::acquire(&preferred) {
        Ok(lock) => lock,
        Err(error) => {
            rfd::MessageDialog::new()
                .set_title(app_name)
                .set_description(&error)
                .set_level(rfd::MessageLevel::Warning)
                .show();
            return;
        }
    };
    log_info!(
        "===== 应用启动 v{} ({}) =====",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS
    );
    let active_data_dir = initialize_data_dir();
    let _ = ACTIVE_DATA_DIR.set(active_data_dir.clone());
    // 迁移失败时会回退使用旧数据目录：锁也要跟着落在实际写入的那个目录，
    // 否则两个实例可能分别锁新目录、共写旧目录。
    let _active_instance_lock = if active_data_dir != preferred {
        match instance_lock::acquire(&active_data_dir) {
            Ok(lock) => Some(lock),
            Err(error) => {
                rfd::MessageDialog::new()
                    .set_title(app_name)
                    .set_description(&error)
                    .set_level(rfd::MessageLevel::Warning)
                    .show();
                return;
            }
        }
    } else {
        None
    };
    let state = Mutex::new(AppState::new(&active_data_dir));
    let term_state = TerminalState::default();
    let activity_for_monitor = term_state.activity.clone();
    let hub_for_monitor = term_state.hub.clone();

    tauri::Builder::default()
        .plugin(companion_navigation_policy())
        .plugin(tauri_plugin_notification::init())
        .manage(state)
        .manage(term_state)
        .manage(TermThemeLock(Mutex::new(())))
        .manage(proxy_settings::ProxySettingsLock(Mutex::new(())))
        .manage(EditorExitGuard::default())
        .manage(shared_memory::SharedMemoryState::default())
        .manage(video_preview::VideoPreviews::default())
        .setup(move |app| {
            // macOS WKWebView 会吞掉 ESC；本地 NSEvent 监听把裸 ESC 转成 native-esc。
            native_esc::install_native_esc_monitor(app.handle().clone());
            // 会话状态感知：监控线程扫描"活跃后静默"的终端，emit terminal-attention
            let mon_app = app.handle().clone();
            std::thread::spawn(move || {
                monitor_attention(mon_app, activity_for_monitor, hub_for_monitor)
            });
            // 版本号显示在原生标题栏（来自 Cargo.toml，单一来源）
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_title(&format!("{app_name} v{}", env!("CARGO_PKG_VERSION")));
            }
            // 菜单栏托盘：常驻显示 5h / 周限流用量，菜单可打开主窗/刷新/退出
            let show_i = MenuItem::with_id(app, "tray_show", "打开 Roster", true, None::<&str>)?;
            let log_i = MenuItem::with_id(app, "tray_log", "打开日志", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "tray_quit", "退出", true, None::<&str>)?;
            let tray_menu = Menu::with_items(
                app,
                &[&show_i as &dyn tauri::menu::IsMenuItem<_>, &log_i, &quit_i],
            )?;
            let mut tray_builder = TrayIconBuilder::with_id("usage-tray")
                .menu(&tray_menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "tray_show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                    "tray_log" => {
                        if let Err(e) = open_log() {
                            log_warn!("打开日志失败：{e}");
                        }
                    }
                    "tray_quit" => {
                        request_app_quit_confirmation(app);
                    }
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;
            // 手机端服务不在启动时常驻：PIN 随机化 + 端口监听都推迟到用户首次打开
            // 「手机远程」面板（terminal_remote_info → ensure_remote_started）。
            // 不用该功能就永远不对外暴露端口。
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_projects,
            add_project,
            update_project,
            delete_project,
            rename_group,
            open_folder,
            open_folder_dialog,
            scan_directory,
            open_pick_directory,
            list_dir,
            read_file,
            write_file,
            confirm_app_exit,
            confirm_window_close,
            read_image,
            read_binary_base64,
            open_project_video,
            close_project_video,
            trash_path,
            terminal_create,
            terminal_write,
            terminal_resize,
            terminal_close,
            terminal_remote_info,
            terminal_remote_stop,
            notify,
            git_status_batch,
            git_branch,
            git_file_diff,
            git_worktree_list,
            git_worktree_create,
            git_worktree_remove,
            save_clipboard_image,
            project_context,
            ensure_project_memory,
            shared_memory_initialize,
            shared_memory_state,
            shared_memory_set_enabled,
            shared_memory_read,
            shared_memory_save,
            shared_memory_backups,
            shared_memory_read_backup,
            detach_project_memory,
            list_project_sessions,
            preview_project_session,
            preview_session_handoff,
            delete_project_session,
            ensure_orchestra,
            write_orchestra_file,
            read_orchestra_file,
            write_session_handoff,
            get_proxy_settings,
            save_proxy_settings,
            get_proxy_shell_hook,
            context_usage,
            get_snippets,
            save_snippets,
            get_term_themes,
            save_term_themes,
            pick_theme_image,
            load_theme_image,
            list_installed_clis,
            has_bash,
            open_url,
            app_log
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { api, .. } => {
                if !app_exit_is_confirmed(app) {
                    api.prevent_exit();
                    request_app_quit_confirmation(app);
                }
            }
            tauri::RunEvent::Exit => {
                let term_state = app.state::<TerminalState>();
                term_state.hub.stop();
                term_state.hub.close_all_sessions();
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn remote_addresses_list_lan_and_tailscale_but_not_loopback() {
        let kind = |ip: &str| classify_ipv4(ip.parse().unwrap());
        assert_eq!(kind("192.168.1.20"), Some("局域网"));
        assert_eq!(kind("10.0.0.5"), Some("局域网"));
        assert_eq!(kind("100.101.102.103"), Some("Tailscale"));
        assert_eq!(kind("100.63.0.1"), Some("其他"));
        assert_eq!(kind("127.0.0.1"), None);
        assert_eq!(kind("169.254.3.4"), None);
    }

    #[test]
    fn context_window_follows_the_model_not_a_hardcoded_number() {
        // 上限写死过 200k，模型换代后每个会话都显示 100%——Claude 官方也修过同样
        // 的症状。现在按 transcript 里记的模型推断。
        assert_eq!(context_window_for_model("claude-opus-5"), Some(1_000_000));
        assert_eq!(context_window_for_model("claude-sonnet-5"), Some(1_000_000));
        assert_eq!(context_window_for_model("claude-opus-4-8"), Some(1_000_000));
        assert_eq!(
            context_percent(
                100_000,
                context_window_for_model("claude-opus-4-8").unwrap()
            ),
            10
        );
        // 名字里明写 1M 的变体也认。
        assert_eq!(
            context_window_for_model("claude-sonnet-4-5-1m"),
            Some(1_000_000)
        );
        // 老模型仍是 200k。
        assert_eq!(
            context_window_for_model("claude-3-5-sonnet-20241022"),
            Some(LEGACY_CONTEXT_WINDOW)
        );
        assert_eq!(
            context_window_for_model("claude-opus-4-1"),
            Some(LEGACY_CONTEXT_WINDOW)
        );
        // 认不出的模型交给兜底，而兜底必须按当前默认模型算，不能按最老的算——
        // 猜小了就会把正常会话显示成 100%。
        assert_eq!(context_window_for_model("some-future-model"), None);
        assert_eq!(context_window_for_model(""), None);
        assert_eq!(DEFAULT_CONTEXT_WINDOW, 1_000_000);

        // 本机真实观测：一个 opus-5 会话的上下文到过 638,506——按 200k 算就是
        // 100%，按模型推断出的 1M 算才是 64%。
        assert_eq!(context_percent(638_506, LEGACY_CONTEXT_WINDOW), 100);
        assert_eq!(context_percent(638_506, 1_000_000), 64);
    }

    #[test]
    fn observed_tokens_correct_a_stale_window_guess() {
        // 没有任何 API 或 CLI 能问出模型的上下文窗口（transcript 的
        // context_management 是 null，claude 也没有相应子命令），所以模型表总有
        // 落后的一天。真实数据是唯一能自愈的信号：一个会话装不下超过自己窗口的
        // token，观测值超了就说明推断错了。
        assert_eq!(
            raise_context_window_to_fit(LEGACY_CONTEXT_WINDOW, 120_000),
            LEGACY_CONTEXT_WINDOW
        );
        // 认成 200k、却观测到 638k —— 抬到装得下的那一档，而不是一路显示 100%。
        assert_eq!(
            raise_context_window_to_fit(LEGACY_CONTEXT_WINDOW, 638_506),
            1_000_000
        );
        // 已经是最大已知档位，且确实溢出了：如实保留，让它显示 100%。
        assert_eq!(raise_context_window_to_fit(1_000_000, 1_200_000), 1_000_000);
        // 不会把上限往下调。
        assert_eq!(raise_context_window_to_fit(1_000_000, 10), 1_000_000);
    }

    use super::*;

    #[test]
    fn test_legacy_migration_copies_all_data_before_marking_complete() {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("old");
        let new = root.path().join("new");
        fs::create_dir_all(old.join("theme-images/nested")).unwrap();
        fs::create_dir_all(old.join("logs")).unwrap();
        fs::write(old.join("projects.json"), b"[1]").unwrap();
        fs::write(old.join("oauth-usage-cache-test.json"), b"{}").unwrap();
        fs::write(old.join("theme-images/nested/bg.png"), b"image").unwrap();
        fs::write(old.join("logs/app.log"), b"log").unwrap();

        migrate_legacy_data_between(&old, &new).unwrap();

        assert_eq!(fs::read(new.join("projects.json")).unwrap(), b"[1]");
        assert_eq!(
            fs::read(new.join("oauth-usage-cache-test.json")).unwrap(),
            b"{}"
        );
        assert_eq!(
            fs::read(new.join("theme-images/nested/bg.png")).unwrap(),
            b"image"
        );
        assert_eq!(fs::read(new.join("logs/app.log")).unwrap(), b"log");
        assert!(new.join(".migrated-from-legacy").is_file());
        assert!(old.join("projects.json").is_file());
    }

    #[test]
    fn development_storage_is_independent_and_seeds_projects_only_once() {
        let home = tempfile::tempdir().unwrap();
        let release = instance_data_dir(home.path(), false);
        let dev = instance_data_dir(home.path(), true);
        assert_ne!(release, dev);
        fs::create_dir_all(&release).unwrap();
        fs::write(release.join("projects.json"), b"[]").unwrap();
        fs::write(
            release.join("snippets.json"),
            b"do not import scheduled commands",
        )
        .unwrap();
        let release_lock = instance_lock::acquire(&release).unwrap();
        let dev_lock = instance_lock::acquire(&dev).unwrap();
        seed_development_projects(&release, &dev).unwrap();
        assert_eq!(fs::read(dev.join("projects.json")).unwrap(), b"[]");
        assert!(!dev.join("snippets.json").exists());
        fs::write(dev.join("projects.json"), b"[ ]").unwrap();
        seed_development_projects(&release, &dev).unwrap();
        assert_eq!(fs::read(dev.join("projects.json")).unwrap(), b"[ ]");
        assert_eq!(fs::read(release.join("projects.json")).unwrap(), b"[]");
        assert!(instance_lock::acquire(&dev).is_err());
        drop((release_lock, dev_lock));
    }

    #[test]
    fn test_data_dir_names_use_roster_and_keep_vibe_as_legacy() {
        assert!(preferred_data_dir().ends_with(".roster"));
        assert!(previous_hidden_data_dir().ends_with(".vibe-coding-manage"));
        assert!(backup_root_dir().ends_with("roster-backups"));
    }

    #[test]
    fn test_legacy_migration_failure_never_writes_marker() {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("old");
        let new = root.path().join("new");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("projects.json"), b"[]").unwrap();
        fs::write(&new, b"not-a-directory").unwrap();

        assert!(migrate_legacy_data_between(&old, &new).is_err());
        assert!(!new.join(".migrated-from-legacy").exists());
    }

    #[test]
    fn test_terminal_cwd_allows_default_and_existing_directory() {
        let dir = tempfile::tempdir().unwrap();
        assert!(validate_terminal_cwd("").is_ok());
        assert!(validate_terminal_cwd(dir.path().to_str().unwrap()).is_ok());
    }

    #[test]
    fn test_terminal_cwd_rejects_missing_directory_and_regular_file() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing");
        let file = dir.path().join("file.txt");
        std::fs::write(&file, b"not a directory").unwrap();

        assert!(validate_terminal_cwd(missing.to_str().unwrap()).is_err());
        assert!(validate_terminal_cwd(file.to_str().unwrap()).is_err());
    }

    #[test]
    fn test_terminal_id_rejects_invalid_and_reused_values() {
        assert!(validate_terminal_id("").is_err());
        assert!(validate_terminal_id("../../escape").is_err());
        assert!(validate_terminal_id("term-valid_1").is_ok());

        let used = Arc::new(Mutex::new(HashSet::new()));
        let reservation = TerminalIdReservation::reserve(used.clone(), "term-1").unwrap();
        assert!(TerminalIdReservation::reserve(used.clone(), "term-1").is_err());
        drop(reservation);
        let reservation = TerminalIdReservation::reserve(used.clone(), "term-1").unwrap();
        reservation.commit();
        assert!(TerminalIdReservation::reserve(used, "term-1").is_err());
    }

    #[test]
    fn test_binary_reads_enforce_limit_on_open_handle() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("large.bin");
        let file = fs::File::create(&path).unwrap();
        file.set_len(9).unwrap();
        assert!(read_binary_file_bounded(&path, 8, "too large").is_err());
        file.set_len(8).unwrap();
        assert_eq!(
            read_binary_file_bounded(&path, 8, "too large")
                .unwrap()
                .len(),
            8
        );
    }

    #[test]
    fn test_project_serde_roundtrip() {
        let p = Project {
            id: "test-id".into(),
            name: "测试项目".into(),
            local_path: "/Users/test/project".into(),
            remote_url: "https://github.com/test/repo".into(),
            description: "desc".into(),
            machine: "local".into(),
            server_id: String::new(),
            group: "前端".into(),
            created_at: "2025-01-01 00:00:00".into(),
            updated_at: "2025-01-01 00:00:00".into(),
        };
        let json = serde_json::to_string(&p).unwrap();
        assert!(
            json.contains("localPath"),
            "JSON should use camelCase: {}",
            json
        );
        assert!(
            json.contains("remoteUrl"),
            "JSON should use camelCase: {}",
            json
        );
        assert!(
            json.contains("createdAt"),
            "JSON should use camelCase: {}",
            json
        );

        // 验证能从 camelCase JSON 反序列化
        let p2: Project = serde_json::from_str(&json).unwrap();
        assert_eq!(p2.name, "测试项目");
        assert_eq!(p2.local_path, "/Users/test/project");

        // 验证也能从 snake_case JSON 反序列化（兼容旧数据）
        let snake = r#"{"id":"x","name":"t","local_path":"/tmp","remote_url":"","description":"","machine":"local","group":"","created_at":"","updated_at":""}"#;
        let p3: Project = serde_json::from_str(snake).unwrap();
        assert_eq!(p3.local_path, "/tmp");
    }

    #[test]
    fn test_add_and_save() {
        let dir = std::env::temp_dir().join("vibe-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let data_path = dir.join("projects.json");

        let mut state = AppState {
            projects: vec![],
            snippets: vec![],
            data_path: data_path.clone(),
            snippet_path: dir.join("snippets.json"),
        };

        let now = "2025-01-01 00:00:00".to_string();
        let project = Project {
            id: Uuid::new_v4().to_string(),
            name: "test".into(),
            local_path: "/tmp".into(),
            remote_url: String::new(),
            description: String::new(),
            machine: "local".into(),
            server_id: String::new(),
            group: String::new(),
            created_at: now.clone(),
            updated_at: now,
        };
        state.projects.push(project);
        state.save_projects_value(&state.projects).unwrap();

        let data = std::fs::read_to_string(&data_path).unwrap();
        let loaded: Vec<Project> = serde_json::from_str(&data).unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].name, "test");

        let mut next = state.projects.clone();
        next.push(Project {
            id: Uuid::new_v4().to_string(),
            name: "second".into(),
            local_path: "/tmp".into(),
            remote_url: String::new(),
            description: String::new(),
            machine: "local".into(),
            server_id: String::new(),
            group: String::new(),
            created_at: "2025-01-02 00:00:00".into(),
            updated_at: "2025-01-02 00:00:00".into(),
        });
        state.save_projects_value(&next).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("projects.prev.json")).unwrap(),
            data
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn conversation_session_delete_resolves_only_saved_project_id() {
        let projects = vec![Project {
            id: "project-a".into(),
            name: "A".into(),
            local_path: "/safe/project-a".into(),
            remote_url: String::new(),
            description: String::new(),
            machine: "local".into(),
            server_id: String::new(),
            group: String::new(),
            created_at: String::new(),
            updated_at: String::new(),
        }];

        assert_eq!(
            saved_project_path(&projects, "project-a").unwrap(),
            "/safe/project-a"
        );
        assert!(saved_project_path(&projects, "missing-project").is_err());
    }

    #[test]
    fn test_read_text_file_reports_format_and_editability() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(".env.test");
        fs::write(
            &path,
            b"\xEF\xBB\xBFAPI_URL=http://localhost\r\nDEBUG=true\r\n",
        )
        .unwrap();

        let file = read_text_file(&path).unwrap();
        assert_eq!(file.content, "API_URL=http://localhost\r\nDEBUG=true\r\n");
        assert_eq!(file.line_ending, "crlf");
        assert!(file.utf8_bom);
        assert!(file.editable);
        assert!(file.edit_reason.is_none());
        assert!(!file.truncated);
    }

    #[test]
    fn test_write_file_preserves_format_and_rejects_external_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        fs::write(&path, b"\xEF\xBB\xBFname = \"old\"\r\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o754)).unwrap();
        }

        let saved = write_text_file(
            &path,
            "name = \"new\"\r\n".to_string(),
            "name = \"old\"\r\n".to_string(),
            true,
        )
        .unwrap();
        assert_eq!(saved.content, "name = \"new\"\r\n");
        assert_eq!(fs::read(&path).unwrap(), b"\xEF\xBB\xBFname = \"new\"\r\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o754
            );
        }

        fs::write(&path, b"\xEF\xBB\xBFname = \"external\"\r\n").unwrap();
        let error = write_text_file(
            &path,
            "name = \"mine\"\r\n".to_string(),
            "name = \"new\"\r\n".to_string(),
            true,
        )
        .unwrap_err();
        assert!(error.contains("其他程序修改"));
        assert_eq!(
            fs::read(&path).unwrap(),
            b"\xEF\xBB\xBFname = \"external\"\r\n"
        );
    }

    #[test]
    fn test_mixed_line_endings_are_preview_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mixed.txt");
        fs::write(&path, b"one\r\ntwo\nthree\r").unwrap();

        let file = read_text_file(&path).unwrap();
        assert_eq!(file.line_ending, "mixed");
        assert!(!file.editable);
        assert!(file.edit_reason.unwrap().contains("混合换行符"));
    }

    #[test]
    fn test_nul_after_initial_probe_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("binary.dat");
        let mut bytes = vec![b'a'; 9000];
        bytes[8500] = 0;
        fs::write(&path, bytes).unwrap();

        assert!(read_text_file(&path).unwrap_err().contains("二进制"));
    }

    #[test]
    fn test_oversized_file_is_bounded_and_cannot_be_saved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("large.log");
        fs::write(&path, vec![b'a'; MAX_TEXT_FILE_SIZE as usize + 1]).unwrap();

        let file = read_text_file(&path).unwrap();
        assert!(file.truncated);
        assert!(!file.editable);
        assert_eq!(file.content.len(), MAX_TEXT_FILE_SIZE as usize);

        let error = write_text_file(&path, String::new(), file.content, false).unwrap_err();
        assert!(error.contains("超过 1MB"));
    }

    #[test]
    fn test_invalid_utf8_is_preview_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("legacy.conf");
        fs::write(&path, [0xff, b'a', b'\n']).unwrap();

        let file = read_text_file(&path).unwrap();
        assert!(!file.editable);
        assert!(file.edit_reason.unwrap().contains("不是 UTF-8"));
    }

    #[cfg(unix)]
    #[test]
    fn test_write_file_preserves_extended_attributes() {
        use xattr::FileExt;

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("metadata.txt");
        fs::write(&path, b"old\n").unwrap();
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)
            .unwrap();
        #[cfg(target_os = "macos")]
        let attribute = "com.roster.test";
        #[cfg(not(target_os = "macos"))]
        let attribute = "user.roster.test";
        file.set_xattr(attribute, b"kept").unwrap();

        write_text_file(&path, "new\n".to_string(), "old\n".to_string(), false).unwrap();

        let saved = fs::File::open(&path).unwrap();
        assert_eq!(saved.get_xattr(attribute).unwrap(), Some(b"kept".to_vec()));
    }

    #[test]
    fn test_parse_context_window_value() {
        assert_eq!(parse_context_window_value("353000"), Some(353_000));
        assert_eq!(parse_context_window_value("353k"), Some(353_000));
        assert_eq!(parse_context_window_value("1M"), Some(1_000_000));
        assert_eq!(parse_context_window_value("225.8k"), Some(225_800));
        assert_eq!(parse_context_window_value("1,000,000"), Some(1_000_000));
        assert_eq!(parse_context_window_value("0"), None);
        assert_eq!(parse_context_window_value("unknown"), None);
    }

    #[test]
    fn test_context_window_from_settings_json() {
        let string_value = r#"{"env":{"CLAUDE_CODE_MAX_CONTEXT_TOKENS":"353000"}}"#;
        assert_eq!(
            context_window_from_settings_json(string_value),
            Some(353_000)
        );

        let number_value = r#"{"env":{"CLAUDE_CODE_MAX_CONTEXT_TOKENS":353000}}"#;
        assert_eq!(
            context_window_from_settings_json(number_value),
            Some(353_000)
        );
        assert_eq!(context_window_from_settings_json(r#"{"env":{}}"#), None);
    }

    #[test]
    fn test_detect_context_window_from_terminal_output() {
        assert_eq!(
            detect_context_window("Opus 4.8 (1M context)"),
            Some(1_000_000)
        );
        assert_eq!(detect_context_window("model · 200K context"), Some(200_000));
        assert_eq!(
            detect_context_window("gpt-5.6-sol · 353k context"),
            Some(353_000)
        );
        assert_eq!(
            detect_context_window("225.8k/353k tokens (64%)"),
            Some(353_000)
        );
        assert_eq!(
            detect_context_window("30.4k / 353k tokens (9%)"),
            Some(353_000)
        );
        assert_eq!(
            detect_context_window("\x1b[32m225.8k\x1b[0m/\x1b[36m353k\x1b[0m tokens (64%)"),
            Some(353_000)
        );
        assert_eq!(detect_context_window("ordinary terminal output"), None);
    }

    #[test]
    fn test_custom_context_percentage_rounds_correctly() {
        assert_eq!(context_percent(230_375, 353_000), 65);
        assert_eq!(context_percent(230_375, 1_000_000), 23);
        assert_eq!(context_percent(1, 0), 0);
    }

    /// 验证 base64 对终端原始字节（含转义序列、UTF-8 多字节、控制字符）能无损往返。
    #[test]
    fn test_terminal_base64_roundtrip() {
        let data: &[u8] = b"\x1b[31m\xe4\xbd\xa0\xe5\xa5\xbd\x07\x1b[0m"; // ESC[31m 你好 BEL ESC[0m
        let enc = base64::engine::general_purpose::STANDARD.encode(data);
        let dec = base64::engine::general_purpose::STANDARD
            .decode(&enc)
            .unwrap();
        assert_eq!(dec, data, "base64 应无损还原原始终端字节");
    }

    /// 验证本机能真正打开 PTY、起一个 shell、写入命令并读回输出（内置终端的核心机制）。
    #[test]
    fn test_pty_spawn_echo() {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("openpty 失败");

        let cmd = CommandBuilder::new("/bin/sh");
        let mut child = pair.slave.spawn_command(cmd).expect("spawn shell 失败");
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().expect("clone reader 失败");
        let mut writer = pair.master.take_writer().expect("take writer 失败");

        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut out = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => out.extend_from_slice(&buf[..n]),
                    Err(_) => break,
                }
            }
            let _ = tx.send(out);
        });

        writer.write_all(b"echo VIBE_TEST_123\n").unwrap();
        writer.flush().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(300));
        writer.write_all(b"exit\n").unwrap();
        writer.flush().unwrap();

        let out = rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("读取 PTY 输出超时");
        let _ = child.wait();

        let s = String::from_utf8_lossy(&out);
        assert!(
            s.contains("VIBE_TEST_123"),
            "PTY 输出应包含 echo 的内容，实际收到: {:?}",
            s
        );
    }

    #[test]
    fn is_safe_theme_image_name_rejects_traversal_and_drive_prefixes() {
        assert!(is_safe_theme_image_name("bg-123.png"));
        assert!(is_safe_theme_image_name("custom.webp"));
        assert!(!is_safe_theme_image_name(""));
        assert!(!is_safe_theme_image_name("."));
        assert!(!is_safe_theme_image_name(".."));
        assert!(!is_safe_theme_image_name("../secret.png"));
        assert!(!is_safe_theme_image_name("sub/bg.png"));
        assert!(!is_safe_theme_image_name("sub\\bg.png"));
        assert!(!is_safe_theme_image_name("D:bg.png"));
        assert!(!is_safe_theme_image_name("C:\\Windows\\bg.png"));
    }

    #[test]
    fn list_dir_entries_skips_symlinks_and_sorts_dirs_first() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let outside_file = outside.path().join("outside.txt");
        fs::write(&outside_file, "secret").unwrap();
        fs::create_dir(dir.path().join("z-dir")).unwrap();
        fs::create_dir(dir.path().join("A-dir")).unwrap();
        fs::write(dir.path().join("b.txt"), "b").unwrap();
        fs::write(dir.path().join("A.txt"), "a").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside_file, dir.path().join("link.txt")).unwrap();

        let entries = list_dir_entries(dir.path()).unwrap();
        let names: Vec<_> = entries
            .iter()
            .map(|e| (e.name.as_str(), e.is_dir))
            .collect();
        assert_eq!(
            names,
            vec![
                ("A-dir", true),
                ("z-dir", true),
                ("A.txt", false),
                ("b.txt", false),
            ]
        );
    }

    #[test]
    fn scoped_workspace_path_checks_saved_projects_and_rejects_home_or_outside() {
        let project_dir = tempfile::tempdir().unwrap();
        let outside_dir = tempfile::tempdir().unwrap();
        let term_dir = tempfile::tempdir().unwrap();
        let project_file = project_dir.path().join("README.md");
        let outside_file = outside_dir.path().join("secret.txt");
        let term_file = term_dir.path().join("notes.md");
        fs::write(&project_file, "ok").unwrap();
        fs::write(&outside_file, "no").unwrap();
        fs::write(&term_file, "term").unwrap();

        let app_state = AppState {
            projects: vec![Project {
                id: "p1".into(),
                name: "P1".into(),
                local_path: project_dir.path().to_string_lossy().into_owned(),
                remote_url: String::new(),
                description: String::new(),
                machine: "local".into(),
                server_id: String::new(),
                group: String::new(),
                created_at: String::new(),
                updated_at: String::new(),
            }],
            snippets: Vec::new(),
            data_path: project_dir.path().join("projects.json"),
            snippet_path: project_dir.path().join("snippets.json"),
        };
        let term_state = TerminalState::default();
        if let Ok(mut metas) = term_state.hub.metas.lock() {
            metas.insert(
                "t1".into(),
                remote::SessionMeta {
                    id: "t1".into(),
                    name: "T1".into(),
                    tool: "shell".into(),
                    cwd: term_dir.path().to_string_lossy().into_owned(),
                    busy: false,
                    attention: false,
                },
            );
            if let Some(home) = dirs::home_dir() {
                metas.insert(
                    "t-home".into(),
                    remote::SessionMeta {
                        id: "t-home".into(),
                        name: "Home".into(),
                        tool: "shell".into(),
                        cwd: home.to_string_lossy().into_owned(),
                        busy: false,
                        attention: false,
                    },
                );
            }
        }

        assert!(
            scoped_workspace_path(&app_state, &term_state, project_file.to_str().unwrap()).is_ok()
        );
        assert!(
            scoped_workspace_path(&app_state, &term_state, term_file.to_str().unwrap()).is_ok()
        );
        assert!(
            scoped_workspace_path(&app_state, &term_state, outside_file.to_str().unwrap()).is_err()
        );
        if let Some(home) = dirs::home_dir() {
            assert!(
                scoped_workspace_path(&app_state, &term_state, home.to_str().unwrap()).is_err()
            );
        }
    }

    #[test]
    fn git_status_and_files_parses_porcelain_v2_and_monorepo_subdir() {
        let dir = tempfile::tempdir().unwrap();
        let run_git = |args: &[&str]| {
            let status = background_command("git")
                .arg("-C")
                .arg(dir.path())
                .args(args)
                .status()
                .expect("run git");
            assert!(status.success(), "git {:?} failed", args);
        };
        run_git(&["init", "-b", "main"]);
        run_git(&["config", "user.email", "test@example.com"]);
        run_git(&["config", "user.name", "Test"]);
        let sub = dir.path().join("packages").join("web");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("hello world.txt"), "v1\n").unwrap();
        run_git(&["add", "."]);
        run_git(&["commit", "-m", "init"]);

        // 修改含空格文件 + 新增未跟踪文件，测试子目录（monorepo）与 porcelain v2 解析
        fs::write(sub.join("hello world.txt"), "v2\n").unwrap();
        fs::write(sub.join("new file.txt"), "new\n").unwrap();

        let (st, files, more) = git_status_and_files(sub.to_str().unwrap());
        assert!(st.is_repo);
        assert_eq!(st.branch, "main");
        assert!(st.dirty);
        assert_eq!(st.changed, 1);
        assert_eq!(st.untracked, 1);
        assert_eq!(more, 0);
        assert!(files
            .iter()
            .any(|f| f.status == "M" && f.path.ends_with("hello world.txt")));
        assert!(files
            .iter()
            .any(|f| f.status == "??" && f.path.ends_with("new file.txt")));
    }

    #[test]
    fn detect_terminal_attention_signal_distinguishes_osc_title_from_notify_and_bell() {
        // OSC 0 / 2 窗口标题使用 \x07 结尾，不算响铃
        assert_eq!(
            detect_terminal_attention_signal(b"\x1b]0;~/project\x07prompt$ "),
            (false, false)
        );
        assert_eq!(
            detect_terminal_attention_signal(b"\x1b]2;zsh\x07"),
            (false, false)
        );
        // OSC 9 / 99 / 777 通知应立即识别
        assert_eq!(
            detect_terminal_attention_signal(b"\x1b]9;Task finished\x07"),
            (true, false)
        );
        assert_eq!(
            detect_terminal_attention_signal(b"\x1b]99;i=1:d=0;done\x1b\\"),
            (true, false)
        );
        assert_eq!(
            detect_terminal_attention_signal(b"\x1b]777;notify;Claude;Ready\x07"),
            (true, false)
        );
        // 独立 BEL 应识别为裸响铃
        assert_eq!(
            detect_terminal_attention_signal(b"Done!\x07\r\n"),
            (false, true)
        );
    }

    #[test]
    fn compute_git_file_diff_handles_modified_untracked_binary_and_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let run_git = |args: &[&str]| {
            let status = background_command("git")
                .arg("-C")
                .arg(dir.path())
                .args(args)
                .status()
                .unwrap();
            assert!(status.success(), "git {:?} failed", args);
        };
        run_git(&["init", "-b", "main"]);
        run_git(&["config", "user.email", "test@example.com"]);
        run_git(&["config", "user.name", "Test"]);
        fs::write(dir.path().join("app.js"), "const a = 1;\n").unwrap();
        run_git(&["add", "."]);
        run_git(&["commit", "-m", "init"]);

        fs::write(dir.path().join("app.js"), "const a = 2;\nconst b = 3;\n").unwrap();
        let modified = compute_git_file_diff(dir.path(), "app.js").unwrap();
        assert!(!modified.binary);
        assert_eq!(modified.additions, 2);
        assert_eq!(modified.deletions, 1);
        assert!(modified.diff.contains("+const a = 2;"));

        fs::write(dir.path().join("new.txt"), "hello\nworld\n").unwrap();
        let untracked = compute_git_file_diff(dir.path(), "new.txt").unwrap();
        assert_eq!(untracked.status, "??");
        assert_eq!(untracked.additions, 2);
        assert!(untracked.diff.contains("+hello"));

        fs::write(dir.path().join("raw.bin"), b"\x00\x01\x02\x03").unwrap();
        let bin = compute_git_file_diff(dir.path(), "raw.bin").unwrap();
        assert!(bin.binary);

        assert!(compute_git_file_diff(dir.path(), "../escape.txt").is_err());
        assert!(compute_git_file_diff(dir.path(), "--no-index").is_err());
    }

    #[test]
    fn save_clipboard_image_validates_magic_and_extension() {
        let dir = tempfile::tempdir().unwrap();
        let png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        let saved = save_clipboard_image_in_dir(dir.path(), png_b64, "png").unwrap();
        assert!(Path::new(&saved).is_file());
        assert!(saved.ends_with(".png"));
        // 非法后缀与伪造 PNG 头必须拒绝
        assert!(save_clipboard_image_in_dir(dir.path(), png_b64, "svg").is_err());
        let bogus_b64 = base64::engine::general_purpose::STANDARD.encode(b"not a png");
        assert!(save_clipboard_image_in_dir(dir.path(), &bogus_b64, "png").is_err());
    }
}
