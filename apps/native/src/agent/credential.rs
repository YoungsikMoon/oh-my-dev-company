//! Only the per-installation key goes into Windows Credential Manager.
//! Its digest stays in the local database. No secrets in CLI arguments or MCP config.
#[cfg(windows)]
mod vault {
    use windows_sys::Win32::Security::Credentials::*;
    fn name() -> Option<Vec<u16>> {
        let exe = std::env::current_exe().ok()?;
        let scope = crate::digest(&exe.parent()?.to_str()?.to_lowercase());
        Some(
            format!("OMDC/local-agent/v1/{scope}\0")
                .encode_utf16()
                .collect(),
        )
    }
    pub fn read() -> Option<String> {
        let name = name()?;
        let mut cred = std::ptr::null_mut();
        // SAFETY: the name is NUL-terminated. The returned allocation belongs to CredFree.
        unsafe {
            if CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred) == 0 || cred.is_null() {
                return None;
            }
            let value = if (*cred).CredentialBlobSize == 64 && !(*cred).CredentialBlob.is_null() {
                String::from_utf8(std::slice::from_raw_parts((*cred).CredentialBlob, 64).to_vec())
                    .ok()
            } else {
                None
            };
            CredFree(cred.cast());
            value.filter(|s| s.bytes().all(|c| c.is_ascii_hexdigit()))
        }
    }
    pub fn write(token: Option<&str>) -> bool {
        let Some(mut target) = name() else {
            return false;
        };
        let Some(token) = token else {
            // SAFETY: target is a NUL-terminated string in this process.
            return unsafe {
                CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) != 0
                    || windows_sys::Win32::Foundation::GetLastError()
                        == windows_sys::Win32::Foundation::ERROR_NOT_FOUND
            };
        };
        let mut secret = token.as_bytes().to_vec();
        let cred = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            CredentialBlob: secret.as_mut_ptr(),
            CredentialBlobSize: secret.len() as u32,
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: the string and blob both outlive the synchronous copy by Windows.
        unsafe { CredWriteW(&cred, 0) != 0 }
    }
}
pub fn agent_credential() -> Option<String> {
    #[cfg(windows)]
    {
        vault::read()
    }
    #[cfg(not(windows))]
    {
        None
    }
}
pub(super) fn save(token: Option<&str>) -> crate::Result<()> {
    #[cfg(windows)]
    if vault::write(token) {
        return Ok(());
    }
    Err(crate::Error::new(
        409,
        "Windows 자격 증명 관리자에 연결할 수 없습니다.",
    ))
}
