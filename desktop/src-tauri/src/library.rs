//! The library on this computer: folders, saved games with their analyses, and the opening
//! repertoire, in one SQLite file in the app's data folder.
//!
//! It mirrors the website's server library (backend/routers/library.py, repertoire.py) so the
//! frontend sees the same shapes (frontend/src/lib/library.ts): camelCase JSON, ids as strings,
//! times as milliseconds. Saving a game whose chess.com URL is already here updates that entry.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub type Result<T> = std::result::Result<T, String>;

fn db_err(e: rusqlite::Error) -> String {
    format!("Library error: {e}")
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// Position key for the repertoire: without the move counters, so transpositions meet.
fn fen_key(fen: &str) -> String {
    fen.split_whitespace().take(4).collect::<Vec<_>>().join(" ")
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub created_at: i64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub folder_id: Option<String>,
    pub name: String,
    pub pgn: String,
    pub white: Option<String>,
    pub black: Option<String>,
    pub date: Option<String>,
    pub source_url: Option<String>,
    pub saved_at: i64,
    /// The review (AnalysisResult). Left out of the lite listing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
}

#[derive(Debug, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NewGame {
    pub folder_id: Option<String>,
    pub name: String,
    pub pgn: String,
    pub white: Option<String>,
    pub black: Option<String>,
    pub date: Option<String>,
    pub source_url: Option<String>,
    pub result: Option<Value>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepMove {
    pub id: String,
    pub fen: String,
    #[serde(rename = "move")]
    pub mv: String,
    pub san: String,
    pub color: String,
    pub is_player_move: bool,
    pub notes: String,
    pub added_at: i64,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NewRepMove {
    pub fen: String,
    #[serde(rename = "move")]
    pub mv: String,
    pub san: String,
    pub color: String,
    #[serde(default = "yes")]
    pub is_player_move: bool,
    #[serde(default)]
    pub notes: String,
}

fn yes() -> bool {
    true
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS folders (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS games (
    id          TEXT PRIMARY KEY,
    folder_id   TEXT REFERENCES folders(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    pgn         TEXT NOT NULL,
    white       TEXT,
    black       TEXT,
    date        TEXT,
    source_url  TEXT UNIQUE,
    saved_at    INTEGER NOT NULL,
    analysis    TEXT,
    analyzed_at INTEGER
);
CREATE INDEX IF NOT EXISTS games_by_saved_at ON games(saved_at DESC);
CREATE TABLE IF NOT EXISTS repertoire (
    id             TEXT PRIMARY KEY,
    fen            TEXT NOT NULL,
    move           TEXT NOT NULL,
    san            TEXT NOT NULL,
    color          TEXT NOT NULL,
    is_player_move INTEGER NOT NULL,
    notes          TEXT NOT NULL DEFAULT '',
    added_at       INTEGER NOT NULL,
    UNIQUE (fen, move, color)
);
PRAGMA user_version = 1;
";

const GAME_COLS: &str = "id, folder_id, name, pgn, white, black, date, source_url, saved_at";

fn game_from(row: &Row, with_result: bool) -> rusqlite::Result<Game> {
    let result = if with_result {
        let raw: Option<String> = row.get(9)?;
        raw.and_then(|s| serde_json::from_str(&s).ok())
    } else {
        None
    };
    Ok(Game {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        name: row.get(2)?,
        pgn: row.get(3)?,
        white: row.get(4)?,
        black: row.get(5)?,
        date: row.get(6)?,
        source_url: row.get(7)?,
        saved_at: row.get(8)?,
        result,
    })
}

fn rep_from(row: &Row) -> rusqlite::Result<RepMove> {
    Ok(RepMove {
        id: row.get(0)?,
        fen: row.get(1)?,
        mv: row.get(2)?,
        san: row.get(3)?,
        color: row.get(4)?,
        is_player_move: row.get::<_, i64>(5)? != 0,
        notes: row.get(6)?,
        added_at: row.get(7)?,
    })
}

fn check_color(color: &str) -> Result<()> {
    if color == "white" || color == "black" {
        Ok(())
    } else {
        Err("color must be 'white' or 'black'".into())
    }
}

pub struct Library {
    conn: Connection,
}

impl Library {
    /// Opens (or creates) the library file.
    pub fn open(path: &Path) -> Result<Self> {
        Self::init(Connection::open(path).map_err(db_err)?)
    }

    /// A library that lives only in memory (tests).
    #[cfg(test)]
    pub fn in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory().map_err(db_err)?)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;").map_err(db_err)?;
        conn.execute_batch(SCHEMA).map_err(db_err)?;
        Ok(Self { conn })
    }

    // ---------- folders ----------

    pub fn list_folders(&self) -> Result<Vec<Folder>> {
        let mut st = self.conn.prepare("SELECT id, name, created_at FROM folders ORDER BY created_at").map_err(db_err)?;
        let rows = st
            .query_map([], |r| Ok(Folder { id: r.get(0)?, name: r.get(1)?, created_at: r.get(2)? }))
            .map_err(db_err)?;
        rows.collect::<rusqlite::Result<_>>().map_err(db_err)
    }

    pub fn create_folder(&self, name: &str) -> Result<Folder> {
        let f = Folder { id: new_id(), name: name.trim().to_string(), created_at: now_ms() };
        self.conn
            .execute("INSERT INTO folders (id, name, created_at) VALUES (?1, ?2, ?3)", params![f.id, f.name, f.created_at])
            .map_err(db_err)?;
        Ok(f)
    }

    pub fn rename_folder(&self, id: &str, name: &str) -> Result<()> {
        let n = self.conn.execute("UPDATE folders SET name = ?2 WHERE id = ?1", params![id, name.trim()]).map_err(db_err)?;
        if n == 0 { Err("Folder not found".into()) } else { Ok(()) }
    }

    /// Deletes the folder and the games in it (as the website does).
    pub fn delete_folder(&self, id: &str) -> Result<()> {
        self.conn.execute("DELETE FROM folders WHERE id = ?1", params![id]).map_err(db_err)?;
        Ok(())
    }

    fn folder_exists(&self, id: &str) -> Result<bool> {
        self.conn
            .query_row("SELECT 1 FROM folders WHERE id = ?1", params![id], |_| Ok(()))
            .optional()
            .map(|r| r.is_some())
            .map_err(db_err)
    }

    // ---------- games ----------

    /// All games, newest first; `lite` leaves the analyses out.
    pub fn list_games(&self, lite: bool) -> Result<Vec<Game>> {
        let sql = format!(
            "SELECT {GAME_COLS}{} FROM games ORDER BY saved_at DESC",
            if lite { "" } else { ", analysis" }
        );
        let mut st = self.conn.prepare(&sql).map_err(db_err)?;
        let rows = st.query_map([], |r| game_from(r, !lite)).map_err(db_err)?;
        rows.collect::<rusqlite::Result<_>>().map_err(db_err)
    }

    pub fn get_game(&self, id: &str) -> Result<Game> {
        self.conn
            .query_row(&format!("SELECT {GAME_COLS}, analysis FROM games WHERE id = ?1"), params![id], |r| game_from(r, true))
            .optional()
            .map_err(db_err)?
            .ok_or_else(|| "Game not found".to_string())
    }

    /// The game saved from this chess.com URL: by its URL, or (saved some other way) by the PGN's `[Link "…"]` header.
    fn find_by_source(&self, url: &str) -> Result<Option<String>> {
        let link = format!("[Link \"{url}\"]");
        self.conn
            .query_row(
                "SELECT id FROM games WHERE source_url = ?1 OR instr(pgn, ?2) > 0 ORDER BY saved_at LIMIT 1",
                params![url, link],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)
    }

    /// Saves a game. A game from a chess.com URL that is already here gets the new analysis instead of a second entry.
    pub fn save_game(&self, g: NewGame) -> Result<Game> {
        let source = g.source_url.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
        if let Some(url) = &source {
            if let Some(id) = self.find_by_source(url)? {
                if let Some(result) = &g.result {
                    self.update_analysis(&id, result)?;
                }
                self.conn
                    .execute("UPDATE games SET source_url = ?2 WHERE id = ?1", params![id, url])
                    .map_err(db_err)?;
                return self.get_game(&id);
            }
        }
        // A folder deleted meanwhile: keep the game, unsorted.
        let folder = match g.folder_id.filter(|f| !f.is_empty()) {
            Some(f) if self.folder_exists(&f)? => Some(f),
            _ => None,
        };
        let id = new_id();
        let now = now_ms();
        let analysis = g.result.as_ref().map(Value::to_string);
        self.conn
            .execute(
                "INSERT INTO games (id, folder_id, name, pgn, white, black, date, source_url, saved_at, analysis, analyzed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    id, folder, g.name, g.pgn, g.white, g.black, g.date, source, now, analysis,
                    analysis.as_ref().map(|_| now)
                ],
            )
            .map_err(db_err)?;
        self.get_game(&id)
    }

    pub fn rename_game(&self, id: &str, name: &str) -> Result<()> {
        let n = self.conn.execute("UPDATE games SET name = ?2 WHERE id = ?1", params![id, name.trim()]).map_err(db_err)?;
        if n == 0 { Err("Game not found".into()) } else { Ok(()) }
    }

    pub fn delete_game(&self, id: &str) -> Result<()> {
        self.conn.execute("DELETE FROM games WHERE id = ?1", params![id]).map_err(db_err)?;
        Ok(())
    }

    pub fn update_analysis(&self, id: &str, result: &Value) -> Result<()> {
        let n = self
            .conn
            .execute(
                "UPDATE games SET analysis = ?2, analyzed_at = ?3 WHERE id = ?1",
                params![id, result.to_string(), now_ms()],
            )
            .map_err(db_err)?;
        if n == 0 { Err("Game not found".into()) } else { Ok(()) }
    }

    // ---------- repertoire ----------

    pub fn repertoire_list(&self, color: &str) -> Result<Vec<RepMove>> {
        check_color(color)?;
        let mut st = self
            .conn
            .prepare("SELECT id, fen, move, san, color, is_player_move, notes, added_at FROM repertoire WHERE color = ?1 ORDER BY added_at")
            .map_err(db_err)?;
        let rows = st.query_map(params![color], rep_from).map_err(db_err)?;
        rows.collect::<rusqlite::Result<_>>().map_err(db_err)
    }

    /// Adds a move, or replaces the one with the same position, move and colour.
    pub fn repertoire_add(&self, m: NewRepMove) -> Result<RepMove> {
        check_color(&m.color)?;
        let fen = fen_key(&m.fen);
        self.conn
            .execute(
                "INSERT INTO repertoire (id, fen, move, san, color, is_player_move, notes, added_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT (fen, move, color) DO UPDATE SET
                   san = excluded.san, is_player_move = excluded.is_player_move,
                   notes = excluded.notes, added_at = excluded.added_at",
                params![new_id(), fen, m.mv, m.san, m.color, m.is_player_move as i64, m.notes, now_ms()],
            )
            .map_err(db_err)?;
        self.conn
            .query_row(
                "SELECT id, fen, move, san, color, is_player_move, notes, added_at FROM repertoire WHERE fen = ?1 AND move = ?2 AND color = ?3",
                params![fen, m.mv, m.color],
                rep_from,
            )
            .map_err(db_err)
    }

    pub fn repertoire_delete(&self, fen: &str, mv: &str, color: &str) -> Result<()> {
        self.conn
            .execute(
                "DELETE FROM repertoire WHERE fen = ?1 AND move = ?2 AND color = ?3",
                params![fen_key(fen), mv, color],
            )
            .map_err(db_err)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn game(name: &str, pgn: &str, url: Option<&str>, result: Option<Value>) -> NewGame {
        NewGame {
            name: name.into(),
            pgn: pgn.into(),
            source_url: url.map(String::from),
            result,
            ..Default::default()
        }
    }

    #[test]
    fn saves_and_lists_games_newest_first_with_lite_listing() {
        let lib = Library::in_memory().unwrap();
        let a = lib.save_game(game("A", "1. e4 e5", None, Some(json!({"moves": [1, 2]})))).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(2));
        let b = lib.save_game(game("B", "1. d4 d5", None, None)).unwrap();
        let lite = lib.list_games(true).unwrap();
        assert_eq!(lite.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["B", "A"]);
        assert!(lite.iter().all(|g| g.result.is_none()));
        let full = lib.list_games(false).unwrap();
        assert_eq!(full[1].result, Some(json!({"moves": [1, 2]})));
        assert_eq!(lib.get_game(&a.id).unwrap().result, Some(json!({"moves": [1, 2]})));
        assert!(lib.get_game(&b.id).unwrap().result.is_none());
    }

    #[test]
    fn a_chess_com_game_is_kept_once_and_its_analysis_updated() {
        let lib = Library::in_memory().unwrap();
        let url = "https://www.chess.com/game/live/1";
        let first = lib.save_game(game("me vs you", "1. e4", Some(url), Some(json!({"v": 1})))).unwrap();
        let again = lib.save_game(game("renamed?", "1. e4", Some(url), Some(json!({"v": 2})))).unwrap();
        assert_eq!(first.id, again.id);
        assert_eq!(again.name, "me vs you");
        assert_eq!(again.result, Some(json!({"v": 2})));
        assert_eq!(lib.list_games(true).unwrap().len(), 1);
    }

    #[test]
    fn matches_an_older_save_by_its_pgn_link_header() {
        let lib = Library::in_memory().unwrap();
        let url = "https://www.chess.com/game/live/42";
        let old = lib.save_game(game("old", &format!("[Link \"{url}\"]\n\n1. e4"), None, None)).unwrap();
        let saved = lib.save_game(game("new", "1. e4", Some(url), Some(json!({"v": 1})))).unwrap();
        assert_eq!(saved.id, old.id);
        assert_eq!(saved.source_url.as_deref(), Some(url));
        assert_eq!(lib.list_games(true).unwrap().len(), 1);
    }

    #[test]
    fn deleting_a_folder_deletes_its_games_and_a_missing_folder_means_unsorted() {
        let lib = Library::in_memory().unwrap();
        let f = lib.create_folder("  Chess.com ").unwrap();
        assert_eq!(f.name, "Chess.com");
        let mut g = game("in folder", "1. e4", None, None);
        g.folder_id = Some(f.id.clone());
        lib.save_game(g).unwrap();
        let mut stray = game("stray", "1. d4", None, None);
        stray.folder_id = Some("gone".into());
        assert_eq!(lib.save_game(stray).unwrap().folder_id, None);
        lib.delete_folder(&f.id).unwrap();
        let left = lib.list_games(true).unwrap();
        assert_eq!(left.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["stray"]);
        assert!(lib.list_folders().unwrap().is_empty());
    }

    #[test]
    fn rename_and_delete_report_missing_games() {
        let lib = Library::in_memory().unwrap();
        let g = lib.save_game(game("x", "1. e4", None, None)).unwrap();
        lib.rename_game(&g.id, " y ").unwrap();
        assert_eq!(lib.get_game(&g.id).unwrap().name, "y");
        assert!(lib.rename_game("nope", "z").is_err());
        assert!(lib.update_analysis("nope", &json!({})).is_err());
        lib.delete_game(&g.id).unwrap();
        assert!(lib.get_game(&g.id).is_err());
    }

    #[test]
    fn repertoire_moves_are_keyed_by_position_move_and_colour() {
        let lib = Library::in_memory().unwrap();
        let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        let add = |san: &str, mine: bool| NewRepMove {
            fen: start.into(), mv: "e2e4".into(), san: san.into(), color: "white".into(), is_player_move: mine, notes: String::new(),
        };
        let a = lib.repertoire_add(add("e4", true)).unwrap();
        assert_eq!(a.fen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -");
        let b = lib.repertoire_add(add("e4!", false)).unwrap();
        assert_eq!(a.id, b.id);
        assert!(!b.is_player_move);
        assert_eq!(lib.repertoire_list("white").unwrap().len(), 1);
        assert!(lib.repertoire_list("black").unwrap().is_empty());
        assert!(lib.repertoire_list("green").is_err());
        lib.repertoire_delete(start, "e2e4", "white").unwrap();
        assert!(lib.repertoire_list("white").unwrap().is_empty());
    }

    #[test]
    fn json_shapes_match_the_frontend() {
        let lib = Library::in_memory().unwrap();
        let g = lib.save_game(game("x", "1. e4", Some("u"), None)).unwrap();
        let v = serde_json::to_value(&g).unwrap();
        assert!(v.get("folderId").is_some() && v.get("sourceUrl").is_some() && v.get("savedAt").is_some());
        assert!(v.get("result").is_none());
        let m: NewRepMove = serde_json::from_value(json!({"fen": "f", "move": "e2e4", "san": "e4", "color": "white", "isPlayerMove": false})).unwrap();
        assert!(!m.is_player_move && m.notes.is_empty());
        let r = lib.repertoire_add(m).unwrap();
        let rv = serde_json::to_value(&r).unwrap();
        assert_eq!(rv["move"], "e2e4");
        assert_eq!(rv["isPlayerMove"], false);
        let ng: NewGame = serde_json::from_value(json!({"name": "n", "pgn": "p", "folderId": null, "result": null})).unwrap();
        assert!(ng.result.is_none() && ng.folder_id.is_none());
    }
}
