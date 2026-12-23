fn main() {
    // GNU windres opens ICON paths in the active Windows code page. Only
    // the tiny icon needs an ASCII path, not the whole checkout or target.
    let icon = std::path::Path::new("icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
        && cfg!(windows)
        && !icon
            .canonicalize()
            .unwrap()
            .as_os_str()
            .as_encoded_bytes()
            .is_ascii()
    {
        use std::io::Write;
        let temp = std::env::var_os("LOCALAPPDATA")
            .map(|p| std::path::PathBuf::from(p).join("Temp"))
            .filter(|p| p.is_dir() && p.as_os_str().as_encoded_bytes().is_ascii())
            .unwrap_or_else(std::env::temp_dir);
        let mut copy = tempfile::Builder::new()
            .suffix(".ico")
            .tempfile_in(temp)
            .unwrap();
        copy.write_all(&std::fs::read(icon).unwrap()).unwrap();
        let path = copy.into_temp_path();
        let windows = tauri_build::WindowsAttributes::new().window_icon_path(&path);
        tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).unwrap();
    } else {
        tauri_build::build();
    }
}
