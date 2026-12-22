use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchRecord {
    pub id: i64,
    pub timestamp: String,
    pub map_name: String,
    pub legend: String,
    pub rp_before: i64,
    pub rp_after: i64,
    pub rp_delta: i64,
    pub kills_delta: Option<i64>,
    #[serde(default)]
    pub screenshot_path: Option<String>,
    pub damage_delta: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewMatchRecord {
    pub timestamp: String,
    pub map_name: String,
    pub legend: String,
    pub rp_before: i64,
    pub rp_after: i64,
    pub rp_delta: i64,
    pub kills_delta: Option<i64>,
    #[serde(default)]
    pub screenshot_path: Option<String>,
    pub damage_delta: Option<i64>,
}

pub fn open_db(app_dir: &Path) -> Result<Connection, String> {
    fs::create_dir_all(app_dir).map_err(|e| e.to_string())?;
    let mut conn = Connection::open(app_dir.join("apex_studio.db")).map_err(|e| e.to_string())?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS matches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            map_name TEXT NOT NULL,
            legend TEXT NOT NULL,
            rp_before INTEGER NOT NULL,
            rp_after INTEGER NOT NULL,
            rp_delta INTEGER NOT NULL,
            kills_delta INTEGER,
            damage_delta INTEGER
        );",
    )
    .map_err(|e| e.to_string())?;
    let columns = {
        let mut stmt = tx.prepare("PRAGMA table_info(matches)").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(1)).map_err(|e| e.to_string())?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?
    };
    for (name, sql) in [
        ("screenshot_path", "ALTER TABLE matches ADD COLUMN screenshot_path TEXT"),
        ("platform", "ALTER TABLE matches ADD COLUMN platform TEXT NOT NULL DEFAULT 'legacy'"),
        ("uid", "ALTER TABLE matches ADD COLUMN uid TEXT NOT NULL DEFAULT ''"),
    ] {
        if !columns.iter().any(|col| col.eq_ignore_ascii_case(name)) {
            tx.execute(sql, []).map_err(|e| e.to_string())?;
        }
    }
    tx.execute("CREATE INDEX IF NOT EXISTS matches_player_id ON matches(platform, uid, id)", [])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(conn)
}

pub fn get_matches(
    conn: &Connection, platform: &str, uid: &str, limit: usize,
) -> Result<Vec<MatchRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta, screenshot_path
             FROM (
               SELECT id, timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta, screenshot_path
               FROM matches
               WHERE (?1 = '' AND ?2 = '') OR (platform = ?1 AND uid = ?2)
               ORDER BY id DESC LIMIT ?3
             ) ORDER BY id ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![platform.trim(), uid.trim(), limit as i64], |row| {
            Ok(MatchRecord {
                id: row.get(0)?,
                timestamp: row.get(1)?,
                map_name: row.get(2)?,
                legend: row.get(3)?,
                rp_before: row.get(4)?,
                rp_after: row.get(5)?,
                rp_delta: row.get(6)?,
                kills_delta: row.get(7)?,
                screenshot_path: row.get(9)?,
                damage_delta: row.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn insert_match(
    conn: &Connection, platform: &str, uid: &str, rec: &NewMatchRecord,
) -> Result<i64, String> {
    conn.execute(
        "INSERT INTO matches (timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta, platform, uid, screenshot_path)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            rec.timestamp,
            rec.map_name,
            rec.legend,
            rec.rp_before,
            rec.rp_after,
            rec.rp_delta,
            rec.kills_delta,
            rec.damage_delta,
            if platform.trim().is_empty() { "legacy" } else { platform.trim() },
            uid.trim(),
            rec.screenshot_path,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(conn.last_insert_rowid())
}

pub fn attach_match_screenshot(
    conn: &Connection, platform: &str, uid: &str, match_id: i64, filename: &str,
) -> Result<(), String> {
    let changed = conn.execute(
        "UPDATE matches SET screenshot_path = ?1 WHERE id = ?2 AND platform = ?3 AND uid = ?4",
        params![filename, match_id, platform.trim(), uid.trim()],
    ).map_err(|e| e.to_string())?;
    if changed != 1 { return Err("未找到该账号的对局".into()); }
    Ok(())
}

pub fn clear_matches(conn: &Connection, platform: &str, uid: &str) -> Result<usize, String> {
    conn.execute(
        "DELETE FROM matches WHERE platform = ?1 AND uid = ?2",
        params![platform.trim(), uid.trim()],
    )
    .map_err(|e| e.to_string())
}
