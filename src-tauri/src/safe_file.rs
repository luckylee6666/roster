use std::fs;
use std::path::Path;
#[cfg(windows)]
use std::path::PathBuf;

#[cfg(windows)]
pub(crate) fn validate_opened_project_file(project: &Path, file: &fs::File) -> Result<(), String> {
    use std::os::windows::ffi::OsStringExt;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFinalPathNameByHandleW, FILE_NAME_NORMALIZED, VOLUME_NAME_DOS,
    };

    fn comparable_path(path: &Path) -> String {
        let value = path.to_string_lossy().replace('/', "\\");
        let value = if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{rest}")
        } else if let Some(rest) = value.strip_prefix(r"\\?\") {
            rest.to_string()
        } else {
            value
        };
        value.trim_end_matches('\\').to_lowercase()
    }

    // Parent junctions and symlinks are resolved by CreateFile. Ask Windows
    // for the path of the handle that was actually opened, then verify that
    // path against the already-canonical project root. This closes the gap
    // where a parent is replaced between canonicalize and open.
    let mut buffer = vec![0u16; 32_768];
    // SAFETY: `file` owns a live Windows file handle and `buffer` is writable for its length.
    let length = unsafe {
        GetFinalPathNameByHandleW(
            file.as_raw_handle() as HANDLE,
            buffer.as_mut_ptr(),
            buffer.len() as u32,
            FILE_NAME_NORMALIZED | VOLUME_NAME_DOS,
        )
    } as usize;
    if length == 0 || length >= buffer.len() {
        return Err("路径无法安全读取".into());
    }
    buffer.truncate(length);
    let final_path = PathBuf::from(std::ffi::OsString::from_wide(&buffer));
    let project = comparable_path(project);
    let final_path = comparable_path(&final_path);
    let project_prefix = format!("{project}\\");
    if final_path != project && !final_path.starts_with(&project_prefix) {
        return Err("只能读取当前项目目录中的文件".into());
    }

    Ok(())
}

#[cfg(windows)]
pub(crate) fn open_project_regular_file(project: &Path, target: &Path) -> Result<fs::File, String> {
    let file = fs::File::open(target).map_err(|_| "路径无法安全读取".to_string())?;
    let meta = file
        .metadata()
        .map_err(|_| "路径无法安全读取".to_string())?;
    if !meta.is_file() {
        return Err("路径不是普通文件".into());
    }
    validate_opened_project_file(project, &file)?;
    Ok(file)
}

/// Opens a canonical project-relative target through already-open directory FDs.
///
/// `canonicalize` is still used to establish that the requested path was in the
/// project at validation time, but it cannot protect a path lookup from a later
/// parent-directory swap. Walking the canonical relative components with
/// `openat(..., O_NOFOLLOW)` makes every lookup stay below the root FD that we
/// opened, and rejects a symlink substituted at any level.
#[cfg(unix)]
pub(crate) fn open_project_regular_file(project: &Path, target: &Path) -> Result<fs::File, String> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::OpenOptionsExt;

    fn open_directory_at(parent: &fs::File, name: &std::ffi::OsStr) -> Result<fs::File, String> {
        let name = CString::new(name.as_bytes()).map_err(|_| "路径无效".to_string())?;
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY
                    | libc::O_DIRECTORY
                    | libc::O_NOFOLLOW
                    | libc::O_NONBLOCK
                    | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return Err("路径无法安全读取".into());
        }
        // SAFETY: openat returned a new owned fd on success.
        Ok(unsafe { fs::File::from_raw_fd(fd) })
    }

    let relative = target
        .strip_prefix(project)
        .map_err(|_| "只能读取当前项目目录中的文件".to_string())?;
    let components = relative
        .components()
        .map(|component| match component {
            std::path::Component::Normal(name) => Ok(name),
            _ => Err("路径无效".to_string()),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let (file_name, directories) = components
        .split_last()
        .ok_or_else(|| "路径不是普通文件".to_string())?;

    // Open the canonical project itself component-by-component from `/` as
    // well. O_NOFOLLOW on only the final project directory would still allow
    // one of its ancestors to be exchanged for a symlink after validation.
    let mut root_options = fs::OpenOptions::new();
    root_options
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK);
    let mut directory = root_options
        .open(Path::new("/"))
        .map_err(|_| "项目目录无法安全读取".to_string())?;

    for component in project.components() {
        match component {
            std::path::Component::RootDir => {}
            std::path::Component::Normal(name) => {
                directory = open_directory_at(&directory, name)?;
            }
            _ => return Err("项目目录无法安全读取".into()),
        }
    }

    for name in directories {
        directory = open_directory_at(&directory, name)?;
    }

    let file_name = CString::new(file_name.as_bytes()).map_err(|_| "路径无效".to_string())?;
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            file_name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err("路径无法安全读取".into());
    }
    // SAFETY: openat returned a new owned fd on success.
    let file = unsafe { fs::File::from_raw_fd(fd) };
    let meta = file
        .metadata()
        .map_err(|_| "路径无法安全读取".to_string())?;
    if !meta.is_file() {
        return Err("路径不是普通文件".into());
    }
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn opens_regular_file_inside_project_and_rejects_directory_or_outside() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let nested = root.path().join("src");
        fs::create_dir_all(&nested).unwrap();
        let file_path = nested.join("app.txt");
        fs::write(&file_path, b"hello").unwrap();
        let outside_file = outside.path().join("secret.txt");
        fs::write(&outside_file, b"secret").unwrap();

        let canon_root = fs::canonicalize(root.path()).unwrap();
        let canon_file = fs::canonicalize(&file_path).unwrap();
        let canon_dir = fs::canonicalize(&nested).unwrap();
        let canon_outside = fs::canonicalize(&outside_file).unwrap();

        let mut file = open_project_regular_file(&canon_root, &canon_file).unwrap();
        let mut text = String::new();
        file.read_to_string(&mut text).unwrap();
        assert_eq!(text, "hello");

        assert!(open_project_regular_file(&canon_root, &canon_dir).is_err());
        assert!(open_project_regular_file(&canon_root, &canon_outside).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_file_parent_dir_and_fifo() {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::symlink;

        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret.txt");
        fs::write(&secret, b"nope").unwrap();
        let canon_root = fs::canonicalize(root.path()).unwrap();

        let link_file = canon_root.join("link.txt");
        symlink(&secret, &link_file).unwrap();
        assert!(open_project_regular_file(&canon_root, &link_file).is_err());

        let link_dir = canon_root.join("escape");
        symlink(outside.path(), &link_dir).unwrap();
        assert!(open_project_regular_file(&canon_root, &link_dir.join("secret.txt")).is_err());

        let fifo_path = canon_root.join("pipe.fifo");
        let fifo_c = CString::new(fifo_path.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo_c.as_ptr(), 0o600) }, 0);
        assert!(open_project_regular_file(&canon_root, &fifo_path).is_err());
    }
}
