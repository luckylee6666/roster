//! Project-scoped shared memory: explicitly confirmed editor writes and
//! `.memory/` mounting. Never manages CLI credentials, hooks, or sandbox permissions.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Read;
#[cfg(unix)]
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_FILE: usize = 64 * 1024;
const MAX_FILES: usize = 100;
const MAX_BACKUPS: usize = 100;
const PREFIX: &str = "<!-- roster-shared-memory:v1 -->\n";
const SUFFIX: &str = "\n<!-- /roster-shared-memory -->\n\n";

/// 剥离旧对话模式曾写入历史里的共享记忆 envelope，避免历史预览/交接带出内部注释块。
pub fn strip_context(text: &str) -> &str {
    if let Some(body) = text.strip_prefix(PREFIX) {
        if let Some((json, rest)) = body.split_once(SUFFIX) {
            if serde_json::from_str::<serde_json::Value>(json).is_ok() {
                return rest;
            }
        }
    }
    text
}

#[derive(Default)]
pub struct SharedMemoryState(pub Mutex<()>);

#[derive(Serialize, Deserialize)]
struct Progress {
    at: String,
    provider: String,
    request: String,
    answer: String,
}
#[derive(Default, Serialize, Deserialize)]
struct Journal {
    version: u8,
    records: Vec<Progress>,
}

fn read_journal(home: &Path, project: &str) -> Result<Journal, String> {
    let dir = directory(home, project)?.join("inbox");
    if !dir.exists() {
        return Ok(Journal {
            version: 1,
            records: Vec::new(),
        });
    }
    match Root::open(&dir, false)?.read(".roster-recent.json", MAX_FILE)? {
        Some(text) => {
            let journal: Journal = serde_json::from_str(&text).map_err(|_| "近期任务记录不可读")?;
            if journal.version != 1 {
                return Err("近期任务记录版本不兼容".into());
            }
            Ok(journal)
        }
        None => Ok(Journal {
            version: 1,
            records: Vec::new(),
        }),
    }
}
#[derive(Default, Deserialize, Serialize)]
struct Preferences {
    version: u8,
    projects: BTreeMap<String, bool>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryFile {
    pub name: String,
    pub bytes: u64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryState {
    pub enabled: bool,
    pub directory: String,
    pub files: Vec<MemoryFile>,
    pub warning: String,
    pub recent_count: usize,
}
#[derive(Serialize)]
pub struct Document {
    pub name: String,
    pub content: Option<String>,
}
#[derive(Serialize, Deserialize)]
struct Backup {
    kind: String,
    file: String,
    content: String,
    at: String,
}
#[derive(Serialize)]
pub struct BackupInfo {
    pub id: String,
    pub at: String,
}

fn canonical_project(path: &str) -> Result<PathBuf, String> {
    let p = fs::canonicalize(path).map_err(|_| "项目目录不可用")?;
    if !crate::project_memory::should_mount_project_memory(&p, dirs::home_dir().as_deref()) {
        return Err("根目录和主目录不使用项目共享记忆".into());
    }
    Ok(p)
}
fn directory(home: &Path, project: &str) -> Result<PathBuf, String> {
    let p = canonical_project(project)?;
    Ok(crate::project_memory::resolve_memory_dir(home, &p, project))
}

pub fn validate_scope(home: &Path, project: &str, known_projects: &[String]) -> Result<(), String> {
    let target = directory(home, project)?;
    let canonical = canonical_project(project)?;
    for other in known_projects {
        if let Ok(path) = canonical_project(other) {
            if path != canonical && directory(home, other).ok().as_ref() == Some(&target) {
                return Err(
                    "两个项目映射到了同一个 Claude 记忆目录；为避免串项目，请先处理目录命名冲突"
                        .into(),
                );
            }
        }
    }
    Ok(())
}
fn filename(name: &str) -> Result<(), String> {
    let file = name.strip_prefix("inbox/").unwrap_or(name);
    if file.is_empty()
        || file.len() > 120
        || file.starts_with('.')
        || !file.ends_with(".md")
        || file.chars().any(|c| {
            c.is_control() || matches!(c, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*')
        })
    {
        return Err("文件名必须是当前项目的 .md 专题，或 inbox/下的 .md 文件".into());
    }
    Ok(())
}

// On Unix all directory traversal and replacement are relative to pinned
// O_NOFOLLOW directory descriptors; renamed/symlinked parents cannot redirect us.
#[cfg(unix)]
struct Root(File);
#[cfg(unix)]
impl Root {
    fn open(path: &Path, create: bool) -> Result<Self, String> {
        use std::os::fd::{AsRawFd, FromRawFd};
        let mut dir = File::open("/").map_err(|e| e.to_string())?;
        if !path.is_absolute() {
            return Err("记忆目录必须是绝对路径".into());
        }
        for part in path.components() {
            let std::path::Component::Normal(part) = part else {
                if matches!(part, std::path::Component::RootDir) {
                    continue;
                }
                return Err("非法记忆目录".into());
            };
            use std::os::unix::ffi::OsStrExt;
            let name = std::ffi::CString::new(part.as_bytes()).map_err(|_| "非法目录名")?;
            let open = || unsafe {
                libc::openat(
                    dir.as_raw_fd(),
                    name.as_ptr(),
                    libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                )
            };
            let mut fd = open();
            if fd < 0
                && create
                && std::io::Error::last_os_error().kind() == std::io::ErrorKind::NotFound
            {
                unsafe {
                    libc::mkdirat(dir.as_raw_fd(), name.as_ptr(), 0o700);
                }
                fd = open();
            }
            if fd < 0 {
                return Err("记忆目录不存在、含符号链接或不可访问".into());
            }
            dir = unsafe { File::from_raw_fd(fd) };
        }
        Ok(Self(dir))
    }
    fn read(&self, name: &str, limit: usize) -> Result<Option<String>, String> {
        use std::os::fd::{AsRawFd, FromRawFd};
        use std::os::unix::fs::MetadataExt;
        let name = std::ffi::CString::new(name).map_err(|_| "非法文件名")?;
        let fd = unsafe {
            libc::openat(
                self.0.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
            )
        };
        if fd < 0 {
            let e = std::io::Error::last_os_error();
            return if e.kind() == std::io::ErrorKind::NotFound {
                Ok(None)
            } else {
                Err("记忆文件不可读或是符号链接".into())
            };
        }
        let file = unsafe { File::from_raw_fd(fd) };
        let meta = file.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.nlink() != 1 || meta.len() > limit as u64 {
            return Err("记忆文件不是普通独立文件或超过大小上限".into());
        }
        let mut bytes = Vec::new();
        file.take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > limit || bytes.contains(&0) {
            return Err("记忆文件过大或包含 NUL".into());
        }
        String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| "记忆文件不是 UTF-8".into())
    }
    fn write(&self, name: &str, content: &str, expected: Option<&str>) -> Result<(), String> {
        use std::os::fd::{AsRawFd, FromRawFd};
        if self.read(name, MAX_FILE)?.as_deref() != expected {
            return Err("记忆已被其他窗口或 CLI 修改，请重新读取后合并".into());
        }
        let temp = std::ffi::CString::new(format!(".roster-{}.tmp", uuid::Uuid::new_v4())).unwrap();
        let target = std::ffi::CString::new(name).map_err(|_| "非法文件名")?;
        let fd = unsafe {
            libc::openat(
                self.0.as_raw_fd(),
                temp.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600,
            )
        };
        if fd < 0 {
            return Err("无法创建记忆临时文件".into());
        }
        let result = (|| {
            let mut file = unsafe { File::from_raw_fd(fd) };
            file.write_all(content.as_bytes())
                .and_then(|_| file.sync_all())
                .map_err(|e| e.to_string())?;
            if self.read(name, MAX_FILE)?.as_deref() != expected {
                return Err("记忆在保存时发生变化，请重新读取".into());
            }
            if unsafe {
                libc::renameat(
                    self.0.as_raw_fd(),
                    temp.as_ptr(),
                    self.0.as_raw_fd(),
                    target.as_ptr(),
                )
            } < 0
            {
                return Err("记忆原子替换失败".into());
            }
            self.0.sync_all().map_err(|e| e.to_string())
        })();
        if result.is_err() {
            unsafe {
                libc::unlinkat(self.0.as_raw_fd(), temp.as_ptr(), 0);
            }
        }
        result
    }
}
#[cfg(not(unix))]
struct Root(PathBuf);
#[cfg(not(unix))]
impl Root {
    fn open(path: &Path, create: bool) -> Result<Self, String> {
        let mut current = PathBuf::new();
        for part in path.components() {
            current.push(part);
            if !current.exists() && create {
                fs::create_dir(&current).map_err(|e| e.to_string())?;
            }
            let meta = fs::symlink_metadata(&current).map_err(|e| e.to_string())?;
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err("记忆目录不能使用重解析点".into());
                }
            }
            if meta.file_type().is_symlink() {
                return Err("记忆目录不能是符号链接".into());
            }
        }
        Ok(Self(path.to_path_buf()))
    }
    fn read(&self, name: &str, limit: usize) -> Result<Option<String>, String> {
        let path = self.0.join(name);
        let meta = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.to_string()),
        };
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err("记忆文件不能使用重解析点".into());
            }
        }
        if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > limit as u64 {
            return Err("记忆文件类型或大小不允许".into());
        }
        let mut bytes = Vec::new();
        File::open(path)
            .map_err(|e| e.to_string())?
            .take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > limit || bytes.contains(&0) {
            return Err("记忆文件超过限制".into());
        }
        String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| "记忆文件不是 UTF-8".into())
    }
    fn write(&self, name: &str, content: &str, expected: Option<&str>) -> Result<(), String> {
        Self::open(&self.0, false)?;
        if self.read(name, MAX_FILE)?.as_deref() != expected {
            return Err("记忆已变化，请重新读取".into());
        }
        crate::atomic_write(&self.0.join(name), content.as_bytes()).map_err(|e| e.to_string())
    }
}

fn prefs(data: &Path) -> Result<Preferences, String> {
    let root = Root::open(data, false)?;
    match root.read("shared-memory.json", MAX_FILE)? {
        Some(text) => {
            let p: Preferences =
                serde_json::from_str(&text).map_err(|_| "共享记忆配置损坏，未自动启用")?;
            if p.version != 1 {
                return Err("共享记忆配置版本不支持".into());
            }
            Ok(p)
        }
        None => Ok(Preferences::default()),
    }
}
fn save_prefs(data: &Path, p: &Preferences) -> Result<(), String> {
    let root = Root::open(data, false)?;
    let old = root.read("shared-memory.json", MAX_FILE)?;
    let text = serde_json::to_string(p).map_err(|e| e.to_string())?;
    if text.len() > MAX_FILE {
        return Err("共享记忆项目配置超过上限".into());
    }
    root.write("shared-memory.json", &text, old.as_deref())
}
pub fn initialize(
    data: &Path,
    projects: &[(String, String)],
    enabled_ids: &[String],
    legacy_present: bool,
) -> Result<(), String> {
    if prefs(data)?.version == 1 {
        return Ok(());
    }
    let mut p = Preferences {
        version: 1,
        ..Preferences::default()
    };
    for (id, path) in projects {
        if let Ok(cwd) = canonical_project(path) {
            let mounted =
                fs::symlink_metadata(cwd.join(".memory")).is_ok_and(|m| m.file_type().is_symlink());
            p.projects.insert(
                cwd.to_string_lossy().into_owned(),
                enabled_ids.contains(id) || (!legacy_present && mounted),
            );
        }
    }
    save_prefs(data, &p)
}
pub fn enabled(data: &Path, project: &str) -> Result<bool, String> {
    let p = prefs(data)?;
    if p.version == 0 {
        return Ok(false);
    }
    let key = canonical_project(project)?.to_string_lossy().into_owned();
    Ok(*p.projects.get(&key).unwrap_or(&true))
}
pub fn set_enabled(data: &Path, project: &str, value: bool) -> Result<(), String> {
    let mut p = prefs(data)?;
    if p.version == 0 {
        return Err("共享记忆偏好尚未初始化".into());
    }
    p.projects.insert(
        canonical_project(project)?.to_string_lossy().into_owned(),
        value,
    );
    save_prefs(data, &p)
}
pub fn state(data: &Path, home: &Path, project: &str) -> Result<MemoryState, String> {
    let dir = directory(home, project)?;
    let on = enabled(data, project)?;
    let mut files = Vec::new();
    let mut warning = String::new();
    if dir.exists() {
        if let Err(error) = Root::open(&dir, false) {
            return Ok(MemoryState {
                enabled: on,
                directory: dir.to_string_lossy().into_owned(),
                files,
                warning: error,
                recent_count: 0,
            });
        }
        for sub in ["", "inbox"] {
            let folder = dir.join(sub);
            if !folder.exists() {
                continue;
            }
            if Root::open(&folder, false).is_err() {
                warning = "已跳过不安全的 inbox 目录".into();
                continue;
            }
            for entry in fs::read_dir(folder)
                .map_err(|e| e.to_string())?
                .take(MAX_FILES + 1)
                .flatten()
            {
                let name = entry.file_name().to_string_lossy().into_owned();
                let name = if sub.is_empty() {
                    name
                } else {
                    format!("inbox/{name}")
                };
                if filename(&name).is_err() {
                    continue;
                }
                let meta = entry.path().symlink_metadata().map_err(|e| e.to_string())?;
                if meta.is_file() && !meta.file_type().is_symlink() {
                    files.push(MemoryFile {
                        name,
                        bytes: meta.len(),
                    });
                }
            }
        }
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    files.truncate(MAX_FILES);
    Ok(MemoryState {
        enabled: on,
        directory: dir.to_string_lossy().into_owned(),
        files,
        warning,
        recent_count: read_journal(home, project)
            .map(|j| j.records.len())
            .unwrap_or(0),
    })
}
pub fn read(home: &Path, project: &str, name: &str) -> Result<Document, String> {
    filename(name)?;
    let dir = directory(home, project)?;
    let (path, file) = if let Some(f) = name.strip_prefix("inbox/") {
        (dir.join("inbox"), f)
    } else {
        (dir, name)
    };
    let content = if path.exists() {
        Root::open(&path, false)?.read(file, MAX_FILE)?
    } else {
        None
    };
    Ok(Document {
        name: name.into(),
        content,
    })
}
pub fn backups(home: &Path, project: &str, name: &str) -> Result<Vec<BackupInfo>, String> {
    filename(name)?;
    let dir = directory(home, project)?.join(".roster-history");
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let root = Root::open(&dir, false)?;
    let mut result = Vec::new();
    for e in fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .take(MAX_BACKUPS + 1)
        .flatten()
    {
        let id = e.file_name().to_string_lossy().into_owned();
        if !backup_id(&id) {
            continue;
        }
        if let Ok(Some(text)) = root.read(&id, MAX_FILE * 8) {
            if let Ok(b) = serde_json::from_str::<Backup>(&text) {
                if b.kind == "roster-memory-v1" && b.file == name {
                    result.push(BackupInfo { id, at: b.at });
                }
            }
        }
    }
    result.sort_by(|a, b| b.at.cmp(&a.at));
    Ok(result)
}
fn backup_id(id: &str) -> bool {
    id.strip_suffix(".json")
        .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
}

/// 备份目录是项目级共享上限：满了就淘汰最旧的一批，给新备份腾位。
/// 不能直接报错——项目一旦攒满 100 份，之后每次保存都会永久失败。
fn prune_backups(folder: &Path) -> Result<(), String> {
    let mut entries: Vec<(std::time::SystemTime, std::path::PathBuf)> = Vec::new();
    for entry in fs::read_dir(folder).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !backup_id(&name) {
            continue;
        }
        // DirEntry::metadata 不跟随符号链接，非普通文件一律跳过不删。
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        entries.push((
            metadata.modified().unwrap_or(std::time::UNIX_EPOCH),
            entry.path(),
        ));
    }
    let keep = MAX_BACKUPS.saturating_sub(1);
    if entries.len() <= keep {
        return Ok(());
    }
    entries.sort_by_key(|(at, _)| *at);
    let remove_count = entries.len() - keep;
    for (_, path) in entries.into_iter().take(remove_count) {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}
pub fn read_backup(home: &Path, project: &str, name: &str, id: &str) -> Result<Document, String> {
    filename(name)?;
    if !backup_id(id) {
        return Err("备份 ID 不合法".into());
    }
    let root = Root::open(&directory(home, project)?.join(".roster-history"), false)?;
    let text = root.read(id, MAX_FILE * 8)?.ok_or("备份不存在")?;
    let b: Backup = serde_json::from_str(&text).map_err(|_| "备份格式不正确")?;
    if b.kind != "roster-memory-v1" || b.file != name {
        return Err("备份不属于该专题".into());
    }
    Ok(Document {
        name: name.into(),
        content: Some(b.content),
    })
}
pub fn save(
    home: &Path,
    project: &str,
    name: &str,
    content: &str,
    expected: Option<&str>,
) -> Result<(), String> {
    filename(name)?;
    if content.len() > MAX_FILE || content.as_bytes().contains(&0) {
        return Err("记忆必须是不超过 64 KiB 的 UTF-8 文本".into());
    }
    let dir = directory(home, project)?;
    let (path, file) = if let Some(f) = name.strip_prefix("inbox/") {
        (dir.join("inbox"), f)
    } else {
        (dir.clone(), name)
    };
    let root = Root::open(&path, true)?;
    let old = root.read(file, MAX_FILE)?;
    if old.as_deref() != expected {
        return Err("记忆已被其他 CLI 修改，请重新读取后合并".into());
    }
    if old.as_deref() == Some(content) {
        return Ok(());
    }
    if old.is_none()
        && fs::read_dir(&path)
            .map_err(|e| e.to_string())?
            .take(MAX_FILES)
            .count()
            >= MAX_FILES
    {
        return Err("该记忆目录已达 100 个条目，请先整理".into());
    }
    if let Some(old) = old {
        let folder = dir.join(".roster-history");
        let history = Root::open(&folder, true)?;
        prune_backups(&folder)?;
        let b = Backup {
            kind: "roster-memory-v1".into(),
            file: name.into(),
            content: old,
            at: chrono::Utc::now().to_rfc3339(),
        };
        history.write(
            &format!("{}.json", uuid::Uuid::new_v4()),
            &serde_json::to_string(&b).map_err(|e| e.to_string())?,
            None,
        )?;
    }
    root.write(file, content, expected)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let base = root.path().canonicalize().unwrap();
        let home = base.join("home");
        let project = base.join("project");
        let data = base.join("data");
        for p in [&home, &project, &data] {
            fs::create_dir(p).unwrap();
        }
        (root, home, project, data)
    }
    #[test]
    fn migration_preserves_existing_off_and_defaults_new_projects_on() {
        let (_r, _home, project, data) = fixture();
        let p = project.to_string_lossy();
        initialize(&data, &[("old".into(), p.to_string())], &[], true).unwrap();
        assert!(!enabled(&data, &p).unwrap());
        let new = project.join("new");
        fs::create_dir(&new).unwrap();
        assert!(enabled(&data, &new.to_string_lossy()).unwrap());
        set_enabled(&data, &new.to_string_lossy(), false).unwrap();
        assert!(!enabled(&data, &new.to_string_lossy()).unwrap());
        initialize(
            &data,
            &[("old".into(), p.to_string())],
            &["old".into()],
            true,
        )
        .unwrap();
        assert!(!enabled(&data, &p).unwrap());
    }

    #[test]
    fn prune_backups_removes_oldest_and_keeps_room_for_new() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path();
        let mut paths = Vec::new();
        for index in 0..(MAX_BACKUPS + 1) {
            let path = folder.join(format!("{}.json", uuid::Uuid::new_v4()));
            fs::write(&path, "{}").unwrap();
            // 显式错开 mtime，避免同一纳秒内创建导致排序不稳定。
            let file = fs::OpenOptions::new().write(true).open(&path).unwrap();
            file.set_modified(
                std::time::UNIX_EPOCH + std::time::Duration::from_secs(index as u64 + 1),
            )
            .unwrap();
            paths.push(path);
        }
        prune_backups(folder).unwrap();
        let left = fs::read_dir(folder).unwrap().flatten().count();
        assert_eq!(left, MAX_BACKUPS - 1, "应腾出一位给新备份");
        assert!(!paths[0].exists(), "最旧的备份要先被淘汰");
        assert!(paths[MAX_BACKUPS].exists());
    }

    #[test]
    fn claude_directory_encoding_collisions_fail_closed() {
        let (_r, home, project, _data) = fixture();
        let nested = project.join("a/b");
        let flat = project.join("a-b");
        fs::create_dir_all(&nested).unwrap();
        fs::create_dir(&flat).unwrap();
        assert!(validate_scope(
            &home,
            &nested.to_string_lossy(),
            &[flat.to_string_lossy().into_owned()]
        )
        .is_err());
        assert!(validate_scope(
            &home,
            &nested.to_string_lossy(),
            &[nested.to_string_lossy().into_owned()]
        )
        .is_ok());
    }

    #[test]
    fn explicit_saves_are_project_scoped_conflict_checked_and_recoverable() {
        let (_r, home, project, _data) = fixture();
        let p = project.to_string_lossy();
        save(&home, &p, "MEMORY.md", "first", None).unwrap();
        assert!(save(&home, &p, "MEMORY.md", "overwrite", None).is_err());
        save(&home, &p, "MEMORY.md", "second", Some("first")).unwrap();
        assert!(save(&home, &p, "MEMORY.md", "stale", Some("first")).is_err());
        let backups = backups(&home, &p, "MEMORY.md").unwrap();
        assert_eq!(backups.len(), 1);
        assert_eq!(
            read_backup(&home, &p, "MEMORY.md", &backups[0].id)
                .unwrap()
                .content
                .as_deref(),
            Some("first")
        );
        assert!(read_backup(&home, &p, "other.md", &backups[0].id).is_err());
        for name in [
            "../escape.md",
            "inbox/../../escape.md",
            "/tmp/escape.md",
            "x.json",
            ".hidden.md",
            "a\\b.md",
        ] {
            assert!(save(&home, &p, name, "bad", None).is_err(), "{name}");
        }
        assert!(save(&home, &p, "big.md", &"x".repeat(MAX_FILE + 1), None).is_err());
        assert!(save(&home, &p, "nul.md", "\0", None).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_files_and_parent_directories_are_rejected() {
        use std::os::unix::fs::symlink;
        let (_r, home, project, _data) = fixture();
        let p = project.to_string_lossy();
        save(&home, &p, "MEMORY.md", "index", None).unwrap();
        let dir = directory(&home, &p).unwrap();
        let outside = home.join("outside.md");
        fs::write(&outside, "untouched").unwrap();
        symlink(&outside, dir.join("evil.md")).unwrap();
        assert!(read(&home, &p, "evil.md").is_err());
        assert!(save(&home, &p, "evil.md", "bad", Some("untouched")).is_err());
        symlink(&home, dir.join("inbox")).unwrap();
        assert!(save(&home, &p, "inbox/outside.md", "bad", Some("untouched")).is_err());
        assert_eq!(fs::read_to_string(outside).unwrap(), "untouched");
    }
}
