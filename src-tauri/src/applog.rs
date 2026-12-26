//! 极简文件日志：追加到
//! `~/.roster/logs/app.log`。
//!
//! 设计取舍：不引 tracing/log 等框架（工具体量小、保持少依赖）。零额外依赖，
//! 仅用已有的 chrono。超过 ~1MB 滚动（保留 app.log 与 .1/.2/.3 共四份）。
//! 线程安全：全局 Mutex 串行写；连续重复消息按 60s 窗口折叠计数，避免刷爆滚动窗口。
//! 单元测试下默认跳过真实落盘，避免污染用户 `~/.roster/logs/app.log`。
//!
//! 安全红线：**绝不记录 token / 凭据 / 密码**。只记错误类型、HTTP 码、
//! 响应片段、生命周期事件等排查信息。

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
#[cfg(not(test))]
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Clone, Copy)]
struct LogPolicy {
    max_bytes: u64,
    max_rotated: usize,
    dedupe_window: Duration,
}

/// 超过 1MB 滚动，保留 app.log 与 .1/.2/.3 共 4 份约 4MB；连续重复 60s 内折叠计数。
const DEFAULT_POLICY: LogPolicy = LogPolicy {
    max_bytes: 1_000_000,
    max_rotated: 3,
    dedupe_window: Duration::from_secs(60),
};

struct LogState {
    last_key: Option<(String, String)>,
    last_at: Option<Instant>,
    suppressed: u64,
}

impl LogState {
    const fn new() -> Self {
        Self {
            last_key: None,
            last_at: None,
            suppressed: 0,
        }
    }
}

/// 串行化写入与去重状态，避免多线程交错。
#[cfg(not(test))]
static WRITE_LOCK: Mutex<LogState> = Mutex::new(LogState::new());

pub fn log_dir() -> PathBuf {
    crate::data_dir().join("logs")
}

pub fn log_path() -> PathBuf {
    log_dir().join("app.log")
}

fn rotate_if_needed(dir: &Path, max_bytes: u64, max_rotated: usize) {
    let path = dir.join("app.log");
    let Ok(meta) = fs::metadata(&path) else {
        return;
    };
    if meta.len() <= max_bytes {
        return;
    }
    for index in (2..=max_rotated).rev() {
        let src = dir.join(format!("app.log.{}", index - 1));
        if src.exists() {
            let _ = fs::rename(&src, dir.join(format!("app.log.{index}")));
        }
    }
    if max_rotated >= 1 {
        let _ = fs::rename(&path, dir.join("app.log.1"));
    }
}

fn append_line(dir: &Path, line: &str, policy: LogPolicy) {
    rotate_if_needed(dir, policy.max_bytes, policy.max_rotated);
    let path = dir.join("app.log");
    let opened = OpenOptions::new().create(true).append(true).open(&path);
    let file = match opened {
        Ok(file) => Ok(file),
        Err(_) => {
            let _ = fs::create_dir_all(dir);
            OpenOptions::new().create(true).append(true).open(&path)
        }
    };
    if let Ok(mut f) = file {
        let _ = writeln!(f, "{line}");
    }
}

fn flush_suppressed(dir: &Path, state: &mut LogState, ts: &str, policy: LogPolicy) {
    if state.suppressed == 0 {
        return;
    }
    let count = state.suppressed;
    state.suppressed = 0;
    if let Some((prev_level, prev_msg)) = state.last_key.as_ref() {
        let summary = format!("[{ts}] [{prev_level}] [重复省略 {count} 次] {prev_msg}");
        append_line(dir, &summary, policy);
        eprintln!("[{prev_level}] [重复省略 {count} 次] {prev_msg}");
    }
}

fn write_to(
    dir: &Path,
    state: &mut LogState,
    level: &str,
    msg: &str,
    now: Instant,
    policy: LogPolicy,
) {
    let ts = chrono::Local::now()
        .format("%Y-%m-%d %H:%M:%S%.3f")
        .to_string();
    // 单行化，避免多行消息打乱逐行日志。
    let one = msg.replace('\n', " ⏎ ");

    if let (Some((prev_level, prev_msg)), Some(last_at)) = (state.last_key.as_ref(), state.last_at)
    {
        if prev_level == level
            && prev_msg == &one
            && now.saturating_duration_since(last_at) < policy.dedupe_window
        {
            state.suppressed = state.suppressed.saturating_add(1);
            return;
        }
    }

    flush_suppressed(dir, state, &ts, policy);
    let line = format!("[{ts}] [{level}] {one}");
    append_line(dir, &line, policy);
    eprintln!("[{level}] {msg}");
    state.last_key = Some((level.to_string(), one));
    state.last_at = Some(now);
}

#[cfg(not(test))]
fn write(level: &str, msg: &str) {
    // 锁中毒也要能继续写日志，绝不因日志本身 panic。
    let mut state = WRITE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    write_to(
        &log_dir(),
        &mut state,
        level,
        msg,
        Instant::now(),
        DEFAULT_POLICY,
    );
}

/// 单元测试不写入用户真实 `~/.roster/logs/app.log`，防止 mock 日志污染生产排查。
#[cfg(test)]
fn write(_level: &str, _msg: &str) {}

pub fn info(msg: &str) {
    write("INFO", msg);
}
pub fn warn(msg: &str) {
    write("WARN", msg);
}
pub fn error(msg: &str) {
    write("ERROR", msg);
}

/// format! 风格的便捷宏：`log_info!("x={}", x)`。经 #[macro_export] 全 crate 可用。
#[macro_export]
macro_rules! log_info {
    ($($a:tt)*) => { $crate::applog::info(&format!($($a)*)) };
}
#[macro_export]
macro_rules! log_warn {
    ($($a:tt)*) => { $crate::applog::warn(&format!($($a)*)) };
}
#[macro_export]
macro_rules! log_error {
    ($($a:tt)*) => { $crate::applog::error(&format!($($a)*)) };
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_log_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("roster-applog-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn dedupes_repeated_messages_and_flushes_summary_on_change_or_window() {
        let dir = temp_log_dir();
        let mut state = LogState::new();
        let t0 = Instant::now();

        write_to(&dir, &mut state, "WARN", "same\nline", t0, DEFAULT_POLICY);
        write_to(
            &dir,
            &mut state,
            "WARN",
            "same\nline",
            t0 + Duration::from_secs(5),
            DEFAULT_POLICY,
        );
        write_to(
            &dir,
            &mut state,
            "WARN",
            "same\nline",
            t0 + Duration::from_secs(10),
            DEFAULT_POLICY,
        );
        // 超过窗口后应先输出汇总，再记当前新条目。
        write_to(
            &dir,
            &mut state,
            "WARN",
            "same\nline",
            t0 + Duration::from_secs(61),
            DEFAULT_POLICY,
        );
        write_to(
            &dir,
            &mut state,
            "INFO",
            "next",
            t0 + Duration::from_secs(62),
            DEFAULT_POLICY,
        );

        let text = fs::read_to_string(dir.join("app.log")).unwrap();
        let lines: Vec<_> = text.lines().collect();
        assert_eq!(lines.len(), 4);
        assert!(lines[0].contains("[WARN] same ⏎ line"));
        assert!(lines[1].contains("[WARN] [重复省略 2 次] same ⏎ line"));
        assert!(lines[2].contains("[WARN] same ⏎ line"));
        assert!(lines[3].contains("[INFO] next"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rotates_up_to_three_backups() {
        let dir = temp_log_dir();
        let mut state = LogState::new();
        let t0 = Instant::now();
        let policy = LogPolicy {
            max_bytes: 30,
            ..DEFAULT_POLICY
        };
        for i in 0..8 {
            let msg = format!("entry-{i}-{}", "x".repeat(40));
            write_to(
                &dir,
                &mut state,
                "INFO",
                &msg,
                t0 + Duration::from_secs(i),
                policy,
            );
        }

        assert!(dir.join("app.log").exists());
        assert!(dir.join("app.log.1").exists());
        assert!(dir.join("app.log.2").exists());
        assert!(dir.join("app.log.3").exists());
        assert!(!dir.join("app.log.4").exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
