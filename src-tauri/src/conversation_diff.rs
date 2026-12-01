//! 对话工作台只读 Git Diff 检视。
//!
//! 安全边界：
//! - 前端只能传已登记项目的 `project_id` 与项目内相对路径 `path`，绝不接受 `cwd` 或原始 git 选项。
//! - 逐级 `symlink_metadata` 拒绝目录或文件软链越界，拒绝 `..`、绝对路径和以 `-` 开头的参数注入。
//! - 子进程附加 `GIT_OPTIONAL_LOCKS=0` 只读不抢锁，输出严格限制在 256 KiB 内，二进制文件直接标记不回传乱码。

use serde::Serialize;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path};
use std::process::{Command, Stdio};

const MAX_DIFF_BYTES: usize = 256 * 1024;
const MAX_RELATIVE_PATH_CHARS: usize = 512;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConversationFileDiff {
    pub path: String,
    pub status: String,
    pub patch: String,
    pub truncated: bool,
    pub binary: bool,
}

fn validate_relative_repo_path(canonical_root: &Path, raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("文件路径不能为空".into());
    }
    if trimmed.chars().count() > MAX_RELATIVE_PATH_CHARS {
        return Err("文件路径过长".into());
    }
    if trimmed.contains('\0') || trimmed.contains('\r') || trimmed.contains('\n') {
        return Err("文件路径包含非法字符".into());
    }
    if trimmed.starts_with('-') || trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return Err("只允许读取项目内的相对文件路径".into());
    }
    let normalized = trimmed.replace('\\', "/");
    let candidate = Path::new(&normalized);
    if candidate.is_absolute() {
        return Err("只允许读取项目内的相对文件路径".into());
    }

    let mut parts: Vec<String> = Vec::new();
    let mut cursor = canonical_root.to_path_buf();
    for component in candidate.components() {
        match component {
            Component::Normal(segment) => {
                let text = segment
                    .to_str()
                    .ok_or_else(|| "文件路径编码无效".to_string())?;
                if text.is_empty() || text == "." || text == ".." {
                    return Err("文件路径不合法".into());
                }
                cursor.push(text);
                if let Ok(meta) = fs::symlink_metadata(&cursor) {
                    if meta.file_type().is_symlink() {
                        return Err("不允许读取符号链接路径".into());
                    }
                }
                parts.push(text.to_string());
            }
            _ => return Err("只允许读取项目内的相对文件路径".into()),
        }
    }

    if parts.is_empty() {
        return Err("文件路径不能为空".into());
    }
    Ok(parts.join("/"))
}

fn truncate_utf8(bytes: &[u8], limit: usize) -> (String, bool) {
    if bytes.len() <= limit {
        return (String::from_utf8_lossy(bytes).into_owned(), false);
    }
    let mut end = limit;
    while end > 0 && std::str::from_utf8(&bytes[..end]).is_err() {
        end -= 1;
    }
    (String::from_utf8_lossy(&bytes[..end]).into_owned(), true)
}

fn run_git_bounded(cwd: &Path, args: &[&str], max_bytes: usize) -> Result<(bool, Vec<u8>), String> {
    let mut child = Command::new("git")
        .current_dir(cwd)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("无法调用本机 git：{error}"))?;

    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取 git 输出".to_string())?;
    let mut buffer = Vec::new();
    stdout
        .by_ref()
        .take((max_bytes + 1) as u64)
        .read_to_end(&mut buffer)
        .map_err(|error| format!("读取 git 输出失败：{error}"))?;
    if buffer.len() > max_bytes {
        let _ = child.kill();
    }
    let status = child
        .wait()
        .map_err(|error| format!("等待 git 结束失败：{error}"))?;
    Ok((status.success() || buffer.len() > max_bytes, buffer))
}

fn build_untracked_diff(file_path: &Path, rel_path: &str) -> Result<ConversationFileDiff, String> {
    let meta = fs::symlink_metadata(file_path).map_err(|_| "文件不存在或无法读取".to_string())?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("只能预览项目内的普通文件".into());
    }
    let file = File::open(file_path).map_err(|error| format!("打开文件失败：{error}"))?;
    let mut raw = Vec::new();
    file.take((MAX_DIFF_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|error| format!("读取文件失败：{error}"))?;
    let truncated_raw = raw.len() > MAX_DIFF_BYTES;
    let slice = if truncated_raw {
        &raw[..MAX_DIFF_BYTES]
    } else {
        &raw[..]
    };
    if slice.contains(&0) || (!truncated_raw && std::str::from_utf8(slice).is_err()) {
        return Ok(ConversationFileDiff {
            path: rel_path.to_string(),
            status: "binary".into(),
            patch: String::new(),
            truncated: false,
            binary: true,
        });
    }
    let (content, truncated_utf8) = truncate_utf8(&raw, MAX_DIFF_BYTES);
    let truncated = truncated_raw || truncated_utf8;
    let lines: Vec<&str> = content.split('\n').collect();
    let line_count = if content.ends_with('\n') && !lines.is_empty() {
        lines.len() - 1
    } else if content.is_empty() {
        0
    } else {
        lines.len()
    };

    let mut patch = format!(
        "diff --git a/{rel_path} b/{rel_path}\nnew file mode 100644\n--- /dev/null\n+++ b/{rel_path}\n"
    );
    if line_count > 0 {
        patch.push_str(&format!("@@ -0,0 +1,{line_count} @@\n"));
        for line in lines.iter().take(line_count) {
            patch.push('+');
            patch.push_str(line.trim_end_matches('\r'));
            patch.push('\n');
        }
    }
    let (bounded_patch, patch_truncated) = truncate_utf8(patch.as_bytes(), MAX_DIFF_BYTES);
    Ok(ConversationFileDiff {
        path: rel_path.to_string(),
        status: "added".into(),
        patch: bounded_patch,
        truncated: truncated || patch_truncated,
        binary: false,
    })
}

pub fn read_project_git_diff(
    project_root: &str,
    relative_path: &str,
) -> Result<ConversationFileDiff, String> {
    let canonical_root = fs::canonicalize(Path::new(project_root))
        .map_err(|_| "项目目录不存在或无法访问".to_string())?;
    if !canonical_root.is_dir() {
        return Err("项目路径不是目录".into());
    }
    let rel = validate_relative_repo_path(&canonical_root, relative_path)?;

    let (in_repo, worktree_out) = run_git_bounded(
        &canonical_root,
        &["rev-parse", "--is-inside-work-tree"],
        128,
    )?;
    if !in_repo || String::from_utf8_lossy(&worktree_out).trim() != "true" {
        return Err("当前项目不是 Git 仓库".into());
    }

    let (_, porcelain_raw) = run_git_bounded(
        &canonical_root,
        &["status", "--porcelain", "--untracked-files=all", "--", &rel],
        4096,
    )?;
    let porcelain = String::from_utf8_lossy(&porcelain_raw);
    let is_untracked = porcelain.lines().any(|line| line.starts_with("?? "));
    if is_untracked {
        return build_untracked_diff(&canonical_root.join(&rel), &rel);
    }

    let (head_ok, mut diff_raw) = run_git_bounded(
        &canonical_root,
        &[
            "diff",
            "--no-ext-diff",
            "--no-color",
            "-U4",
            "HEAD",
            "--",
            &rel,
        ],
        MAX_DIFF_BYTES,
    )?;
    if !head_ok {
        let (_, staged_raw) = run_git_bounded(
            &canonical_root,
            &[
                "diff",
                "--no-ext-diff",
                "--no-color",
                "-U4",
                "--cached",
                "--",
                &rel,
            ],
            MAX_DIFF_BYTES,
        )?;
        if !staged_raw.is_empty() {
            diff_raw = staged_raw;
        } else {
            let (_, unstaged_raw) = run_git_bounded(
                &canonical_root,
                &["diff", "--no-ext-diff", "--no-color", "-U4", "--", &rel],
                MAX_DIFF_BYTES,
            )?;
            diff_raw = unstaged_raw;
        }
    }

    if diff_raw.contains(&0) {
        return Ok(ConversationFileDiff {
            path: rel,
            status: "binary".into(),
            patch: String::new(),
            truncated: false,
            binary: true,
        });
    }

    let (patch, truncated) = truncate_utf8(&diff_raw, MAX_DIFF_BYTES);
    if patch
        .lines()
        .any(|line| line.starts_with("Binary files ") && line.ends_with(" differ"))
    {
        return Ok(ConversationFileDiff {
            path: rel,
            status: "binary".into(),
            patch: String::new(),
            truncated: false,
            binary: true,
        });
    }

    if patch.trim().is_empty() {
        if porcelain.trim().is_empty() && !canonical_root.join(&rel).exists() {
            return Err("项目内找不到这个文件".into());
        }
        return Ok(ConversationFileDiff {
            path: rel,
            status: "clean".into(),
            patch: String::new(),
            truncated: false,
            binary: false,
        });
    }

    let status = if patch.contains("\ndeleted file mode ") || !canonical_root.join(&rel).exists() {
        "deleted"
    } else if patch.contains("\nnew file mode ") {
        "added"
    } else {
        "modified"
    };

    Ok(ConversationFileDiff {
        path: rel,
        status: status.into(),
        patch,
        truncated,
        binary: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git(dir: &Path, args: &[&str]) {
        let status = Command::new("git")
            .current_dir(dir)
            .args(args)
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@example.com")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_COMMITTER_EMAIL", "test@example.com")
            .status()
            .unwrap();
        assert!(status.success(), "git {:?} failed", args);
    }

    #[test]
    fn reads_modified_untracked_and_deleted_file_diffs() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git(root, &["init"]);
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/app.js"), "const a = 1;\nconst b = 2;\n").unwrap();
        fs::write(root.join("src/old.js"), "export const legacy = true;\n").unwrap();
        git(root, &["add", "."]);
        git(root, &["commit", "-m", "init"]);

        fs::write(
            root.join("src/app.js"),
            "const a = 1;\nconst b = 3;\nconst c = 4;\n",
        )
        .unwrap();
        fs::write(
            root.join("src/new.js"),
            "export function hello() {\n  return 'hi';\n}\n",
        )
        .unwrap();
        fs::remove_file(root.join("src/old.js")).unwrap();

        let modified = read_project_git_diff(root.to_str().unwrap(), "src/app.js").unwrap();
        assert_eq!(modified.status, "modified");
        assert!(!modified.binary);
        assert!(modified.patch.contains("-const b = 2;"));
        assert!(modified.patch.contains("+const b = 3;"));

        let untracked = read_project_git_diff(root.to_str().unwrap(), "src/new.js").unwrap();
        assert_eq!(untracked.status, "added");
        assert!(untracked.patch.contains("+export function hello() {"));

        let deleted = read_project_git_diff(root.to_str().unwrap(), "src/old.js").unwrap();
        assert_eq!(deleted.status, "deleted");
        assert!(deleted.patch.contains("-export const legacy = true;"));
    }

    #[test]
    fn rejects_traversal_option_injection_and_detects_binary() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git(root, &["init"]);
        fs::write(root.join("bin.dat"), [0u8, 159, 146, 150]).unwrap();

        assert!(read_project_git_diff(root.to_str().unwrap(), "../escape.txt").is_err());
        assert!(read_project_git_diff(root.to_str().unwrap(), "/etc/passwd").is_err());
        assert!(read_project_git_diff(root.to_str().unwrap(), "--output=/tmp/x").is_err());

        let binary = read_project_git_diff(root.to_str().unwrap(), "bin.dat").unwrap();
        assert!(binary.binary);
        assert_eq!(binary.status, "binary");
        assert!(binary.patch.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escape_inside_repo() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        git(dir.path(), &["init"]);
        fs::write(outside.path().join("secret.txt"), "top-secret\n").unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("secret.txt"),
            dir.path().join("leak.txt"),
        )
        .unwrap();

        let err = read_project_git_diff(dir.path().to_str().unwrap(), "leak.txt").unwrap_err();
        assert!(err.contains("符号链接"));
    }
}
