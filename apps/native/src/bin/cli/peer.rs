//! Check the *established connection* before sending the per-user credential.
//! Testing only the listening port leaves a race with a different local app.
use std::{
    ffi::OsString,
    net::{Ipv4Addr, SocketAddrV4},
    os::windows::ffi::OsStringExt,
    path::PathBuf,
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, ERROR_INSUFFICIENT_BUFFER, NO_ERROR},
    NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCP_STATE_ESTAB, MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID,
        TCP_TABLE_OWNER_PID_CONNECTIONS,
    },
    Networking::WinSock::AF_INET,
    System::Threading::{
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    },
};

fn owner(port: u16, local: u16) -> Option<u32> {
    // The Windows API returns a u32 count followed by variable-length rows.
    let mut bytes = 0;
    let mut words = Vec::<u32>::new();
    for _ in 0..4 {
        let buffer = if words.is_empty() {
            null_mut()
        } else {
            words.as_mut_ptr().cast()
        };
        // SAFETY: either a size probe or an aligned writable buffer with the
        // reported capacity. GetExtendedTcpTable cannot retain the pointer.
        let result = unsafe {
            GetExtendedTcpTable(
                buffer,
                &mut bytes,
                0,
                AF_INET.into(),
                TCP_TABLE_OWNER_PID_CONNECTIONS,
                0,
            )
        };
        if result == ERROR_INSUFFICIENT_BUFFER && bytes <= 16 * 1024 * 1024 {
            words.resize((bytes as usize).div_ceil(4), 0);
            continue;
        }
        if result != NO_ERROR || words.is_empty() {
            return None;
        }
        let count = words[0] as usize;
        let offset = std::mem::offset_of!(MIB_TCPTABLE_OWNER_PID, table);
        let end = offset.checked_add(count.checked_mul(size_of::<MIB_TCPROW_OWNER_PID>())?)?;
        if end > words.len() * 4 || end > bytes as usize {
            return None;
        }
        // SAFETY: count and offset were bounded above. These repr(C) rows
        // only contain DWORDs and the backing allocation is aligned to u32.
        let rows = unsafe {
            std::slice::from_raw_parts(
                words
                    .as_ptr()
                    .byte_add(offset)
                    .cast::<MIB_TCPROW_OWNER_PID>(),
                count,
            )
        };
        let addr = |ip: u32, p: u32| {
            SocketAddrV4::new(Ipv4Addr::from(ip.to_ne_bytes()), u16::from_be(p as u16))
        };
        return rows
            .iter()
            .find(|r| {
                r.dwState == MIB_TCP_STATE_ESTAB as u32
                    && addr(r.dwLocalAddr, r.dwLocalPort)
                        == SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)
                    && addr(r.dwRemoteAddr, r.dwRemotePort)
                        == SocketAddrV4::new(Ipv4Addr::LOCALHOST, local)
            })
            .map(|r| r.dwOwningPid);
    }
    None
}

fn image(pid: u32) -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let mut len = buffer.len() as u32;
    // SAFETY: request only process image metadata. The process handle is
    // non-inheritable, used only for this call and closed on both outcomes.
    let ok = unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let ok = QueryFullProcessImageNameW(handle, 0, buffer.as_mut_ptr(), &mut len);
        CloseHandle(handle);
        ok
    };
    if ok == 0 {
        return None;
    }
    Some(PathBuf::from(OsString::from_wide(
        buffer.get(..len as usize)?,
    )))
}

pub(super) fn matches_app(port: u16, local: u16) -> bool {
    let Some(pid) = owner(port, local) else {
        return false;
    };
    let Some(path) = image(pid) else { return false };
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    if !["omdc.exe", "oh-my-dev-company.exe"]
        .iter()
        .any(|file| path == exe.with_file_name(file))
    {
        return false;
    }
    owner(port, local) == Some(pid)
}

#[cfg(test)]
mod tests {
    #[test]
    fn rejects_an_unrelated_loopback_server_before_auth() {
        use std::net::{TcpListener, TcpStream};
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let target = server.local_addr().unwrap();
        let client = TcpStream::connect(target).unwrap();
        let _server_socket = server.accept().unwrap();
        let local = client.local_addr().unwrap().port();
        assert_eq!(super::owner(target.port(), local), Some(std::process::id()));
        assert_eq!(
            super::image(std::process::id()).unwrap(),
            std::env::current_exe().unwrap()
        );
        assert!(!super::matches_app(target.port(), local));
    }
}
