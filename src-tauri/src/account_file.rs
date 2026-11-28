use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};

use tauri::{AppHandle, Manager};

fn account_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("accounts.json"))
        .map_err(|error| error.to_string())
}

fn read(path: &Path) -> io::Result<Option<String>> {
    match fs::read_to_string(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn replace(path: &Path, expected: Option<String>, contents: String) -> io::Result<()> {
    let directory = path
        .parent()
        .ok_or_else(|| io::Error::other("Missing app data directory."))?;
    fs::create_dir_all(directory)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.with_extension("lock"))?;
    lock.lock()?;
    if read(path)? != expected {
        return Err(io::Error::other(
            "The account file changed before it could be saved.",
        ));
    }

    let temporary = path.with_extension("tmp");
    let result = (|| {
        let mut file = fs::File::create(&temporary)?;
        file.write_all(contents.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

#[tauri::command]
pub fn read_account_data(app: AppHandle) -> Result<Option<String>, String> {
    read(&account_path(&app)?).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn write_account_data(
    app: AppHandle,
    expected: Option<String>,
    contents: String,
) -> Result<(), String> {
    let path = account_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || replace(&path, expected, contents))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}
