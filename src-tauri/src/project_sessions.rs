use crate::conversation_media::{
    codex_generated_image_result, generated_image_attachment, inline_image_attachment,
    ConversationAttachment,
};
use crate::project_memory::encode_claude_project_dir;
use crate::session_budget::SessionBudget;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_SESSIONS_PER_TOOL: usize = 12;
const CLAUDE_TITLE_READ_LIMIT: u64 = 96 * 1024;
const PREVIEW_LIST_LIMIT: usize = 80;
const PREVIEW_BODY_LIMIT: usize = 2400;
const PREVIEW_FILE_READ_LIMIT: u64 = 128 * 1024;
const HANDOFF_FILE_READ_LIMIT: u64 = 512 * 1024;
const HANDOFF_MESSAGE_LIMIT: usize = 24;
const HANDOFF_TEXT_LIMIT: usize = 18_000;
const TRANSCRIPT_FILE_READ_LIMIT: u64 = 32 * 1024 * 1024;
// Claude 转录单行可能非常长（大段粘贴、工具结果）。逐行读取时给每行封顶，
// 避免一行就把内存拉爆。
const TRANSCRIPT_LINE_LIMIT: usize = 256 * 1024;
// Codex appends compaction/guardian state without removing original messages.
// Leave bounded headroom so a compaction does not immediately hide old chat.
const CODEX_TRANSCRIPT_FILE_READ_LIMIT: u64 = 64 * 1024 * 1024;
const CODEX_HEADER_READ_LIMIT: usize = 1024 * 1024;
const TRANSCRIPT_MESSAGE_LIMIT: usize = 500;
const TRANSCRIPT_TEXT_BYTE_LIMIT: usize = 2 * 1024 * 1024;
const TRANSCRIPT_INLINE_IMAGE_LIMIT: usize = 8 * 1024 * 1024;
const TRANSCRIPT_ATTACHMENT_LIMIT: usize = 32;
// Pi stores one JSONL file per session. Keep discovery and transcript parsing bounded even
// when a user points PI_CODING_AGENT_SESSION_DIR at a directory shared by many projects.
const PI_SESSION_SCAN_LIMIT: usize = 2_000;
const PI_SESSION_DIRECTORY_ENTRY_LIMIT: usize = 20_000;
const PI_SESSION_FILE_READ_LIMIT: u64 = 64 * 1024 * 1024;
const PI_SESSION_LIST_PARSE_LIMIT: u64 = 2 * 1024 * 1024;
const PI_SESSION_HEADER_READ_LIMIT: u64 = 64 * 1024;
const PI_SESSION_LINE_READ_LIMIT: usize = 1024 * 1024;
const PI_SESSION_ENTRY_LIMIT: usize = 200_000;
const PI_SETTINGS_READ_LIMIT: u64 = 64 * 1024;
// Command Code 的会话目录名是它自己编的 slug，不可还原，找这个项目的会话只能
// 逐个读 header 复核 cwd。给扫描封顶，别让一台机器上攒了很多项目时卡住列表。
const COMMANDCODE_SCAN_LIMIT: usize = 600;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectHistorySession {
    pub id: String,
    pub tool: String,
    pub title: String,
    pub preview: String,
    pub at_ms: u64,
    pub budget: SessionBudget,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectHistoryPreview {
    pub id: String,
    pub tool: String,
    pub title: String,
    pub at_ms: u64,
    pub body: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectHistoryGroup {
    pub tool: String,
    pub label: String,
    pub sessions: Vec<ProjectHistorySession>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectHistory {
    pub groups: Vec<ProjectHistoryGroup>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionHandoffMessage {
    pub role: String,
    pub text: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionHandoffPreview {
    pub source_tool: String,
    pub source_id: String,
    pub source_title: String,
    pub source_at_ms: u64,
    pub messages: Vec<SessionHandoffMessage>,
    pub truncated: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptMessage {
    pub role: String,
    pub text: String,
    pub attachments: Vec<ConversationAttachment>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptPreview {
    pub source_tool: String,
    pub source_id: String,
    pub source_title: String,
    pub source_at_ms: u64,
    pub messages: Vec<ConversationTranscriptMessage>,
    pub truncated: bool,
}

pub fn encode_grok_cwd(cwd: &str) -> String {
    let mut out = String::with_capacity(cwd.len() * 3);
    for byte in cwd.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char);
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(serde::Deserialize)]
struct PiSessionDirSetting {
    #[serde(
        rename = "sessionDir",
        default,
        deserialize_with = "deserialize_pi_session_dir"
    )]
    session_dir: Option<Option<String>>,
}

fn deserialize_pi_session_dir<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum PiSettingValue {
    Missing,
    Null,
    Path(String),
}

/// Normalize a Pi path the same way its `resolvePath`/`normalizePath` use it for an invocation
/// whose cwd is `cwd`. This intentionally does not canonicalize symlinks: Pi uses lexical
/// resolution too, and callers reject symlinks before opening any session data.
fn pi_resolve_path(raw: &str, cwd: &Path, home: &Path) -> Result<PathBuf, String> {
    if raw.is_empty() || raw.contains('\0') {
        return Err("Pi 会话目录配置无效".into());
    }
    if raw.starts_with("file://") {
        return Err("Pi 会话目录的 file:// URL 暂不支持安全解析".into());
    }
    let expanded = if raw == "~" {
        home.to_path_buf()
    } else if let Some(rest) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        home.join(rest)
    } else {
        PathBuf::from(raw)
    };
    let joined = if expanded.is_absolute() {
        expanded
    } else {
        cwd.join(expanded)
    };
    let mut normalized = PathBuf::new();
    for component in joined.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                if !normalized.pop() && !normalized.has_root() {
                    normalized.push("..");
                }
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    if !normalized.is_absolute() {
        return Err("Pi 会话目录无法解析为绝对路径".into());
    }
    Ok(normalized)
}

fn pi_cwd_absolute(cwd: &str, home: &Path) -> Result<PathBuf, String> {
    let cwd = require_cwd(cwd)?;
    if cwd.contains('\0') {
        return Err("项目路径无效".into());
    }
    let base = std::env::current_dir().unwrap_or_else(|_| home.to_path_buf());
    pi_resolve_path(&cwd, &base, home)
}

fn pi_session_directory_for(
    cwd: &str,
    home: &Path,
    agent_dir_env: Option<&str>,
    session_dir_env: Option<&str>,
    global_setting: PiSettingValue,
) -> Result<PathBuf, String> {
    let cwd_path = pi_cwd_absolute(cwd, home)?;
    let session_override = session_dir_env.filter(|value| !value.is_empty());
    let configured = if let Some(path) = session_override {
        Some(path.to_string())
    } else {
        match &global_setting {
            PiSettingValue::Path(path) if !path.is_empty() => Some(path.clone()),
            PiSettingValue::Path(_) | PiSettingValue::Null | PiSettingValue::Missing => None,
        }
    };

    let directory = if let Some(path) = configured.as_deref() {
        pi_resolve_path(path, &cwd_path, home)?
    } else {
        let agent_dir = agent_dir_env
            .filter(|value| !value.is_empty())
            .map(|value| pi_resolve_path(value, &cwd_path, home))
            .transpose()?
            .unwrap_or_else(|| home.join(".pi").join("agent"));
        let project_cwd = cwd_path.to_string_lossy();
        let encoded = project_cwd
            .strip_prefix('/')
            .or_else(|| project_cwd.strip_prefix('\\'))
            .unwrap_or(&project_cwd)
            .replace(['/', '\\', ':'], "-");
        agent_dir.join("sessions").join(format!("--{encoded}--"))
    };
    reject_pi_symlink_path(&directory)?;
    Ok(directory)
}

fn pi_setting_from_file(path: &Path) -> Result<PiSettingValue, String> {
    reject_pi_symlink_path(path)?;
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(PiSettingValue::Missing)
        }
        Err(_) => return Err("无法读取 Pi 的 sessionDir 设置".into()),
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err("Pi 的设置文件不是普通文件".into());
    }
    if metadata.len() > PI_SETTINGS_READ_LIMIT {
        return Err("Pi 的设置文件超过安全上限".into());
    }
    let file = open_pi_file(path)?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize + 1);
    file.take(PI_SETTINGS_READ_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "无法读取 Pi 的 sessionDir 设置".to_string())?;
    if bytes.len() as u64 > PI_SETTINGS_READ_LIMIT {
        return Err("Pi 的设置文件超过安全上限".into());
    }
    // Deserialize only this setting. Other settings (including historical credential fields)
    // are ignored and never surfaced in errors or logs.
    let setting: PiSessionDirSetting = serde_json::from_slice(&bytes)
        .map_err(|_| "Pi 的设置文件无效，无法安全解析 sessionDir".to_string())?;
    Ok(match setting.session_dir {
        Some(Some(value)) => PiSettingValue::Path(value),
        Some(None) => PiSettingValue::Null,
        None => PiSettingValue::Missing,
    })
}

/// Reject links in an existing session path; missing suffixes are fine (listing simply returns
/// empty and the Pi process may create the native directory on first use).
fn reject_pi_symlink_path(path: &Path) -> Result<(), String> {
    let mut current = PathBuf::new();
    for component in path.components() {
        current.push(component.as_os_str());
        match fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err("Pi 会话路径包含符号链接".into())
            }
            Ok(metadata) if current != path && !metadata.is_dir() => {
                return Err("Pi 会话路径中包含非目录组件".into())
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(_) => return Err("无法访问 Pi 会话路径".into()),
        }
    }
    Ok(())
}

#[cfg(any(unix, windows))]
fn open_pi_file(path: &Path) -> Result<fs::File, String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Pi 会话路径不是普通文件".to_string())?;
    let path_metadata =
        fs::symlink_metadata(path).map_err(|_| "无法安全打开 Pi 会话文件".to_string())?;
    if path_metadata.file_type().is_symlink() || !path_metadata.is_file() {
        return Err("Pi 会话路径不是普通文件".into());
    }
    // The metadata check rejects ordinary final-component links. The platform helper then
    // opens the file and validates the final handle beneath this directory to close parent swaps.
    let file = crate::conversation_media::open_project_regular_file(parent, path)?;
    if !file
        .metadata()
        .map_err(|_| "无法读取 Pi 会话元数据".to_string())?
        .is_file()
    {
        return Err("Pi 会话路径不是普通文件".into());
    }
    Ok(file)
}

#[cfg(unix)]
fn open_pi_directory_nofollow(path: &Path) -> Result<fs::File, String> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::OpenOptionsExt;
    use std::path::Component;

    if !path.is_absolute() {
        return Err("Pi 会话目录必须是绝对路径".into());
    }
    let mut directory = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC)
        .open("/")
        .map_err(|_| "Pi 会话目录无法安全打开".to_string())?;
    for component in path.components() {
        let Component::Normal(name) = component else {
            if matches!(component, Component::RootDir) {
                continue;
            }
            return Err("Pi 会话目录包含非法路径组件".into());
        };
        let name =
            CString::new(name.as_bytes()).map_err(|_| "Pi 会话目录包含非法路径组件".to_string())?;
        // SAFETY: directory is a pinned directory fd and name is one NUL-free component.
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY
                    | libc::O_DIRECTORY
                    | libc::O_NOFOLLOW
                    | libc::O_NONBLOCK
                    | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return Err("Pi 会话目录含符号链接或无法安全打开".into());
        }
        // SAFETY: openat returned a new owned directory descriptor.
        directory = unsafe { fs::File::from_raw_fd(fd) };
    }
    Ok(directory)
}

fn pi_session_directory_with_home(cwd: &str, home: &Path) -> Result<PathBuf, String> {
    let agent_dir_env = std::env::var("PI_CODING_AGENT_DIR").ok();
    let session_dir_env = std::env::var("PI_CODING_AGENT_SESSION_DIR").ok();
    if session_dir_env
        .as_deref()
        .is_some_and(|value| !value.is_empty())
    {
        return pi_session_directory_for(
            cwd,
            home,
            agent_dir_env.as_deref(),
            session_dir_env.as_deref(),
            PiSettingValue::Missing,
        );
    }
    let cwd_path = pi_cwd_absolute(cwd, home)?;
    let agent_dir = agent_dir_env
        .as_deref()
        .filter(|value| !value.is_empty())
        .map(|value| pi_resolve_path(value, &cwd_path, home))
        .transpose()?
        .unwrap_or_else(|| home.join(".pi").join("agent"));
    let global_setting = pi_setting_from_file(&agent_dir.join("settings.json"))?;
    pi_session_directory_for(
        cwd,
        home,
        agent_dir_env.as_deref(),
        session_dir_env.as_deref(),
        global_setting,
    )
}

/// Resolve the effective Pi session directory for a project. The path follows Pi's native
/// agent/session environment and settings rather than creating a Roster-owned history store.
pub(crate) fn pi_session_directory(cwd: &str) -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or_else(|| "找不到用户主目录".to_string())?;
    pi_session_directory_with_home(cwd, &home)
}

fn parse_rfc3339_ms(value: &str) -> Option<u64> {
    chrono::DateTime::parse_from_rfc3339(value.trim())
        .ok()
        .map(|time| time.timestamp_millis().max(0) as u64)
}

fn preview_excerpt(text: &str, limit: usize) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return String::new();
    }
    if collapsed.chars().count() <= limit {
        collapsed
    } else {
        format!("{}…", collapsed.chars().take(limit).collect::<String>())
    }
}

fn preview_title(text: &str) -> String {
    let excerpt = preview_excerpt(text, 36);
    if excerpt.is_empty() {
        "未命名会话".into()
    } else {
        excerpt
    }
}

fn history_session(
    id: impl Into<String>,
    tool: &str,
    raw: &str,
    at_ms: u64,
) -> ProjectHistorySession {
    ProjectHistorySession {
        id: id.into(),
        tool: tool.into(),
        title: preview_title(raw),
        preview: preview_excerpt(raw, PREVIEW_LIST_LIMIT),
        at_ms,
        budget: SessionBudget::unknown(),
    }
}

/// 单会话文件的字节数。取不到（文件没了、没权限）就是 0，调用方按"体积未知"处理。
fn file_bytes(path: &Path) -> u64 {
    path.metadata().map(|meta| meta.len()).unwrap_or(0)
}

fn sqlite_has_table(connection: &rusqlite::Connection, table: &str) -> bool {
    connection
        .query_row(
            "SELECT EXISTS(
                 SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1
             )",
            rusqlite::params![table],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists != 0)
        .unwrap_or(false)
}

fn sqlite_table_has_column(connection: &rusqlite::Connection, table: &str, column: &str) -> bool {
    connection
        .query_row(
            "SELECT EXISTS(
                 SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2
             )",
            rusqlite::params![table, column],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists != 0)
        .unwrap_or(false)
}

fn sqlite_uses_v2_schema(connection: &rusqlite::Connection) -> bool {
    sqlite_has_table(connection, "session_v2")
        && sqlite_has_table(connection, "session_message")
        && sqlite_has_table(connection, "session_part")
}

/// 一家 SQLite 会话库的单会话体积。v1 的 `part.data` 存消息体，用
/// `LENGTH(CAST(data AS BLOB))` 取 UTF-8 字节数（`LENGTH(text)` 数的是字符，中文会少算）。
/// 查询失败（旧 schema、库损坏）就保持"体积未知"，绝不猜。
fn sqlite_sizes_into(
    connection: &rusqlite::Connection,
    provider_id: &str,
    sessions: &mut [ProjectHistorySession],
) {
    if sessions.is_empty() {
        return;
    }
    let placeholders = std::iter::repeat_n("?", sessions.len())
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT session_id, COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)
         FROM part
         WHERE session_id IN ({placeholders})
         GROUP BY session_id"
    );
    let Ok(mut statement) = connection.prepare(&sql) else {
        return;
    };
    let ids = sessions
        .iter()
        .map(|session| session.id.clone())
        .collect::<Vec<_>>();
    let Ok(rows) = statement.query_map(rusqlite::params_from_iter(ids.iter()), |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
    }) else {
        return;
    };
    let sizes = rows
        .flatten()
        .map(|(id, bytes)| (id, bytes.max(0) as u64))
        .collect::<std::collections::HashMap<_, _>>();
    for session in sessions.iter_mut() {
        if let Some(bytes) = sizes.get(&session.id) {
            session.budget = SessionBudget::for_bytes(provider_id, *bytes);
        }
    }
}

/// OpenCode v2 会话体积：累加原生 `session_part.data`、用户消息 `session_message.data`
/// 以及从 v1 迁移过来的 `assistant` `$.content` 数组；不计 `assistant` 上的 git `snapshot`
/// 文件列表等非对话元数据，避免少量轮次的正常会话被误判超窗拦截。
fn sqlite_v2_sizes_into(
    connection: &rusqlite::Connection,
    provider_id: &str,
    sessions: &mut [ProjectHistorySession],
) {
    if sessions.is_empty() {
        return;
    }
    let has_messages = sqlite_has_table(connection, "session_message");
    let has_parts = sqlite_has_table(connection, "session_part");
    if !has_messages && !has_parts {
        return;
    }
    let placeholders = std::iter::repeat_n("?", sessions.len())
        .collect::<Vec<_>>()
        .join(",");
    let ids = sessions
        .iter()
        .map(|session| session.id.clone())
        .collect::<Vec<_>>();
    let mut totals = std::collections::HashMap::<String, u64>::new();

    if has_parts {
        let sql = format!(
            "SELECT session_id, COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)
             FROM session_part
             WHERE session_id IN ({placeholders})
             GROUP BY session_id"
        );
        if let Ok(mut statement) = connection.prepare(&sql) {
            if let Ok(rows) = statement.query_map(rusqlite::params_from_iter(ids.iter()), |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            }) {
                for (id, bytes) in rows.flatten() {
                    *totals.entry(id).or_default() += bytes.max(0) as u64;
                }
            }
        }
    }

    if has_messages {
        let sql = format!(
            "SELECT session_id, COALESCE(SUM(
                 CASE
                     WHEN type = 'user' THEN LENGTH(CAST(data AS BLOB))
                     WHEN type = 'assistant'
                          AND json_valid(data)
                          AND json_type(data, '$.content') = 'array'
                          AND json_array_length(data, '$.content') > 0
                         THEN LENGTH(CAST(json_extract(data, '$.content') AS BLOB))
                     ELSE 0
                 END
             ), 0)
             FROM session_message
             WHERE session_id IN ({placeholders})
             GROUP BY session_id"
        );
        if let Ok(mut statement) = connection.prepare(&sql) {
            if let Ok(rows) = statement.query_map(rusqlite::params_from_iter(ids.iter()), |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            }) {
                for (id, bytes) in rows.flatten() {
                    *totals.entry(id).or_default() += bytes.max(0) as u64;
                }
            }
        }
    }

    for session in sessions.iter_mut() {
        if let Some(bytes) = totals.get(&session.id).copied().filter(|&b| b > 0) {
            session.budget = SessionBudget::for_bytes(provider_id, bytes);
        }
    }
}

fn preview_body(parts: &[String]) -> String {
    preview_excerpt(&parts.join("\n\n"), PREVIEW_BODY_LIMIT)
}

fn user_text_from_claude_message(value: &serde_json::Value) -> Option<String> {
    let content = value.get("message")?.get("content")?;
    if let Some(text) = content.as_str() {
        return Some(text.to_string());
    }
    let mut parts = Vec::new();
    for item in content.as_array()? {
        if item.get("type").and_then(|value| value.as_str()) == Some("text") {
            if let Some(text) = item.get("text").and_then(|value| value.as_str()) {
                parts.push(text);
            }
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" "))
    }
}

fn is_noise_user_text(text: &str) -> bool {
    let trimmed = text.trim();
    trimmed.is_empty()
        || trimmed.starts_with("<command-name>")
        || trimmed.starts_with("<command-message>")
        || trimmed.starts_with("<local-command")
}

fn claude_jsonl_cwd(path: &Path) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    let mut reader = BufReader::new(file);
    for _ in 0..8 {
        let line = read_line_bounded(&mut reader, TRANSCRIPT_LINE_LIMIT)?;
        if line.trim().is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line.trim_end()) else {
            continue;
        };
        if let Some(session_cwd) = value.get("cwd").and_then(|item| item.as_str()) {
            if !session_cwd.trim().is_empty() {
                return Some(session_cwd.to_string());
            }
        }
    }
    None
}

/// 单行读取但有上限：超长行的剩余部分直接丢弃（不累积进内存），
/// 避免下一行接上残尾导致 JSON 解析错位。
fn read_line_bounded<R: BufRead>(reader: &mut R, max: usize) -> Option<String> {
    let mut buffer = Vec::new();
    {
        let mut limited = (&mut *reader).take((max + 1) as u64);
        if limited.read_until(b'\n', &mut buffer).ok()? == 0 {
            return None;
        }
    }
    if buffer.last() != Some(&b'\n') && buffer.len() > max {
        let mut chunk = [0u8; 8192];
        loop {
            match reader.read(&mut chunk) {
                Ok(0) => break,
                Ok(read) => {
                    if chunk[..read].contains(&b'\n') {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        buffer.truncate(max);
    }
    Some(String::from_utf8_lossy(&buffer).into_owned())
}

/// 有界读取小体积文本文件：符号链接、非常规文件与超限内容都当读不到。
fn read_text_bounded(path: &Path, limit: u64) -> Option<String> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > limit {
        return None;
    }
    fs::read_to_string(path).ok()
}

fn claude_file_matches_cwd(path: &Path, cwd: &str, allow_missing: bool) -> bool {
    match claude_jsonl_cwd(path) {
        Some(session_cwd) => same_project_cwd(&session_cwd, cwd),
        None => allow_missing,
    }
}

fn is_encoded_claude_dir(dir: &Path, cwd: &str) -> bool {
    dir.file_name().and_then(|name| name.to_str()) == Some(encode_claude_project_dir(cwd).as_str())
}

fn dir_has_matching_claude_cwd(dir: &Path, cwd: &str) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let path = entry.path();
        path.extension().and_then(|ext| ext.to_str()) == Some("jsonl")
            && claude_file_matches_cwd(&path, cwd, false)
    })
}

fn claude_session_from_jsonl(
    path: &Path,
    cwd: &str,
    allow_missing_cwd: bool,
) -> Option<ProjectHistorySession> {
    if !claude_file_matches_cwd(path, cwd, allow_missing_cwd) {
        return None;
    }
    let id = path.file_stem()?.to_str()?.to_string();
    if id.is_empty() {
        return None;
    }
    let mut file = fs::File::open(path).ok()?;
    let mut buf = String::new();
    let _ = file
        .by_ref()
        .take(CLAUDE_TITLE_READ_LIMIT)
        .read_to_string(&mut buf);
    if buf.is_empty() {
        file.seek(SeekFrom::Start(0)).ok()?;
        let _ = file.take(8 * 1024).read_to_string(&mut buf);
    }
    let mut raw_title = String::new();
    for line in buf.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        if value.get("type").and_then(|value| value.as_str()) != Some("user") {
            continue;
        }
        if value.get("isSidechain").and_then(|value| value.as_bool()) == Some(true) {
            continue;
        }
        let Some(text) = user_text_from_claude_message(&value) else {
            continue;
        };
        if is_noise_user_text(&text) {
            continue;
        }
        raw_title = text;
        break;
    }
    let at_ms = path
        .metadata()
        .and_then(|meta| meta.modified())
        .map(millis)
        .unwrap_or(0);
    let mut session = history_session(id, "claude", &raw_title, at_ms);
    session.budget = SessionBudget::for_bytes("claude", file_bytes(path));
    Some(session)
}

fn find_claude_project_dir(home: &Path, cwd: &str) -> Option<PathBuf> {
    let projects = home.join(".claude").join("projects");
    let encoded = projects.join(encode_claude_project_dir(cwd));
    // 先认"里面真有这个项目的会话"，再认"名字对得上"。Claude 各版本对非 ASCII
    // 路径的编码并不一致（`/杂项` 新版会变成 `---`），而且项目记忆功能会按
    // Roster 自己的编码建出同名空目录；只看名字会选中那个空壳，导致明明有历史
    // 却报"会话不属于当前项目"。
    if encoded.is_dir() && dir_has_matching_claude_cwd(&encoded, cwd) {
        return Some(encoded);
    }
    for entry in fs::read_dir(&projects).ok()?.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if dir_has_matching_claude_cwd(&path, cwd) {
            return Some(path);
        }
    }
    // 谁都没有会话时才退回名字匹配的目录：新项目还没写过历史，这条路要留着。
    if encoded.is_dir() && is_encoded_claude_dir(&encoded, cwd) {
        return Some(encoded);
    }
    None
}

fn list_claude_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    let Some(dir) = find_claude_project_dir(home, cwd) else {
        return Vec::new();
    };
    let allow_missing = is_encoded_claude_dir(&dir, cwd);
    let mut sessions = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return sessions,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
            continue;
        }
        if let Some(session) = claude_session_from_jsonl(&path, cwd, allow_missing) {
            sessions.push(session);
        }
    }
    sessions.sort_by_key(|session| std::cmp::Reverse(session.at_ms));
    sessions.truncate(MAX_SESSIONS_PER_TOOL);
    sessions
}

/// Command Code 的会话落在 `~/.commandcode/projects/<slug>/<id>.jsonl`，旁挂
/// `<id>.meta.json` 与 `<id>.checkpoints.jsonl`。`<slug>` 是 CLI 自己的编码
/// （小写、驼峰再切一刀、非字母数字压成 `-`），还原不可靠，所以一律读会话文件
/// 首行的 header `cwd` 复核项目归属，目录名只当扫描入口。
fn commandcode_home(home: &Path) -> PathBuf {
    home.join(".commandcode")
}

/// header：`{"type":"session","id":"…","cwd":"…"}`。取到的 id 才算数，
/// 文件名只是磁盘位置。
fn commandcode_session_header(path: &Path) -> Option<(String, String)> {
    // 扫描是全库范围的，先确认是普通文件：FIFO / 设备文件会把读取挂住。
    if !fs::symlink_metadata(path)
        .map(|meta| meta.is_file())
        .unwrap_or(false)
    {
        return None;
    }
    let file = fs::File::open(path).ok()?;
    let mut reader = BufReader::new(file);
    // header 正常就是首行；多读几行，兜住将来前面插了别的记录的情况。
    for _ in 0..4 {
        let line = read_line_bounded(&mut reader, TRANSCRIPT_LINE_LIMIT)?;
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line.trim_end()) else {
            continue;
        };
        if value.get("type").and_then(|item| item.as_str()) != Some("session") {
            continue;
        }
        let id = value
            .get("id")
            .and_then(|item| item.as_str())
            .map(str::trim)
            .filter(|item| !item.is_empty())?
            .to_string();
        let cwd = value
            .get("cwd")
            .and_then(|item| item.as_str())
            .map(str::trim)
            .filter(|item| !item.is_empty())?
            .to_string();
        return Some((id, cwd));
    }
    None
}

/// `<id>.jsonl` 是会话正文；`<id>.checkpoints.jsonl`、`<id>.prompts.jsonl`
/// 是同一条会话的旁挂文件，不能当独立会话列出来。
fn is_commandcode_session_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    name.ends_with(".jsonl")
        && !name.ends_with(".checkpoints.jsonl")
        && !name.ends_with(".prompts.jsonl")
}

fn commandcode_companion_path(path: &Path, suffix: &str) -> Option<PathBuf> {
    let stem = path.file_stem()?.to_str()?;
    Some(path.with_file_name(format!("{stem}{suffix}")))
}

/// 按修改时间从新到旧（同 mtime 时按名字倒序兜底，保证顺序确定）。
fn commandcode_sorted_by_mtime_desc(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut entries = paths
        .into_iter()
        .map(|path| {
            let at = path
                .metadata()
                .and_then(|meta| meta.modified())
                .map(millis)
                .unwrap_or(0);
            (path, at)
        })
        .collect::<Vec<_>>();
    entries.sort_by(|left, right| right.1.cmp(&left.1).then_with(|| right.0.cmp(&left.0)));
    entries.into_iter().map(|(path, _)| path).collect()
}

/// 扫本机全部 Command Code 会话目录，返回属于 `cwd`、且 id 合法的会话。
/// 目录与文件都按 mtime 从新到旧：扫描封顶时丢的永远是最旧的那批，
/// 而不是 read_dir 的任意顺序。
fn commandcode_session_files(home: &Path, cwd: &str) -> Vec<(PathBuf, String)> {
    let mut files = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut scanned = 0usize;
    let Ok(projects) = fs::read_dir(commandcode_home(home).join("projects")) else {
        return files;
    };
    let dirs = commandcode_sorted_by_mtime_desc(
        projects
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .collect(),
    );
    for dir in dirs {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let candidates = commandcode_sorted_by_mtime_desc(
            entries
                .flatten()
                .map(|entry| entry.path())
                .filter(|path| is_commandcode_session_file(path))
                .collect(),
        );
        for path in candidates {
            scanned += 1;
            if scanned > COMMANDCODE_SCAN_LIMIT {
                return files;
            }
            let Some((id, session_cwd)) = commandcode_session_header(&path) else {
                continue;
            };
            // 文件名必须就是 `<header id>.jsonl`：真实布局两者一致，名字对不上说明
            // 文件被改过（比如 `...jsonl` 这种 stem 是 `..` 的名字）。这种既不列出来，
            // 也不给预览/删除/续接的机会——那些入口都是按 id 拼文件名的。
            if path.file_stem().and_then(|stem| stem.to_str()) != Some(id.as_str()) {
                continue;
            }
            // header 里的 id 会被前端拿去预览/删除/续接：不安全的直接不列出来。
            if !is_safe_component(&id) || !same_project_cwd(&session_cwd, cwd) {
                continue;
            }
            // 同一个 id 出现在两个 slug 目录（编码变过 / 拷贝）时只留最新的一条。
            if !seen.insert(id.clone()) {
                continue;
            }
            files.push((path, id));
        }
    }
    files
}

/// 会话条目：`{"type":"message","message":{"role":"user"|"assistant","content":[…]}}`。
/// thinking / tool_use / tool_result 都不是对话内容，只认 text 段。
fn commandcode_entry_role(value: &serde_json::Value) -> Option<&str> {
    if value.get("type").and_then(|item| item.as_str()) != Some("message") {
        return None;
    }
    match value
        .get("message")?
        .get("role")
        .and_then(|item| item.as_str())?
    {
        "user" => Some("user"),
        "assistant" => Some("assistant"),
        _ => None,
    }
}

fn commandcode_message_text(value: &serde_json::Value) -> Option<String> {
    let content = value.get("message")?.get("content")?;
    if let Some(text) = content.as_str() {
        return (!text.trim().is_empty()).then(|| text.to_string());
    }
    let parts = content
        .as_array()?
        .iter()
        .filter(|item| item.get("type").and_then(|item| item.as_str()) == Some("text"))
        .filter_map(|item| item.get("text").and_then(|item| item.as_str()))
        .collect::<Vec<_>>();
    (!parts.is_empty()).then(|| parts.join("\n"))
}

fn commandcode_meta_title(path: &Path) -> Option<String> {
    let meta = commandcode_companion_path(path, ".meta.json")?;
    let text = read_text_bounded(&meta, CLAUDE_TITLE_READ_LIMIT)?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let title = value
        .get("title")
        .and_then(|item| item.as_str())
        .map(str::trim)
        .filter(|item| !item.is_empty())?;
    Some(title.to_string())
}

/// `-p`（对话工作台）跑出来的会话没有 meta 标题，就退回首条用户消息——
/// 与 Claude / Qwen 的列表口径一致。
fn commandcode_first_user_text(path: &Path) -> Option<String> {
    let mut file = fs::File::open(path).ok()?;
    let buf = read_lossy_prefix(&mut file, CLAUDE_TITLE_READ_LIMIT);
    buf.lines().find_map(|line| {
        let value = serde_json::from_str::<serde_json::Value>(line).ok()?;
        if commandcode_entry_role(&value) != Some("user") {
            return None;
        }
        let text = sanitize_handoff_text(&commandcode_message_text(&value)?);
        (!text.is_empty() && !is_noise_user_text(&text)).then_some(text)
    })
}

fn commandcode_history_session(path: &Path, id: &str) -> ProjectHistorySession {
    let at_ms = path
        .metadata()
        .and_then(|meta| meta.modified())
        .map(millis)
        .unwrap_or(0);
    let raw_title = commandcode_meta_title(path)
        .or_else(|| commandcode_first_user_text(path))
        .unwrap_or_default();
    let mut session = history_session(id.to_string(), "cmd", &raw_title, at_ms);
    session.budget = SessionBudget::for_bytes("cmd", file_bytes(path));
    session
}

fn list_commandcode_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    let mut sessions = commandcode_session_files(home, cwd)
        .into_iter()
        .map(|(path, id)| commandcode_history_session(&path, &id))
        .collect::<Vec<_>>();
    sessions.sort_by_key(|session| std::cmp::Reverse(session.at_ms));
    sessions.truncate(MAX_SESSIONS_PER_TOOL);
    sessions
}

/// 按文件名定位会话：id 先过 `require_component_id`，拼出来的永远是单个文件名
/// （没有分隔符，也不会是 `.` / `..`）。命中后再读 header 复核 id 与项目归属。
/// 这里不做扫描封顶——只读命中的那一个文件，且这条路是续接/预览/删除的入口，
/// 被截断会让用户看到"不属于当前项目"这种错误结论。
fn commandcode_session_path(home: &Path, cwd: &str, session_id: &str) -> Result<PathBuf, String> {
    let id = require_component_id(session_id)?;
    let file_name = format!("{id}.jsonl");
    let Ok(projects) = fs::read_dir(commandcode_home(home).join("projects")) else {
        return Err("找不到这个 cmd 会话".to_string());
    };
    for project in projects.flatten() {
        let dir = project.path();
        if !dir.is_dir() {
            continue;
        }
        let path = dir.join(&file_name);
        if !path.is_file() {
            continue;
        }
        let Some((found_id, session_cwd)) = commandcode_session_header(&path) else {
            continue;
        };
        if found_id == id && same_project_cwd(&session_cwd, cwd) {
            return Ok(path);
        }
    }
    Err("找不到这个 cmd 会话".to_string())
}

fn collect_commandcode_preview_parts(buf: &str) -> Vec<String> {
    let mut parts = Vec::new();
    for line in buf.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let Some(role) = commandcode_entry_role(&value) else {
            continue;
        };
        let Some(raw) = commandcode_message_text(&value) else {
            continue;
        };
        let text = sanitize_handoff_text(&raw);
        if text.is_empty() || (role == "user" && is_noise_user_text(&text)) {
            continue;
        }
        parts.push(text);
        if parts.len() >= 8 {
            break;
        }
    }
    parts
}

fn commandcode_handoff_message(value: &serde_json::Value) -> Option<SessionHandoffMessage> {
    let role = commandcode_entry_role(value)?;
    let text = sanitize_handoff_text(&commandcode_message_text(value)?);
    if text.is_empty() || (role == "user" && is_noise_user_text(&text)) {
        return None;
    }
    Some(SessionHandoffMessage {
        role: role.to_string(),
        text,
    })
}

fn preview_commandcode(
    home: &Path,
    cwd: &str,
    session_id: &str,
) -> Result<ProjectHistoryPreview, String> {
    let path = commandcode_session_path(home, cwd, session_id)?;
    let id = session_id.trim();
    let session = commandcode_history_session(&path, id);
    let mut file = fs::File::open(&path).map_err(|error| error.to_string())?;
    let buf = read_lossy_prefix(&mut file, PREVIEW_FILE_READ_LIMIT);
    Ok(preview_result(
        session,
        preview_body(&collect_commandcode_preview_parts(&buf)),
    ))
}

fn delete_commandcode(home: &Path, cwd: &str, session_id: &str) -> Result<(), String> {
    let id = require_component_id(session_id)?;
    let path = commandcode_session_path(home, cwd, &id)?;
    fs::remove_file(&path).map_err(|error| error.to_string())?;
    // 旁挂文件与文件快照一律按**已校验的 id** 拼，绝不用文件名 stem：
    // `...jsonl` 的 stem 是 `..`，拿它拼出的 file-history 路径会指到
    // ~/.commandcode 本身，remove_dir_all 会把整个 CLI 目录（含凭据）删掉。
    let dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
    for suffix in [".meta.json", ".checkpoints.jsonl", ".prompts.jsonl"] {
        let companion = dir.join(format!("{id}{suffix}"));
        if companion.is_file() {
            let _ = fs::remove_file(companion);
        }
    }
    let history_root = commandcode_home(home).join("file-history");
    let history = history_root.join(&id);
    if history.is_dir() && is_within_dir(&history_root, &history) {
        let _ = fs::remove_dir_all(&history);
    }
    Ok(())
}

fn grok_home(home: &Path) -> PathBuf {
    std::env::var_os("GROK_HOME")
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| home.join(".grok"))
}

fn find_grok_session_group(home: &Path, cwd: &str) -> Option<PathBuf> {
    let root = grok_home(home).join("sessions");
    let encoded = root.join(encode_grok_cwd(cwd));
    if encoded.is_dir() {
        return Some(encoded);
    }
    for entry in fs::read_dir(&root).ok()?.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if let Ok(text) = fs::read_to_string(path.join(".cwd")) {
            if text.trim() == cwd {
                return Some(path);
            }
        }
    }
    None
}

fn grok_session_from_dir(path: &Path) -> Option<ProjectHistorySession> {
    let id = path.file_name()?.to_str()?.to_string();
    if id.is_empty() || id.starts_with('.') {
        return None;
    }
    let summary_path = path.join("summary.json");
    if !summary_path.is_file() {
        return None;
    }
    let summary_text =
        read_utf8_file_bounded(&summary_path, HANDOFF_FILE_READ_LIMIT, "Grok 会话摘要").ok()?;
    let summary: serde_json::Value = serde_json::from_str(&summary_text).ok()?;
    if summary.get("session_kind").and_then(|value| value.as_str()) == Some("subagent") {
        return None;
    }
    let raw_title = summary
        .get("generated_title")
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty())
        .or_else(|| {
            summary
                .get("session_summary")
                .and_then(|value| value.as_str())
                .filter(|value| !value.trim().is_empty())
        })
        .map(str::to_string)
        .unwrap_or_else(|| id.clone());
    let preview_source = summary
        .get("session_summary")
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(raw_title.as_str());
    let at_ms = ["last_active_at", "updated_at", "created_at"]
        .iter()
        .find_map(|key| {
            summary
                .get(*key)
                .and_then(|value| value.as_str())
                .and_then(parse_rfc3339_ms)
        })
        .or_else(|| {
            path.metadata()
                .and_then(|meta| meta.modified())
                .ok()
                .map(millis)
        })
        .unwrap_or(0);
    let mut session = history_session(id, "grok", &raw_title, at_ms);
    if !preview_source.is_empty() {
        session.preview = preview_excerpt(preview_source, PREVIEW_LIST_LIMIT);
    }
    session.budget = SessionBudget::for_bytes("grok", file_bytes(&path.join("chat_history.jsonl")));
    Some(session)
}

fn list_grok_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    let Some(dir) = find_grok_session_group(home, cwd) else {
        return Vec::new();
    };
    let mut sessions = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return sessions,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if let Some(session) = grok_session_from_dir(&path) {
            sessions.push(session);
        }
    }
    sessions.sort_by_key(|session| std::cmp::Reverse(session.at_ms));
    sessions.truncate(MAX_SESSIONS_PER_TOOL);
    sessions
}

const CODEX_SCAN_LIMIT: usize = 600;

fn sorted_named_dirs(dir: &Path) -> Vec<PathBuf> {
    let mut dirs = fs::read_dir(dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect::<Vec<_>>();
    dirs.sort();
    dirs
}

fn same_project_cwd(left: &str, right: &str) -> bool {
    let left_normalized = crate::project_memory::normalize_project_cwd(left);
    let right_normalized = crate::project_memory::normalize_project_cwd(right);
    if left_normalized == right_normalized {
        return true;
    }
    match (
        Path::new(&left_normalized).canonicalize(),
        Path::new(&right_normalized).canonicalize(),
    ) {
        (Ok(left), Ok(right)) => left == right,
        _ => false,
    }
}

fn is_codex_subagent(payload: &serde_json::Value) -> bool {
    payload
        .get("thread_source")
        .and_then(|value| value.as_str())
        == Some("subagent")
        || payload
            .get("source")
            .and_then(|value| value.get("subagent"))
            .is_some()
}

fn is_noise_codex_text(text: &str) -> bool {
    let trimmed = text.trim();
    trimmed.is_empty()
        || trimmed.starts_with('<')
        || trimmed.starts_with("# AGENTS.md")
        || trimmed.starts_with("# CLAUDE.md")
}

fn first_codex_user_text(buf: &str) -> String {
    for line in buf.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        if value.get("type").and_then(|value| value.as_str()) != Some("response_item") {
            continue;
        }
        let Some(payload) = value.get("payload") else {
            continue;
        };
        if payload.get("type").and_then(|value| value.as_str()) != Some("message") {
            continue;
        }
        if payload.get("role").and_then(|value| value.as_str()) != Some("user") {
            continue;
        }
        for item in payload
            .get("content")
            .and_then(|value| value.as_array())
            .into_iter()
            .flatten()
        {
            if item.get("type").and_then(|value| value.as_str()) != Some("input_text") {
                continue;
            }
            let Some(text) = item.get("text").and_then(|value| value.as_str()) else {
                continue;
            };
            if is_noise_codex_text(text) {
                continue;
            }
            return text.to_string();
        }
    }
    String::new()
}

fn read_lossy_prefix(reader: &mut impl Read, limit: u64) -> String {
    let mut bytes = Vec::new();
    let _ = reader.take(limit).read_to_end(&mut bytes);
    String::from_utf8_lossy(&bytes).into_owned()
}

fn read_codex_header(file: &mut fs::File) -> Option<(serde_json::Value, u64)> {
    file.seek(SeekFrom::Start(0)).ok()?;
    let mut line = Vec::new();
    let read = BufReader::new(&mut *file)
        .take(CODEX_HEADER_READ_LIMIT as u64 + 1)
        .read_until(b'\n', &mut line)
        .ok()?;
    if read == 0 || read > CODEX_HEADER_READ_LIMIT {
        return None;
    }
    file.seek(SeekFrom::Start(read as u64)).ok()?;
    let value = serde_json::from_slice(line.strip_suffix(b"\n").unwrap_or(&line)).ok()?;
    Some((value, read as u64))
}

fn codex_header_matches(
    value: &serde_json::Value,
    cwd: &str,
    session_id: Option<&str>,
) -> Option<String> {
    if value.get("type").and_then(|value| value.as_str()) != Some("session_meta") {
        return None;
    }
    let payload = value.get("payload")?;
    if is_codex_subagent(payload) {
        return None;
    }
    let session_cwd = payload.get("cwd").and_then(|value| value.as_str())?;
    if !same_project_cwd(session_cwd, cwd) {
        return None;
    }
    let id = payload
        .get("session_id")
        .and_then(|value| value.as_str())
        .filter(|value| is_safe_component(value))?
        .to_string();
    if session_id.is_some_and(|expected| expected != id) {
        return None;
    }
    Some(id)
}

fn open_codex_session_file(
    home: &Path,
    path: &Path,
    cwd: &str,
    session_id: Option<&str>,
) -> Result<fs::File, String> {
    let parent = path
        .parent()
        .ok_or_else(|| "找不到这个 Codex 会话".to_string())?;
    // Resolve macOS's conventional /var -> /private/var alias, then constrain the
    // canonical directory to the Codex session root. The no-follow opener verifies
    // the resulting path components again while opening the final file.
    let root = fs::canonicalize(home.join(".codex").join("sessions"))
        .map_err(|_| "找不到这个 Codex 会话".to_string())?;
    let canonical_parent =
        fs::canonicalize(parent).map_err(|_| "找不到这个 Codex 会话".to_string())?;
    if !canonical_parent.starts_with(&root) {
        return Err("找不到这个 Codex 会话".into());
    }
    let canonical_path = canonical_parent.join(
        path.file_name()
            .ok_or_else(|| "找不到这个 Codex 会话".to_string())?,
    );
    // Windows' handle validation constrains the resolved location but does not
    // itself reject an ordinary final symlink that points within the directory.
    let entry =
        fs::symlink_metadata(&canonical_path).map_err(|_| "找不到这个 Codex 会话".to_string())?;
    if !entry.is_file() || entry.file_type().is_symlink() {
        return Err("找不到这个 Codex 会话".into());
    }
    let mut file =
        crate::conversation_media::open_project_regular_file(&canonical_parent, &canonical_path)
            .map_err(|_| "找不到这个 Codex 会话".to_string())?;
    if !file
        .metadata()
        .map_err(|_| "找不到这个 Codex 会话".to_string())?
        .is_file()
    {
        return Err("找不到这个 Codex 会话".into());
    }
    let (header, _) =
        read_codex_header(&mut file).ok_or_else(|| "找不到这个 Codex 会话".to_string())?;
    codex_header_matches(&header, cwd, session_id)
        .ok_or_else(|| "找不到这个 Codex 会话".to_string())?;
    Ok(file)
}

fn codex_session_from_file(file: &mut fs::File, cwd: &str) -> Option<ProjectHistorySession> {
    let (value, header_end) = read_codex_header(file)?;
    let id = codex_header_matches(&value, cwd, None)?;
    let payload = value.get("payload")?;
    let metadata = file.metadata().ok()?;
    // session_meta.timestamp 是会话首次创建时间；`codex resume` 继续旧会话时它不会变。
    // 最近对话应按已打开文件的最后写入时间排序。
    let at_ms = metadata
        .modified()
        .ok()
        .map(millis)
        .or_else(|| {
            payload
                .get("timestamp")
                .and_then(|value| value.as_str())
                .and_then(parse_rfc3339_ms)
        })
        .unwrap_or(0);
    file.seek(SeekFrom::Start(header_end)).ok()?;
    let mut session = history_session(
        id,
        "codex",
        &first_codex_user_text(&read_lossy_prefix(file, 64 * 1024)),
        at_ms,
    );
    file.seek(SeekFrom::Start(header_end)).ok()?;
    session.budget = SessionBudget::for_bytes("codex", metadata.len());
    Some(session)
}

fn codex_session_from_jsonl(home: &Path, path: &Path, cwd: &str) -> Option<ProjectHistorySession> {
    let mut file = open_codex_session_file(home, path, cwd, None).ok()?;
    codex_session_from_file(&mut file, cwd)
}

fn list_codex_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    let root = home.join(".codex").join("sessions");
    let mut sessions = Vec::new();
    let mut scanned = 0;
    for year in sorted_named_dirs(&root).into_iter().rev() {
        for month in sorted_named_dirs(&year).into_iter().rev() {
            for day in sorted_named_dirs(&month).into_iter().rev() {
                let mut files = fs::read_dir(&day)
                    .ok()
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|entry| entry.path())
                    .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("jsonl"))
                    .collect::<Vec<_>>();
                files.sort();
                for file in files.into_iter().rev() {
                    scanned += 1;
                    if scanned > CODEX_SCAN_LIMIT {
                        return finalize_sessions(sessions);
                    }
                    if let Some(session) = codex_session_from_jsonl(home, &file, cwd) {
                        sessions.push(session);
                        if sessions.len() >= MAX_SESSIONS_PER_TOOL {
                            return finalize_sessions(sessions);
                        }
                    }
                }
            }
        }
    }
    finalize_sessions(sessions)
}

fn finalize_sessions(mut sessions: Vec<ProjectHistorySession>) -> Vec<ProjectHistorySession> {
    sessions.sort_by_key(|session: &ProjectHistorySession| std::cmp::Reverse(session.at_ms));
    sessions.truncate(MAX_SESSIONS_PER_TOOL);
    sessions
}

fn opencode_db_paths(home: &Path) -> Vec<PathBuf> {
    let mut paths = vec![home.join(".local/share/opencode/opencode.db")];
    if let Some(dir) = dirs::data_dir() {
        paths.push(dir.join("opencode").join("opencode.db"));
    }
    if let Some(dir) = dirs::data_local_dir() {
        paths.push(dir.join("opencode").join("opencode.db"));
    }
    paths
}

fn list_sqlite_sessions_from_db(
    db_path: &Path,
    cwd: &str,
    tool: &str,
) -> Vec<ProjectHistorySession> {
    let Ok(connection) =
        rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return Vec::new();
    };
    let normalized = crate::project_memory::normalize_project_cwd(cwd);
    if normalized.is_empty() {
        return Vec::new();
    }
    let slash = format!("{normalized}/");
    let backslash = format!("{normalized}\\");
    let is_v2 = sqlite_has_table(&connection, "session_v2");
    let query = if is_v2 {
        if sqlite_table_has_column(&connection, "session_v2", "time_archived") {
            "SELECT id, COALESCE(title, ''), time_updated, directory
             FROM session_v2
             WHERE (parent_id IS NULL OR parent_id = '')
               AND time_archived IS NULL
               AND directory IN (?1, ?2, ?3)
             ORDER BY time_updated DESC
             LIMIT ?4"
        } else {
            "SELECT id, COALESCE(title, ''), time_updated, directory
             FROM session_v2
             WHERE (parent_id IS NULL OR parent_id = '')
               AND directory IN (?1, ?2, ?3)
             ORDER BY time_updated DESC
             LIMIT ?4"
        }
    } else {
        "SELECT id, COALESCE(title, ''), time_updated, directory
         FROM session
         WHERE (parent_id IS NULL OR parent_id = '')
           AND directory IN (?1, ?2, ?3)
         ORDER BY time_updated DESC
         LIMIT ?4"
    };
    let Ok(mut statement) = connection.prepare(query) else {
        return Vec::new();
    };
    let rows = statement.query_map(
        rusqlite::params![normalized, slash, backslash, MAX_SESSIONS_PER_TOOL as i64],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, String>(3)?,
            ))
        },
    );
    let Ok(rows) = rows else {
        return Vec::new();
    };
    let mut sessions = Vec::new();
    for row in rows.flatten() {
        let (id, title, time_updated, directory) = row;
        if !same_project_cwd(&directory, cwd) {
            continue;
        }
        sessions.push(history_session(
            id,
            tool,
            &title,
            time_updated.max(0) as u64,
        ));
        if sessions.len() >= MAX_SESSIONS_PER_TOOL {
            break;
        }
    }
    if is_v2 {
        sqlite_v2_sizes_into(&connection, tool, &mut sessions);
    } else {
        sqlite_sizes_into(&connection, tool, &mut sessions);
    }
    sessions
}

fn list_opencode_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    for path in opencode_db_paths(home) {
        if !path.is_file() {
            continue;
        }
        let sessions = list_sqlite_sessions_from_db(&path, cwd, "opencode");
        // 空结果不能让第一个存在的库短路掉后面的候选：主库可能是旧路径留下的
        // 空壳，真正的当前库在后面（OpenCode 换过数据目录位置）。
        if !sessions.is_empty() {
            return sessions;
        }
    }
    Vec::new()
}

fn mimo_db_paths(home: &Path) -> Vec<PathBuf> {
    let mut paths = vec![home.join(".local/share/mimocode/mimocode.db")];
    if let Some(dir) = dirs::data_dir() {
        paths.push(dir.join("mimocode").join("mimocode.db"));
    }
    if let Some(dir) = dirs::data_local_dir() {
        paths.push(dir.join("mimocode").join("mimocode.db"));
    }
    paths
}

fn list_mimo_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    for path in mimo_db_paths(home) {
        if !path.is_file() {
            continue;
        }
        let sessions = list_sqlite_sessions_from_db(&path, cwd, "mimo");
        if !sessions.is_empty() {
            return sessions;
        }
    }
    Vec::new()
}

fn kilo_db_paths(home: &Path) -> Vec<PathBuf> {
    // Match the CLI's active XDG directory exactly: falling back to an old
    // default database would expose sessions that this Kilo cannot resume.
    if dirs::home_dir().as_deref() == Some(home) {
        if let Some(data) = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from) {
            if data.is_absolute() {
                return vec![data.join("kilo/kilo.db")];
            }
        }
    }
    vec![home.join(".local/share/kilo/kilo.db")]
}

fn find_kilo_db(home: &Path) -> Result<PathBuf, String> {
    kilo_db_paths(home)
        .into_iter()
        .next()
        .filter(|path| path.is_file())
        .ok_or_else(|| "找不到 Kilo 会话库".into())
}

fn list_kilo_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    find_kilo_db(home)
        .map(|path| list_sqlite_sessions_from_db(&path, cwd, "kilo"))
        .unwrap_or_default()
}

fn qwen_first_user_text(value: &serde_json::Value) -> String {
    value
        .get("message")
        .and_then(|message| message.get("parts"))
        .and_then(|parts| parts.as_array())
        .into_iter()
        .flatten()
        .filter_map(|item| item.get("text").and_then(|text| text.as_str()))
        .find(|text| !text.trim().is_empty())
        .unwrap_or("")
        .to_string()
}

fn qwen_session_from_jsonl(
    path: &Path,
    cwd: &str,
    allow_missing_cwd: bool,
) -> Option<ProjectHistorySession> {
    // qwen 的行式 jsonl 与 Claude 同款（每行带 cwd），复用其匹配逻辑
    if !claude_file_matches_cwd(path, cwd, allow_missing_cwd) {
        return None;
    }
    let id = path.file_stem()?.to_str()?.to_string();
    if id.is_empty() {
        return None;
    }
    let mut file = fs::File::open(path).ok()?;
    let mut buf = String::new();
    let _ = file
        .by_ref()
        .take(CLAUDE_TITLE_READ_LIMIT)
        .read_to_string(&mut buf);
    let mut raw_title = String::new();
    for line in buf.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        if value.get("type").and_then(|value| value.as_str()) != Some("user") {
            continue;
        }
        let text = qwen_first_user_text(&value);
        if text.trim().is_empty() || is_noise_user_text(&text) {
            continue;
        }
        raw_title = text;
        break;
    }
    let at_ms = path
        .metadata()
        .and_then(|meta| meta.modified())
        .map(millis)
        .unwrap_or(0);
    let mut session = history_session(id, "qwen", &raw_title, at_ms);
    session.budget = SessionBudget::for_bytes("qwen", file_bytes(path));
    Some(session)
}

fn find_qwen_project_dir(home: &Path, cwd: &str) -> Option<PathBuf> {
    let projects = home.join(".qwen").join("projects");
    let encoded = projects.join(encode_claude_project_dir(cwd));
    if encoded.is_dir() {
        return Some(encoded);
    }
    for entry in fs::read_dir(&projects).ok()?.flatten() {
        let path = entry.path();
        if path.is_dir() && dir_has_matching_claude_cwd(&path.join("chats"), cwd) {
            return Some(path);
        }
    }
    None
}

fn list_qwen_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    let Some(dir) = find_qwen_project_dir(home, cwd) else {
        return Vec::new();
    };
    let allow_missing = is_encoded_claude_dir(&dir, cwd);
    let mut sessions = Vec::new();
    let entries = match fs::read_dir(dir.join("chats")) {
        Ok(entries) => entries,
        Err(_) => return sessions,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
            continue;
        }
        if let Some(session) = qwen_session_from_jsonl(&path, cwd, allow_missing) {
            sessions.push(session);
        }
    }
    sessions.sort_by_key(|session| std::cmp::Reverse(session.at_ms));
    sessions.truncate(MAX_SESSIONS_PER_TOOL);
    sessions
}

fn qwen_session_path(home: &Path, cwd: &str, session_id: &str) -> Result<PathBuf, String> {
    let id = require_component_id(session_id)?;
    let dir = find_qwen_project_dir(home, cwd).ok_or_else(|| "找不到这个 Qwen 会话".to_string())?;
    let path = dir.join("chats").join(format!("{id}.jsonl"));
    let allow_missing = is_encoded_claude_dir(&dir, cwd);
    if path.is_file()
        && is_within_dir(&dir, &path)
        && claude_file_matches_cwd(&path, cwd, allow_missing)
    {
        Ok(path)
    } else {
        Err("找不到这个 Qwen 会话".into())
    }
}

fn collect_qwen_preview_parts(buf: &str) -> Vec<String> {
    let mut parts = Vec::new();
    for line in buf.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let kind = value
            .get("type")
            .and_then(|value| value.as_str())
            .unwrap_or("");
        if kind != "user" && kind != "assistant" {
            continue;
        }
        let text = value
            .get("message")
            .and_then(|message| message.get("parts"))
            .and_then(|parts| parts.as_array())
            .into_iter()
            .flatten()
            .filter_map(|item| item.get("text").and_then(|text| text.as_str()))
            .collect::<Vec<_>>()
            .join(" ");
        if !text.trim().is_empty() {
            parts.push(text);
            if parts.len() >= 8 {
                break;
            }
        }
    }
    parts
}

fn list_agy_sessions(home: &Path, cwd: &str) -> Vec<ProjectHistorySession> {
    let history = home.join(".gemini/antigravity-cli/history.jsonl");
    /// (标题, 最近时间, 本会话累计字节)
    type AgyEntry = (String, u64, u64);
    let mut by_id: std::collections::BTreeMap<String, AgyEntry> = std::collections::BTreeMap::new();
    if let Some(text) = read_text_bounded(&history, TRANSCRIPT_FILE_READ_LIMIT) {
        for line in text.lines() {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            let Some(workspace) = value.get("workspace").and_then(|item| item.as_str()) else {
                continue;
            };
            if !same_project_cwd(workspace, cwd) {
                continue;
            }
            let Some(id) = value
                .get("conversationId")
                .and_then(|item| item.as_str())
                .filter(|item| !item.is_empty())
            else {
                continue;
            };
            let title = value
                .get("display")
                .and_then(|item| item.as_str())
                .unwrap_or("");
            let at_ms = value
                .get("timestamp")
                .and_then(|item| item.as_u64())
                .unwrap_or(0);
            let entry = by_id
                .entry(id.to_string())
                .or_insert_with(|| (String::new(), 0, 0));
            if entry.0.is_empty() && !title.trim().is_empty() {
                entry.0 = preview_title(title);
            }
            if at_ms > entry.1 {
                entry.1 = at_ms;
            }
            // agy 把所有会话写进同一个 history.jsonl，只能按行累计本会话的体积。
            entry.2 += line.len() as u64 + 1;
        }
    }
    if let Some(text) = read_text_bounded(
        &home.join(".gemini/antigravity-cli/cache/last_conversations.json"),
        TRANSCRIPT_FILE_READ_LIMIT,
    ) {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(id) = value.get(cwd).and_then(|item| item.as_str()) {
                by_id
                    .entry(id.to_string())
                    .or_insert_with(|| ("未命名会话".into(), 0, 0));
            }
        }
    }
    let sessions = by_id
        .into_iter()
        .map(|(id, (title, at_ms, bytes))| {
            let mut session = history_session(id, "agy", &title, at_ms);
            session.budget = SessionBudget::for_bytes("agy", bytes);
            session
        })
        .collect::<Vec<_>>();
    finalize_sessions(sessions)
}

fn push_group(
    groups: &mut Vec<ProjectHistoryGroup>,
    tool: &str,
    label: &str,
    sessions: Vec<ProjectHistorySession>,
) {
    if sessions.is_empty() {
        return;
    }
    groups.push(ProjectHistoryGroup {
        tool: tool.into(),
        label: label.into(),
        sessions,
    });
}

#[derive(Clone)]
struct PiSessionHeader {
    id: String,
    cwd: String,
}

fn is_pi_session_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (1..=128).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && bytes[bytes.len() - 1].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(*byte, b'.' | b'_' | b'-'))
}

fn pi_session_filename_id(path: &Path) -> Option<&str> {
    let name = path.file_name()?.to_str()?;
    let stem = name.strip_suffix(".jsonl")?;
    // The timestamp uses no underscores, while valid Pi session IDs may contain them.
    let (timestamp, id) = stem.split_once('_')?;
    if timestamp.is_empty()
        || !timestamp
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        || !is_pi_session_id(id)
    {
        return None;
    }
    Some(id)
}

fn read_pi_session_header_from_file(file: &mut fs::File) -> Result<PiSessionHeader, String> {
    file.seek(SeekFrom::Start(0))
        .map_err(|_| "无法读取 Pi 会话头".to_string())?;
    let mut first = Vec::new();
    let read = {
        let mut reader = BufReader::new(&mut *file).take(PI_SESSION_HEADER_READ_LIMIT + 1);
        reader
            .read_until(b'\n', &mut first)
            .map_err(|_| "无法读取 Pi 会话头".to_string())?
    };
    if read == 0 || read as u64 > PI_SESSION_HEADER_READ_LIMIT {
        return Err("Pi 会话头超过安全上限".into());
    }
    let value = serde_json::from_slice::<serde_json::Value>(&first)
        .map_err(|_| "Pi 会话头无效".to_string())?;
    if value.get("type").and_then(|item| item.as_str()) != Some("session") {
        return Err("Pi 会话头无效".into());
    }
    let id = value
        .get("id")
        .and_then(|item| item.as_str())
        .ok_or_else(|| "Pi 会话头无效".to_string())?
        .to_string();
    let cwd = value
        .get("cwd")
        .and_then(|item| item.as_str())
        .ok_or_else(|| "Pi 会话头无效".to_string())?
        .to_string();
    if !is_pi_session_id(&id) || cwd.is_empty() {
        return Err("Pi 会话头无效".into());
    }
    Ok(PiSessionHeader { id, cwd })
}

fn read_pi_session_header(path: &Path) -> Option<PiSessionHeader> {
    let mut file = open_pi_file(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() {
        return None;
    }
    read_pi_session_header_from_file(&mut file).ok()
}

fn verify_pi_header(path: &Path, cwd: &str, requested_id: Option<&str>) -> Option<PiSessionHeader> {
    let header = read_pi_session_header(path)?;
    if pi_session_filename_id(path) != Some(header.id.as_str())
        || !same_project_cwd(&header.cwd, cwd)
        || requested_id.is_some_and(|id| id != header.id.as_str())
    {
        return None;
    }
    Some(header)
}

fn read_pi_session_entries(
    path: &Path,
    cwd: &str,
    requested_id: Option<&str>,
) -> Result<(PiSessionHeader, Vec<serde_json::Value>), String> {
    let mut file = open_pi_file(path)?;
    let metadata = file
        .metadata()
        .map_err(|_| "无法读取 Pi 会话元数据".to_string())?;
    if !metadata.is_file() || metadata.len() > PI_SESSION_FILE_READ_LIMIT {
        return Err("Pi 会话超过安全读取上限".into());
    }
    let header = read_pi_session_header_from_file(&mut file)?;
    if pi_session_filename_id(path) != Some(header.id.as_str())
        || !same_project_cwd(&header.cwd, cwd)
        || requested_id.is_some_and(|id| id != header.id.as_str())
    {
        return Err("找不到这个 Pi 会话".into());
    }
    file.seek(SeekFrom::Start(0))
        .map_err(|_| "无法读取 Pi 会话".to_string())?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize + 1);
    file.take(PI_SESSION_FILE_READ_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "无法读取 Pi 会话".to_string())?;
    if bytes.len() as u64 > PI_SESSION_FILE_READ_LIMIT {
        return Err("Pi 会话超过安全读取上限".into());
    }

    let mut entries = Vec::new();
    let mut first_entry_seen = false;
    let mut previous_legacy_id: Option<String> = None;
    let mut version = 1_u64;
    for line in bytes.split(|byte| *byte == b'\n') {
        if line.len() > PI_SESSION_LINE_READ_LIMIT {
            return Err("Pi 会话包含超过安全上限的单行".into());
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let Ok(mut entry) = serde_json::from_slice::<serde_json::Value>(line) else {
            // Pi's parser skips malformed JSONL lines. Keep the same behavior, with the
            // first valid entry still required to be its session header.
            continue;
        };
        if !first_entry_seen {
            first_entry_seen = true;
            if entry.get("type").and_then(|value| value.as_str()) != Some("session")
                || entry.get("id").and_then(|value| value.as_str()) != Some(header.id.as_str())
                || entry.get("cwd").and_then(|value| value.as_str()) != Some(header.cwd.as_str())
            {
                return Err("Pi 会话头无效".into());
            }
            version = entry
                .get("version")
                .and_then(|value| value.as_u64())
                .unwrap_or(1);
            continue;
        }
        if entry.get("type").and_then(|value| value.as_str()) == Some("session") {
            continue;
        }
        if entries.len() >= PI_SESSION_ENTRY_LIMIT {
            return Err("Pi 会话条目超过安全上限".into());
        }
        if version < 2 {
            let legacy_id = format!("legacy-{}", entries.len());
            if let Some(object) = entry.as_object_mut() {
                object.insert("id".into(), serde_json::Value::String(legacy_id.clone()));
                object.insert(
                    "parentId".into(),
                    previous_legacy_id
                        .clone()
                        .map(serde_json::Value::String)
                        .unwrap_or(serde_json::Value::Null),
                );
            } else {
                continue;
            }
            previous_legacy_id = Some(legacy_id);
        } else {
            let Some(id) = entry.get("id").and_then(|value| value.as_str()) else {
                // Pi's tree index ignores entries without a usable id only accidentally;
                // fail closed rather than expose a transcript with uncertain ancestry.
                return Err("Pi 会话树条目缺少 ID".into());
            };
            if !is_pi_session_id(id) {
                return Err("Pi 会话树包含非法条目 ID".into());
            }
        }
        entries.push(entry);
    }
    if !first_entry_seen {
        return Err("Pi 会话头无效".into());
    }
    Ok((header, entries))
}

fn pi_active_branch(entries: &[serde_json::Value]) -> Result<Vec<&serde_json::Value>, String> {
    let mut by_id = std::collections::HashMap::with_capacity(entries.len());
    let mut leaf_id = None;
    for entry in entries {
        let id = entry
            .get("id")
            .and_then(|value| value.as_str())
            .ok_or_else(|| "Pi 会话树条目缺少 ID".to_string())?;
        if by_id.insert(id, entry).is_some() {
            return Err("Pi 会话树包含重复条目 ID".into());
        }
        leaf_id = Some(id);
    }
    let mut current = leaf_id;
    let mut seen = std::collections::HashSet::new();
    let mut path = Vec::new();
    while let Some(id) = current {
        if !seen.insert(id) || path.len() >= PI_SESSION_ENTRY_LIMIT {
            return Err("Pi 会话树存在循环".into());
        }
        let entry = by_id
            .get(id)
            .copied()
            .ok_or_else(|| "Pi 会话树包含断开的父分支".to_string())?;
        path.push(entry);
        current = match entry.get("parentId") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::String(parent)) if parent.is_empty() => None,
            Some(serde_json::Value::String(parent)) => Some(parent.as_str()),
            Some(_) => return Err("Pi 会话树父 ID 无效".into()),
        };
    }
    path.reverse();
    Ok(path)
}

fn pi_message_text(entry: &serde_json::Value) -> Option<(String, String)> {
    if entry.get("type").and_then(|value| value.as_str()) != Some("message") {
        return None;
    }
    let message = entry.get("message")?;
    let role = message.get("role")?.as_str()?;
    if role != "user" && role != "assistant" {
        return None;
    }
    let content = message.get("content")?;
    let text = if let Some(content) = content.as_str() {
        content.to_string()
    } else {
        content
            .as_array()?
            .iter()
            .filter(|block| block.get("type").and_then(|value| value.as_str()) == Some("text"))
            .filter_map(|block| block.get("text").and_then(|value| value.as_str()))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let text = sanitize_handoff_text(&text);
    (!text.trim().is_empty() && (role != "user" || !is_noise_user_text(&text)))
        .then_some((role.to_string(), text))
}

type PiNaturalMessages = Vec<(String, String)>;

fn pi_active_messages(entries: &[serde_json::Value]) -> Result<PiNaturalMessages, String> {
    Ok(pi_active_branch(entries)?
        .into_iter()
        .filter_map(pi_message_text)
        .collect())
}

fn pi_active_messages_and_title(
    entries: &[serde_json::Value],
) -> Result<(Option<String>, PiNaturalMessages), String> {
    let branch = pi_active_branch(entries)?;
    let mut name = None;
    let mut messages = Vec::new();
    for entry in branch {
        if entry.get("type").and_then(|value| value.as_str()) == Some("session_info") {
            // An explicit empty name clears a previous Pi title.
            name = Some(
                entry
                    .get("name")
                    .and_then(|value| value.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string(),
            );
        }
        if let Some(message) = pi_message_text(entry) {
            messages.push(message);
        }
    }
    Ok((name, messages))
}

fn pi_session_history(path: &Path, cwd: &str, header: PiSessionHeader) -> ProjectHistorySession {
    let metadata = fs::symlink_metadata(path).ok();
    let at_ms = metadata
        .as_ref()
        .and_then(|meta| meta.modified().ok())
        .map(millis)
        .unwrap_or(0);
    let size = metadata
        .as_ref()
        .filter(|meta| meta.is_file() && !meta.file_type().is_symlink())
        .map(|meta| meta.len())
        .unwrap_or(0);
    let (named_title, messages) = if size <= PI_SESSION_LIST_PARSE_LIMIT {
        read_pi_session_entries(path, cwd, Some(&header.id))
            .ok()
            .and_then(|(_, entries)| pi_active_messages_and_title(&entries).ok())
            .unwrap_or_default()
    } else {
        (None, Vec::new())
    };
    pi_session_history_from_content(header, at_ms, size, named_title, messages)
}

fn pi_session_history_from_content(
    header: PiSessionHeader,
    at_ms: u64,
    size: u64,
    named_title: Option<String>,
    messages: Vec<(String, String)>,
) -> ProjectHistorySession {
    let first_user = messages
        .iter()
        .find(|(role, _)| role == "user")
        .map(|(_, text)| text.as_str())
        .unwrap_or("");
    let title = named_title
        .as_deref()
        .filter(|name| !name.is_empty())
        .unwrap_or(first_user);
    let mut session = history_session(header.id, "pi", title, at_ms);
    session.preview = messages
        .iter()
        .find(|(role, _)| role == "user")
        .map(|(_, text)| preview_excerpt(text, PREVIEW_LIST_LIMIT))
        .unwrap_or_default();
    session.budget = SessionBudget::for_bytes("pi", size);
    session
}

fn list_pi_sessions_in_directory(cwd: &str, directory: &Path) -> Vec<ProjectHistorySession> {
    if reject_pi_symlink_path(directory).is_err() {
        return Vec::new();
    }
    let Ok(metadata) = fs::symlink_metadata(directory) else {
        return Vec::new();
    };
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir(directory) else {
        return Vec::new();
    };
    let mut paths = entries
        .take(PI_SESSION_DIRECTORY_ENTRY_LIMIT)
        .flatten()
        .filter_map(|entry| {
            let kind = entry.file_type().ok()?;
            if !kind.is_file() || kind.is_symlink() {
                return None;
            }
            let path = entry.path();
            pi_session_filename_id(&path)?;
            let modified = fs::symlink_metadata(&path)
                .ok()?
                .modified()
                .unwrap_or(UNIX_EPOCH);
            Some((path, modified))
        })
        .collect::<Vec<_>>();
    // Pi keeps the original filename when continuing a session, so filename timestamp is its
    // creation time rather than last activity. Sort by the filesystem mtime Pi updates on append.
    paths.sort_by_key(|(_, modified)| std::cmp::Reverse(*modified));
    paths.truncate(PI_SESSION_SCAN_LIMIT);
    let mut sessions = Vec::new();
    for (path, _) in paths {
        let Some(header) = verify_pi_header(&path, cwd, None) else {
            continue;
        };
        sessions.push(pi_session_history(&path, cwd, header));
        if sessions.len() >= MAX_SESSIONS_PER_TOOL {
            break;
        }
    }
    finalize_sessions(sessions)
}

fn list_pi_sessions(cwd: &str, home: &Path) -> Vec<ProjectHistorySession> {
    let Ok(directory) = pi_session_directory_with_home(cwd, home) else {
        return Vec::new();
    };
    list_pi_sessions_in_directory(cwd, &directory)
}

fn resolve_pi_session_path_in_directory(
    cwd: &str,
    session_id: &str,
    directory: &Path,
) -> Result<PathBuf, String> {
    let id = require_component_id(session_id)?;
    if !is_pi_session_id(&id) {
        return Err("非法 Pi 会话 ID".into());
    }
    reject_pi_symlink_path(directory)?;
    let entries = fs::read_dir(directory).map_err(|_| "找不到这个 Pi 会话".to_string())?;
    let mut matches = Vec::new();
    let mut scanned = 0_usize;
    for entry in entries.flatten() {
        scanned += 1;
        if scanned > PI_SESSION_SCAN_LIMIT {
            return Err("Pi 会话目录超过扫描上限".into());
        }
        let kind = match entry.file_type() {
            Ok(kind) if kind.is_file() && !kind.is_symlink() => kind,
            _ => continue,
        };
        let _ = kind;
        let path = entry.path();
        if pi_session_filename_id(&path) != Some(id.as_str()) {
            continue;
        }
        if verify_pi_header(&path, cwd, Some(&id)).is_some() {
            matches.push(path);
        }
    }
    match matches.len() {
        1 => Ok(matches.remove(0)),
        0 => Err("找不到这个 Pi 会话".into()),
        _ => Err("Pi 会话 ID 不唯一".into()),
    }
}

/// Resolve a complete Pi session ID to the single native JSONL file owned by this project.
pub(crate) fn resolve_pi_session_path(cwd: &str, id: &str) -> Result<PathBuf, String> {
    let directory = pi_session_directory(cwd)?;
    resolve_pi_session_path_in_directory(cwd, id, &directory)
}

fn resolve_pi_session_path_with_home(cwd: &str, id: &str, home: &Path) -> Result<PathBuf, String> {
    let directory = pi_session_directory_with_home(cwd, home)?;
    resolve_pi_session_path_in_directory(cwd, id, &directory)
}

fn delete_pi_session_with_home(cwd: &str, session_id: &str, home: &Path) -> Result<(), String> {
    let directory = pi_session_directory_with_home(cwd, home)?;
    let path = resolve_pi_session_path_in_directory(cwd, session_id, &directory)?;
    #[cfg(unix)]
    {
        delete_pi_session_unix(&directory, &path, cwd, session_id)
    }
    #[cfg(windows)]
    {
        delete_pi_session_windows(&path, &directory, cwd, session_id)
    }
}

#[cfg(unix)]
fn delete_pi_session_unix(
    directory: &Path,
    path: &Path,
    cwd: &str,
    session_id: &str,
) -> Result<(), String> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::MetadataExt;

    if path.parent() != Some(directory) || pi_session_filename_id(path) != Some(session_id) {
        return Err("Pi 会话路径无效".into());
    }
    let directory_file = open_pi_directory_nofollow(directory)?;
    let file_name = CString::new(
        path.file_name()
            .ok_or_else(|| "Pi 会话路径无效".to_string())?
            .as_bytes(),
    )
    .map_err(|_| "Pi 会话路径无效".to_string())?;
    // SAFETY: the directory is pinned by an owned fd and `name` is one validated component;
    // O_NOFOLLOW prevents opening a substituted final symlink.
    let fd = unsafe {
        libc::openat(
            directory_file.as_raw_fd(),
            file_name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err("无法安全打开 Pi 会话文件".into());
    }
    // SAFETY: openat returned a new owned descriptor.
    let mut file = unsafe { fs::File::from_raw_fd(fd) };
    let metadata = file
        .metadata()
        .map_err(|_| "无法读取 Pi 会话元数据".to_string())?;
    if !metadata.is_file() {
        return Err("Pi 会话路径不是普通文件".into());
    }
    let header = read_pi_session_header_from_file(&mut file)?;
    if header.id.as_str() != session_id
        || !same_project_cwd(&header.cwd, cwd)
        || pi_session_filename_id(path) != Some(header.id.as_str())
    {
        return Err("找不到这个 Pi 会话".into());
    }

    // Confirm the directory entry still names the validated regular file. unlinkat is anchored
    // to the pinned no-follow directory; even a final-component race cannot follow a symlink.
    // SAFETY: fstatat initializes the stat output when it succeeds.
    let mut current = unsafe { std::mem::zeroed::<libc::stat>() };
    // SAFETY: the parent fd and NUL-terminated single-component name are valid for fstatat.
    let stat_result = unsafe {
        libc::fstatat(
            directory_file.as_raw_fd(),
            file_name.as_ptr(),
            &mut current,
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    if stat_result != 0
        || current.st_mode & libc::S_IFMT != libc::S_IFREG
        || current.st_dev as u64 != metadata.dev()
        || current.st_ino as u64 != metadata.ino()
    {
        return Err("Pi 会话在删除前发生变化".into());
    }
    // SAFETY: unlinkat is relative to the pinned directory and does not follow the final link.
    if unsafe { libc::unlinkat(directory_file.as_raw_fd(), file_name.as_ptr(), 0) } != 0 {
        return Err("无法删除 Pi 会话文件".into());
    }
    Ok(())
}

#[cfg(windows)]
fn delete_pi_session_windows(
    path: &Path,
    directory: &Path,
    cwd: &str,
    session_id: &str,
) -> Result<(), String> {
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{GENERIC_READ, HANDLE};
    use windows_sys::Win32::Storage::FileSystem::{
        FileDispositionInfo, GetFileInformationByHandle, SetFileInformationByHandle,
        BY_HANDLE_FILE_INFORMATION, DELETE, FILE_ATTRIBUTE_REPARSE_POINT, FILE_DISPOSITION_INFO,
        FILE_FLAG_OPEN_REPARSE_POINT,
    };

    if path.parent() != Some(directory) || pi_session_filename_id(path) != Some(session_id) {
        return Err("Pi 会话路径无效".into());
    }
    let path_metadata =
        fs::symlink_metadata(path).map_err(|_| "无法安全打开 Pi 会话文件".to_string())?;
    if path_metadata.file_type().is_symlink() || !path_metadata.is_file() {
        return Err("Pi 会话路径不是普通文件".into());
    }
    // Read-only session previews use open_pi_file. Deletion needs DELETE access on this
    // dedicated handle and opens the final component as a reparse point so it can reject links.
    let mut options = fs::OpenOptions::new();
    options
        .read(true)
        .access_mode(GENERIC_READ | DELETE)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    let mut file = options
        .open(path)
        .map_err(|_| "无法安全打开 Pi 会话文件".to_string())?;
    crate::conversation_media::validate_opened_project_file(directory, &file)?;
    // SAFETY: zero is a valid initial byte pattern for this Win32 output structure.
    let mut information = unsafe { std::mem::zeroed::<BY_HANDLE_FILE_INFORMATION>() };
    // SAFETY: file owns a live handle and information is writable for the API call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle() as HANDLE, &mut information) } == 0
        || information.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
    {
        return Err("Pi 会话路径不是普通文件".into());
    }
    if !file
        .metadata()
        .map_err(|_| "无法读取 Pi 会话元数据".to_string())?
        .is_file()
    {
        return Err("Pi 会话路径不是普通文件".into());
    }
    let header = read_pi_session_header_from_file(&mut file)?;
    if header.id.as_str() != session_id
        || !same_project_cwd(&header.cwd, cwd)
        || pi_session_filename_id(path) != Some(header.id.as_str())
    {
        return Err("找不到这个 Pi 会话".into());
    }
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: file is the opened, validated Pi session handle and disposition has the API layout.
    let deleted = unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle() as HANDLE,
            FileDispositionInfo,
            &disposition as *const FILE_DISPOSITION_INFO as *const _,
            std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    };
    if deleted == 0 {
        return Err("无法删除 Pi 会话文件".into());
    }
    Ok(())
}

fn preview_pi_session(
    cwd: &str,
    session_id: &str,
    home: &Path,
) -> Result<ProjectHistoryPreview, String> {
    let path = resolve_pi_session_path_with_home(cwd, session_id, home)?;
    let (header, entries) = read_pi_session_entries(&path, cwd, Some(session_id))?;
    let (named_title, messages) = pi_active_messages_and_title(&entries)?;
    let raw = messages
        .iter()
        .map(|(_, text)| text.clone())
        .collect::<Vec<_>>();
    let metadata = fs::symlink_metadata(&path).map_err(|_| "无法读取 Pi 会话元数据".to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err("Pi 会话路径不是普通文件".into());
    }
    let at_ms = metadata.modified().map(millis).unwrap_or(0);
    let session =
        pi_session_history_from_content(header, at_ms, metadata.len(), named_title, messages);
    Ok(preview_result(session, preview_body(&raw)))
}

fn pi_handoff_messages(
    cwd: &str,
    session_id: &str,
    home: &Path,
) -> Result<Vec<SessionHandoffMessage>, String> {
    let path = resolve_pi_session_path_with_home(cwd, session_id, home)?;
    let (_, entries) = read_pi_session_entries(&path, cwd, Some(session_id))?;
    Ok(pi_active_messages(&entries)?
        .into_iter()
        .map(|(role, text)| SessionHandoffMessage { role, text })
        .collect())
}

pub fn list_project_history_with_home(project_path: &str, home: &Path) -> ProjectHistory {
    let cwd = crate::project_memory::normalize_project_cwd(project_path);
    let mut groups = Vec::new();
    if cwd.is_empty() {
        return ProjectHistory { groups };
    }
    push_group(
        &mut groups,
        "claude",
        "Claude",
        list_claude_sessions(home, &cwd),
    );
    push_group(
        &mut groups,
        "codex",
        "Codex",
        list_codex_sessions(home, &cwd),
    );
    push_group(&mut groups, "grok", "Grok", list_grok_sessions(home, &cwd));
    push_group(
        &mut groups,
        "opencode",
        "OpenCode",
        list_opencode_sessions(home, &cwd),
    );
    push_group(&mut groups, "agy", "agy", list_agy_sessions(home, &cwd));
    push_group(&mut groups, "qwen", "Qwen", list_qwen_sessions(home, &cwd));
    push_group(
        &mut groups,
        "mimo",
        "MiMo Code",
        list_mimo_sessions(home, &cwd),
    );
    push_group(
        &mut groups,
        "cmd",
        "cmd",
        list_commandcode_sessions(home, &cwd),
    );
    push_group(&mut groups, "pi", "Pi", list_pi_sessions(&cwd, home));
    push_group(&mut groups, "kilo", "Kilo", list_kilo_sessions(home, &cwd));
    ProjectHistory { groups }
}

pub fn list_project_history(project_path: &str) -> Result<ProjectHistory, String> {
    let home = dirs::home_dir().ok_or_else(|| "找不到用户主目录".to_string())?;
    Ok(list_project_history_with_home(project_path, &home))
}

fn require_cwd(project_path: &str) -> Result<String, String> {
    let cwd = crate::project_memory::normalize_project_cwd(project_path);
    if cwd.is_empty() {
        return Err("项目路径无效".into());
    }
    Ok(cwd)
}

fn is_safe_component(id: &str) -> bool {
    let id = id.trim();
    !id.is_empty()
        && id.len() <= 200
        && !id.contains('\0')
        && !id.contains('/')
        && !id.contains('\\')
        && id != "."
        && id != ".."
}

fn is_within_dir(parent: &Path, child: &Path) -> bool {
    let Ok(parent) = parent.canonicalize() else {
        return false;
    };
    let Ok(child) = child.canonicalize() else {
        return false;
    };
    child.starts_with(&parent)
}

fn require_component_id(id: &str) -> Result<String, String> {
    let id = id.trim();
    if is_safe_component(id) {
        Ok(id.to_string())
    } else {
        Err("非法会话 ID".into())
    }
}

fn collect_claude_preview_parts(buf: &str) -> Vec<String> {
    let mut parts = Vec::new();
    for line in buf.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        if value.get("type").and_then(|value| value.as_str()) != Some("user") {
            continue;
        }
        if value.get("isSidechain").and_then(|value| value.as_bool()) == Some(true) {
            continue;
        }
        let Some(text) = user_text_from_claude_message(&value) else {
            continue;
        };
        if is_noise_user_text(&text) {
            continue;
        }
        parts.push(text);
        if parts.len() >= 8 {
            break;
        }
    }
    parts
}

fn strip_handoff_tagged_blocks(text: &str) -> String {
    let mut cleaned = text.to_string();
    for tag in [
        "system-reminder",
        "command-name",
        "command-message",
        "command-args",
        "local-command-caveat",
    ] {
        let opening = format!("<{tag}>");
        let closing = format!("</{tag}>");
        while let Some(start) = cleaned.find(&opening) {
            let after_opening = start + opening.len();
            if let Some(relative_end) = cleaned[after_opening..].find(&closing) {
                let end = after_opening + relative_end + closing.len();
                cleaned.replace_range(start..end, "");
            } else {
                cleaned.truncate(start);
                break;
            }
        }
    }
    cleaned
}

fn sanitize_handoff_text(text: &str) -> String {
    let text = crate::shared_memory::strip_context(text);
    let cleaned = strip_handoff_tagged_blocks(text);
    let filtered = cleaned
        .chars()
        .filter(|ch| !ch.is_control() || matches!(ch, '\n' | '\t'))
        .collect::<String>();
    let mut lines = Vec::new();
    let mut previous_blank = false;
    for line in filtered.lines() {
        let line = line.trim_end();
        let blank = line.trim().is_empty();
        if blank && previous_blank {
            continue;
        }
        lines.push(line);
        previous_blank = blank;
    }
    lines.join("\n").trim().to_string()
}

fn assistant_text_from_claude_message(value: &serde_json::Value) -> Option<String> {
    let content = value.get("message")?.get("content")?;
    if let Some(text) = content.as_str() {
        return Some(text.to_string());
    }
    let parts = content
        .as_array()?
        .iter()
        .filter(|item| item.get("type").and_then(|value| value.as_str()) == Some("text"))
        .filter_map(|item| item.get("text").and_then(|value| value.as_str()))
        .collect::<Vec<_>>();
    (!parts.is_empty()).then(|| parts.join("\n"))
}

fn claude_handoff_message(value: &serde_json::Value) -> Option<SessionHandoffMessage> {
    if value.get("isSidechain").and_then(|value| value.as_bool()) == Some(true) {
        return None;
    }
    let role = value.get("type").and_then(|value| value.as_str())?;
    let raw = match role {
        "user" => user_text_from_claude_message(value)?,
        "assistant" => assistant_text_from_claude_message(value)?,
        _ => return None,
    };
    let text = sanitize_handoff_text(&raw);
    if text.is_empty() || (role == "user" && is_noise_user_text(&text)) {
        return None;
    }
    Some(SessionHandoffMessage {
        role: role.to_string(),
        text,
    })
}

fn codex_handoff_message(value: &serde_json::Value) -> Option<SessionHandoffMessage> {
    if value.get("type").and_then(|item| item.as_str()) != Some("response_item") {
        return None;
    }
    let payload = value.get("payload")?;
    if payload.get("type").and_then(|item| item.as_str()) != Some("message") {
        return None;
    }
    let role = payload.get("role").and_then(|item| item.as_str())?;
    let content_type = match role {
        "user" => "input_text",
        "assistant" => "output_text",
        _ => return None,
    };
    let raw = payload
        .get("content")
        .and_then(|item| item.as_array())?
        .iter()
        .filter(|item| item.get("type").and_then(|value| value.as_str()) == Some(content_type))
        .filter_map(|item| item.get("text").and_then(|value| value.as_str()))
        .collect::<Vec<_>>()
        .join("\n");
    let text = sanitize_handoff_text(&raw);
    if text.is_empty() || (role == "user" && is_noise_codex_text(&text)) {
        return None;
    }
    Some(SessionHandoffMessage {
        role: role.to_string(),
        text,
    })
}

fn grok_handoff_message(value: &serde_json::Value) -> Option<SessionHandoffMessage> {
    let source_role = value.get("type").and_then(|item| item.as_str())?;
    let role = match source_role {
        "user" => "user",
        "assistant" => "assistant",
        _ => return None,
    };
    if role == "user" && value.get("synthetic_reason").is_some() {
        return None;
    }
    let raw = if role == "user" {
        grok_user_text(value)?
    } else {
        let content = value.get("content")?;
        if let Some(text) = content.as_str() {
            text.to_string()
        } else {
            content
                .as_array()?
                .iter()
                .filter(|item| item.get("type").and_then(|value| value.as_str()) == Some("text"))
                .filter_map(|item| item.get("text").and_then(|value| value.as_str()))
                .collect::<Vec<_>>()
                .join("\n")
        }
    };
    let text = sanitize_handoff_text(&raw);
    if text.is_empty() {
        return None;
    }
    Some(SessionHandoffMessage {
        role: role.to_string(),
        text,
    })
}

fn qwen_handoff_message(value: &serde_json::Value) -> Option<SessionHandoffMessage> {
    let role = match value.get("type").and_then(|item| item.as_str())? {
        "user" => "user",
        "assistant" => "assistant",
        _ => return None,
    };
    let raw = value
        .get("message")
        .and_then(|message| message.get("parts"))
        .and_then(|parts| parts.as_array())?
        .iter()
        .filter_map(|item| item.get("text").and_then(|text| text.as_str()))
        .collect::<Vec<_>>()
        .join("\n");
    let text = sanitize_handoff_text(&raw);
    if text.is_empty() {
        return None;
    }
    Some(SessionHandoffMessage {
        role: role.to_string(),
        text,
    })
}

fn transcript_role<'a>(tool: &str, value: &'a serde_json::Value) -> Option<&'a str> {
    match tool {
        "claude" => {
            if value.get("isSidechain").and_then(|item| item.as_bool()) == Some(true) {
                return None;
            }
            match value.get("type").and_then(|item| item.as_str())? {
                "user" => Some("user"),
                "assistant" => Some("assistant"),
                _ => None,
            }
        }
        "codex" => {
            if value.get("type").and_then(|item| item.as_str()) != Some("response_item") {
                return None;
            }
            let payload = value.get("payload")?;
            if payload.get("type").and_then(|item| item.as_str()) != Some("message") {
                return None;
            }
            match payload.get("role").and_then(|item| item.as_str())? {
                "user" => Some("user"),
                "assistant" => Some("assistant"),
                _ => None,
            }
        }
        "grok" => {
            let role = value.get("type").and_then(|item| item.as_str())?;
            if role == "user" && value.get("synthetic_reason").is_some() {
                return None;
            }
            match role {
                "user" => Some("user"),
                "assistant" => Some("assistant"),
                _ => None,
            }
        }
        "qwen" => match value.get("type").and_then(|item| item.as_str())? {
            "user" => Some("user"),
            "assistant" => Some("assistant"),
            _ => None,
        },
        "cmd" => commandcode_entry_role(value),
        _ => None,
    }
}

fn inline_data_url_from_item(item: &serde_json::Value) -> Option<String> {
    for key in ["url", "image_url"] {
        if let Some(url) = item.get(key).and_then(|value| value.as_str()) {
            if url.starts_with("data:image/") {
                return Some(url.to_string());
            }
        }
    }
    for key in ["source", "inlineData", "inline_data"] {
        let Some(source) = item.get(key) else {
            continue;
        };
        if let Some(url) = source
            .as_str()
            .filter(|value| value.starts_with("data:image/"))
        {
            return Some(url.to_string());
        }
        let mime = source
            .get("media_type")
            .or_else(|| source.get("mime_type"))
            .or_else(|| source.get("mimeType"))
            .or_else(|| source.get("mime"))
            .and_then(|value| value.as_str());
        let data = source.get("data").and_then(|value| value.as_str());
        if let (Some(mime), Some(data)) = (mime, data) {
            if mime.starts_with("image/") {
                return Some(format!("data:{mime};base64,{data}"));
            }
        }
    }
    let mime = item
        .get("media_type")
        .or_else(|| item.get("mime_type"))
        .or_else(|| item.get("mimeType"))
        .or_else(|| item.get("mime"))
        .and_then(|value| value.as_str());
    let data = item.get("data").and_then(|value| value.as_str());
    match (mime, data) {
        (Some(mime), Some(data)) if mime.starts_with("image/") => {
            Some(format!("data:{mime};base64,{data}"))
        }
        _ => None,
    }
}

fn transcript_content_items<'a>(
    tool: &str,
    value: &'a serde_json::Value,
) -> Vec<&'a serde_json::Value> {
    let content = match tool {
        "claude" => value
            .get("message")
            .and_then(|message| message.get("content")),
        "codex" => value
            .get("payload")
            .and_then(|payload| payload.get("content")),
        "grok" => value.get("content"),
        "qwen" => value
            .get("message")
            .and_then(|message| message.get("parts")),
        "cmd" => value
            .get("message")
            .and_then(|message| message.get("content")),
        _ => None,
    };
    content
        .and_then(|items| items.as_array())
        .map(|items| items.iter().collect())
        .unwrap_or_default()
}

/// 正文里的 `[Image N]` / `[Image #N]` 占位按消息里第几个图片项编号（跳过的
/// 也算）。这里只判断"这是个会占号的图片项"，不要求真能还原成 data URL。
fn transcript_image_slot(item: &serde_json::Value) -> bool {
    let typed = item
        .get("type")
        .and_then(|value| value.as_str())
        .is_some_and(|value| value.contains("image"));
    typed
        || item.get("image_url").is_some()
        || item.get("image").is_some()
        || item.get("inlineData").is_some()
        || item.get("inline_data").is_some()
}

fn codex_transcript_image_item(value: &serde_json::Value) -> Option<&serde_json::Value> {
    match value.get("type").and_then(serde_json::Value::as_str) {
        Some("event_msg")
            if value
                .pointer("/payload/type")
                .and_then(serde_json::Value::as_str)
                == Some("item_completed") =>
        {
            value.pointer("/payload/item")
        }
        Some("response_item") => value.get("payload"),
        _ => None,
    }
    .filter(|item| codex_generated_image_result(item).is_some())
}

fn transcript_message_from_value(
    tool: &str,
    value: &serde_json::Value,
    remaining_image_bytes: &mut usize,
    attachment_count: &mut usize,
) -> Option<ConversationTranscriptMessage> {
    // Recover generated raster results from Codex's own history, not arbitrary
    // savedPath files. This also restores a result produced before a UI error.
    if tool == "codex" && *attachment_count < TRANSCRIPT_ATTACHMENT_LIMIT {
        let image = codex_transcript_image_item(value);
        if let Some(encoded) = image.and_then(codex_generated_image_result) {
            if let Some(attachment) = generated_image_attachment(encoded, remaining_image_bytes) {
                *attachment_count += 1;
                return Some(ConversationTranscriptMessage {
                    role: "assistant".into(),
                    text: String::new(),
                    attachments: vec![attachment],
                });
            }
        }
    }
    let role = transcript_role(tool, value)?;
    let base = match tool {
        "claude" => claude_handoff_message(value),
        "codex" => codex_handoff_message(value),
        "grok" => grok_handoff_message(value),
        "qwen" => qwen_handoff_message(value),
        "cmd" => commandcode_handoff_message(value),
        _ => None,
    };
    let mut attachments = Vec::new();
    // 与 SQLite 路径同一套编号语义：占位按图片项序号删，跳过的图不能重排
    // 后面的编号，否则会删掉别的图的占位文本。
    let mut attached_indices = Vec::new();
    let mut image_index = 0usize;
    if *attachment_count < TRANSCRIPT_ATTACHMENT_LIMIT && *remaining_image_bytes > 0 {
        for item in transcript_content_items(tool, value) {
            if !transcript_image_slot(item) {
                continue;
            }
            image_index += 1;
            if *attachment_count >= TRANSCRIPT_ATTACHMENT_LIMIT || *remaining_image_bytes == 0 {
                continue;
            }
            let Some(data_url) = inline_data_url_from_item(item) else {
                continue;
            };
            let alt = format!("会话图片 {}", *attachment_count + 1);
            if let Some(attachment) =
                inline_image_attachment(&data_url, &alt, remaining_image_bytes)
            {
                attachments.push(attachment);
                attached_indices.push(image_index);
                *attachment_count += 1;
            }
        }
    }
    let mut text = base.map(|message| message.text).unwrap_or_default();
    if !attachments.is_empty() {
        for index in attached_indices {
            // 先连尾随空格一起删，免得句子中间留下双空格；空格不匹配时再删裸占位。
            text = text
                .replace(&format!("[Image {index}] "), "")
                .replace(&format!("[Image #{index}] "), "")
                .replace(&format!("[Image {index}]"), "")
                .replace(&format!("[Image #{index}]"), "");
        }
        text = sanitize_handoff_text(&text);
    }
    if text.is_empty() && attachments.is_empty() {
        return None;
    }
    Some(ConversationTranscriptMessage {
        role: role.into(),
        text,
        attachments,
    })
}

fn jsonl_transcript_candidates(buf: &str, tool: &str) -> Vec<ConversationTranscriptMessage> {
    let mut remaining_image_bytes = TRANSCRIPT_INLINE_IMAGE_LIMIT;
    let mut attachment_count = 0;
    let mut candidates = Vec::new();
    let mut generated_image_ids = std::collections::HashSet::new();
    for line in buf.lines().rev() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        if tool == "codex" {
            if let Some(id) = codex_transcript_image_item(&value)
                .and_then(|item| item.get("id"))
                .and_then(serde_json::Value::as_str)
                .filter(|id| !id.is_empty() && id.len() <= 160)
            {
                // Stop tracking after the attachment cap; rejected old images
                // must not create an unbounded set while scanning the tail.
                if generated_image_ids.contains(id) {
                    continue;
                }
                if generated_image_ids.len() < TRANSCRIPT_ATTACHMENT_LIMIT {
                    generated_image_ids.insert(id.to_owned());
                }
            }
        }
        if let Some(message) = transcript_message_from_value(
            tool,
            &value,
            &mut remaining_image_bytes,
            &mut attachment_count,
        ) {
            candidates.push(message);
            if candidates.len() > TRANSCRIPT_MESSAGE_LIMIT {
                break;
            }
        }
    }
    candidates.reverse();
    candidates
}

fn limit_transcript_messages(
    candidates: Vec<ConversationTranscriptMessage>,
    source_truncated: bool,
) -> (Vec<ConversationTranscriptMessage>, bool) {
    let mut remaining = TRANSCRIPT_TEXT_BYTE_LIMIT;
    let mut selected = Vec::new();
    let mut truncated = source_truncated || candidates.len() > TRANSCRIPT_MESSAGE_LIMIT;
    for message in candidates.iter().rev().take(TRANSCRIPT_MESSAGE_LIMIT) {
        if remaining == 0 {
            truncated = true;
            break;
        }
        let text = if message.text.len() > remaining {
            truncated = true;
            let mut end = remaining.min(message.text.len());
            while end > 0 && !message.text.is_char_boundary(end) {
                end -= 1;
            }
            message.text[..end].to_string()
        } else {
            message.text.clone()
        };
        remaining = remaining.saturating_sub(text.len());
        selected.push(ConversationTranscriptMessage {
            role: message.role.clone(),
            text,
            attachments: message.attachments.clone(),
        });
    }
    selected.reverse();
    (selected, truncated)
}

fn read_lossy_tail(path: &Path, limit: u64) -> Result<(String, bool), String> {
    read_lossy_tail_from_file(
        fs::File::open(path).map_err(|error| error.to_string())?,
        limit,
    )
}

fn read_lossy_tail_from_file(mut file: fs::File, limit: u64) -> Result<(String, bool), String> {
    let len = file.metadata().map_err(|error| error.to_string())?.len();
    let start = len.saturating_sub(limit);
    file.seek(SeekFrom::Start(start))
        .map_err(|error| error.to_string())?;
    let mut bytes = Vec::new();
    file.take(limit)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if start > 0 {
        if let Some(newline) = bytes.iter().position(|byte| *byte == b'\n') {
            bytes.drain(..=newline);
        } else {
            bytes.clear();
        }
    }
    Ok((String::from_utf8_lossy(&bytes).into_owned(), start > 0))
}

fn read_utf8_file_bounded(path: &Path, limit: u64, label: &str) -> Result<String, String> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let len = file.metadata().map_err(|error| error.to_string())?.len();
    if len > limit {
        return Err(format!("{label}超过 {} KiB 安全上限", limit / 1024));
    }
    let mut bytes = Vec::with_capacity(len as usize + 1);
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > limit {
        return Err(format!("{label}超过 {} KiB 安全上限", limit / 1024));
    }
    String::from_utf8(bytes).map_err(|_| format!("{label}不是 UTF-8 文本"))
}

fn limit_handoff_messages(
    candidates: Vec<SessionHandoffMessage>,
    source_truncated: bool,
) -> (Vec<SessionHandoffMessage>, bool) {
    let mut remaining = HANDOFF_TEXT_LIMIT;
    let mut selected = Vec::new();
    let mut truncated = source_truncated || candidates.len() > HANDOFF_MESSAGE_LIMIT;
    for message in candidates.iter().rev().take(HANDOFF_MESSAGE_LIMIT) {
        if remaining == 0 {
            truncated = true;
            break;
        }
        let count = message.text.chars().count();
        let text = if count > remaining {
            truncated = true;
            message.text.chars().take(remaining).collect::<String>()
        } else {
            message.text.clone()
        };
        remaining = remaining.saturating_sub(text.chars().count());
        selected.push(SessionHandoffMessage {
            role: message.role.clone(),
            text,
        });
    }
    selected.reverse();
    (selected, truncated)
}

fn collect_codex_preview_parts(buf: &str) -> Vec<String> {
    let mut parts = Vec::new();
    for line in buf.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        if value.get("type").and_then(|value| value.as_str()) != Some("response_item") {
            continue;
        }
        let Some(payload) = value.get("payload") else {
            continue;
        };
        if payload.get("type").and_then(|value| value.as_str()) != Some("message") {
            continue;
        }
        if payload.get("role").and_then(|value| value.as_str()) != Some("user") {
            continue;
        }
        for item in payload
            .get("content")
            .and_then(|value| value.as_array())
            .into_iter()
            .flatten()
        {
            if item.get("type").and_then(|value| value.as_str()) != Some("input_text") {
                continue;
            }
            let Some(text) = item.get("text").and_then(|value| value.as_str()) else {
                continue;
            };
            if is_noise_codex_text(text) {
                continue;
            }
            parts.push(text.to_string());
            if parts.len() >= 8 {
                return parts;
            }
        }
    }
    parts
}

fn grok_user_text(value: &serde_json::Value) -> Option<String> {
    if value.get("type").and_then(|item| item.as_str()) != Some("user") {
        return None;
    }
    let content = value.get("content")?;
    let mut parts = Vec::new();
    if let Some(text) = content.as_str() {
        parts.push(text.to_string());
    } else {
        for item in content.as_array()? {
            if item.get("type").and_then(|item| item.as_str()) == Some("text") {
                if let Some(text) = item.get("text").and_then(|item| item.as_str()) {
                    parts.push(text.to_string());
                }
            }
        }
    }
    if parts.is_empty() {
        return None;
    }
    let joined = parts.join(" ");
    if let Some(start) = joined.find("<user_query>") {
        let rest = &joined[start + "<user_query>".len()..];
        if let Some(end) = rest.find("</user_query>") {
            let inner = rest[..end].trim();
            if !inner.is_empty() {
                return Some(inner.to_string());
            }
        }
    }
    if joined.contains("This session is being continued") || joined.contains("<user_info>") {
        return None;
    }
    Some(joined)
}

fn collect_grok_preview_parts(path: &Path) -> Vec<String> {
    let mut parts = Vec::new();
    if let Ok(text) = read_utf8_file_bounded(
        &path.join("summary.json"),
        HANDOFF_FILE_READ_LIMIT,
        "Grok 会话摘要",
    ) {
        if let Ok(summary) = serde_json::from_str::<serde_json::Value>(&text) {
            for key in ["generated_title", "session_summary"] {
                if let Some(value) = summary.get(key).and_then(|item| item.as_str()) {
                    if !value.trim().is_empty() {
                        parts.push(value.to_string());
                    }
                }
            }
        }
    }
    if let Ok(file) = fs::File::open(path.join("chat_history.jsonl")) {
        let mut reader = BufReader::new(file);
        let buf = read_lossy_prefix(&mut reader, PREVIEW_FILE_READ_LIMIT);
        for line in buf.lines() {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            if let Some(text) = grok_user_text(&value) {
                parts.push(text);
                if parts.len() >= 8 {
                    break;
                }
            }
        }
    }
    parts
}

fn claude_session_path(home: &Path, cwd: &str, session_id: &str) -> Result<PathBuf, String> {
    let id = require_component_id(session_id)?;
    let dir =
        find_claude_project_dir(home, cwd).ok_or_else(|| "找不到这个 Claude 会话".to_string())?;
    let path = dir.join(format!("{id}.jsonl"));
    let allow_missing = is_encoded_claude_dir(&dir, cwd);
    if path.is_file()
        && is_within_dir(&dir, &path)
        && claude_file_matches_cwd(&path, cwd, allow_missing)
    {
        Ok(path)
    } else {
        Err("找不到这个 Claude 会话".into())
    }
}

fn grok_session_dir(home: &Path, cwd: &str, session_id: &str) -> Result<PathBuf, String> {
    let id = require_component_id(session_id)?;
    let group =
        find_grok_session_group(home, cwd).ok_or_else(|| "找不到这个 Grok 会话".to_string())?;
    let path = group.join(id);
    if path.is_dir() && path.join("summary.json").is_file() && is_within_dir(&group, &path) {
        Ok(path)
    } else {
        Err("找不到这个 Grok 会话".into())
    }
}

fn codex_file_matches(home: &Path, path: &Path, cwd: &str, session_id: &str) -> bool {
    open_codex_session_file(home, path, cwd, Some(session_id)).is_ok()
}

fn find_codex_session_path(home: &Path, cwd: &str, session_id: &str) -> Result<PathBuf, String> {
    let id = require_component_id(session_id)?;
    let root = home.join(".codex").join("sessions");
    let mut scanned = 0;
    for year in sorted_named_dirs(&root).into_iter().rev() {
        for month in sorted_named_dirs(&year).into_iter().rev() {
            for day in sorted_named_dirs(&month).into_iter().rev() {
                let mut files = fs::read_dir(&day)
                    .ok()
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|entry| entry.path())
                    .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("jsonl"))
                    .collect::<Vec<_>>();
                files.sort();
                for file in files.into_iter().rev() {
                    scanned += 1;
                    if scanned > CODEX_SCAN_LIMIT {
                        return Err("找不到这个 Codex 会话".into());
                    }
                    if codex_file_matches(home, &file, cwd, &id) {
                        return Ok(file);
                    }
                }
            }
        }
    }
    Err("找不到这个 Codex 会话".into())
}

fn find_codex_session_file(home: &Path, cwd: &str, session_id: &str) -> Result<fs::File, String> {
    let id = require_component_id(session_id)?;
    let root = home.join(".codex").join("sessions");
    let mut scanned = 0;
    for year in sorted_named_dirs(&root).into_iter().rev() {
        for month in sorted_named_dirs(&year).into_iter().rev() {
            for day in sorted_named_dirs(&month).into_iter().rev() {
                let mut files = fs::read_dir(&day)
                    .ok()
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|entry| entry.path())
                    .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("jsonl"))
                    .collect::<Vec<_>>();
                files.sort();
                for file in files.into_iter().rev() {
                    scanned += 1;
                    if scanned > CODEX_SCAN_LIMIT {
                        return Err("找不到这个 Codex 会话".into());
                    }
                    if let Ok(opened) = open_codex_session_file(home, &file, cwd, Some(&id)) {
                        return Ok(opened);
                    }
                }
            }
        }
    }
    Err("找不到这个 Codex 会话".into())
}

fn find_opencode_db(home: &Path) -> Option<PathBuf> {
    opencode_db_paths(home)
        .into_iter()
        .find(|path| path.is_file())
}

fn preview_sqlite_session(
    db_path: &Path,
    tool: &str,
    cwd: &str,
    session_id: &str,
) -> Result<ProjectHistoryPreview, String> {
    let id = require_component_id(session_id)?;
    let connection =
        rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| error.to_string())?;
    let normalized = crate::project_memory::normalize_project_cwd(cwd);
    let slash = format!("{normalized}/");
    let backslash = format!("{normalized}\\");
    let table = if sqlite_has_table(&connection, "session_v2") {
        "session_v2"
    } else {
        "session"
    };
    let query = format!(
        "SELECT COALESCE(title, ''), time_updated, directory
         FROM {table}
         WHERE id = ?1
           AND (parent_id IS NULL OR parent_id = '')
           AND directory IN (?2, ?3, ?4)
         LIMIT 1"
    );
    let mut statement = connection
        .prepare(&query)
        .map_err(|error| error.to_string())?;
    let row = statement
        .query_row(rusqlite::params![id, normalized, slash, backslash], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|_| format!("找不到这个 {} 会话", handoff_tool_label(tool)))?;
    let (title, time_updated, directory) = row;
    if !same_project_cwd(&directory, cwd) {
        return Err(format!("找不到这个 {} 会话", handoff_tool_label(tool)));
    }
    Ok(ProjectHistoryPreview {
        id,
        tool: tool.into(),
        title: preview_title(&title),
        at_ms: time_updated.max(0) as u64,
        body: preview_excerpt(&title, PREVIEW_BODY_LIMIT),
    })
}

fn delete_sqlite_session(
    db_path: &Path,
    tool: &str,
    cwd: &str,
    session_id: &str,
) -> Result<(), String> {
    let id = require_component_id(session_id)?;
    let mut connection =
        rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|error| error.to_string())?;
    connection
        .busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    // OpenCode v1 的 message/part 与 v2 的 session_message/session_part 等子表均带
    // ON DELETE CASCADE；不开启外键约束时只删主表行，消息与部件会变成永久孤儿。
    connection
        .execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|error| error.to_string())?;
    let normalized = crate::project_memory::normalize_project_cwd(cwd);
    let slash = format!("{normalized}/");
    let backslash = format!("{normalized}\\");
    if sqlite_has_table(&connection, "session_v2") {
        let has_legacy_session = sqlite_has_table(&connection, "session");
        let transaction = connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|error| error.to_string())?;
        let deleted = transaction
            .execute(
                "DELETE FROM session_v2
                 WHERE id = ?1
                   AND (parent_id IS NULL OR parent_id = '')
                   AND directory IN (?2, ?3, ?4)",
                rusqlite::params![id, normalized, slash, backslash],
            )
            .map_err(|error| error.to_string())?;
        if deleted == 0 {
            return Err(format!("找不到这个 {} 会话", handoff_tool_label(tool)));
        }
        // 从 v1 升级上来的库里旧 session 表可能还保留着迁移前副本，顺手清掉。
        if has_legacy_session {
            transaction
                .execute(
                    "DELETE FROM session
                     WHERE id = ?1
                       AND (parent_id IS NULL OR parent_id = '')
                       AND directory IN (?2, ?3, ?4)",
                    rusqlite::params![id, normalized, slash, backslash],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.commit().map_err(|error| error.to_string())?;
        return Ok(());
    }
    let deleted = connection
        .execute(
            "DELETE FROM session
             WHERE id = ?1
               AND (parent_id IS NULL OR parent_id = '')
               AND directory IN (?2, ?3, ?4)",
            rusqlite::params![id, normalized, slash, backslash],
        )
        .map_err(|error| error.to_string())?;
    if deleted == 0 {
        return Err(format!("找不到这个 {} 会话", handoff_tool_label(tool)));
    }
    Ok(())
}

fn find_mimo_db(home: &Path) -> Option<PathBuf> {
    mimo_db_paths(home).into_iter().find(|path| path.is_file())
}

fn preview_mimo(home: &Path, cwd: &str, session_id: &str) -> Result<ProjectHistoryPreview, String> {
    let id = require_component_id(session_id)?;
    let db_path = find_mimo_db(home).ok_or_else(|| "找不到 MiMo Code 会话库".to_string())?;
    let connection =
        rusqlite::Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| error.to_string())?;
    let normalized = crate::project_memory::normalize_project_cwd(cwd);
    let slash = format!("{normalized}/");
    let backslash = format!("{normalized}\\");
    let mut statement = connection
        .prepare(
            "SELECT title, time_updated, directory
             FROM session
             WHERE id = ?1
               AND (parent_id IS NULL OR parent_id = '')
               AND directory IN (?2, ?3, ?4)
             LIMIT 1",
        )
        .map_err(|error| error.to_string())?;
    let row = statement
        .query_row(rusqlite::params![id, normalized, slash, backslash], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|_| "找不到这个 MiMo Code 会话".to_string())?;
    let (title, time_updated, directory) = row;
    if !same_project_cwd(&directory, cwd) {
        return Err("找不到这个 MiMo Code 会话".into());
    }
    Ok(ProjectHistoryPreview {
        id,
        tool: "mimo".into(),
        title: preview_title(&title),
        at_ms: time_updated.max(0) as u64,
        body: preview_excerpt(&title, PREVIEW_BODY_LIMIT),
    })
}

fn mimo_table_has_column(
    connection: &rusqlite::Connection,
    table: &str,
    column: &str,
) -> Result<bool, String> {
    connection
        .query_row(
            "SELECT EXISTS(
                 SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2
             )",
            rusqlite::params![table, column],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists != 0)
        .map_err(|error| error.to_string())
}

fn delete_mimo(home: &Path, cwd: &str, session_id: &str) -> Result<(), String> {
    let id = require_component_id(session_id)?;
    let db_path = find_mimo_db(home).ok_or_else(|| "找不到 MiMo Code 会话库".to_string())?;
    let mut connection = rusqlite::Connection::open(&db_path).map_err(|error| error.to_string())?;
    connection
        .busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|error| error.to_string())?;
    let normalized = crate::project_memory::normalize_project_cwd(cwd);
    let slash = format!("{normalized}/");
    let backslash = format!("{normalized}\\");
    let transaction = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let session_ids = {
        let mut statement = transaction
            .prepare(
                "WITH RECURSIVE target(id, depth) AS (
                 SELECT id, 0
                 FROM session
                 WHERE id = ?1
                   AND (parent_id IS NULL OR parent_id = '')
                   AND directory IN (?2, ?3, ?4)
                 UNION ALL
                 SELECT child.id, target.depth + 1
                 FROM session AS child
                 JOIN target ON child.parent_id = target.id
                 WHERE child.directory IN (?2, ?3, ?4)
             )
             SELECT id FROM target ORDER BY depth DESC",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(rusqlite::params![id, normalized, slash, backslash], |row| {
                row.get::<_, String>(0)
            })
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?
    };
    if session_ids.is_empty() {
        return Err("找不到这个 MiMo Code 会话".into());
    }

    let has_history_fts = mimo_table_has_column(&transaction, "history_fts", "session_id")?;
    let has_permission_parent =
        mimo_table_has_column(&transaction, "permission_grant", "parent_session_id")?;
    let has_permission_target = mimo_table_has_column(&transaction, "permission_grant", "target")?;
    let has_event = mimo_table_has_column(&transaction, "event", "aggregate_id")?;
    let has_event_sequence = mimo_table_has_column(&transaction, "event_sequence", "aggregate_id")?;

    for target_id in &session_ids {
        if has_history_fts {
            transaction
                .execute(
                    "DELETE FROM history_fts WHERE session_id = ?1",
                    rusqlite::params![target_id],
                )
                .map_err(|error| error.to_string())?;
        }
        match (has_permission_parent, has_permission_target) {
            (true, true) => {
                transaction
                    .execute(
                        "DELETE FROM permission_grant WHERE parent_session_id = ?1 OR target = ?1",
                        rusqlite::params![target_id],
                    )
                    .map_err(|error| error.to_string())?;
            }
            (true, false) => {
                transaction
                    .execute(
                        "DELETE FROM permission_grant WHERE parent_session_id = ?1",
                        rusqlite::params![target_id],
                    )
                    .map_err(|error| error.to_string())?;
            }
            (false, true) => {
                transaction
                    .execute(
                        "DELETE FROM permission_grant WHERE target = ?1",
                        rusqlite::params![target_id],
                    )
                    .map_err(|error| error.to_string())?;
            }
            (false, false) => {}
        }
        if has_event {
            transaction
                .execute(
                    "DELETE FROM event WHERE aggregate_id = ?1",
                    rusqlite::params![target_id],
                )
                .map_err(|error| error.to_string())?;
        }
        if has_event_sequence {
            transaction
                .execute(
                    "DELETE FROM event_sequence WHERE aggregate_id = ?1",
                    rusqlite::params![target_id],
                )
                .map_err(|error| error.to_string())?;
        }
    }

    for target_id in &session_ids {
        let deleted = transaction
            .execute(
                "DELETE FROM session
                 WHERE id = ?1 AND directory IN (?2, ?3, ?4)",
                rusqlite::params![target_id, normalized, slash, backslash],
            )
            .map_err(|error| error.to_string())?;
        if deleted != 1 {
            return Err("MiMo Code 会话在删除前发生变化".into());
        }
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(())
}

fn preview_agy(home: &Path, cwd: &str, session_id: &str) -> Result<ProjectHistoryPreview, String> {
    let id = require_component_id(session_id)?;
    let history = home.join(".gemini/antigravity-cli/history.jsonl");
    let mut parts = Vec::new();
    let mut at_ms = 0;
    if let Some(text) = read_text_bounded(&history, TRANSCRIPT_FILE_READ_LIMIT) {
        for line in text.lines() {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            let Some(workspace) = value.get("workspace").and_then(|item| item.as_str()) else {
                continue;
            };
            if !same_project_cwd(workspace, cwd) {
                continue;
            }
            if value.get("conversationId").and_then(|item| item.as_str()) != Some(id.as_str()) {
                continue;
            }
            if let Some(display) = value.get("display").and_then(|item| item.as_str()) {
                if !display.trim().is_empty() {
                    parts.push(display.to_string());
                }
            }
            if let Some(stamp) = value.get("timestamp").and_then(|item| item.as_u64()) {
                at_ms = at_ms.max(stamp);
            }
        }
    }
    if parts.is_empty() {
        return Err("找不到这个 agy 会话".into());
    }
    Ok(ProjectHistoryPreview {
        id,
        tool: "agy".into(),
        title: preview_title(&parts[0]),
        at_ms,
        body: preview_body(&parts),
    })
}

fn atomic_write_text(path: &Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    let parent = path
        .parent()
        .ok_or_else(|| "无法确定文件所在目录".to_string())?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut temp = tempfile::Builder::new()
        .prefix(".vcm-sess-")
        .tempfile_in(parent)
        .map_err(|error| error.to_string())?;
    temp.write_all(content.as_bytes())
        .map_err(|error| error.to_string())?;
    temp.flush().map_err(|error| error.to_string())?;
    temp.as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    temp.persist(path)
        .map_err(|error| error.error.to_string())?;
    Ok(())
}

fn delete_agy(home: &Path, cwd: &str, session_id: &str) -> Result<(), String> {
    let id = require_component_id(session_id)?;
    let history = home.join(".gemini/antigravity-cli/history.jsonl");
    let mut kept = Vec::new();
    let mut removed = false;
    if let Ok(metadata) = fs::symlink_metadata(&history) {
        // 删除要把整份历史重写回去：超过上限时宁可直接报错，也不能只读一部分
        // 就写回，那样会把前面的会话整段丢掉。
        if !metadata.is_file() || metadata.len() > TRANSCRIPT_FILE_READ_LIMIT {
            return Err("agy 历史文件过大或不是普通文件，无法安全删除".into());
        }
        let text = fs::read_to_string(&history).map_err(|error| error.to_string())?;
        for line in text.lines() {
            if line.trim().is_empty() {
                continue;
            }
            let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
                kept.push(line.to_string());
                continue;
            };
            let same_id =
                value.get("conversationId").and_then(|item| item.as_str()) == Some(id.as_str());
            let same_cwd = value
                .get("workspace")
                .and_then(|item| item.as_str())
                .is_some_and(|workspace| same_project_cwd(workspace, cwd));
            if same_id && same_cwd {
                removed = true;
                continue;
            }
            kept.push(line.to_string());
        }
    }
    let cache = home.join(".gemini/antigravity-cli/cache/last_conversations.json");
    let cache_text = fs::read_to_string(&cache).ok();
    let next_cache = cache_text.as_deref().and_then(|text| {
        let mut value = serde_json::from_str::<serde_json::Value>(text).ok()?;
        let map = value.as_object_mut()?;
        if map.get(cwd).and_then(|item| item.as_str()) != Some(id.as_str()) {
            return None;
        }
        map.remove(cwd);
        serde_json::to_string_pretty(&value).ok()
    });
    if !removed && next_cache.is_none() {
        return Err("找不到这个 agy 会话".into());
    }
    if removed {
        let mut next = kept.join("\n");
        if !next.is_empty() {
            next.push('\n');
        }
        atomic_write_text(&history, &next)?;
    }
    if let Some(next) = next_cache {
        atomic_write_text(&cache, &next)?;
    }
    Ok(())
}

fn preview_result(session: ProjectHistorySession, body: String) -> ProjectHistoryPreview {
    ProjectHistoryPreview {
        id: session.id,
        tool: session.tool,
        title: session.title,
        at_ms: session.at_ms,
        body,
    }
}

fn handoff_tool_label(tool: &str) -> &str {
    match tool {
        "claude" => "Claude",
        "grok" => "Grok",
        "codex" => "Codex",
        "opencode" => "OpenCode",
        "agy" => "agy",
        "qwen" => "Qwen",
        "mimo" => "MiMo Code",
        "cmd" => "cmd",
        "pi" => "Pi",
        "kilo" => "Kilo",
        _ => "CLI",
    }
}

fn jsonl_handoff_candidates(
    buf: &str,
    extractor: fn(&serde_json::Value) -> Option<SessionHandoffMessage>,
) -> Vec<SessionHandoffMessage> {
    buf.lines()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .filter_map(|value| extractor(&value))
        .collect()
}

struct SqlitePartGroup {
    message_id: String,
    role: String,
    parts: Vec<serde_json::Value>,
}

fn sqlite_v2_inline_parts(role: &str, message_data: &str) -> Vec<serde_json::Value> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(message_data) else {
        return Vec::new();
    };
    let mut parts = Vec::new();
    if role == "user" {
        if let Some(text) = value.get("text").and_then(serde_json::Value::as_str) {
            if !text.is_empty() {
                parts.push(serde_json::json!({ "type": "text", "text": text }));
            }
        }
        if let Some(files) = value.get("files").and_then(serde_json::Value::as_array) {
            for file in files {
                if let Some(mut object) = file.as_object().cloned() {
                    object.insert("type".into(), serde_json::Value::String("file".into()));
                    parts.push(serde_json::Value::Object(object));
                }
            }
        }
    } else if role == "assistant" {
        if let Some(content) = value.get("content").and_then(serde_json::Value::as_array) {
            parts.extend(content.iter().cloned());
        }
    }
    parts
}

fn sqlite_v2_session_part_groups(
    connection: &rusqlite::Connection,
    cwd: &str,
    session_id: &str,
    part_limit: i64,
) -> Result<(Vec<SqlitePartGroup>, bool), String> {
    let normalized = crate::project_memory::normalize_project_cwd(cwd);
    let slash = format!("{normalized}/");
    let backslash = format!("{normalized}\\");
    let mut statement = connection
        .prepare(
            "SELECT message_id, message_type, message_data, part_data
             FROM (
                 SELECT m.id AS message_id,
                        m.type AS message_type,
                        m.data AS message_data,
                        p.data AS part_data,
                        m.seq AS message_seq,
                        COALESCE(p.ordinal, -1) AS part_ordinal
                 FROM session_message AS m
                 JOIN session_v2 AS s ON s.id = m.session_id
                 LEFT JOIN session_part AS p
                   ON p.message_id = m.id AND p.session_id = m.session_id
                 WHERE m.session_id = ?1
                   AND m.type IN ('user', 'assistant')
                   AND (s.parent_id IS NULL OR s.parent_id = '')
                   AND s.directory IN (?2, ?3, ?4)
                 ORDER BY m.seq DESC, part_ordinal DESC
                 LIMIT ?5
             )
             ORDER BY message_seq, part_ordinal",
        )
        .map_err(|error| error.to_string())?;
    let mut rows = statement
        .query_map(
            rusqlite::params![
                session_id,
                normalized,
                slash,
                backslash,
                part_limit.saturating_add(1)
            ],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            },
        )
        .map_err(|error| error.to_string())?;
    let mut rows = rows
        .by_ref()
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    let truncated = rows.len() > part_limit as usize;
    if truncated {
        rows.remove(0);
    }
    let mut groups: Vec<SqlitePartGroup> = Vec::new();
    for (message_id, role, message_data, part_data) in rows {
        if role != "user" && role != "assistant" {
            continue;
        }
        let extracted = match part_data {
            Some(raw) => serde_json::from_str::<serde_json::Value>(&raw)
                .into_iter()
                .collect::<Vec<_>>(),
            None => sqlite_v2_inline_parts(&role, &message_data),
        };
        if extracted.is_empty() {
            continue;
        }
        match groups.last_mut() {
            Some(group) if group.message_id == message_id => group.parts.extend(extracted),
            _ => groups.push(SqlitePartGroup {
                message_id,
                role,
                parts: extracted,
            }),
        }
    }
    Ok((groups, truncated))
}

fn sqlite_session_part_groups(
    db_path: &Path,
    cwd: &str,
    session_id: &str,
    part_limit: i64,
) -> Result<(Vec<SqlitePartGroup>, bool), String> {
    if part_limit <= 0 {
        return Err("SQLite 会话读取上限必须大于 0".into());
    }
    let connection =
        rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| error.to_string())?;
    if sqlite_uses_v2_schema(&connection) {
        return sqlite_v2_session_part_groups(&connection, cwd, session_id, part_limit);
    }
    let normalized = crate::project_memory::normalize_project_cwd(cwd);
    let slash = format!("{normalized}/");
    let backslash = format!("{normalized}\\");
    let mut statement = connection
        .prepare(
            "SELECT message_id, message_data, part_data
             FROM (
                 SELECT m.id AS message_id,
                        m.data AS message_data,
                        p.data AS part_data,
                        m.rowid AS message_rowid,
                        p.rowid AS part_rowid
                 FROM message AS m
                 JOIN part AS p
                   ON p.message_id = m.id AND p.session_id = m.session_id
                 JOIN session AS s ON s.id = m.session_id
                 WHERE m.session_id = ?1
                   AND (s.parent_id IS NULL OR s.parent_id = '')
                   AND s.directory IN (?2, ?3, ?4)
                 ORDER BY m.rowid DESC, p.rowid DESC
                 LIMIT ?5
             )
             ORDER BY message_rowid, part_rowid",
        )
        .map_err(|error| error.to_string())?;
    // 多读一个 part，明确区分“刚好到上限”和“还有更早内容”。查询先按倒序取
    // 最近的 part，外层再恢复时间顺序；超出时丢弃外层结果中的第一个（最旧）part。
    let mut rows = statement
        .query_map(
            rusqlite::params![
                session_id,
                normalized,
                slash,
                backslash,
                part_limit.saturating_add(1)
            ],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .map_err(|error| error.to_string())?;
    let mut rows = rows
        .by_ref()
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    let truncated = rows.len() > part_limit as usize;
    if truncated {
        rows.remove(0);
    }
    let mut groups: Vec<SqlitePartGroup> = Vec::new();
    for (message_id, message_data, part_data) in rows {
        let message = serde_json::from_str::<serde_json::Value>(&message_data).ok();
        let part = serde_json::from_str::<serde_json::Value>(&part_data).ok();
        let role = message
            .as_ref()
            .and_then(|value| value.get("role"))
            .and_then(|value| value.as_str())
            .unwrap_or("");
        if role != "user" && role != "assistant" {
            continue;
        }
        let Some(part) = part else {
            continue;
        };
        match groups.last_mut() {
            Some(group) if group.message_id == message_id => group.parts.push(part),
            _ => groups.push(SqlitePartGroup {
                message_id,
                role: role.to_string(),
                parts: vec![part],
            }),
        }
    }
    Ok((groups, truncated))
}

fn sqlite_message_candidates_bounded(
    db_path: &Path,
    cwd: &str,
    session_id: &str,
    part_limit: i64,
) -> Result<(Vec<SessionHandoffMessage>, bool), String> {
    let (groups, truncated) = sqlite_session_part_groups(db_path, cwd, session_id, part_limit)?;
    let mut candidates = Vec::new();
    for group in groups {
        let text = sanitize_handoff_text(
            &group
                .parts
                .iter()
                .filter(|part| part.get("type").and_then(serde_json::Value::as_str) == Some("text"))
                .filter_map(|part| part.get("text").and_then(serde_json::Value::as_str))
                .collect::<Vec<_>>()
                .join("\n"),
        );
        if text.is_empty() || group.role == "user" && is_noise_codex_text(&text) {
            continue;
        }
        candidates.push(SessionHandoffMessage {
            role: group.role,
            text,
        });
    }
    Ok((candidates, truncated))
}

fn sqlite_transcript_candidates_bounded(
    db_path: &Path,
    cwd: &str,
    session_id: &str,
    part_limit: i64,
) -> Result<(Vec<ConversationTranscriptMessage>, bool), String> {
    let (groups, truncated) = sqlite_session_part_groups(db_path, cwd, session_id, part_limit)?;
    let mut remaining_image_bytes = TRANSCRIPT_INLINE_IMAGE_LIMIT;
    let mut attachment_count = 0usize;
    let mut candidates = Vec::new();
    for group in groups {
        let mut texts = Vec::new();
        let mut attachments = Vec::new();
        // 占位符编号按消息里第几个 file part 数（跳过的也算），只删真正恢复成
        // 图片的那些；否则一跳过就按重排后的序号删，会删错别的图的占位。
        let mut file_index = 0usize;
        let mut attached_indices = Vec::new();
        for part in &group.parts {
            match part.get("type").and_then(serde_json::Value::as_str) {
                Some("text") => {
                    if let Some(text) = part.get("text").and_then(serde_json::Value::as_str) {
                        texts.push(text.to_string());
                    }
                }
                // 实测 OpenCode/MiMo 把粘贴/拖入的图片写成 type=file 的 data URL
                // part；正文里只留 [Image N] 占位。这里按 JSONL 路径同一套魔数与
                // 体积校验恢复图片，占位文本在有图可显示时去掉。
                Some("file") => {
                    file_index += 1;
                    if attachment_count >= TRANSCRIPT_ATTACHMENT_LIMIT || remaining_image_bytes == 0
                    {
                        continue;
                    }
                    let Some(data_url) = inline_data_url_from_item(part) else {
                        continue;
                    };
                    let alt = format!("会话图片 {}", attachment_count + 1);
                    if let Some(attachment) =
                        inline_image_attachment(&data_url, &alt, &mut remaining_image_bytes)
                    {
                        attachments.push(attachment);
                        attached_indices.push(file_index);
                        attachment_count += 1;
                    }
                }
                _ => {}
            }
        }
        let mut text = sanitize_handoff_text(&texts.join("\n"));
        if !attachments.is_empty() {
            for index in attached_indices {
                // 先连尾随空格一起删，免得句子中间留下双空格；空格不匹配时再删裸占位。
                text = text
                    .replace(&format!("[Image {index}] "), "")
                    .replace(&format!("[Image #{index}] "), "")
                    .replace(&format!("[Image {index}]"), "")
                    .replace(&format!("[Image #{index}]"), "");
            }
            text = sanitize_handoff_text(&text);
        }
        if text.is_empty() && attachments.is_empty() {
            continue;
        }
        if attachments.is_empty() && group.role == "user" && is_noise_codex_text(&text) {
            continue;
        }
        candidates.push(ConversationTranscriptMessage {
            role: group.role,
            text,
            attachments,
        });
    }
    Ok((candidates, truncated))
}

fn sqlite_message_candidates(
    db_path: &Path,
    cwd: &str,
    session_id: &str,
    part_limit: i64,
) -> Result<Vec<SessionHandoffMessage>, String> {
    sqlite_message_candidates_bounded(db_path, cwd, session_id, part_limit)
        .map(|(messages, _)| messages)
}

fn sqlite_handoff_candidates(
    db_path: &Path,
    cwd: &str,
    session_id: &str,
) -> Result<Vec<SessionHandoffMessage>, String> {
    sqlite_message_candidates(db_path, cwd, session_id, 96)
}

fn source_handoff_messages(
    home: &Path,
    cwd: &str,
    source_tool: &str,
    session_id: &str,
) -> Result<(Vec<SessionHandoffMessage>, bool), String> {
    let (candidates, source_truncated) = match source_tool {
        "claude" => {
            let path = claude_session_path(home, cwd, session_id)?;
            let (buf, truncated) = read_lossy_tail(&path, HANDOFF_FILE_READ_LIMIT)?;
            (
                jsonl_handoff_candidates(&buf, claude_handoff_message),
                truncated,
            )
        }
        "codex" => {
            let file = find_codex_session_file(home, cwd, session_id)?;
            let (buf, truncated) = read_lossy_tail_from_file(file, HANDOFF_FILE_READ_LIMIT)?;
            (
                jsonl_handoff_candidates(&buf, codex_handoff_message),
                truncated,
            )
        }
        "grok" => {
            let path = grok_session_dir(home, cwd, session_id)?;
            let history = path.join("chat_history.jsonl");
            let (mut candidates, truncated) = if history.is_file() {
                let (buf, truncated) = read_lossy_tail(&history, HANDOFF_FILE_READ_LIMIT)?;
                (
                    jsonl_handoff_candidates(&buf, grok_handoff_message),
                    truncated,
                )
            } else {
                (Vec::new(), false)
            };
            if candidates.is_empty() {
                let summary_path = path.join("summary.json");
                if summary_path.is_file() {
                    let text = read_utf8_file_bounded(
                        &summary_path,
                        HANDOFF_FILE_READ_LIMIT,
                        "Grok 会话摘要",
                    )?;
                    if let Ok(summary) = serde_json::from_str::<serde_json::Value>(&text) {
                        if let Some(raw) = summary
                            .get("session_summary")
                            .and_then(|item| item.as_str())
                        {
                            let text = sanitize_handoff_text(raw);
                            if !text.is_empty() {
                                candidates.push(SessionHandoffMessage {
                                    role: "assistant".into(),
                                    text,
                                });
                            }
                        }
                    }
                }
            }
            (candidates, truncated)
        }
        "qwen" => {
            let path = qwen_session_path(home, cwd, session_id)?;
            let (buf, truncated) = read_lossy_tail(&path, HANDOFF_FILE_READ_LIMIT)?;
            (
                jsonl_handoff_candidates(&buf, qwen_handoff_message),
                truncated,
            )
        }
        "cmd" => {
            let path = commandcode_session_path(home, cwd, session_id)?;
            let (buf, truncated) = read_lossy_tail(&path, HANDOFF_FILE_READ_LIMIT)?;
            (
                jsonl_handoff_candidates(&buf, commandcode_handoff_message),
                truncated,
            )
        }
        "pi" => (pi_handoff_messages(cwd, session_id, home)?, false),
        "agy" => {
            require_component_id(session_id)?;
            let history = home.join(".gemini/antigravity-cli/history.jsonl");
            let (buf, truncated) = read_lossy_tail(&history, HANDOFF_FILE_READ_LIMIT)?;
            let candidates = buf
                .lines()
                .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
                .filter(|value| {
                    value.get("conversationId").and_then(|item| item.as_str()) == Some(session_id)
                        && value
                            .get("workspace")
                            .and_then(|item| item.as_str())
                            .is_some_and(|workspace| same_project_cwd(workspace, cwd))
                })
                .filter_map(|value| {
                    let text = sanitize_handoff_text(
                        value
                            .get("display")
                            .and_then(|item| item.as_str())
                            .unwrap_or(""),
                    );
                    (!text.is_empty()).then(|| SessionHandoffMessage {
                        role: "user".into(),
                        text,
                    })
                })
                .collect::<Vec<_>>();
            (candidates, truncated)
        }
        "opencode" => {
            let db = find_opencode_db(home).ok_or_else(|| "找不到 OpenCode 会话库".to_string())?;
            (sqlite_handoff_candidates(&db, cwd, session_id)?, false)
        }
        "mimo" => {
            let db = find_mimo_db(home).ok_or_else(|| "找不到 MiMo Code 会话库".to_string())?;
            (sqlite_handoff_candidates(&db, cwd, session_id)?, false)
        }
        "kilo" => (
            sqlite_handoff_candidates(&find_kilo_db(home)?, cwd, session_id)?,
            false,
        ),
        _ => return Err("还不支持从这个工具交接会话".into()),
    };
    Ok(limit_handoff_messages(candidates, source_truncated))
}

fn source_transcript_messages(
    home: &Path,
    cwd: &str,
    source_tool: &str,
    session_id: &str,
) -> Result<(Vec<ConversationTranscriptMessage>, bool), String> {
    let (candidates, source_truncated) = match source_tool {
        "claude" => {
            let path = claude_session_path(home, cwd, session_id)?;
            let (buf, truncated) = read_lossy_tail(&path, TRANSCRIPT_FILE_READ_LIMIT)?;
            (jsonl_transcript_candidates(&buf, "claude"), truncated)
        }
        "codex" => {
            let file = find_codex_session_file(home, cwd, session_id)?;
            let (buf, truncated) =
                read_lossy_tail_from_file(file, CODEX_TRANSCRIPT_FILE_READ_LIMIT)?;
            (jsonl_transcript_candidates(&buf, "codex"), truncated)
        }
        "grok" => {
            let path = grok_session_dir(home, cwd, session_id)?;
            let history = path.join("chat_history.jsonl");
            let (mut candidates, truncated) = if history.is_file() {
                let (buf, truncated) = read_lossy_tail(&history, TRANSCRIPT_FILE_READ_LIMIT)?;
                (jsonl_transcript_candidates(&buf, "grok"), truncated)
            } else {
                (Vec::new(), false)
            };
            if candidates.is_empty() {
                let summary_path = path.join("summary.json");
                if summary_path.is_file() {
                    let text = read_utf8_file_bounded(
                        &summary_path,
                        TRANSCRIPT_FILE_READ_LIMIT,
                        "Grok 会话摘要",
                    )?;
                    if let Ok(summary) = serde_json::from_str::<serde_json::Value>(&text) {
                        if let Some(raw) = summary
                            .get("session_summary")
                            .and_then(|item| item.as_str())
                        {
                            let text = sanitize_handoff_text(raw);
                            if !text.is_empty() {
                                candidates.push(ConversationTranscriptMessage {
                                    role: "assistant".into(),
                                    text,
                                    attachments: Vec::new(),
                                });
                            }
                        }
                    }
                }
            }
            (candidates, truncated)
        }
        "qwen" => {
            let path = qwen_session_path(home, cwd, session_id)?;
            let (buf, truncated) = read_lossy_tail(&path, TRANSCRIPT_FILE_READ_LIMIT)?;
            (jsonl_transcript_candidates(&buf, "qwen"), truncated)
        }
        "cmd" => {
            let path = commandcode_session_path(home, cwd, session_id)?;
            let (buf, truncated) = read_lossy_tail(&path, TRANSCRIPT_FILE_READ_LIMIT)?;
            (jsonl_transcript_candidates(&buf, "cmd"), truncated)
        }
        "agy" => {
            require_component_id(session_id)?;
            let history = home.join(".gemini/antigravity-cli/history.jsonl");
            let (buf, truncated) = read_lossy_tail(&history, TRANSCRIPT_FILE_READ_LIMIT)?;
            let candidates = buf
                .lines()
                .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
                .filter(|value| {
                    value.get("conversationId").and_then(|item| item.as_str()) == Some(session_id)
                        && value
                            .get("workspace")
                            .and_then(|item| item.as_str())
                            .is_some_and(|workspace| same_project_cwd(workspace, cwd))
                })
                .filter_map(|value| {
                    let text = sanitize_handoff_text(
                        value
                            .get("display")
                            .and_then(|item| item.as_str())
                            .unwrap_or(""),
                    );
                    (!text.is_empty()).then(|| ConversationTranscriptMessage {
                        role: "user".into(),
                        text,
                        attachments: Vec::new(),
                    })
                })
                .collect::<Vec<_>>();
            (candidates, truncated)
        }
        "opencode" => {
            let db = find_opencode_db(home).ok_or_else(|| "找不到 OpenCode 会话库".to_string())?;
            let (messages, truncated) =
                sqlite_transcript_candidates_bounded(&db, cwd, session_id, 4000)?;
            (messages, truncated)
        }
        "mimo" => {
            let db = find_mimo_db(home).ok_or_else(|| "找不到 MiMo Code 会话库".to_string())?;
            let (messages, truncated) =
                sqlite_transcript_candidates_bounded(&db, cwd, session_id, 4000)?;
            (messages, truncated)
        }
        "kilo" => {
            sqlite_transcript_candidates_bounded(&find_kilo_db(home)?, cwd, session_id, 4000)?
        }
        _ => return Err("还不支持读取这个工具的历史对话".into()),
    };
    Ok(limit_transcript_messages(candidates, source_truncated))
}

pub fn preview_conversation_transcript_with_home(
    project_path: &str,
    source_tool: &str,
    session_id: &str,
    home: &Path,
) -> Result<ConversationTranscriptPreview, String> {
    let cwd = require_cwd(project_path)?;
    let source_tool = source_tool.trim();
    let (messages, truncated) = source_transcript_messages(home, &cwd, source_tool, session_id)?;
    let source = preview_project_session_with_home(project_path, source_tool, session_id, home)?;
    if messages.is_empty() {
        return Err(format!(
            "这个 {} 会话没有可显示的对话内容",
            handoff_tool_label(source_tool)
        ));
    }
    Ok(ConversationTranscriptPreview {
        source_tool: source.tool,
        source_id: source.id,
        source_title: source.title,
        source_at_ms: source.at_ms,
        messages,
        truncated,
    })
}

pub fn preview_session_handoff_with_home(
    project_path: &str,
    source_tool: &str,
    session_id: &str,
    home: &Path,
) -> Result<SessionHandoffPreview, String> {
    let cwd = require_cwd(project_path)?;
    let source_tool = source_tool.trim();
    let (messages, truncated) = source_handoff_messages(home, &cwd, source_tool, session_id)?;
    let source = preview_project_session_with_home(project_path, source_tool, session_id, home)?;
    if messages.is_empty() {
        return Err(format!(
            "这个 {} 会话没有可交接的对话内容",
            handoff_tool_label(source_tool)
        ));
    }
    Ok(SessionHandoffPreview {
        source_tool: source.tool,
        source_id: source.id,
        source_title: source.title,
        source_at_ms: source.at_ms,
        messages,
        truncated,
    })
}

pub fn preview_project_session_with_home(
    project_path: &str,
    tool: &str,
    session_id: &str,
    home: &Path,
) -> Result<ProjectHistoryPreview, String> {
    let cwd = require_cwd(project_path)?;
    match tool.trim() {
        "claude" => {
            let path = claude_session_path(home, &cwd, session_id)?;
            let session = claude_session_from_jsonl(&path, &cwd, true)
                .ok_or_else(|| "找不到这个 Claude 会话".to_string())?;
            let mut file = fs::File::open(&path).map_err(|error| error.to_string())?;
            let buf = read_lossy_prefix(&mut file, PREVIEW_FILE_READ_LIMIT);
            Ok(preview_result(
                session,
                preview_body(&collect_claude_preview_parts(&buf)),
            ))
        }
        "grok" => {
            let path = grok_session_dir(home, &cwd, session_id)?;
            let session =
                grok_session_from_dir(&path).ok_or_else(|| "找不到这个 Grok 会话".to_string())?;
            Ok(preview_result(
                session,
                preview_body(&collect_grok_preview_parts(&path)),
            ))
        }
        "codex" => {
            let mut file = find_codex_session_file(home, &cwd, session_id)?;
            let session = codex_session_from_file(&mut file, &cwd)
                .ok_or_else(|| "找不到这个 Codex 会话".to_string())?;
            let buf = read_lossy_prefix(&mut file, PREVIEW_FILE_READ_LIMIT);
            Ok(preview_result(
                session,
                preview_body(&collect_codex_preview_parts(&buf)),
            ))
        }
        "opencode" => preview_sqlite_session(
            &find_opencode_db(home).ok_or("找不到 OpenCode 会话库")?,
            "opencode",
            &cwd,
            session_id,
        ),
        "kilo" => preview_sqlite_session(&find_kilo_db(home)?, "kilo", &cwd, session_id),
        "mimo" => preview_mimo(home, &cwd, session_id),
        "agy" => preview_agy(home, &cwd, session_id),
        "cmd" => preview_commandcode(home, &cwd, session_id),
        "pi" => preview_pi_session(&cwd, session_id, home),
        "qwen" => {
            let path = qwen_session_path(home, &cwd, session_id)?;
            let session = qwen_session_from_jsonl(&path, &cwd, true)
                .ok_or_else(|| "找不到这个 Qwen 会话".to_string())?;
            let mut file = fs::File::open(&path).map_err(|error| error.to_string())?;
            let buf = read_lossy_prefix(&mut file, PREVIEW_FILE_READ_LIMIT);
            Ok(preview_result(
                session,
                preview_body(&collect_qwen_preview_parts(&buf)),
            ))
        }
        _ => Err("还不支持预览这个工具的历史会话".into()),
    }
}

pub fn delete_project_session_with_home(
    project_path: &str,
    tool: &str,
    session_id: &str,
    home: &Path,
) -> Result<(), String> {
    let cwd = require_cwd(project_path)?;
    match tool.trim() {
        "claude" => {
            let path = claude_session_path(home, &cwd, session_id)?;
            fs::remove_file(path).map_err(|error| error.to_string())
        }
        "grok" => {
            let path = grok_session_dir(home, &cwd, session_id)?;
            fs::remove_dir_all(path).map_err(|error| error.to_string())
        }
        "codex" => {
            let path = find_codex_session_path(home, &cwd, session_id)?;
            fs::remove_file(path).map_err(|error| error.to_string())
        }
        "opencode" => delete_sqlite_session(
            &find_opencode_db(home).ok_or("找不到 OpenCode 会话库")?,
            "opencode",
            &cwd,
            session_id,
        ),
        "kilo" => delete_sqlite_session(&find_kilo_db(home)?, "kilo", &cwd, session_id),
        "mimo" => delete_mimo(home, &cwd, session_id),
        "agy" => delete_agy(home, &cwd, session_id),
        "cmd" => delete_commandcode(home, &cwd, session_id),
        "pi" => delete_pi_session_with_home(&cwd, session_id, home),
        "qwen" => {
            let path = qwen_session_path(home, &cwd, session_id)?;
            fs::remove_file(&path).map_err(|error| error.to_string())?;
            // 伴生的运行时状态文件，删不掉无所谓
            let runtime = path.with_file_name(format!(
                "{}.runtime.json",
                path.file_stem()
                    .and_then(|stem| stem.to_str())
                    .unwrap_or_default()
            ));
            if runtime.is_file() {
                let _ = fs::remove_file(runtime);
            }
            Ok(())
        }
        _ => Err("还不支持删除这个工具的历史会话".into()),
    }
}

pub fn preview_project_session(
    project_path: &str,
    tool: &str,
    session_id: &str,
) -> Result<ProjectHistoryPreview, String> {
    let home = dirs::home_dir().ok_or_else(|| "找不到用户主目录".to_string())?;
    preview_project_session_with_home(project_path, tool, session_id, &home)
}

pub fn preview_session_handoff(
    project_path: &str,
    source_tool: &str,
    session_id: &str,
) -> Result<SessionHandoffPreview, String> {
    let home = dirs::home_dir().ok_or_else(|| "找不到用户主目录".to_string())?;
    preview_session_handoff_with_home(project_path, source_tool, session_id, &home)
}

pub fn preview_conversation_transcript(
    project_path: &str,
    source_tool: &str,
    session_id: &str,
) -> Result<ConversationTranscriptPreview, String> {
    let home = dirs::home_dir().ok_or_else(|| "找不到用户主目录".to_string())?;
    preview_conversation_transcript_with_home(project_path, source_tool, session_id, &home)
}

pub fn delete_project_session(
    project_path: &str,
    tool: &str,
    session_id: &str,
) -> Result<(), String> {
    let home = dirs::home_dir().ok_or_else(|| "找不到用户主目录".to_string())?;
    delete_project_session_with_home(project_path, tool, session_id, &home)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_generated_image_history_is_bounded_deduplicated_and_never_reads_saved_path() {
        use base64::Engine;
        let encoded = base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\n");
        let item = serde_json::json!({ "id":"image-history-1", "type":"Extension", "kind":"image_gen.generation",
            "status":"completed", "result":encoded, "savedPath":"/private/not-read.png", "revisedPrompt":"private prompt" });
        let event =
            serde_json::json!({"type":"event_msg","payload":{"type":"item_completed","item":item}});
        let response = serde_json::json!({"type":"response_item","payload":item});
        let records = format!("{event}\n{response}\n");
        let messages = jsonl_transcript_candidates(&records, "codex");
        assert_eq!(
            messages.len(),
            1,
            "legacy and response history must not duplicate one image"
        );
        assert_eq!(messages[0].role, "assistant");
        assert_eq!(messages[0].text, "");
        assert_eq!(messages[0].attachments.len(), 1);
        assert!(messages[0].attachments[0]
            .data_url
            .starts_with("data:image/png;base64,"));
        let output = serde_json::to_string(&messages).unwrap();
        assert!(!output.contains("not-read.png") && !output.contains("private prompt"));
        assert!(jsonl_transcript_candidates(&records, "grok").is_empty());
        let mut wrong_kind = response.clone();
        wrong_kind["payload"]["kind"] = serde_json::json!("other.extension");
        assert!(jsonl_transcript_candidates(&wrong_kind.to_string(), "codex").is_empty());
        let mut remaining = 0;
        assert!(transcript_message_from_value("codex", &event, &mut remaining, &mut 0).is_none());
        let mut bad_payload = event;
        bad_payload["payload"]["item"]["result"] = serde_json::json!("not base64");
        assert!(jsonl_transcript_candidates(&bad_payload.to_string(), "codex").is_empty());
    }
    use std::fs;

    /// 人工核对：本机真实项目的历史列表里，各家会话的体积与档位是不是按预期算出来的。
    /// 环境变量：`ROSTER_PROBE_PROJECT`；`ROSTER_PROBE_HOME` 可选（默认真实用户目录）。
    #[test]
    #[ignore = "人工核对用：需要本机有该项目的真实历史会话"]
    fn probe_real_history_budgets() {
        let Ok(project) = std::env::var("ROSTER_PROBE_PROJECT") else {
            println!("跳过：没有设置 ROSTER_PROBE_PROJECT");
            return;
        };
        let home = std::env::var("ROSTER_PROBE_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| dirs::home_dir().expect("需要用户目录"));
        let history = list_project_history_with_home(&project, &home);
        let mut listed = 0;
        for group in &history.groups {
            for session in &group.sessions {
                listed += 1;
                println!(
                    "{:<9} {:<24} {:>10} 字节  估算 {:>9} tok  窗口 {:>9}  {}",
                    group.tool,
                    session.id.chars().take(24).collect::<String>(),
                    session.budget.size_bytes,
                    session.budget.est_tokens,
                    session.budget.window,
                    session.budget.band
                );
                assert!(
                    session.budget.size_bytes == 0
                        || (session.budget.window > 0
                            && session.budget.band != crate::session_budget::BAND_UNKNOWN),
                    "{} 拿到了体积却没有档位",
                    session.id
                );
            }
        }
        assert!(listed > 0, "本机应该有历史会话可以核对");
    }

    fn temp_home() -> (tempfile::TempDir, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        fs::create_dir_all(&home).unwrap();
        (root, home)
    }

    fn codex_fixture_file(home: &Path, name: &str) -> PathBuf {
        let directory = home.join(".codex/sessions/2026/10/23");
        fs::create_dir_all(&directory).unwrap();
        directory.join(name)
    }

    fn codex_fixture_record(session_id: &str, cwd: &str, prompt: &str) -> String {
        format!(
            "{}\n{}\n",
            serde_json::json!({"type":"session_meta","payload":{"session_id":session_id,"cwd":cwd,"timestamp":"2026-10-23T10:00:00Z","thread_source":"user"}}),
            serde_json::json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":prompt}]}}),
        )
    }

    #[test]
    fn codex_history_uses_bounded_header_and_one_validated_open_file() {
        let (_root, home) = temp_home();
        let cwd = "/projects/roster";
        let session_id = "codex-safe-session";
        let path = codex_fixture_file(&home, "rollout.jsonl");
        fs::write(
            &path,
            codex_fixture_record(session_id, cwd, "original project prompt"),
        )
        .unwrap();

        let mut file = open_codex_session_file(&home, &path, cwd, Some(session_id)).unwrap();
        let session = codex_session_from_file(&mut file, cwd).unwrap();
        assert_eq!(session.id, session_id);
        assert_eq!(session.preview, "original project prompt");
        let preview_text = read_lossy_prefix(&mut file, PREVIEW_FILE_READ_LIMIT);
        assert!(preview_text.contains("original project prompt"));

        let oversized_path = codex_fixture_file(&home, "oversized.jsonl");
        let mut oversized_header = serde_json::json!({
            "type":"session_meta",
            "payload":{"session_id":"oversized-session","cwd":cwd,"padding":""}
        });
        oversized_header["payload"]["padding"] =
            serde_json::json!("x".repeat(CODEX_HEADER_READ_LIMIT));
        fs::write(&oversized_path, format!("{}\n", oversized_header)).unwrap();
        assert!(!codex_file_matches(
            &home,
            &oversized_path,
            cwd,
            "oversized-session"
        ));

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let target = home.join("outside-project.jsonl");
            fs::write(
                &target,
                codex_fixture_record("symlink-session", "/projects/other", "outside"),
            )
            .unwrap();
            let link = codex_fixture_file(&home, "symlink.jsonl");
            symlink(&target, &link).unwrap();
            assert!(open_codex_session_file(
                &home,
                &link,
                "/projects/other",
                Some("symlink-session")
            )
            .is_err());
        }

        // Rename the checked path and replace it with an ordinary record for a
        // different project. The already-open handle remains pinned to the
        // original inode, while a fresh validation rejects the replacement.
        let replacement_path = codex_fixture_file(&home, "replace.jsonl");
        fs::write(
            &replacement_path,
            codex_fixture_record(session_id, cwd, "same project original"),
        )
        .unwrap();
        let old_file =
            open_codex_session_file(&home, &replacement_path, cwd, Some(session_id)).unwrap();
        let moved_path = replacement_path.with_extension("held");
        fs::rename(&replacement_path, &moved_path).unwrap();
        fs::write(
            &replacement_path,
            codex_fixture_record(session_id, "/projects/other", "different project secret"),
        )
        .unwrap();
        let (old_contents, _) =
            read_lossy_tail_from_file(old_file, HANDOFF_FILE_READ_LIMIT).unwrap();
        assert!(old_contents.contains("same project original"));
        assert!(!old_contents.contains("different project secret"));
        assert!(open_codex_session_file(&home, &replacement_path, cwd, Some(session_id)).is_err());
    }

    fn pi_fixture_entries(session_id: &str, cwd: &str) -> Vec<serde_json::Value> {
        vec![
            serde_json::json!({
                "type": "session", "version": 3, "id": session_id,
                "timestamp": "2026-10-13T12:00:00.000Z", "cwd": cwd
            }),
            serde_json::json!({
                "type": "message", "id": "root-user", "parentId": null,
                "message": {"role": "user", "content": "根分支问题"}
            }),
            serde_json::json!({
                "type": "message", "id": "root-assistant", "parentId": "root-user",
                "message": {"role": "assistant", "content": [
                    {"type": "thinking", "thinking": "不应显示的思考"},
                    {"type": "text", "text": "根分支回答"},
                    {"type": "toolCall", "name": "bash", "arguments": {"command": "private"}}
                ]}
            }),
            serde_json::json!({
                "type": "message", "id": "side-user", "parentId": "root-user",
                "message": {"role": "user", "content": "旁支消息不应出现"}
            }),
            serde_json::json!({
                "type": "message", "id": "active-user", "parentId": "root-assistant",
                "message": {"role": "user", "content": "当前分支问题"}
            }),
            serde_json::json!({
                "type": "message", "id": "tool-result", "parentId": "active-user",
                "message": {"role": "toolResult", "content": [{"type": "text", "text": "不应显示的工具结果"}]}
            }),
            serde_json::json!({
                "type": "message", "id": "active-assistant", "parentId": "tool-result",
                "message": {"role": "assistant", "content": [
                    {"type": "thinking", "thinking": "隐藏思考"},
                    {"type": "text", "text": "当前分支回答"}
                ]}
            }),
            serde_json::json!({
                "type": "session_info", "id": "session-name", "parentId": "active-assistant",
                "name": "Pi 合成标题"
            }),
            serde_json::json!({
                "type": "compaction", "id": "compaction", "parentId": "session-name",
                "summary": "压缩摘要不得当作自然对话交接", "firstKeptEntryId": "active-user"
            }),
            serde_json::json!({
                "type": "branch_summary", "id": "branch-summary", "parentId": "compaction",
                "summary": "旁支摘要不得伪造为 assistant 正文"
            }),
        ]
    }

    fn write_pi_fixture(directory: &Path, session_id: &str, cwd: &str) -> PathBuf {
        fs::create_dir_all(directory).unwrap();
        let path = directory.join(format!("2026-10-13T12-00-00-000Z_{session_id}.jsonl"));
        let content = pi_fixture_entries(session_id, cwd)
            .into_iter()
            .map(|entry| serde_json::to_string(&entry).unwrap())
            .collect::<Vec<_>>()
            .join("\n");
        fs::write(&path, format!("{content}\n")).unwrap();
        path
    }

    #[test]
    fn pi_native_directory_follows_env_and_settings_precedence() {
        let (root, home) = temp_home();
        let root_path = root.path().canonicalize().unwrap();
        let home = home.canonicalize().unwrap();
        let cwd = root_path.join("workspace/project");
        fs::create_dir_all(&cwd).unwrap();
        let cwd = cwd.to_string_lossy().into_owned();

        let default_dir =
            pi_session_directory_for(&cwd, &home, None, None, PiSettingValue::Missing).unwrap();
        let encoded = cwd
            .trim_start_matches(['/', '\\'])
            .replace(['/', '\\', ':'], "-");
        let expected_default_name = format!("--{encoded}--");
        assert_eq!(
            default_dir.file_name().and_then(|name| name.to_str()),
            Some(expected_default_name.as_str())
        );

        let global = pi_session_directory_for(
            &cwd,
            &home,
            Some("~/pi-agent"),
            None,
            PiSettingValue::Path("global-sessions".into()),
        )
        .unwrap();
        assert_eq!(global, PathBuf::from(&cwd).join("global-sessions"));

        let environment = pi_session_directory_for(
            &cwd,
            &home,
            None,
            Some("~/explicit-sessions"),
            PiSettingValue::Path("global-sessions".into()),
        )
        .unwrap();
        assert_eq!(environment, home.join("explicit-sessions"));

        let agent_override = pi_session_directory_for(
            &cwd,
            &home,
            Some("~/.pi-alt"),
            None,
            PiSettingValue::Missing,
        )
        .unwrap();
        assert_eq!(
            agent_override,
            home.join(".pi-alt")
                .join("sessions")
                .join(expected_default_name)
        );

        let settings = home.join("settings.json");
        fs::write(
            &settings,
            r#"{"sessionDir":"~/configured-sessions","apiKey":"synthetic-secret"}"#,
        )
        .unwrap();
        assert_eq!(
            pi_setting_from_file(&settings).unwrap(),
            PiSettingValue::Path("~/configured-sessions".into())
        );
        fs::write(
            &settings,
            r#"{"sessionDir":null,"apiKey":"synthetic-secret"}"#,
        )
        .unwrap();
        assert_eq!(
            pi_setting_from_file(&settings).unwrap(),
            PiSettingValue::Null
        );
        fs::write(&settings, r#"{"apiKey":"synthetic-secret"}"#).unwrap();
        assert_eq!(
            pi_setting_from_file(&settings).unwrap(),
            PiSettingValue::Missing
        );
    }

    #[test]
    fn pi_filename_suffix_preserves_valid_underscore_ids() {
        let (root, home) = temp_home();
        let root_path = root.path().canonicalize().unwrap();
        let home = home.canonicalize().unwrap();
        let cwd = root_path.join("project");
        fs::create_dir_all(&cwd).unwrap();
        let cwd = cwd.to_string_lossy().into_owned();
        let directory =
            pi_session_directory_for(&cwd, &home, None, None, PiSettingValue::Missing).unwrap();
        let id = "pi_session_a_b";
        let path = write_pi_fixture(&directory, id, &cwd);

        assert_eq!(pi_session_filename_id(&path), Some(id));
        assert_eq!(
            resolve_pi_session_path_in_directory(&cwd, id, &directory).unwrap(),
            path
        );
    }

    #[test]
    fn pi_history_limits_after_sorting_by_last_activity_not_filename_time() {
        let (root, home) = temp_home();
        let root_path = root.path().canonicalize().unwrap();
        let home = home.canonicalize().unwrap();
        let cwd = root_path.join("project");
        fs::create_dir_all(&cwd).unwrap();
        let cwd = cwd.to_string_lossy().into_owned();
        let directory =
            pi_session_directory_for(&cwd, &home, None, None, PiSettingValue::Missing).unwrap();
        let mut paths = Vec::new();
        for index in 0..(MAX_SESSIONS_PER_TOOL + 1) {
            let id = format!("session_{index}");
            let path = write_pi_fixture(&directory, &id, &cwd);
            let file = fs::OpenOptions::new().write(true).open(&path).unwrap();
            file.set_modified(UNIX_EPOCH + std::time::Duration::from_secs(index as u64 + 1))
                .unwrap();
            paths.push((id, path));
        }
        // Pi keeps the filename's creation timestamp while appending to an existing session.
        // Make the oldest filename the newest activity and ensure it survives the list cap.
        let touched = fs::OpenOptions::new()
            .write(true)
            .open(&paths[0].1)
            .unwrap();
        touched
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(10_000))
            .unwrap();

        let listed = list_pi_sessions_in_directory(&cwd, &directory);
        assert_eq!(listed.len(), MAX_SESSIONS_PER_TOOL);
        assert!(listed.iter().any(|session| session.id == "session_0"));
        assert!(!listed.iter().any(|session| session.id == "session_1"));
    }

    #[test]
    fn pi_history_preview_and_handoff_follow_only_current_natural_language_branch() {
        let (root, home) = temp_home();
        let root_path = root.path().canonicalize().unwrap();
        let home = home.canonicalize().unwrap();
        let cwd = root_path.join("project");
        fs::create_dir_all(&cwd).unwrap();
        let cwd = cwd.to_string_lossy().into_owned();
        let session_id = "018f5e21-4ca0-7a13-9c51-45990f98510a";
        let directory =
            pi_session_directory_for(&cwd, &home, None, None, PiSettingValue::Missing).unwrap();
        let path = write_pi_fixture(&directory, session_id, &cwd);

        let sessions = list_pi_sessions_in_directory(&cwd, &directory);
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, session_id);
        assert_eq!(sessions[0].title, "Pi 合成标题");
        assert_eq!(sessions[0].preview, "根分支问题");
        assert_eq!(
            sessions[0].budget.size_bytes,
            fs::metadata(&path).unwrap().len()
        );
        assert_eq!(sessions[0].budget.window, 0);
        assert_eq!(sessions[0].budget.band, crate::session_budget::BAND_UNKNOWN);
        assert!(!sessions[0].budget.blocks);
        let project_history = list_project_history_with_home(&cwd, &home);
        assert!(project_history
            .groups
            .iter()
            .any(|group| group.tool == "pi" && group.sessions[0].id == session_id));

        let preview = preview_project_session_with_home(&cwd, "pi", session_id, &home).unwrap();
        assert_eq!(preview.title, "Pi 合成标题");
        assert!(preview.body.contains("根分支问题"));
        assert!(preview.body.contains("根分支回答"));
        assert!(preview.body.contains("当前分支问题"));
        assert!(preview.body.contains("当前分支回答"));
        assert!(!preview.body.contains("旁支消息"));
        assert!(!preview.body.contains("隐藏思考"));
        assert!(!preview.body.contains("工具结果"));
        assert!(!preview.body.contains("压缩摘要"));
        assert!(!preview.body.contains("branch_summary"));

        let handoff = preview_session_handoff_with_home(&cwd, "pi", session_id, &home).unwrap();
        assert_eq!(handoff.messages.len(), 4);
        assert_eq!(handoff.messages[0].role, "user");
        assert_eq!(handoff.messages[1].role, "assistant");
        assert!(handoff.messages.iter().all(|message| {
            !message.text.contains("旁支")
                && !message.text.contains("thinking")
                && !message.text.contains("压缩摘要")
                && !message.text.contains("branch_summary")
        }));

        assert!(preview_project_session_with_home(&cwd, "pi", "018f5e21", &home).is_err());
        assert!(preview_project_session_with_home(&cwd, "pi", "../outside", &home).is_err());
        assert!(
            preview_project_session_with_home("/another/project", "pi", session_id, &home).is_err()
        );

        delete_project_session_with_home(&cwd, "pi", session_id, &home).unwrap();
        assert!(!path.exists());
    }

    #[cfg(unix)]
    #[test]
    fn pi_history_rejects_session_file_and_directory_symlinks() {
        use std::os::unix::fs::symlink;

        let (root, home) = temp_home();
        let root_path = root.path().canonicalize().unwrap();
        let home = home.canonicalize().unwrap();
        let cwd = root_path.join("project");
        fs::create_dir_all(&cwd).unwrap();
        let cwd = cwd.to_string_lossy().into_owned();
        let directory =
            pi_session_directory_for(&cwd, &home, None, None, PiSettingValue::Missing).unwrap();
        fs::create_dir_all(&directory).unwrap();
        let id = "018f5e21-4ca0-7a13-9c51-45990f98511b";
        let target = write_pi_fixture(&root_path.join("outside"), id, &cwd);
        let link = directory.join(format!("2026-10-13T12-00-00-000Z_{id}.jsonl"));
        symlink(&target, &link).unwrap();

        assert!(resolve_pi_session_path_in_directory(&cwd, id, &directory).is_err());
        assert!(list_pi_sessions_in_directory(&cwd, &directory).is_empty());
        assert!(delete_pi_session_with_home(&cwd, id, &home).is_err());

        let link_dir = root_path.join("linked-session-dir");
        symlink(&directory, &link_dir).unwrap();
        assert!(resolve_pi_session_path_in_directory(&cwd, id, &link_dir).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn pi_windows_delete_uses_a_validated_delete_capable_file_handle() {
        let (root, _home) = temp_home();
        let root_path = root.path().canonicalize().unwrap();
        let cwd_path = root_path.join("project");
        fs::create_dir_all(&cwd_path).unwrap();
        let cwd = cwd_path.to_string_lossy().into_owned();
        let directory = root_path.join("sessions");
        let id = "pi_session_delete_test";
        let path = write_pi_fixture(&directory, id, &cwd);

        delete_pi_session_windows(&path, &directory, &cwd, id).unwrap();
        assert!(!path.exists());
    }

    #[cfg(unix)]
    #[test]
    fn claude_dir_lookup_prefers_the_folder_that_actually_holds_the_sessions() {
        // 真实踩到的场景：项目路径含中文时，Claude 新版把 `/杂项` 编码成 `---`，
        // 而 Roster 的项目记忆按自己的编码建了个同名空目录（里面只有 memory/）。
        // 只看名字会选中那个空壳，于是明明有历史却报「会话不属于当前项目」。
        let home = tempfile::tempdir().unwrap();
        let cwd = "/Users/lucky/git/smalltree/self/杂项";
        let projects = home.path().join(".claude").join("projects");

        let shadow = projects.join(encode_claude_project_dir(cwd));
        std::fs::create_dir_all(shadow.join("memory")).unwrap();

        let real = projects.join("-Users-lucky-git-smalltree-self---");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(
            real.join("92477531-eb11-462d-90d8-041502ca7f4d.jsonl"),
            format!(
                "{}\n{}\n",
                serde_json::json!({ "type": "summary", "sessionId": "x" }),
                serde_json::json!({ "type": "user", "cwd": cwd, "message": { "content": "你好" } })
            ),
        )
        .unwrap();

        assert_eq!(
            find_claude_project_dir(home.path(), cwd),
            Some(real.clone()),
            "应选中真正装着会话的目录"
        );
        assert!(
            claude_session_path(home.path(), cwd, "92477531-eb11-462d-90d8-041502ca7f4d").is_ok(),
            "续接必须能找到这条会话"
        );

        // 新项目还没有任何历史时，仍然退回名字匹配的目录。
        let fresh = "/Users/lucky/git/smalltree/self/崭新";
        std::fs::create_dir_all(projects.join(encode_claude_project_dir(fresh))).unwrap();
        assert_eq!(
            find_claude_project_dir(home.path(), fresh),
            Some(projects.join(encode_claude_project_dir(fresh)))
        );
    }

    #[test]
    fn project_cwd_matches_an_existing_directory_symlink() {
        use std::os::unix::fs::symlink;

        let root = tempfile::tempdir().unwrap();
        let real = root.path().join("real-project");
        let link = root.path().join("linked-project");
        fs::create_dir(&real).unwrap();
        symlink(&real, &link).unwrap();
        assert!(same_project_cwd(
            &real.to_string_lossy(),
            &link.to_string_lossy()
        ));
    }

    fn seed_sqlite_handoff_db(db: &Path, cwd: &str, session_id: &str, title: &str) {
        fs::create_dir_all(db.parent().unwrap()).unwrap();
        let connection = rusqlite::Connection::open(db).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE session (
                    id TEXT PRIMARY KEY,
                    parent_id TEXT,
                    directory TEXT NOT NULL,
                    title TEXT NOT NULL,
                    time_updated INTEGER NOT NULL
                 );
                 CREATE TABLE message (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    data TEXT NOT NULL
                 );
                 CREATE TABLE part (
                    id TEXT PRIMARY KEY,
                    message_id TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    data TEXT NOT NULL
                 );",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session (id, parent_id, directory, title, time_updated)
                 VALUES (?1, NULL, ?2, ?3, 300)",
                rusqlite::params![session_id, cwd, title],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO message (id, session_id, data)
                 VALUES ('msg-user', ?1, '{\"role\":\"user\"}'),
                        ('msg-assistant', ?1, '{\"role\":\"assistant\"}')",
                rusqlite::params![session_id],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO part (id, message_id, session_id, data)
                 VALUES ('part-user', 'msg-user', ?1, '{\"type\":\"text\",\"text\":\"检查登录实现\"}'),
                        ('part-tool', 'msg-assistant', ?1, '{\"type\":\"tool\",\"text\":\"不能交接的工具内容\"}'),
                        ('part-assistant', 'msg-assistant', ?1, '{\"type\":\"text\",\"text\":\"还需要补失败回滚\"}')",
                rusqlite::params![session_id],
            )
            .unwrap();
    }

    #[test]
    fn kilo_history_transcript_and_handoff_are_bound_to_project_and_provider() {
        let (_root, home) = temp_home();
        let cwd = "/project/kilo";
        let db = home.join(".local/share/kilo/kilo.db");
        seed_sqlite_handoff_db(&db, cwd, "ses_kilo", "Kilo 对话");
        let connection = rusqlite::Connection::open(&db).unwrap();
        connection
            .execute(
                "INSERT INTO session VALUES ('ses_other', NULL, '/other', '其他项目', 900)",
                [],
            )
            .unwrap();
        connection.execute("INSERT INTO session VALUES ('ses_child', 'ses_kilo', '/project/kilo', '子会话', 800)", []).unwrap();
        let history = list_project_history_with_home(cwd, &home);
        let kilo = history
            .groups
            .iter()
            .find(|group| group.tool == "kilo")
            .unwrap();
        assert_eq!(kilo.label, "Kilo");
        assert_eq!(kilo.sessions.len(), 1);
        assert_eq!(kilo.sessions[0].id, "ses_kilo");
        assert_eq!(kilo.sessions[0].tool, "kilo");
        let preview = preview_project_session_with_home(cwd, "kilo", "ses_kilo", &home).unwrap();
        assert_eq!(preview.title, "Kilo 对话");
        let transcript =
            preview_conversation_transcript_with_home(cwd, "kilo", "ses_kilo", &home).unwrap();
        assert_eq!(transcript.source_tool, "kilo");
        assert_eq!(transcript.messages.len(), 2);
        assert_eq!(transcript.messages[0].text, "检查登录实现");
        let handoff = preview_session_handoff_with_home(cwd, "kilo", "ses_kilo", &home).unwrap();
        assert_eq!(handoff.messages.last().unwrap().text, "还需要补失败回滚");
        for id in ["ses_other", "ses_child", "../ses_kilo"] {
            assert!(preview_project_session_with_home(cwd, "kilo", id, &home).is_err());
            assert!(preview_conversation_transcript_with_home(cwd, "kilo", id, &home).is_err());
            assert!(preview_session_handoff_with_home(cwd, "kilo", id, &home).is_err());
            assert!(delete_project_session_with_home(cwd, "kilo", id, &home).is_err());
        }
        assert!(preview_project_session_with_home(cwd, "opencode", "ses_kilo", &home).is_err());
    }

    #[test]
    fn kilo_delete_cascades_messages_without_touching_another_project() {
        let (_root, home) = temp_home();
        let db = home.join(".local/share/kilo/kilo.db");
        fs::create_dir_all(db.parent().unwrap()).unwrap();
        let connection = rusqlite::Connection::open(&db).unwrap();
        connection.execute_batch(
            "CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, title TEXT, time_updated INTEGER);
             CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT REFERENCES session(id) ON DELETE CASCADE, data TEXT);
             CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT REFERENCES message(id) ON DELETE CASCADE, session_id TEXT, data TEXT);
             INSERT INTO session VALUES ('ours', NULL, '/project/kilo', 'ours', 1), ('theirs', NULL, '/other', 'theirs', 2);
             INSERT INTO message VALUES ('m1', 'ours', '{}'), ('m2', 'theirs', '{}');
             INSERT INTO part VALUES ('p1', 'm1', 'ours', '{}'), ('p2', 'm2', 'theirs', '{}');"
        ).unwrap();
        assert!(
            delete_project_session_with_home("/project/kilo", "kilo", "theirs", &home).is_err()
        );
        delete_project_session_with_home("/project/kilo", "kilo", "ours", &home).unwrap();
        for table in ["session", "message", "part"] {
            let count: i64 = connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 1, "{table}");
        }
        assert!(preview_project_session_with_home("/project/kilo", "kilo", "ours", &home).is_err());
        assert!(preview_project_session_with_home("/other", "kilo", "theirs", &home).is_ok());
    }

    #[test]
    fn bounded_sqlite_messages_marks_omitted_older_parts() {
        let root = tempfile::tempdir().unwrap();
        let db = root.path().join("history.db");
        let cwd = "/Users/lucky/git/sqlite-transcript";
        let session_id = "sqlite-transcript-main";
        seed_sqlite_handoff_db(&db, cwd, session_id, "长会话");

        let (messages, truncated) =
            sqlite_message_candidates_bounded(&db, cwd, session_id, 2).unwrap();

        assert!(truncated);
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].role, "assistant");
        assert_eq!(messages[0].text, "还需要补失败回滚");
    }

    #[test]
    fn sqlite_transcript_restores_opencode_file_part_images() {
        let root = tempfile::tempdir().unwrap();
        let db = root.path().join("history.db");
        let cwd = "/Users/lucky/git/sqlite-images";
        let session_id = "sqlite-images-main";
        let connection = rusqlite::Connection::open(&db).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE session (
                    id TEXT PRIMARY KEY,
                    parent_id TEXT,
                    directory TEXT NOT NULL,
                    title TEXT NOT NULL,
                    time_updated INTEGER NOT NULL
                 );
                 CREATE TABLE message (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    data TEXT NOT NULL
                 );
                 CREATE TABLE part (
                    id TEXT PRIMARY KEY,
                    message_id TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    data TEXT NOT NULL
                 );",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session (id, parent_id, directory, title, time_updated)
                 VALUES (?1, NULL, ?2, '图片会话', 300)",
                rusqlite::params![session_id, cwd],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO message (id, session_id, data)
                 VALUES ('msg-user', ?1, '{\"role\":\"user\"}'),
                        ('msg-image-only', ?1, '{\"role\":\"user\"}'),
                        ('msg-partial', ?1, '{\"role\":\"user\"}'),
                        ('msg-assistant', ?1, '{\"role\":\"assistant\"}')",
                rusqlite::params![session_id],
            )
            .unwrap();
        // 抓自本机真实 OpenCode 会话的 part 形状：粘贴图片是 type=file 的
        // data URL，正文里留的是 [Image N] 占位（不是 [Image #N]）。
        let file_part = serde_json::json!({
            "type": "file",
            "mime": "image/png",
            "filename": "clipboard",
            "url": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=="
        })
        .to_string();
        let skipped_file = serde_json::json!({
            "type": "file",
            "mime": "application/pdf",
            "filename": "doc.pdf",
            "url": "data:application/pdf;base64,JVBERi0="
        })
        .to_string();
        connection
            .execute(
                "INSERT INTO part (id, message_id, session_id, data)
                 VALUES ('p1', 'msg-user', ?1, '{\"type\":\"text\",\"text\":\"[Image 1] 修复下这个问题\"}'),
                        ('p2', 'msg-user', ?1, ?2),
                        ('p3', 'msg-image-only', ?1, ?2),
                        ('p5', 'msg-partial', ?1, '{\"type\":\"text\",\"text\":\"[Image 1] [Image 2] 部分图片\"}'),
                        ('p6', 'msg-partial', ?1, ?3),
                        ('p7', 'msg-partial', ?1, ?2),
                        ('p4', 'msg-assistant', ?1, '{\"type\":\"text\",\"text\":\"修好了\"}')",
                rusqlite::params![session_id, file_part, skipped_file],
            )
            .unwrap();

        let (messages, truncated) =
            sqlite_transcript_candidates_bounded(&db, cwd, session_id, 100).unwrap();

        assert!(!truncated);
        assert_eq!(messages.len(), 4);
        assert_eq!(messages[0].role, "user");
        assert_eq!(
            messages[0].text, "修复下这个问题",
            "有图时去掉 [Image N] 占位"
        );
        assert_eq!(messages[0].attachments.len(), 1);
        assert_eq!(messages[0].attachments[0].mime_type, "image/png");
        assert!(messages[0].attachments[0]
            .data_url
            .starts_with("data:image/png;base64,"));
        assert_eq!(messages[1].text, "", "只有图片的消息也必须保留");
        assert_eq!(messages[1].attachments.len(), 1);
        assert_eq!(
            messages[2].text, "[Image 1] 部分图片",
            "跳过的 file part 保留自己的占位；只删真正恢复成图片的那张"
        );
        assert_eq!(messages[2].attachments.len(), 1);
        assert_eq!(messages[3].text, "修好了");
    }

    #[test]
    fn jsonl_transcript_removes_placeholders_by_image_slot() {
        // JSONL 路径与 SQLite 路径同一套编号语义：第一张图坏掉（跳过）时，
        // 第二张图的占位号仍是 2，只删 [Image #2]，不能顺手把 [Image #1] 删掉。
        let value = serde_json::json!({
            "type": "user",
            "isSidechain": false,
            "message": {
                "role": "user",
                "content": [
                    { "type": "text", "text": "两张图 [Image #1] [Image #2] 看看" },
                    { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "!!!" } },
                    { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "iVBORw0KGgoAAAANSUhEUg==" } }
                ]
            }
        });
        let mut remaining = TRANSCRIPT_INLINE_IMAGE_LIMIT;
        let mut count = 0usize;
        let message =
            transcript_message_from_value("claude", &value, &mut remaining, &mut count).unwrap();
        assert_eq!(message.attachments.len(), 1);
        assert!(
            message.text.contains("[Image #1]"),
            "跳过的图片占位要保留：{}",
            message.text
        );
        assert!(
            !message.text.contains("[Image #2]"),
            "恢复的图片要按原始序号删占位：{}",
            message.text
        );
        assert_eq!(count, 1);
    }

    #[test]
    fn grok_cwd_encoding_matches_on_disk_layout() {
        assert_eq!(
            encode_grok_cwd("/Users/lucky/git/app"),
            "%2FUsers%2Flucky%2Fgit%2Fapp"
        );
    }

    #[test]
    fn lists_claude_and_grok_sessions_and_skips_subagents() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let claude_dir = home
            .join(".claude")
            .join("projects")
            .join(encode_claude_project_dir(cwd));
        fs::create_dir_all(&claude_dir).unwrap();
        fs::write(
            claude_dir.join("11111111-1111-1111-1111-111111111111.jsonl"),
            r#"{"type":"mode"}
{"type":"user","isSidechain":false,"message":{"role":"user","content":"修好分屏空窗格"}}
"#,
        )
        .unwrap();

        let grok_dir = home
            .join(".grok")
            .join("sessions")
            .join(encode_grok_cwd(cwd));
        fs::create_dir_all(grok_dir.join("sess-main")).unwrap();
        fs::write(
            grok_dir.join("sess-main").join("summary.json"),
            r#"{"generated_title":"Where AI Reads Memory From","last_active_at":"2026-08-13T06:43:07.801432Z"}"#,
        )
        .unwrap();
        fs::create_dir_all(grok_dir.join("sess-child")).unwrap();
        fs::write(
            grok_dir.join("sess-child").join("summary.json"),
            r#"{"session_kind":"subagent","generated_title":"Reviewer","last_active_at":"2026-08-13T06:35:48.624795Z"}"#,
        )
        .unwrap();

        let history = list_project_history_with_home(cwd, &home);
        assert_eq!(history.groups.len(), 2);
        assert_eq!(history.groups[0].tool, "claude");
        assert_eq!(history.groups[0].sessions[0].title, "修好分屏空窗格");
        assert_eq!(history.groups[1].tool, "grok");
        assert_eq!(history.groups[1].sessions.len(), 1);
        assert_eq!(
            history.groups[1].sessions[0].title,
            "Where AI Reads Memory From"
        );
    }

    #[test]
    fn claude_list_and_delete_keep_colliding_encoded_dirs_apart() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/foo/bar";
        let other = "/Users/lucky/foo.bar";
        assert_eq!(
            encode_claude_project_dir(cwd),
            encode_claude_project_dir(other)
        );
        let dir = home
            .join(".claude")
            .join("projects")
            .join(encode_claude_project_dir(cwd));
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("sess-this.jsonl"),
            format!(
                "{}\n{}\n",
                r#"{"cwd":"/Users/lucky/foo/bar","type":"mode"}"#,
                r#"{"type":"user","isSidechain":false,"message":{"role":"user","content":"本项目会话"}}"#,
            ),
        )
        .unwrap();
        fs::write(
            dir.join("sess-other.jsonl"),
            format!(
                "{}\n{}\n",
                r#"{"cwd":"/Users/lucky/foo.bar","type":"mode"}"#,
                r#"{"type":"user","isSidechain":false,"message":{"role":"user","content":"撞名项目会话"}}"#,
            ),
        )
        .unwrap();

        let history = list_project_history_with_home(cwd, &home);
        let claude = history
            .groups
            .iter()
            .find(|group| group.tool == "claude")
            .unwrap();
        assert_eq!(claude.sessions.len(), 1);
        assert_eq!(claude.sessions[0].id, "sess-this");
        assert_eq!(claude.sessions[0].title, "本项目会话");
        assert!(delete_project_session_with_home(cwd, "claude", "sess-other", &home).is_err());
        delete_project_session_with_home(cwd, "claude", "sess-this", &home).unwrap();
        assert!(!dir.join("sess-this.jsonl").exists());
        assert!(dir.join("sess-other.jsonl").exists());
    }

    #[test]
    fn qwen_lists_previews_and_deletes_only_same_project() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let chats = home
            .join(".qwen")
            .join("projects")
            .join(encode_claude_project_dir(cwd))
            .join("chats");
        fs::create_dir_all(&chats).unwrap();
        let id = "22222222-2222-2222-2222-222222222222";
        fs::write(
            chats.join(format!("{id}.jsonl")),
            format!(
                "{}\n{}\n",
                r#"{"cwd":"/Users/lucky/git/app","type":"user","message":{"role":"user","parts":[{"text":"部署到服务器"}]}}"#,
                r#"{"cwd":"/Users/lucky/git/app","type":"assistant","message":{"role":"model","parts":[{"text":"好的，先看部署方式"}]}}"#,
            ),
        )
        .unwrap();
        fs::write(chats.join(format!("{id}.runtime.json")), "{}").unwrap();
        let other_id = "33333333-3333-3333-3333-333333333333";
        fs::write(
            chats.join(format!("{other_id}.jsonl")),
            r#"{"cwd":"/Users/lucky/git.app","type":"user","message":{"role":"user","parts":[{"text":"撞名项目会话"}]}}
"#,
        )
        .unwrap();
        fs::write(chats.join(format!("{other_id}.runtime.json")), "{}").unwrap();

        let history = list_project_history_with_home(cwd, &home);
        let qwen = history
            .groups
            .iter()
            .find(|group| group.tool == "qwen")
            .unwrap();
        assert_eq!(qwen.sessions.len(), 1);
        assert_eq!(qwen.sessions[0].id, id);
        assert_eq!(qwen.sessions[0].title, "部署到服务器");

        let preview = preview_project_session_with_home(cwd, "qwen", id, &home).unwrap();
        assert!(preview.body.contains("部署到服务器"));
        assert!(preview.body.contains("好的，先看部署方式"));
        assert!(preview_project_session_with_home(cwd, "qwen", other_id, &home).is_err());
        assert!(delete_project_session_with_home(cwd, "qwen", other_id, &home).is_err());
        assert!(chats.join(format!("{other_id}.jsonl")).exists());
        assert!(chats.join(format!("{other_id}.runtime.json")).exists());

        delete_project_session_with_home(cwd, "qwen", id, &home).unwrap();
        assert!(!chats.join(format!("{id}.jsonl")).exists());
        assert!(!chats.join(format!("{id}.runtime.json")).exists());
    }

    #[test]
    fn commandcode_delete_never_escapes_through_a_hostile_file_name() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let id = "safe-id-1234";
        let dir = home.join(".commandcode/projects/users-lucky-git-app");
        fs::create_dir_all(&dir).unwrap();
        // 文件名 stem 是 `..`，header 里的 id 却是合法值：旧实现会正常列出它，
        // 删除时用文件名 stem 拼出 `file-history/..`（= ~/.commandcode），
        // 一次删除把整个 CLI 目录连凭据一起清空。
        fs::write(
            dir.join("...jsonl"),
            format!(
                "{}\n{}\n",
                serde_json::json!({"type":"session","version":3,"id":id,"timestamp":"2026-08-21T10:00:00Z","cwd":cwd}),
                serde_json::json!({"type":"message","id":"m1","message":{"role":"user","content":[{"type":"text","text":"恶意文件名"}]}}),
            ),
        )
        .unwrap();
        // 装作会被误删的邻居：CLI 凭据、别人的快照目录、整个 projects 树。
        fs::write(home.join(".commandcode/auth.json"), r#"{"apiKey":"x"}"#).unwrap();
        fs::create_dir_all(home.join(".commandcode/file-history/other")).unwrap();
        fs::write(
            home.join(".commandcode/file-history/other/keep.txt"),
            "keep",
        )
        .unwrap();

        assert!(
            list_commandcode_sessions(&home, cwd).is_empty(),
            "文件名与 header id 对不上的不列出来"
        );
        assert!(delete_commandcode(&home, cwd, id).is_err());
        assert!(dir.join("...jsonl").is_file(), "不能删掉名字对不上的文件");
        assert!(
            home.join(".commandcode/auth.json").is_file(),
            "不能碰到 CLI 凭据"
        );
        assert!(home
            .join(".commandcode/file-history/other/keep.txt")
            .is_file());
        assert!(home.join(".commandcode/projects").is_dir());
    }

    #[test]
    fn commandcode_lists_previews_and_deletes_only_same_project() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let id = "44444444-4444-4444-4444-444444444444";
        let dir = home.join(".commandcode/projects/users-lucky-git-app");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join(format!("{id}.jsonl")),
            format!(
                "{}\n{}\n{}\n",
                serde_json::json!({"type":"session","version":3,"id":id,"timestamp":"2026-08-21T10:00:00Z","cwd":cwd}),
                serde_json::json!({"type":"message","id":"m1","message":{"role":"user","content":[{"type":"text","text":"部署到服务器"}]}}),
                serde_json::json!({"type":"message","id":"m2","message":{"role":"assistant","content":[{"type":"thinking","thinking":"内部推理"},{"type":"text","text":"好的，先看部署方式"}]}}),
            ),
        )
        .unwrap();
        fs::write(
            dir.join(format!("{id}.meta.json")),
            r#"{"entrypoint":"interactive","title":"部署会话"}"#,
        )
        .unwrap();
        // 旁挂文件不是独立会话。
        fs::write(dir.join(format!("{id}.checkpoints.jsonl")), "{}\n").unwrap();
        fs::write(dir.join(format!("{id}.prompts.jsonl")), "{}\n").unwrap();
        fs::create_dir_all(home.join(".commandcode/file-history").join(id)).unwrap();

        // 对话工作台跑出来的会话没有 meta 标题，退回首条用户消息。
        let print_id = "66666666-6666-6666-6666-666666666666";
        fs::write(
            dir.join(format!("{print_id}.jsonl")),
            format!(
                "{}\n{}\n",
                serde_json::json!({"type":"session","version":3,"id":print_id,"timestamp":"2026-08-21T11:00:00Z","cwd":cwd}),
                serde_json::json!({"type":"message","id":"m1","message":{"role":"user","content":[{"type":"text","text":"没有标题的会话"}]}}),
            ),
        )
        .unwrap();

        // 别的项目的会话（目录名不同、header 的 cwd 也不同）不能混进来。
        let other_id = "55555555-5555-5555-5555-555555555555";
        let other_dir = home.join(".commandcode/projects/users-lucky-git-other");
        fs::create_dir_all(&other_dir).unwrap();
        fs::write(
            other_dir.join(format!("{other_id}.jsonl")),
            format!(
                "{}\n{}\n",
                serde_json::json!({"type":"session","version":3,"id":other_id,"timestamp":"2026-08-21T10:00:00Z","cwd":"/Users/lucky/git/other"}),
                serde_json::json!({"type":"message","id":"m1","message":{"role":"user","content":[{"type":"text","text":"撞名项目会话"}]}}),
            ),
        )
        .unwrap();

        let history = list_project_history_with_home(cwd, &home);
        let group = history
            .groups
            .iter()
            .find(|group| group.tool == "cmd")
            .unwrap();
        assert_eq!(group.label, "cmd");
        let titles = group
            .sessions
            .iter()
            .map(|session| (session.id.as_str(), session.title.as_str()))
            .collect::<Vec<_>>();
        assert_eq!(titles.len(), 2, "旁挂文件与别的项目都不该列出来");
        assert!(titles.contains(&(id, "部署会话")));
        assert!(titles.contains(&(print_id, "没有标题的会话")));

        let preview = preview_project_session_with_home(cwd, "cmd", id, &home).unwrap();
        assert_eq!(preview.tool, "cmd");
        assert!(preview.body.contains("部署到服务器"));
        assert!(preview.body.contains("好的，先看部署方式"));
        assert!(!preview.body.contains("内部推理"), "thinking 不是对话内容");
        assert!(preview_project_session_with_home(cwd, "cmd", other_id, &home).is_err());
        assert!(delete_project_session_with_home(cwd, "cmd", other_id, &home).is_err());
        assert!(other_dir.join(format!("{other_id}.jsonl")).exists());

        delete_project_session_with_home(cwd, "cmd", id, &home).unwrap();
        assert!(!dir.join(format!("{id}.jsonl")).exists());
        assert!(!dir.join(format!("{id}.meta.json")).exists());
        assert!(!dir.join(format!("{id}.checkpoints.jsonl")).exists());
        assert!(!dir.join(format!("{id}.prompts.jsonl")).exists());
        assert!(!home.join(".commandcode/file-history").join(id).exists());
        assert!(dir.join(format!("{print_id}.jsonl")).exists(), "别删错会话");
    }

    #[test]
    fn mimo_lists_previews_and_deletes_only_same_project() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let db_dir = home.join(".local/share/mimocode");
        fs::create_dir_all(&db_dir).unwrap();
        let db = db_dir.join("mimocode.db");
        let connection = rusqlite::Connection::open(&db).unwrap();
        connection
            .execute(
                "CREATE TABLE session (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    parent_id TEXT,
                    slug TEXT NOT NULL,
                    directory TEXT NOT NULL,
                    title TEXT NOT NULL,
                    version TEXT NOT NULL,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL
                )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "CREATE TABLE message (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
                    data TEXT NOT NULL
                )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                 VALUES ('ses_old', 'p1', NULL, 'old', '/Users/lucky/git/app', '本项目旧会话', '1', 1, 100),
                        ('ses_latest', 'p1', NULL, 'latest', '/Users/lucky/git/app/', '本项目最新会话', '1', 1, 300),
                        ('ses_child', 'p1', 'ses_latest', 'child', '/Users/lucky/git/app', '子会话', '1', 1, 400),
                        ('ses_other', 'p2', NULL, 'other', '/Users/lucky/git/app-other', '别的项目', '1', 1, 500)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO message (id, session_id, data)
                 VALUES ('msg_latest', 'ses_latest', '{}'),
                        ('msg_child', 'ses_child', '{}'),
                        ('msg_other', 'ses_other', '{}')",
                [],
            )
            .unwrap();
        drop(connection);

        let history = list_project_history_with_home(cwd, &home);
        let mimo = history
            .groups
            .iter()
            .find(|group| group.tool == "mimo")
            .unwrap();
        assert_eq!(mimo.label, "MiMo Code");
        assert_eq!(mimo.sessions.len(), 2);
        assert_eq!(mimo.sessions[0].id, "ses_latest");
        assert_eq!(mimo.sessions[0].title, "本项目最新会话");
        assert_eq!(mimo.sessions[1].id, "ses_old");

        let preview = preview_project_session_with_home(cwd, "mimo", "ses_latest", &home).unwrap();
        assert_eq!(preview.tool, "mimo");
        assert_eq!(preview.title, "本项目最新会话");
        assert!(preview.body.contains("本项目最新会话"));
        assert!(preview_project_session_with_home(cwd, "mimo", "ses_other", &home).is_err());
        assert!(delete_project_session_with_home(cwd, "mimo", "ses_other", &home).is_err());

        // 旧版/最小 schema 没有辅助表时也能删除。
        delete_project_session_with_home(cwd, "mimo", "ses_old", &home).unwrap();

        let setup = rusqlite::Connection::open(&db).unwrap();
        setup
            .execute_batch(
                "CREATE TABLE history_fts (
                    part_id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL
                 );
                 CREATE TABLE permission_grant (
                    parent_session_id TEXT NOT NULL,
                    target TEXT NOT NULL,
                    PRIMARY KEY (parent_session_id, target)
                 );
                 CREATE TABLE event_sequence (
                    aggregate_id TEXT PRIMARY KEY,
                    seq INTEGER NOT NULL
                 );
                 CREATE TABLE event (
                    id TEXT PRIMARY KEY,
                    aggregate_id TEXT NOT NULL REFERENCES event_sequence(aggregate_id) ON DELETE CASCADE
                 );
                 CREATE TABLE external_import (
                    source TEXT NOT NULL,
                    source_key TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    PRIMARY KEY (source, source_key)
                 );
                 CREATE TABLE claude_import (
                    source_uuid TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL
                 );
                 CREATE TABLE inbox (
                    id TEXT PRIMARY KEY,
                    receiver_session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
                    sender_session_id TEXT
                 );
                 INSERT INTO history_fts (part_id, session_id)
                    VALUES ('part_latest', 'ses_latest'),
                           ('part_child', 'ses_child'),
                           ('part_other', 'ses_other');
                 INSERT INTO permission_grant (parent_session_id, target)
                    VALUES ('ses_latest', 'file'),
                           ('holder', 'ses_child'),
                           ('ses_other', 'other'),
                           ('holder', 'ses_other');
                 INSERT INTO event_sequence (aggregate_id, seq)
                    VALUES ('ses_latest', 1), ('ses_child', 1), ('ses_other', 1);
                 INSERT INTO event (id, aggregate_id)
                    VALUES ('event_latest', 'ses_latest'),
                           ('event_child', 'ses_child'),
                           ('event_other', 'ses_other');
                 INSERT INTO external_import (source, source_key, session_id)
                    VALUES ('external', 'latest', 'ses_latest');
                 INSERT INTO claude_import (source_uuid, session_id)
                    VALUES ('claude-latest', 'ses_latest');
                 INSERT INTO inbox (id, receiver_session_id, sender_session_id)
                    VALUES ('inbox-sender', 'ses_other', 'ses_latest');",
            )
            .unwrap();
        drop(setup);

        delete_project_session_with_home(cwd, "mimo", "ses_latest", &home).unwrap();
        let remaining = rusqlite::Connection::open(&db).unwrap();
        let old_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM session WHERE id = 'ses_old'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let latest_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM session WHERE id = 'ses_latest'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let child_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM session WHERE id = 'ses_child'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let other_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM session WHERE id = 'ses_other'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let deleted_message_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM message WHERE id IN ('msg_latest', 'msg_child')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let other_message_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM message WHERE id = 'msg_other'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let deleted_history_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM history_fts WHERE session_id IN ('ses_latest', 'ses_child')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let other_history_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM history_fts WHERE session_id = 'ses_other'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let deleted_permission_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM permission_grant
                 WHERE parent_session_id IN ('ses_latest', 'ses_child')
                    OR target IN ('ses_latest', 'ses_child')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let other_permission_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM permission_grant
                 WHERE parent_session_id = 'ses_other' OR target = 'ses_other'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let deleted_event_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM event WHERE aggregate_id IN ('ses_latest', 'ses_child')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let deleted_sequence_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM event_sequence WHERE aggregate_id IN ('ses_latest', 'ses_child')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let other_event_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM event WHERE aggregate_id = 'ses_other'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let other_sequence_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM event_sequence WHERE aggregate_id = 'ses_other'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let import_count: i64 = remaining
            .query_row(
                "SELECT
                    (SELECT COUNT(*) FROM external_import WHERE session_id = 'ses_latest')
                    + (SELECT COUNT(*) FROM claude_import WHERE session_id = 'ses_latest')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let sender_inbox_count: i64 = remaining
            .query_row(
                "SELECT COUNT(*) FROM inbox
                 WHERE receiver_session_id = 'ses_other' AND sender_session_id = 'ses_latest'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(old_count, 0);
        assert_eq!(latest_count, 0);
        assert_eq!(child_count, 0);
        assert_eq!(other_count, 1);
        assert_eq!(deleted_message_count, 0);
        assert_eq!(other_message_count, 1);
        assert_eq!(deleted_history_count, 0);
        assert_eq!(other_history_count, 1);
        assert_eq!(deleted_permission_count, 0);
        assert_eq!(other_permission_count, 2);
        assert_eq!(deleted_event_count, 0);
        assert_eq!(deleted_sequence_count, 0);
        assert_eq!(other_event_count, 1);
        assert_eq!(other_sequence_count, 1);
        assert_eq!(import_count, 2);
        assert_eq!(sender_inbox_count, 1);
    }

    #[test]
    fn lists_codex_and_opencode_sessions_for_project_cwd() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let day = home.join(".codex/sessions/2026/08/12");
        fs::create_dir_all(&day).unwrap();
        let codex_path =
            day.join("rollout-2026-08-12T18-41-01-019ff58f-ad10-76e0-9f8a-84951c2dd09c.jsonl");
        fs::write(
            &codex_path,
            r#"{"type":"session_meta","payload":{"session_id":"019ff58f-ad10-76e0-9f8a-84951c2dd09c","cwd":"/Users/lucky/git/app","timestamp":"2026-08-12T10:41:01.737Z","thread_source":"user"}}
{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>"}]}}
{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"打tag吧"}]}}
"#,
        )
        .unwrap();
        let codex_last_activity = fs::metadata(&codex_path)
            .and_then(|meta| meta.modified())
            .map(millis)
            .unwrap();
        fs::write(
            day.join("rollout-2026-08-12T17-36-44-019ff554-d177-79d3-9179-a6d4aa80032e.jsonl"),
            r#"{"type":"session_meta","payload":{"session_id":"019ff554-d177-79d3-9179-a6d4aa80032e","cwd":"/Users/lucky/git/app","thread_source":"subagent","source":{"subagent":{}}}}
"#,
        )
        .unwrap();

        let db_dir = home.join(".local/share/opencode");
        fs::create_dir_all(&db_dir).unwrap();
        let db = db_dir.join("opencode.db");
        let connection = rusqlite::Connection::open(&db).unwrap();
        connection
            .execute(
                "CREATE TABLE session (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    parent_id TEXT,
                    slug TEXT NOT NULL,
                    directory TEXT NOT NULL,
                    title TEXT NOT NULL,
                    version TEXT NOT NULL,
                    cost REAL NOT NULL DEFAULT 0,
                    tokens_input INTEGER NOT NULL DEFAULT 0,
                    tokens_output INTEGER NOT NULL DEFAULT 0,
                    tokens_reasoning INTEGER NOT NULL DEFAULT 0,
                    tokens_cache_read INTEGER NOT NULL DEFAULT 0,
                    tokens_cache_write INTEGER NOT NULL DEFAULT 0,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL
                )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                 VALUES ('ses_main', 'p1', NULL, 's', '/Users/lucky/git/app', '检查当前项目问题', '1', 1, 200),
                        ('ses_child', 'p1', 'ses_main', 'c', '/Users/lucky/git/app', '子会话', '1', 1, 300),
                        ('ses_other', 'p2', NULL, 'o', '/tmp/other', '别的项目', '1', 1, 400)",
                [],
            )
            .unwrap();

        let history = list_project_history_with_home(cwd, &home);
        let tools: Vec<_> = history
            .groups
            .iter()
            .map(|group| group.tool.as_str())
            .collect();
        assert!(tools.contains(&"codex"));
        assert!(tools.contains(&"opencode"));
        let codex = history
            .groups
            .iter()
            .find(|group| group.tool == "codex")
            .unwrap();
        assert_eq!(codex.sessions.len(), 1);
        assert_eq!(codex.sessions[0].id, "019ff58f-ad10-76e0-9f8a-84951c2dd09c");
        assert_eq!(codex.sessions[0].title, "打tag吧");
        assert_eq!(
            codex.sessions[0].at_ms, codex_last_activity,
            "续接旧 Codex 会话后要按文件最后活动时间排序，不能一直使用创建时间"
        );
        let opencode = history
            .groups
            .iter()
            .find(|group| group.tool == "opencode")
            .unwrap();
        assert_eq!(opencode.sessions.len(), 1);
        assert_eq!(opencode.sessions[0].title, "检查当前项目问题");
    }

    #[test]
    fn lists_codex_session_when_jsonl_is_truncated_mid_utf8() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let day = home.join(".codex/sessions/2026/08/13");
        fs::create_dir_all(&day).unwrap();
        let mut body = String::from(
            r#"{"type":"session_meta","payload":{"session_id":"019ff999-aaaa-bbbb-cccc-ddddeeeeffff","cwd":"/Users/lucky/git/app","timestamp":"2026-08-13T10:00:00.000Z","thread_source":"user"}}
{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":""#,
        );
        body.extend(std::iter::repeat_n('测', 30_000));
        body.push_str("\"}]}}\n");
        fs::write(day.join("rollout-huge.jsonl"), body).unwrap();

        let history = list_project_history_with_home(cwd, &home);
        let codex = history
            .groups
            .iter()
            .find(|group| group.tool == "codex")
            .unwrap();
        assert_eq!(codex.sessions.len(), 1);
        assert_eq!(codex.sessions[0].id, "019ff999-aaaa-bbbb-cccc-ddddeeeeffff");
    }

    #[test]
    fn lists_opencode_session_even_when_other_projects_are_newer() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let db_dir = home.join(".local/share/opencode");
        fs::create_dir_all(&db_dir).unwrap();
        let db = db_dir.join("opencode.db");
        let connection = rusqlite::Connection::open(&db).unwrap();
        connection
            .execute(
                "CREATE TABLE session (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    parent_id TEXT,
                    slug TEXT NOT NULL,
                    directory TEXT NOT NULL,
                    title TEXT NOT NULL,
                    version TEXT NOT NULL,
                    cost REAL NOT NULL DEFAULT 0,
                    tokens_input INTEGER NOT NULL DEFAULT 0,
                    tokens_output INTEGER NOT NULL DEFAULT 0,
                    tokens_reasoning INTEGER NOT NULL DEFAULT 0,
                    tokens_cache_read INTEGER NOT NULL DEFAULT 0,
                    tokens_cache_write INTEGER NOT NULL DEFAULT 0,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL
                )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                 VALUES ('ses_old', 'p1', NULL, 's', '/Users/lucky/git/app/', '本项目旧会话', '1', 1, 10)",
                [],
            )
            .unwrap();
        for index in 0..90 {
            connection
                .execute(
                    "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                     VALUES (?1, 'other', NULL, 'o', '/tmp/other', '别的项目', '1', 1, ?2)",
                    rusqlite::params![format!("ses_other_{index}"), 1000 + index],
                )
                .unwrap();
        }

        let history = list_project_history_with_home(cwd, &home);
        let opencode = history
            .groups
            .iter()
            .find(|group| group.tool == "opencode")
            .unwrap();
        assert_eq!(opencode.sessions.len(), 1);
        assert_eq!(opencode.sessions[0].id, "ses_old");
        assert_eq!(opencode.sessions[0].title, "本项目旧会话");
    }

    #[test]
    fn lists_agy_sessions_for_project_cwd_and_no_longer_lists_gemini() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        // Gemini CLI 自己的会话目录：即便留在磁盘上，也不该再出现在历史里。
        let chats = home.join(".gemini/tmp/app/chats");
        fs::create_dir_all(&chats).unwrap();
        fs::write(
            home.join(".gemini/tmp/app/.project_root"),
            format!("{cwd}\n"),
        )
        .unwrap();
        fs::write(
            chats.join("session-2026-03-30T05-40-3fff92c9.json"),
            r#"{"sessionId":"3fff92c9","lastUpdated":"2026-03-30T05:51:05.919Z","messages":[{"type":"user","content":[{"text":"你是哪个模型"}]}]}"#,
        )
        .unwrap();
        // agy 用的是 ~/.gemini/antigravity-cli/，同一个父目录但完全另一家，必须继续可用。
        fs::create_dir_all(home.join(".gemini/antigravity-cli")).unwrap();
        fs::write(
            home.join(".gemini/antigravity-cli/history.jsonl"),
            format!(
                "{}\n{}\n",
                r#"{"display":"你可以生成图片吗","timestamp":100,"workspace":"/Users/lucky/git/app","conversationId":"conv-1"}"#,
                r#"{"display":"第二句","timestamp":200,"workspace":"/Users/lucky/git/app","conversationId":"conv-1"}"#,
            ),
        )
        .unwrap();

        let history = list_project_history_with_home(cwd, &home);
        assert!(
            history.groups.iter().all(|group| group.tool != "gemini"),
            "Gemini 已整体移除，不该再出现在历史分组里"
        );
        let agy = history
            .groups
            .iter()
            .find(|group| group.tool == "agy")
            .unwrap();
        assert_eq!(agy.sessions.len(), 1);
        assert_eq!(agy.sessions[0].id, "conv-1");
        assert_eq!(agy.sessions[0].title, "你可以生成图片吗");
        assert_eq!(agy.sessions[0].at_ms, 200);
    }

    #[test]
    fn preview_and_delete_keep_to_the_same_project() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let other = "/tmp/other";
        let claude_dir = home
            .join(".claude")
            .join("projects")
            .join(encode_claude_project_dir(cwd));
        fs::create_dir_all(&claude_dir).unwrap();
        let claude_id = "11111111-1111-1111-1111-111111111111";
        fs::write(
            claude_dir.join(format!("{claude_id}.jsonl")),
            r#"{"type":"user","isSidechain":false,"message":{"role":"user","content":"修好分屏空窗格"}}
{"type":"user","isSidechain":false,"message":{"role":"user","content":"再补预览删除"}}
"#,
        )
        .unwrap();

        let grok_dir = home
            .join(".grok")
            .join("sessions")
            .join(encode_grok_cwd(cwd))
            .join("sess-main");
        fs::create_dir_all(&grok_dir).unwrap();
        fs::write(
            grok_dir.join("summary.json"),
            r#"{"generated_title":"Where AI Reads Memory From","session_summary":"记忆从 Claude 目录读","last_active_at":"2026-08-13T06:43:07.801432Z"}"#,
        )
        .unwrap();
        fs::write(
            grok_dir.join("chat_history.jsonl"),
            r#"{"type":"user","content":[{"type":"text","text":"<user_query>\n1+2+3 做下吧\n</user_query>"}]}
"#,
        )
        .unwrap();

        let day = home.join(".codex/sessions/2026/08/13");
        fs::create_dir_all(&day).unwrap();
        fs::write(
            day.join("rollout-keep.jsonl"),
            r#"{"type":"session_meta","payload":{"session_id":"keep-codex","cwd":"/Users/lucky/git/app","timestamp":"2026-08-13T10:00:00.000Z","thread_source":"user"}}
{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"留下这条"}]}}
"#,
        )
        .unwrap();
        fs::write(
            day.join("rollout-drop.jsonl"),
            r#"{"type":"session_meta","payload":{"session_id":"drop-codex","cwd":"/Users/lucky/git/app","timestamp":"2026-08-13T11:00:00.000Z","thread_source":"user"}}
{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"删掉这条"}]}}
"#,
        )
        .unwrap();

        let chats = home.join(".gemini/tmp/app/chats");
        fs::create_dir_all(&chats).unwrap();
        fs::write(
            home.join(".gemini/tmp/app/.project_root"),
            format!("{cwd}\n"),
        )
        .unwrap();
        fs::write(
            chats.join("session-keep.json"),
            r#"{"messages":[{"type":"user","content":[{"text":"留下 Gemini"}]}]}"#,
        )
        .unwrap();
        fs::write(
            chats.join("session-drop.json"),
            r#"{"messages":[{"type":"user","content":[{"text":"删掉 Gemini"}]}]}"#,
        )
        .unwrap();

        fs::create_dir_all(home.join(".gemini/antigravity-cli/cache")).unwrap();
        fs::write(
            home.join(".gemini/antigravity-cli/history.jsonl"),
            format!(
                "{}\n{}\n",
                r#"{"display":"本项目会话","timestamp":100,"workspace":"/Users/lucky/git/app","conversationId":"conv-1"}"#,
                r#"{"display":"别的项目","timestamp":200,"workspace":"/tmp/other","conversationId":"conv-2"}"#,
            ),
        )
        .unwrap();

        let preview = preview_project_session_with_home(cwd, "claude", claude_id, &home).unwrap();
        assert!(preview.body.contains("修好分屏空窗格"));
        assert!(preview.body.contains("再补预览删除"));
        let grok = preview_project_session_with_home(cwd, "grok", "sess-main", &home).unwrap();
        assert!(grok.body.contains("1+2+3 做下吧"));

        delete_project_session_with_home(cwd, "claude", claude_id, &home).unwrap();
        delete_project_session_with_home(cwd, "grok", "sess-main", &home).unwrap();
        delete_project_session_with_home(cwd, "codex", "drop-codex", &home).unwrap();
        delete_project_session_with_home(cwd, "agy", "conv-1", &home).unwrap();

        let history = list_project_history_with_home(cwd, &home);
        let tools: Vec<_> = history
            .groups
            .iter()
            .map(|group| group.tool.as_str())
            .collect();
        assert!(!tools.contains(&"claude"));
        assert!(!tools.contains(&"grok"));
        let codex = history
            .groups
            .iter()
            .find(|group| group.tool == "codex")
            .unwrap();
        assert_eq!(codex.sessions.len(), 1);
        assert_eq!(codex.sessions[0].id, "keep-codex");
        assert!(
            tools.iter().all(|tool| *tool != "gemini"),
            "Gemini 已移除，磁盘上留着会话也不该再列出来"
        );
        assert!(history.groups.iter().all(|group| group.tool != "agy"));
        let remaining_agy =
            fs::read_to_string(home.join(".gemini/antigravity-cli/history.jsonl")).unwrap();
        assert!(remaining_agy.contains("conv-2"));
        assert!(!remaining_agy.contains("conv-1"));

        assert!(delete_project_session_with_home(other, "claude", claude_id, &home).is_err());
        assert!(delete_project_session_with_home(cwd, "claude", "../secret", &home).is_err());
        // 已移除的 provider 不接受任何删除请求。
        assert!(
            delete_project_session_with_home(cwd, "gemini", "/tmp/session-drop.json", &home)
                .is_err()
        );
    }

    #[test]
    fn claude_handoff_keeps_recent_natural_language_and_project_scope() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/handoff-app";
        let other = "/tmp/handoff-other";
        let session_id = "22222222-2222-2222-2222-222222222222";
        let directory = home
            .join(".claude/projects")
            .join(encode_claude_project_dir(cwd));
        fs::create_dir_all(&directory).unwrap();
        fs::write(
            directory.join(format!("{session_id}.jsonl")),
            format!(
                "{}\n{}\n{}\n{}\n{}\n{}\n{}\n",
                serde_json::json!({"type":"user","cwd":cwd,"message":{"role":"user","content":"先实现登录功能"}}),
                serde_json::json!({"type":"assistant","cwd":cwd,"message":{"role":"assistant","content":[{"type":"thinking","thinking":"不能交出去的思考"},{"type":"text","text":"我已经完成登录表单。"},{"type":"tool_use","name":"Write"}]}}),
                serde_json::json!({"type":"user","cwd":cwd,"message":{"role":"user","content":"<system-reminder>隐藏系统提醒</system-reminder>"}}),
                serde_json::json!({"type":"assistant","cwd":cwd,"message":{"role":"assistant","content":[{"type":"tool_use","name":"Bash","input":{"command":"cat secret"}}]}}),
                serde_json::json!({"type":"user","cwd":cwd,"message":{"role":"user","content":"感觉方案不好，换 Grok 继续优化"}}),
                serde_json::json!({"type":"assistant","cwd":cwd,"message":{"role":"assistant","content":"还需要检查错误回滚。\u{1b}"}}),
                serde_json::json!({"type":"assistant","cwd":cwd,"isSidechain":true,"message":{"role":"assistant","content":"子代理内容"}}),
            ),
        )
        .unwrap();

        let preview = preview_session_handoff_with_home(cwd, "claude", session_id, &home).unwrap();
        assert_eq!(preview.source_tool, "claude");
        assert_eq!(preview.source_id, session_id);
        assert_eq!(preview.source_title, "先实现登录功能");
        assert_eq!(
            preview
                .messages
                .iter()
                .map(|message| (message.role.as_str(), message.text.as_str()))
                .collect::<Vec<_>>(),
            vec![
                ("user", "先实现登录功能"),
                ("assistant", "我已经完成登录表单。"),
                ("user", "感觉方案不好，换 Grok 继续优化"),
                ("assistant", "还需要检查错误回滚。"),
            ]
        );
        assert!(!preview.truncated);
        assert!(preview_session_handoff_with_home(other, "claude", session_id, &home).is_err());
        assert!(preview_session_handoff_with_home(cwd, "grok", session_id, &home).is_err());
    }

    #[test]
    fn conversation_transcript_is_not_limited_like_handoff() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/long-conversation";
        let session_id = "33333333-3333-3333-3333-333333333333";
        let directory = home
            .join(".claude/projects")
            .join(encode_claude_project_dir(cwd));
        fs::create_dir_all(&directory).unwrap();
        let mut lines = Vec::new();
        for index in 0..30 {
            lines.push(
                serde_json::json!({"type":"user","cwd":cwd,"message":{"role":"user","content":format!("问题 {index}")}})
                    .to_string(),
            );
            lines.push(
                serde_json::json!({"type":"assistant","cwd":cwd,"message":{"role":"assistant","content":format!("回答 {index}")}})
                    .to_string(),
            );
        }
        fs::write(
            directory.join(format!("{session_id}.jsonl")),
            format!("{}\n", lines.join("\n")),
        )
        .unwrap();

        let transcript =
            preview_conversation_transcript_with_home(cwd, "claude", session_id, &home).unwrap();
        let handoff = preview_session_handoff_with_home(cwd, "claude", session_id, &home).unwrap();
        assert_eq!(transcript.messages.len(), 60);
        assert_eq!(transcript.messages.first().unwrap().text, "问题 0");
        assert_eq!(transcript.messages.last().unwrap().text, "回答 29");
        assert!(!transcript.truncated);
        assert_eq!(handoff.messages.len(), HANDOFF_MESSAGE_LIMIT);
        assert!(handoff.truncated);
    }

    #[test]
    fn grok_conversation_transcript_restores_inline_user_image() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/grok-image";
        let session_id = "grok-image-main";
        let directory = home
            .join(".grok/sessions")
            .join(encode_grok_cwd(cwd))
            .join(session_id);
        fs::create_dir_all(&directory).unwrap();
        fs::write(
            directory.join("summary.json"),
            r#"{"generated_title":"设置截图","last_active_at":"2026-08-25T10:00:00Z"}"#,
        )
        .unwrap();
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
        fs::write(
            directory.join("chat_history.jsonl"),
            format!(
                "{}\n{}\n",
                serde_json::json!({"type":"user","content":[
                    {"type":"text","text":"<user_query>[Image #1] 是这个 setting 页面吗</user_query>"},
                    {"type":"image","url":png}
                ]}),
                serde_json::json!({"type":"assistant","content":"是这个页面。"}),
            ),
        )
        .unwrap();

        let transcript =
            preview_conversation_transcript_with_home(cwd, "grok", session_id, &home).unwrap();
        assert_eq!(transcript.messages.len(), 2);
        assert_eq!(transcript.messages[0].text, "是这个 setting 页面吗");
        assert_eq!(transcript.messages[0].attachments.len(), 1);
        assert_eq!(transcript.messages[0].attachments[0].mime_type, "image/png");
        assert!(transcript.messages[0].attachments[0]
            .data_url
            .starts_with("data:image/png;base64,"));
    }

    #[test]
    fn handoff_rejects_oversized_grok_json_before_parsing() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/bounded-handoff";

        let grok = home
            .join(".grok/sessions")
            .join(encode_grok_cwd(cwd))
            .join("grok-large");
        fs::create_dir_all(&grok).unwrap();
        fs::write(
            grok.join("summary.json"),
            vec![b'x'; HANDOFF_FILE_READ_LIMIT as usize + 1],
        )
        .unwrap();
        let grok_error = preview_session_handoff_with_home(cwd, "grok", "grok-large", &home)
            .err()
            .unwrap();
        assert!(grok_error.contains("512 KiB"));
    }

    #[test]
    fn handoff_supports_every_registered_cli_history_format() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/all-handoff";

        let claude_id = "11111111-1111-1111-1111-111111111111";
        let claude = home
            .join(".claude/projects")
            .join(encode_claude_project_dir(cwd));
        fs::create_dir_all(&claude).unwrap();
        fs::write(
            claude.join(format!("{claude_id}.jsonl")),
            format!(
                "{}\n{}\n",
                serde_json::json!({"type":"user","cwd":cwd,"message":{"role":"user","content":"检查 Claude 登录"}}),
                serde_json::json!({"type":"assistant","cwd":cwd,"message":{"role":"assistant","content":"Claude 登录还需要回归测试。"}}),
            ),
        )
        .unwrap();

        let grok_id = "grok-main";
        let grok = home
            .join(".grok/sessions")
            .join(encode_grok_cwd(cwd))
            .join(grok_id);
        fs::create_dir_all(&grok).unwrap();
        fs::write(
            grok.join("summary.json"),
            r#"{"generated_title":"Grok 登录优化","last_active_at":"2026-08-21T10:00:00Z"}"#,
        )
        .unwrap();
        fs::write(
            grok.join("chat_history.jsonl"),
            format!(
                "{}\n{}\n{}\n",
                serde_json::json!({"type":"user","content":[{"type":"text","text":"<user_query>检查登录功能</user_query>"}]}),
                serde_json::json!({"type":"user","synthetic_reason":"internal","content":[{"type":"text","text":"不能交接的合成消息"}]}),
                serde_json::json!({"type":"assistant","content":"登录校验还需要收紧。"}),
            ),
        )
        .unwrap();

        let codex_id = "codex-main";
        let codex_dir = home.join(".codex/sessions/2026/08/21");
        fs::create_dir_all(&codex_dir).unwrap();
        fs::write(
            codex_dir.join("rollout-main.jsonl"),
            format!(
                "{}\n{}\n{}\n{}\n",
                serde_json::json!({"type":"session_meta","payload":{"session_id":codex_id,"cwd":cwd,"timestamp":"2026-08-21T10:00:00Z","thread_source":"user"}}),
                serde_json::json!({"type":"response_item","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"内部规则"}]}}),
                serde_json::json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"继续修登录"}]}}),
                serde_json::json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"我会先检查现有改动。"}]}}),
            ),
        )
        .unwrap();

        let qwen_id = "qwen-main";
        let qwen = home
            .join(".qwen/projects")
            .join(encode_claude_project_dir(cwd))
            .join("chats");
        fs::create_dir_all(&qwen).unwrap();
        fs::write(
            qwen.join(format!("{qwen_id}.jsonl")),
            format!(
                "{}\n{}\n",
                serde_json::json!({"cwd":cwd,"type":"user","message":{"parts":[{"text":"检查部署"}]}}),
                serde_json::json!({"cwd":cwd,"type":"assistant","message":{"parts":[{"text":"还要核对服务状态。"}]}}),
            ),
        )
        .unwrap();

        fs::create_dir_all(home.join(".gemini/antigravity-cli")).unwrap();
        fs::write(
            home.join(".gemini/antigravity-cli/history.jsonl"),
            format!(
                "{}\n{}\n",
                serde_json::json!({"display":"检查移动端布局","timestamp":100,"workspace":cwd,"conversationId":"agy-main"}),
                serde_json::json!({"display":"继续修窄屏","timestamp":200,"workspace":cwd,"conversationId":"agy-main"}),
            ),
        )
        .unwrap();

        let commandcode_id = "command-code-main";
        let commandcode = home.join(".commandcode/projects/users-lucky-git-all-handoff");
        fs::create_dir_all(&commandcode).unwrap();
        fs::write(
            commandcode.join(format!("{commandcode_id}.jsonl")),
            format!(
                "{}\n{}\n{}\n{}\n",
                serde_json::json!({"type":"session","version":3,"id":commandcode_id,"timestamp":"2026-08-21T10:00:00Z","cwd":cwd}),
                serde_json::json!({"type":"message","id":"m1","message":{"role":"user","content":[{"type":"text","text":"检查 Command Code 登录"}]}}),
                serde_json::json!({"type":"message","id":"m2","message":{"role":"assistant","content":[{"type":"thinking","thinking":"内部规则"},{"type":"text","text":"Command Code 登录还需要回归测试。"}]}}),
                serde_json::json!({"type":"message","id":"m3","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":[{"type":"text","text":"工具内容 不能交接"}]}]}}),
            ),
        )
        .unwrap();

        seed_sqlite_handoff_db(
            &home.join(".local/share/opencode/opencode.db"),
            cwd,
            "opencode-main",
            "OpenCode 登录",
        );
        seed_sqlite_handoff_db(
            &home.join(".local/share/mimocode/mimocode.db"),
            cwd,
            "mimo-main",
            "MiMo 登录",
        );

        let cases = [
            (
                "claude",
                claude_id,
                "检查 Claude 登录",
                "Claude 登录还需要回归测试。",
            ),
            ("grok", grok_id, "检查登录功能", "登录校验还需要收紧。"),
            ("codex", codex_id, "继续修登录", "我会先检查现有改动。"),
            ("qwen", qwen_id, "检查部署", "还要核对服务状态。"),
            ("agy", "agy-main", "检查移动端布局", "继续修窄屏"),
            (
                "opencode",
                "opencode-main",
                "检查登录实现",
                "还需要补失败回滚",
            ),
            ("mimo", "mimo-main", "检查登录实现", "还需要补失败回滚"),
            (
                "cmd",
                commandcode_id,
                "检查 Command Code 登录",
                "Command Code 登录还需要回归测试。",
            ),
        ];
        for (tool, id, first, last) in cases {
            let handoff = preview_session_handoff_with_home(cwd, tool, id, &home).unwrap();
            assert_eq!(handoff.source_tool, tool);
            assert!(handoff
                .messages
                .iter()
                .any(|message| message.text.contains(first)));
            assert!(handoff
                .messages
                .iter()
                .any(|message| message.text.contains(last)));
            assert!(handoff.messages.iter().all(|message| {
                !message.text.contains("内部规则")
                    && !message.text.contains("合成消息")
                    && !message.text.contains("工具内容")
            }));

            let transcript =
                preview_conversation_transcript_with_home(cwd, tool, id, &home).unwrap();
            assert_eq!(transcript.source_tool, tool);
            assert!(transcript
                .messages
                .iter()
                .any(|message| message.text.contains(first)));
            assert!(transcript
                .messages
                .iter()
                .any(|message| message.text.contains(last)));
            assert!(transcript.messages.iter().all(|message| {
                !message.text.contains("内部规则")
                    && !message.text.contains("合成消息")
                    && !message.text.contains("工具内容")
            }));
        }
    }

    #[test]
    fn codex_conversation_transcript_restores_inline_user_image() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/codex-image";
        let session_id = "codex-image-main";
        let directory = home.join(".codex/sessions/2026/08/25");
        fs::create_dir_all(&directory).unwrap();
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
        fs::write(
            directory.join("rollout-codex-image.jsonl"),
            format!(
                "{}\n{}\n{}\n",
                serde_json::json!({"type":"session_meta","payload":{"session_id":session_id,"cwd":cwd,"timestamp":"2026-08-25T10:00:00Z","thread_source":"user"}}),
                serde_json::json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
                    {"type":"input_text","text":"[Image #1] 这是设置页面吗"},
                    {"type":"input_image","image_url":png}
                ]}}),
                serde_json::json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"是这个页面。"}]}}),
            ),
        )
        .unwrap();

        let transcript =
            preview_conversation_transcript_with_home(cwd, "codex", session_id, &home).unwrap();
        assert_eq!(transcript.messages.len(), 2);
        assert_eq!(transcript.messages[0].text, "这是设置页面吗");
        assert_eq!(transcript.messages[0].attachments.len(), 1);
        assert_eq!(transcript.messages[0].attachments[0].mime_type, "image/png");
        assert!(transcript.messages[0].attachments[0]
            .data_url
            .starts_with("data:image/png;base64,"));
    }

    #[test]
    fn codex_compaction_record_does_not_hide_earlier_visible_messages() {
        use std::io::Write;
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/compaction-history";
        let directory = home.join(".codex/sessions/2026/09/07");
        fs::create_dir_all(&directory).unwrap();
        let mut file = fs::File::create(directory.join("rollout-compaction.jsonl")).unwrap();
        writeln!(file, "{}", serde_json::json!({"type":"session_meta","payload":{"session_id":"compaction-history","cwd":cwd,"timestamp":"2026-09-07T07:00:00Z","thread_source":"user"}})).unwrap();
        writeln!(file, "{}", serde_json::json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"最早的原始消息"}]}})).unwrap();
        file.write_all(b"{\"type\":\"compacted\",\"payload\":{\"message\":\"")
            .unwrap();
        let padding = vec![b'x'; 1024 * 1024];
        for _ in 0..32 {
            file.write_all(&padding).unwrap();
        }
        file.write_all(b"\"}}\n").unwrap();
        writeln!(file, "{}", serde_json::json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"最近的回复"}]}})).unwrap();
        drop(file);
        let transcript =
            preview_conversation_transcript_with_home(cwd, "codex", "compaction-history", &home)
                .unwrap();
        assert_eq!(transcript.messages.len(), 2);
        assert_eq!(transcript.messages[0].text, "最早的原始消息");
        assert_eq!(transcript.messages[1].text, "最近的回复");
    }

    #[test]
    fn delete_opencode_session_only_for_matching_cwd() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let db_dir = home.join(".local/share/opencode");
        fs::create_dir_all(&db_dir).unwrap();
        let db = db_dir.join("opencode.db");
        let connection = rusqlite::Connection::open(&db).unwrap();
        connection
            .execute(
                "CREATE TABLE session (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    parent_id TEXT,
                    slug TEXT NOT NULL,
                    directory TEXT NOT NULL,
                    title TEXT NOT NULL,
                    version TEXT NOT NULL,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL
                )",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                 VALUES ('ses_main', 'p1', NULL, 's', '/Users/lucky/git/app', '本项目', '1', 1, 200),
                        ('ses_other', 'p2', NULL, 'o', '/tmp/other', '别的项目', '1', 1, 400)",
                [],
            )
            .unwrap();

        let preview =
            preview_project_session_with_home(cwd, "opencode", "ses_main", &home).unwrap();
        assert_eq!(preview.title, "本项目");
        delete_project_session_with_home(cwd, "opencode", "ses_main", &home).unwrap();
        assert!(delete_project_session_with_home(cwd, "opencode", "ses_other", &home).is_err());
        let history = list_project_history_with_home(cwd, &home);
        assert!(history.groups.iter().all(|group| group.tool != "opencode"));
        let leftover: i64 = rusqlite::Connection::open(&db)
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM session WHERE id = 'ses_other'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(leftover, 1);
    }

    #[test]
    fn delete_opencode_session_cascades_to_messages_and_parts() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/app";
        let db_dir = home.join(".local/share/opencode");
        fs::create_dir_all(&db_dir).unwrap();
        let db = db_dir.join("opencode.db");
        let connection = rusqlite::Connection::open(&db).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE session (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    parent_id TEXT,
                    slug TEXT NOT NULL,
                    directory TEXT NOT NULL,
                    title TEXT NOT NULL,
                    version TEXT NOT NULL,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL
                );
                CREATE TABLE message (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
                    data TEXT NOT NULL
                );
                CREATE TABLE part (
                    id TEXT PRIMARY KEY,
                    message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
                    session_id TEXT NOT NULL,
                    data TEXT NOT NULL
                );
                INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                VALUES ('ses_main', 'p1', NULL, 's', '/Users/lucky/git/app', '本项目', '1', 1, 200);
                INSERT INTO message (id, session_id, data) VALUES ('m1', 'ses_main', '{}');
                INSERT INTO part (id, message_id, session_id, data) VALUES ('p1', 'm1', 'ses_main', '{}');",
            )
            .unwrap();
        drop(connection);

        delete_project_session_with_home(cwd, "opencode", "ses_main", &home).unwrap();

        let connection = rusqlite::Connection::open(&db).unwrap();
        let messages: i64 = connection
            .query_row("SELECT COUNT(*) FROM message", [], |row| row.get(0))
            .unwrap();
        let parts: i64 = connection
            .query_row("SELECT COUNT(*) FROM part", [], |row| row.get(0))
            .unwrap();
        assert_eq!(messages, 0, "开启外键约束后消息要跟着会话级联删除");
        assert_eq!(parts, 0, "部件也要跟着级联删除，不能留孤儿");
    }

    fn create_opencode_v2_db(db: &Path) -> rusqlite::Connection {
        let connection = rusqlite::Connection::open(db).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE session (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    parent_id TEXT,
                    slug TEXT NOT NULL,
                    directory TEXT NOT NULL,
                    title TEXT NOT NULL,
                    version TEXT NOT NULL,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL
                );
                CREATE TABLE session_v2 (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    parent_id TEXT,
                    slug TEXT NOT NULL,
                    directory TEXT NOT NULL,
                    title TEXT,
                    version TEXT NOT NULL,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL,
                    time_archived INTEGER
                );
                CREATE TABLE session_message (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL REFERENCES session_v2(id) ON DELETE CASCADE,
                    type TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL,
                    data TEXT NOT NULL
                );
                CREATE TABLE session_part (
                    message_id TEXT NOT NULL REFERENCES session_message(id) ON DELETE CASCADE,
                    session_id TEXT NOT NULL REFERENCES session_v2(id) ON DELETE CASCADE,
                    ordinal INTEGER NOT NULL,
                    type TEXT NOT NULL,
                    time_created INTEGER NOT NULL,
                    time_updated INTEGER NOT NULL,
                    data TEXT NOT NULL,
                    PRIMARY KEY (message_id, ordinal)
                );",
            )
            .unwrap();
        connection
    }

    #[test]
    fn lists_opencode_v2_sessions_and_computes_budget_without_snapshot_bloat() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/live-screen";
        let db_dir = home.join(".local/share/opencode");
        fs::create_dir_all(&db_dir).unwrap();
        let db = db_dir.join("opencode.db");
        let connection = create_opencode_v2_db(&db);

        // 旧表 session 里没有新会话，验证必须读 session_v2 而不是停在旧表。
        connection
            .execute(
                "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                 VALUES ('ses_legacy_only', 'p1', NULL, 's', '/tmp/other', '旧表记录', '1', 1, 100)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated, time_archived)
                 VALUES ('ses_v2_new', 'p1', NULL, 's1', '/Users/lucky/git/live-screen', '项目目录迁移源头辨认', '2', 10, 500, NULL),
                        ('ses_v2_untitled', 'p1', NULL, 's2', '/Users/lucky/git/live-screen', NULL, '2', 10, 400, NULL),
                        ('ses_v2_migrated', 'p1', NULL, 's3', '/Users/lucky/git/live-screen', '旧会话迁移', '2', 10, 300, NULL),
                        ('ses_v2_child', 'p1', 'ses_v2_new', 's4', '/Users/lucky/git/live-screen', '子代理', '2', 10, 600, NULL),
                        ('ses_v2_archived', 'p1', NULL, 's5', '/Users/lucky/git/live-screen', '已归档', '2', 10, 700, 701),
                        ('ses_v2_other', 'p2', NULL, 's6', '/tmp/other', '其他项目', '2', 10, 800, NULL)",
                [],
            )
            .unwrap();

        // 模拟真实 v2 assistant 行携带超大 git snapshot.files 元数据（约 1.5MB），不应把正常会话误判成超窗。
        let huge_snapshot = serde_json::json!({
            "agent": "build",
            "content": [],
            "snapshot": {
                "start": "abc",
                "end": "def",
                "files": vec!["apps/web/.pnpm-store/v10/files/00/abcdef0123456789abcdef0123456789"; 24_000]
            }
        })
        .to_string();
        connection
            .execute(
                "INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
                 VALUES ('m_user', 'ses_v2_new', 'user', 1, 10, 10, ?1),
                        ('m_asst', 'ses_v2_new', 'assistant', 2, 11, 11, ?2),
                        ('m_mig', 'ses_v2_migrated', 'assistant', 1, 10, 10, ?3)",
                rusqlite::params![
                    serde_json::json!({"text": "你看下目录", "files": []}).to_string(),
                    huge_snapshot,
                    serde_json::json!({"content": [{"type": "text", "text": "旧版迁移内容"}]}).to_string(),
                ],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session_part (message_id, session_id, ordinal, type, time_created, time_updated, data)
                 VALUES ('m_asst', 'ses_v2_new', 0, 'text', 12, 12, ?1)",
                rusqlite::params![
                    serde_json::json!({"type": "text", "text": "已核对目录结构"}).to_string(),
                ],
            )
            .unwrap();
        drop(connection);

        let history = list_project_history_with_home(cwd, &home);
        let opencode = history
            .groups
            .iter()
            .find(|group| group.tool == "opencode")
            .expect("应当列出 OpenCode v2 会话");
        let ids: Vec<_> = opencode.sessions.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["ses_v2_new", "ses_v2_untitled", "ses_v2_migrated"]);
        assert_eq!(opencode.sessions[0].title, "项目目录迁移源头辨认");
        assert_eq!(opencode.sessions[0].budget.band, crate::session_budget::BAND_OK);
        assert!(
            !opencode.sessions[0].budget.blocks,
            "git snapshot 元数据不能把正常 v2 会话误判为超窗拦截"
        );
        assert!(opencode.sessions[0].budget.size_bytes > 0);
        assert!(opencode.sessions[0].budget.size_bytes < 10_000);
        assert_eq!(opencode.sessions[1].title, "未命名会话");
        assert!(
            opencode.sessions[2].budget.size_bytes > 0,
            "从 v1 迁移过来的 assistant content 数组应当计入体积"
        );
    }

    #[test]
    fn opencode_v2_preview_transcript_handoff_and_inline_image() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/live-screen";
        let db_dir = home.join(".local/share/opencode");
        fs::create_dir_all(&db_dir).unwrap();
        let db = db_dir.join("opencode.db");
        let connection = create_opencode_v2_db(&db);
        // 最小合法 1x1 PNG 的纯 base64（OpenCode v2 user files[].data 格式）
        let png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

        connection
            .execute(
                "INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated, time_archived)
                 VALUES ('ses_v2_chat', 'p1', NULL, 's1', '/Users/lucky/git/live-screen', '排查迁移问题', '2', 10, 500, NULL)",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
                 VALUES ('m1', 'ses_v2_chat', 'user', 1, 10, 10, ?1),
                        ('m2', 'ses_v2_chat', 'synthetic', 2, 11, 11, ?2),
                        ('m3', 'ses_v2_chat', 'assistant', 3, 12, 12, ?3),
                        ('m4', 'ses_v2_chat', 'idle', 4, 13, 13, ?4),
                        ('m5', 'ses_v2_chat', 'assistant', 5, 14, 14, ?5)",
                rusqlite::params![
                    serde_json::json!({
                        "text": "[Image 1] 帮我看下这张截图",
                        "files": [{
                            "mime": "image/png",
                            "data": png_b64,
                            "name": "clipboard",
                            "source": {"type": "inline"}
                        }]
                    })
                    .to_string(),
                    serde_json::json!({"text": "Instructions from CLAUDE.md"}).to_string(),
                    serde_json::json!({"agent": "build", "content": []}).to_string(),
                    serde_json::json!({"outcome": "succeeded"}).to_string(),
                    serde_json::json!({
                        "agent": "build",
                        "content": [
                            {"type": "reasoning", "text": "内部思考"},
                            {"type": "text", "text": "旧版迁移回复"}
                        ]
                    })
                    .to_string(),
                ],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO session_part (message_id, session_id, ordinal, type, time_created, time_updated, data)
                 VALUES ('m3', 'ses_v2_chat', 0, 'reasoning', 12, 12, ?1),
                        ('m3', 'ses_v2_chat', 1, 'tool', 12, 12, ?2),
                        ('m3', 'ses_v2_chat', 2, 'text', 12, 12, ?3)",
                rusqlite::params![
                    serde_json::json!({"type": "reasoning", "text": "思考过程"}).to_string(),
                    serde_json::json!({"type": "tool", "name": "read"}).to_string(),
                    serde_json::json!({"type": "text", "text": "原生 v2 回复"}).to_string(),
                ],
            )
            .unwrap();
        drop(connection);

        let preview =
            preview_project_session_with_home(cwd, "opencode", "ses_v2_chat", &home).unwrap();
        assert_eq!(preview.title, "排查迁移问题");

        let transcript =
            preview_conversation_transcript_with_home(cwd, "opencode", "ses_v2_chat", &home)
                .unwrap();
        assert_eq!(transcript.messages.len(), 3);
        assert_eq!(transcript.messages[0].role, "user");
        assert_eq!(transcript.messages[0].text, "帮我看下这张截图");
        assert_eq!(transcript.messages[0].attachments.len(), 1);
        assert_eq!(transcript.messages[0].attachments[0].mime_type, "image/png");
        assert_eq!(transcript.messages[1].role, "assistant");
        assert_eq!(transcript.messages[1].text, "原生 v2 回复");
        assert_eq!(transcript.messages[2].role, "assistant");
        assert_eq!(transcript.messages[2].text, "旧版迁移回复");

        let handoff =
            preview_session_handoff_with_home(cwd, "opencode", "ses_v2_chat", &home).unwrap();
        assert_eq!(handoff.messages.len(), 3);
        assert_eq!(handoff.messages[0].text, "[Image 1] 帮我看下这张截图");
        assert_eq!(handoff.messages[1].text, "原生 v2 回复");
        assert_eq!(handoff.messages[2].text, "旧版迁移回复");
    }

    #[test]
    fn delete_opencode_v2_session_cascades_and_cleans_legacy_copy() {
        let (_root, home) = temp_home();
        let cwd = "/Users/lucky/git/live-screen";
        let db_dir = home.join(".local/share/opencode");
        fs::create_dir_all(&db_dir).unwrap();
        let db = db_dir.join("opencode.db");
        let connection = create_opencode_v2_db(&db);
        connection
            .execute_batch(
                "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                 VALUES ('ses_v2_del', 'p1', NULL, 's1', '/Users/lucky/git/live-screen', '迁移会话', '1', 1, 200),
                        ('ses_v2_other', 'p2', NULL, 's2', '/tmp/other', '其他项目', '1', 1, 200);
                 INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated, time_archived)
                 VALUES ('ses_v2_del', 'p1', NULL, 's1', '/Users/lucky/git/live-screen', '迁移会话', '2', 1, 300, NULL),
                        ('ses_v2_other', 'p2', NULL, 's2', '/tmp/other', '其他项目', '2', 1, 300, NULL);
                 INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
                 VALUES ('m1', 'ses_v2_del', 'user', 1, 1, 1, '{\"text\":\"hi\"}');
                 INSERT INTO session_part (message_id, session_id, ordinal, type, time_created, time_updated, data)
                 VALUES ('m1', 'ses_v2_del', 0, 'text', 1, 1, '{\"type\":\"text\",\"text\":\"hi\"}');",
            )
            .unwrap();
        drop(connection);

        assert!(delete_project_session_with_home(cwd, "opencode", "ses_v2_other", &home).is_err());
        delete_project_session_with_home(cwd, "opencode", "ses_v2_del", &home).unwrap();

        let connection = rusqlite::Connection::open(&db).unwrap();
        let v2_left: i64 = connection
            .query_row("SELECT COUNT(*) FROM session_v2 WHERE id = 'ses_v2_del'", [], |row| row.get(0))
            .unwrap();
        let legacy_left: i64 = connection
            .query_row("SELECT COUNT(*) FROM session WHERE id = 'ses_v2_del'", [], |row| row.get(0))
            .unwrap();
        let msgs_left: i64 = connection
            .query_row("SELECT COUNT(*) FROM session_message", [], |row| row.get(0))
            .unwrap();
        let parts_left: i64 = connection
            .query_row("SELECT COUNT(*) FROM session_part", [], |row| row.get(0))
            .unwrap();
        let other_left: i64 = connection
            .query_row("SELECT COUNT(*) FROM session_v2 WHERE id = 'ses_v2_other'", [], |row| row.get(0))
            .unwrap();
        assert_eq!(v2_left, 0);
        assert_eq!(legacy_left, 0, "迁移前留在旧 session 表的同 ID 副本也应一并清理");
        assert_eq!(msgs_left, 0, "v2 消息表应级联删除");
        assert_eq!(parts_left, 0, "v2 部件表应级联删除");
        assert_eq!(other_left, 1, "其他项目会话不得被删");
    }
}
