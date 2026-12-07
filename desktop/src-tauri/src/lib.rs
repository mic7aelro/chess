//! The desktop app: the website's frontend (a static build of frontend/) in a window, with the
//! library kept on this computer (library.rs) instead of on the server. The frontend calls these
//! commands from frontend/src/lib/libraryLocal.ts.

mod library;

use library::{Folder, Game, Library, NewGame, NewRepMove, RepMove, Result};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

struct Db {
    lib: Mutex<Library>,
    path: PathBuf,
}

impl Db {
    fn with<T>(&self, f: impl FnOnce(&Library) -> Result<T>) -> Result<T> {
        let lib = self.lib.lock().map_err(|_| "The library is busy after an error; restart the app".to_string())?;
        f(&lib)
    }
}

// Commands are async so they run off the window's thread.

#[tauri::command]
async fn list_folders(db: State<'_, Db>) -> Result<Vec<Folder>> {
    db.with(|l| l.list_folders())
}

#[tauri::command]
async fn create_folder(db: State<'_, Db>, name: String) -> Result<Folder> {
    db.with(|l| l.create_folder(&name))
}

#[tauri::command]
async fn rename_folder(db: State<'_, Db>, id: String, name: String) -> Result<()> {
    db.with(|l| l.rename_folder(&id, &name))
}

#[tauri::command]
async fn delete_folder(db: State<'_, Db>, id: String) -> Result<()> {
    db.with(|l| l.delete_folder(&id))
}

#[tauri::command]
async fn list_games(db: State<'_, Db>, lite: bool) -> Result<Vec<Game>> {
    db.with(|l| l.list_games(lite))
}

#[tauri::command]
async fn get_game(db: State<'_, Db>, id: String) -> Result<Game> {
    db.with(|l| l.get_game(&id))
}

#[tauri::command]
async fn save_game(db: State<'_, Db>, game: NewGame) -> Result<Game> {
    db.with(|l| l.save_game(game))
}

#[tauri::command]
async fn rename_game(db: State<'_, Db>, id: String, name: String) -> Result<()> {
    db.with(|l| l.rename_game(&id, &name))
}

#[tauri::command]
async fn delete_game(db: State<'_, Db>, id: String) -> Result<()> {
    db.with(|l| l.delete_game(&id))
}

#[tauri::command]
async fn update_analysis(db: State<'_, Db>, id: String, result: Value) -> Result<()> {
    db.with(|l| l.update_analysis(&id, &result))
}

#[tauri::command]
async fn repertoire_list(db: State<'_, Db>, color: String) -> Result<Vec<RepMove>> {
    db.with(|l| l.repertoire_list(&color))
}

#[tauri::command]
async fn repertoire_add(db: State<'_, Db>, m: NewRepMove) -> Result<RepMove> {
    db.with(|l| l.repertoire_add(m))
}

#[tauri::command]
async fn repertoire_delete(db: State<'_, Db>, fen: String, mv: String, color: String) -> Result<()> {
    db.with(|l| l.repertoire_delete(&fen, &mv, &color))
}

/// Servers the app may read the website's library from: the live backend, and a local one in development.
const SERVERS: [&str; 3] = ["https://chess-production-5b01.up.railway.app/", "http://localhost:8000/", "http://127.0.0.1:8000/"];

/// Only the website's library and repertoire listings, only on those servers.
fn allowed_server_url(url: &str) -> bool {
    SERVERS.iter().any(|base| {
        url.strip_prefix(base)
            .is_some_and(|path| (path.starts_with("library/") || path.starts_with("repertoire")) && !path.contains(".."))
    })
}

/// GETs JSON from the website's server for "Copy games from the website". Done here rather than
/// with the page's fetch, which the browser would block (the server need not allow the app's
/// origin in CORS). Returns the body as text.
#[tauri::command]
async fn server_get(url: String) -> Result<String> {
    if !allowed_server_url(&url) {
        return Err(format!("Not a library address of the website: {url}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        ureq::get(&url)
            .call()
            .map_err(|e| format!("Couldn’t reach the website’s library ({e})"))?
            .body_mut()
            .read_to_string()
            .map_err(|e| format!("Couldn’t read the website’s library ({e})"))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Where the library file is.
#[tauri::command]
async fn library_path(db: State<'_, Db>) -> Result<String> {
    Ok(db.path.display().to_string())
}

/// Asks where to save (a Save dialog), then writes the text there. None when cancelled.
#[tauri::command]
async fn save_text_file<R: tauri::Runtime>(app: tauri::AppHandle<R>, suggested_name: String, contents: String) -> Result<Option<String>> {
    let Some(picked) = app.dialog().file().set_file_name(&suggested_name).blocking_save_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, contents).map_err(|e| format!("Couldn’t write {}: {e}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

/// Every command the frontend can call (also used by the IPC tests below).
macro_rules! commands {
    () => {
        tauri::generate_handler![
            list_folders,
            create_folder,
            rename_folder,
            delete_folder,
            list_games,
            get_game,
            save_game,
            rename_game,
            delete_game,
            update_analysis,
            repertoire_list,
            repertoire_add,
            repertoire_delete,
            library_path,
            save_text_file,
            server_get,
        ]
    };
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let path = dir.join("library.db");
            let lib = Library::open(&path)?;
            app.manage(Db { lib: Mutex::new(lib), path });
            Ok(())
        })
        .invoke_handler(commands!())
        .run(tauri::generate_context!())
        .expect("error while running the app");
}

/// The frontend's calls (frontend/src/lib/libraryLocal.ts) sent through Tauri's IPC as the app
/// would send them: command names, argument names and JSON shapes must line up.
#[cfg(test)]
mod ipc_tests {
    use super::*;
    use serde_json::{json, Value};
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
    use tauri::webview::InvokeRequest;
    use tauri::WebviewWindow;

    fn app() -> (tauri::App<MockRuntime>, WebviewWindow<MockRuntime>) {
        let app = mock_builder().invoke_handler(commands!()).build(mock_context(noop_assets())).unwrap();
        app.manage(Db { lib: Mutex::new(Library::in_memory().unwrap()), path: PathBuf::from("/tmp/library.db") });
        let w = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        (app, w)
    }

    fn call(w: &WebviewWindow<MockRuntime>, cmd: &str, args: Value) -> std::result::Result<Value, Value> {
        get_ipc_response(
            w,
            InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|b| b.deserialize::<Value>().unwrap())
    }

    #[test]
    fn library_round_trip_as_the_frontend_calls_it() {
        let (_app, w) = app();
        let folder = call(&w, "create_folder", json!({"name": "Chess.com"})).unwrap();
        let fid = folder["id"].as_str().unwrap();
        assert_eq!(call(&w, "list_folders", json!({})).unwrap()[0]["name"], "Chess.com");

        // saveReview: the NewReview object as lib/saveGames.ts builds it (undefined fields dropped by JSON).
        let game = json!({"folderId": fid, "name": "a vs b", "pgn": "1. e4 e5", "white": "a", "black": "b",
            "date": "2026.12.06", "sourceUrl": "https://www.chess.com/game/live/9", "result": {"moves": []}});
        let saved = call(&w, "save_game", json!({"game": game})).unwrap();
        let id = saved["id"].as_str().unwrap().to_string();
        assert_eq!(saved["result"], json!({"moves": []}));
        let again = call(&w, "save_game", json!({"game": game})).unwrap();
        assert_eq!(again["id"], saved["id"]);

        let lite = call(&w, "list_games", json!({"lite": true})).unwrap();
        assert_eq!(lite.as_array().unwrap().len(), 1);
        assert!(lite[0].get("result").is_none());
        assert_eq!(lite[0]["folderId"], fid);
        let full = call(&w, "list_games", json!({"lite": false})).unwrap();
        assert_eq!(full[0]["result"], json!({"moves": []}));

        call(&w, "update_analysis", json!({"id": id, "result": {"moves": [1]}})).unwrap();
        call(&w, "rename_game", json!({"id": id, "name": "renamed"})).unwrap();
        let got = call(&w, "get_game", json!({"id": id})).unwrap();
        assert_eq!((got["name"].clone(), got["result"].clone()), (json!("renamed"), json!({"moves": [1]})));
        call(&w, "rename_folder", json!({"id": fid, "name": "Online"})).unwrap();

        call(&w, "delete_game", json!({"id": id})).unwrap();
        assert!(call(&w, "get_game", json!({"id": id})).is_err());
        call(&w, "delete_folder", json!({"id": fid})).unwrap();
        assert_eq!(call(&w, "list_folders", json!({})).unwrap(), json!([]));
        assert_eq!(call(&w, "library_path", json!({})).unwrap(), "/tmp/library.db");
    }

    #[test]
    fn server_reads_are_limited_to_the_websites_library() {
        assert!(allowed_server_url("https://chess-production-5b01.up.railway.app/library/games"));
        assert!(allowed_server_url("https://chess-production-5b01.up.railway.app/repertoire?color=white"));
        assert!(allowed_server_url("http://localhost:8000/library/folders"));
        assert!(!allowed_server_url("https://chess-production-5b01.up.railway.app/api/analysis/live"));
        assert!(!allowed_server_url("https://chess-production-5b01.up.railway.app.evil.com/library/games"));
        assert!(!allowed_server_url("https://example.com/library/games"));
        assert!(!allowed_server_url("http://localhost:8000/library/../api"));
        let (_app, w) = app();
        assert!(call(&w, "server_get", json!({"url": "https://example.com/library/games"})).is_err());
    }

    /// Reads the live website's library (network): `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn reads_the_live_websites_library() {
        let (_app, w) = app();
        for path in ["library/folders", "library/games?lite=1", "repertoire?color=white"] {
            let url = format!("{}{path}", SERVERS[0]);
            let text = call(&w, "server_get", json!({"url": url})).unwrap();
            let parsed: Value = serde_json::from_str(text.as_str().unwrap()).unwrap();
            assert!(parsed.is_array(), "{path}: {parsed}");
        }
    }

    #[test]
    fn repertoire_as_the_frontend_calls_it() {
        let (_app, w) = app();
        let fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        let m = json!({"fen": fen, "move": "c7c5", "san": "c5", "color": "black", "isPlayerMove": true, "notes": ""});
        let added = call(&w, "repertoire_add", json!({"m": m})).unwrap();
        assert_eq!(added["move"], "c7c5");
        assert_eq!(call(&w, "repertoire_list", json!({"color": "black"})).unwrap().as_array().unwrap().len(), 1);
        call(&w, "repertoire_delete", json!({"fen": fen, "mv": "c7c5", "color": "black"})).unwrap();
        assert_eq!(call(&w, "repertoire_list", json!({"color": "black"})).unwrap(), json!([]));
        assert!(call(&w, "repertoire_list", json!({"color": "red"})).is_err());
    }
}
