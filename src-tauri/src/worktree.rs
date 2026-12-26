use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_COPY_FILE_SIZE: u64 = 1024 * 1024;
const DEFAULT_INCLUDE_FILES: &[&str] = &[
    ".env",
    ".env.local",
    ".env.development",
    ".env.development.local",
];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktreeInfo {
    pub path: String,
    pub branch: String,
    pub head: String,
    pub is_main: bool,
    pub is_bare: bool,
    pub is_detached: bool,
    pub dirty: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktreeCreateResult {
    pub worktree: GitWorktreeInfo,
    pub copied_files: Vec<String>,
}

fn git_cmd(repo_path: &Path) -> std::process::Command {
    let mut cmd = crate::background_command("git");
    cmd.arg("-C").arg(repo_path).arg("--no-optional-locks");
    cmd
}

pub fn validate_branch_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty() || name.len() > 120 {
        return Err("分支名不能为空且长度不超过 120".into());
    }
    if name.starts_with('-')
        || name.starts_with('.')
        || name.starts_with('/')
        || name.ends_with('/')
        || name.ends_with('.')
        || name.ends_with(".lock")
        || name.contains("..")
        || name.contains("//")
        || name.contains("@{")
    {
        return Err("分支名格式不合法".into());
    }
    if name.chars().any(|ch| {
        ch.is_control()
            || ch.is_whitespace()
            || matches!(ch, '~' | '^' | ':' | '?' | '*' | '[' | '\\')
    }) {
        return Err("分支名包含非法字符".into());
    }
    if name
        .split('/')
        .any(|seg| seg.is_empty() || seg.starts_with('.'))
    {
        return Err("分支名分段不合法".into());
    }
    Ok(name.to_string())
}

fn slugify_branch(branch: &str) -> String {
    let mut out = String::with_capacity(branch.len());
    let mut prev_dash = false;
    for ch in branch.chars() {
        let ok = ch.is_ascii_alphanumeric() || ch == '_' || ch == '-';
        if ok {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "worktree".to_string()
    } else if trimmed.len() > 48 {
        trimmed[..48].trim_end_matches('-').to_string()
    } else {
        trimmed
    }
}

fn worktree_is_dirty(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    git_cmd(dir)
        .args(["status", "--porcelain"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| !String::from_utf8_lossy(&o.stdout).trim().is_empty())
        .unwrap_or(false)
}

fn repo_toplevel(path: &Path) -> Result<PathBuf, String> {
    let out = git_cmd(path)
        .args(["rev-parse", "--show-toplevel"])
        .output()
        .map_err(|e| format!("无法执行 git：{e}"))?;
    if !out.status.success() {
        return Err("当前目录不是 Git 仓库".into());
    }
    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if raw.is_empty() {
        return Err("当前目录不是 Git 仓库".into());
    }
    fs::canonicalize(PathBuf::from(&raw)).or(Ok(PathBuf::from(raw)))
}

fn parse_porcelain_worktrees(stdout: &str) -> Vec<GitWorktreeInfo> {
    let mut items = Vec::new();
    let mut current: Option<GitWorktreeInfo> = None;

    let flush = |slot: &mut Option<GitWorktreeInfo>, list: &mut Vec<GitWorktreeInfo>| {
        if let Some(mut item) = slot.take() {
            item.is_main = list.is_empty();
            if !item.is_bare {
                item.dirty = worktree_is_dirty(Path::new(&item.path));
            }
            list.push(item);
        }
    };

    for line in stdout.lines() {
        if line.trim().is_empty() {
            flush(&mut current, &mut items);
            continue;
        }
        if let Some(path) = line.strip_prefix("worktree ") {
            flush(&mut current, &mut items);
            current = Some(GitWorktreeInfo {
                path: path.trim().to_string(),
                branch: String::new(),
                head: String::new(),
                is_main: false,
                is_bare: false,
                is_detached: false,
                dirty: false,
            });
        } else if let Some(item) = current.as_mut() {
            if let Some(head) = line.strip_prefix("HEAD ") {
                item.head = head.trim().chars().take(8).collect();
            } else if let Some(branch) = line.strip_prefix("branch ") {
                let b = branch.trim();
                item.branch = b.strip_prefix("refs/heads/").unwrap_or(b).to_string();
            } else if line == "bare" {
                item.is_bare = true;
            } else if line == "detached" {
                item.is_detached = true;
            }
        }
    }
    flush(&mut current, &mut items);
    items
}

pub fn list_worktrees(repo_path: &Path) -> Result<Vec<GitWorktreeInfo>, String> {
    let top = repo_toplevel(repo_path)?;
    let out = git_cmd(&top)
        .args(["worktree", "list", "--porcelain"])
        .output()
        .map_err(|e| format!("读取 worktree 失败：{e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "读取 worktree 失败".into()
        } else {
            stderr
        });
    }
    Ok(parse_porcelain_worktrees(&String::from_utf8_lossy(
        &out.stdout,
    )))
}

fn next_worktree_dir(main_repo: &Path, branch: &str) -> Result<PathBuf, String> {
    let parent = main_repo
        .parent()
        .ok_or_else(|| "无法确定仓库上级目录".to_string())?;
    let repo_name = main_repo
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("repo");
    let slug = slugify_branch(branch);
    let base = parent.join(format!("{repo_name}-wt-{slug}"));
    if !base.exists() {
        return Ok(base);
    }
    for idx in 2..=99 {
        let candidate = parent.join(format!("{repo_name}-wt-{slug}-{idx}"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err("无法生成不冲突的 worktree 目录名".into())
}

fn is_safe_relative_include(rel: &str) -> bool {
    let trimmed = rel.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('#')
        || trimmed.starts_with('/')
        || trimmed.starts_with('\\')
        || trimmed.contains(':')
        || trimmed.contains('\0')
    {
        return false;
    }
    let mut has_normal = false;
    for comp in Path::new(trimmed).components() {
        match comp {
            std::path::Component::Normal(_) => has_normal = true,
            _ => return false,
        }
    }
    has_normal
}

fn copy_worktree_includes(source_repo: &Path, dest_worktree: &Path) -> Vec<String> {
    let include_file = source_repo.join(".worktreeinclude");
    let candidates: Vec<String> = if let Ok(meta) = fs::symlink_metadata(&include_file) {
        if meta.file_type().is_file() {
            fs::read_to_string(&include_file)
                .unwrap_or_default()
                .lines()
                .map(str::trim)
                .filter(|line| is_safe_relative_include(line))
                .map(ToString::to_string)
                .collect()
        } else {
            DEFAULT_INCLUDE_FILES
                .iter()
                .map(|s| (*s).to_string())
                .collect()
        }
    } else {
        DEFAULT_INCLUDE_FILES
            .iter()
            .map(|s| (*s).to_string())
            .collect()
    };

    let mut copied = Vec::new();
    for rel in candidates {
        let src = source_repo.join(&rel);
        let dst = dest_worktree.join(&rel);
        if dst.exists() {
            continue;
        }
        // 用 safe_file 防符号链接越界读取，同时限制单文件大小 <= 1 MiB
        let Ok(mut file) = crate::safe_file::open_project_regular_file(source_repo, &src) else {
            continue;
        };
        let Ok(meta) = file.metadata() else {
            continue;
        };
        if !meta.is_file() || meta.len() > MAX_COPY_FILE_SIZE {
            continue;
        }
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        if std::io::Read::read_to_end(&mut file, &mut bytes).is_err() {
            continue;
        }
        if let Some(parent) = dst.parent() {
            if fs::create_dir_all(parent).is_err() {
                continue;
            }
        }
        if fs::write(&dst, &bytes).is_ok() {
            copied.push(rel);
        }
    }
    copied
}

pub fn create_worktree(
    repo_path: &Path,
    branch: &str,
    base_ref: Option<&str>,
) -> Result<GitWorktreeCreateResult, String> {
    let top = repo_toplevel(repo_path)?;
    let branch_name = validate_branch_name(branch)?;
    let base_clean = match base_ref.map(str::trim).filter(|s| !s.is_empty()) {
        Some(base) => Some(validate_branch_name(base)?),
        None => None,
    };

    let existing = list_worktrees(&top)?;
    let main_repo = existing
        .first()
        .map(|w| PathBuf::from(&w.path))
        .unwrap_or_else(|| top.clone());
    let dest = next_worktree_dir(&main_repo, &branch_name)?;

    let branch_exists = git_cmd(&top)
        .args([
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("refs/heads/{branch_name}"),
        ])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    let mut cmd = git_cmd(&top);
    cmd.arg("worktree").arg("add");
    if branch_exists {
        cmd.arg(&dest).arg(&branch_name);
    } else {
        cmd.arg("-b").arg(&branch_name).arg(&dest);
        if let Some(base) = base_clean.as_deref() {
            cmd.arg(base);
        }
    }

    let out = cmd
        .output()
        .map_err(|e| format!("创建 worktree 失败：{e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "创建 worktree 失败".into()
        } else {
            stderr
        });
    }

    let copied_files = copy_worktree_includes(&main_repo, &dest);
    let dest_canon = fs::canonicalize(&dest).unwrap_or_else(|_| dest.clone());
    let listed = list_worktrees(&top)?;
    let worktree = listed
        .into_iter()
        .find(|w| fs::canonicalize(&w.path).ok().as_deref() == Some(dest_canon.as_path()))
        .unwrap_or(GitWorktreeInfo {
            path: dest_canon.to_string_lossy().into_owned(),
            branch: branch_name,
            head: String::new(),
            is_main: false,
            is_bare: false,
            is_detached: false,
            dirty: false,
        });

    Ok(GitWorktreeCreateResult {
        worktree,
        copied_files,
    })
}

pub fn remove_worktree(repo_path: &Path, worktree_path: &str, force: bool) -> Result<(), String> {
    let top = repo_toplevel(repo_path)?;
    let target_canon =
        fs::canonicalize(Path::new(worktree_path)).unwrap_or_else(|_| PathBuf::from(worktree_path));
    let listed = list_worktrees(&top)?;
    let matched = listed
        .iter()
        .find(|w| {
            fs::canonicalize(&w.path).unwrap_or_else(|_| PathBuf::from(&w.path)) == target_canon
        })
        .ok_or_else(|| "目标路径不是当前仓库的 worktree".to_string())?;
    if matched.is_main {
        return Err("不能移除主工作区".into());
    }
    if !force && matched.dirty {
        return Err("该工作树存在未提交修改，如需删除请确认强制移除".into());
    }

    let mut cmd = git_cmd(&top);
    cmd.arg("worktree").arg("remove");
    if force {
        cmd.arg("--force");
    }
    cmd.arg(&matched.path);
    let out = cmd
        .output()
        .map_err(|e| format!("移除 worktree 失败：{e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "移除 worktree 失败".into()
        } else {
            stderr
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn init_temp_repo() -> (tempfile::TempDir, PathBuf) {
        let parent = tempfile::tempdir().unwrap();
        let repo = parent.path().join("demo");
        fs::create_dir_all(&repo).unwrap();
        let run = |args: &[&str]| {
            let status = crate::background_command("git")
                .arg("-C")
                .arg(&repo)
                .args(args)
                .status()
                .unwrap();
            assert!(status.success(), "git {:?} failed", args);
        };
        run(&["init", "-b", "main"]);
        run(&["config", "user.email", "test@example.com"]);
        run(&["config", "user.name", "Test"]);
        fs::write(repo.join("README.md"), "# Demo\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "init"]);
        (parent, repo)
    }

    #[test]
    fn validate_branch_name_rejects_invalid_refs() {
        assert_eq!(
            validate_branch_name("feature/worktree-1").unwrap(),
            "feature/worktree-1"
        );
        assert!(validate_branch_name("").is_err());
        assert!(validate_branch_name("-bad").is_err());
        assert!(validate_branch_name("a..b").is_err());
        assert!(validate_branch_name("feat/name.lock").is_err());
        assert!(validate_branch_name("feat bad").is_err());
        assert!(validate_branch_name("feat~1").is_err());
    }

    #[test]
    fn create_list_copy_env_and_remove_worktree_safely() {
        let (parent, repo) = init_temp_repo();
        fs::write(repo.join(".env.local"), "API_KEY=demo\n").unwrap();
        let outside = parent.path().join("secret.txt");
        fs::write(&outside, "secret").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, repo.join(".env")).unwrap();
        }

        let created = create_worktree(&repo, "feature/wt-test", None).unwrap();
        assert_eq!(created.worktree.branch, "feature/wt-test");
        assert!(!created.worktree.is_main);
        assert!(created.copied_files.contains(&".env.local".to_string()));
        assert!(
            !created.copied_files.contains(&".env".to_string()),
            "指向外部的符号链接 .env 绝不能被复制"
        );
        let wt_path = PathBuf::from(&created.worktree.path);
        assert_eq!(
            fs::read_to_string(wt_path.join(".env.local")).unwrap(),
            "API_KEY=demo\n"
        );

        let listed = list_worktrees(&repo).unwrap();
        assert_eq!(listed.len(), 2);
        assert!(listed[0].is_main);
        assert_eq!(listed[1].branch, "feature/wt-test");

        // 不能删主仓库，也不能删仓库外路径
        assert!(remove_worktree(&repo, repo.to_str().unwrap(), false).is_err());
        assert!(remove_worktree(&repo, outside.to_str().unwrap(), true).is_err());

        // 有未提交改动时非强制移除被拦截，强制移除才成功
        fs::write(wt_path.join("untracked.txt"), "dirty").unwrap();
        let err = remove_worktree(&repo, &created.worktree.path, false).unwrap_err();
        assert!(err.contains("未提交修改"), "{err}");
        remove_worktree(&repo, &created.worktree.path, true).unwrap();
        assert_eq!(list_worktrees(&repo).unwrap().len(), 1);
    }
}
