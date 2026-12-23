//! A desktop profile can contain its own Codex instructions. The portable app
//! then needs a clean temporary working directory outside that profile. This
//! helper never accepts a path and keeps the directory locked until pipe EOF.
use std::{
    ffi::c_void,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::windows::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::{
        Authorization::{
            ConvertSecurityDescriptorToStringSecurityDescriptorW, ConvertSidToStringSidW,
            ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
        },
        DACL_SECURITY_INFORMATION, GetFileSecurityW, GetTokenInformation,
        OWNER_SECURITY_INFORMATION, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER, TokenUser,
    },
    Storage::FileSystem::{
        CreateDirectoryW, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE,
    },
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

const SECURITY: u32 = OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;

fn check(ok: i32) -> io::Result<()> {
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

struct Local(*mut c_void);
impl Drop for Local {
    fn drop(&mut self) {
        // SAFETY: Local only wraps successful LocalAlloc results from Win32.
        unsafe {
            LocalFree(self.0);
        }
    }
}

fn private_descriptor() -> io::Result<Local> {
    // SAFETY: the token handle and aligned TOKEN_USER storage outlive the
    // borrowed SID. Win32 returns a nul-terminated string and an owned ACL.
    unsafe {
        let mut token = null_mut();
        check(OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_QUERY,
            &mut token,
        ))?;
        let token = OwnedHandle::from_raw_handle(token);
        let mut user = [0usize; 128];
        let mut len = 0;
        check(GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            user.as_mut_ptr().cast(),
            size_of_val(&user) as u32,
            &mut len,
        ))?;
        let mut sid = null_mut();
        check(ConvertSidToStringSidW(
            (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid,
            &mut sid,
        ))?;
        let _sid = Local(sid.cast());
        let mut length = 0;
        while *sid.add(length) != 0 {
            length += 1;
        }
        let sid = String::from_utf16_lossy(std::slice::from_raw_parts(sid, length));
        let desired: Vec<u16> = format!("O:{sid}D:P(A;OICI;FA;;;{sid})")
            .encode_utf16()
            .chain([0])
            .collect();
        let mut descriptor = null_mut();
        check(ConvertStringSecurityDescriptorToSecurityDescriptorW(
            desired.as_ptr(),
            SDDL_REVISION_1,
            &mut descriptor,
            null_mut(),
        ))?;
        Ok(Local(descriptor))
    }
}

fn describe(sd: *mut c_void) -> io::Result<Vec<u16>> {
    let mut text = null_mut();
    let mut count = 0;
    // SAFETY: both callers hold a valid descriptor throughout conversion.
    unsafe {
        check(ConvertSecurityDescriptorToStringSecurityDescriptorW(
            sd,
            SDDL_REVISION_1,
            SECURITY,
            &mut text,
            &mut count,
        ))?;
        let _text = Local(text.cast());
        Ok(std::slice::from_raw_parts(text, count as usize).to_vec())
    }
}

fn ordinary(dir: &Path) -> io::Result<()> {
    let info = fs::symlink_metadata(dir)?;
    if !info.is_dir() || info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(())
}

struct Session {
    path: PathBuf,
    lock: Option<File>,
}

impl Session {
    fn create(parent: &Path) -> io::Result<Self> {
        for dir in parent.ancestors() {
            ordinary(dir)?;
        }
        let path = parent.join(format!("omdc-session-{}", uuid::Uuid::new_v4()));
        let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
        let descriptor = private_descriptor()?;
        let attrs = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: 0,
        };
        // SAFETY: the path and descriptor remain valid. CreateDirectoryW fails
        // for an existing path and applies the protected ACL at creation time.
        unsafe {
            check(CreateDirectoryW(name.as_ptr(), &attrs))?;
        }
        let mut root = Self { path, lock: None };
        let lock = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&root.path)?;
        ordinary(&root.path)?;
        let mut actual = [0usize; 512];
        let mut len = 0;
        // SAFETY: the aligned writable buffer and its length are paired.
        unsafe {
            check(GetFileSecurityW(
                name.as_ptr(),
                SECURITY,
                actual.as_mut_ptr().cast(),
                size_of_val(&actual) as u32,
                &mut len,
            ))?;
        }
        if describe(actual.as_mut_ptr().cast())? != describe(descriptor.0)? {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        root.lock = Some(lock);
        Ok(root)
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        // Normally Node has already removed its workspace. Clean up a worker
        // crash while still preventing renames of this exact private root.
        if self.lock.is_some()
            && let Ok(entries) = fs::read_dir(&self.path)
        {
            for entry in entries.flatten() {
                if entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("codex-session-")
                {
                    let _ = fs::remove_dir_all(entry.path());
                }
            }
        }
        drop(self.lock.take());
        let _ = fs::remove_dir(&self.path);
    }
}

pub(super) fn serve() -> io::Result<()> {
    let root = Session::create(Path::new(r"C:\ProgramData\"))?;
    writeln!(io::stdout(), "{}", root.path.display())?;
    io::stdout().flush()?;
    let _ = io::stdin().read(&mut [0u8])?;
    Ok(())
}

#[test]
fn temporary_session_has_only_the_current_user_and_is_removed_on_exit() {
    let dir = tempfile::tempdir().unwrap();
    let root = Session::create(dir.path()).unwrap();
    let path = root.path.clone();
    let child = path.join("codex-session-probe");
    fs::create_dir(&child).unwrap();
    fs::write(child.join("sample"), "qa").unwrap();
    assert!(fs::rename(&path, dir.path().join("moved")).is_err());
    drop(root);
    assert!(!path.exists());
}
