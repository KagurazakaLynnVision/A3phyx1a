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
    pub damage_delta: Option<i64>,
}

fn open_db(app_dir: &Path) -> Result<Connection, String> {
    fs::create_dir_all(app_dir).map_err(|e| e.to_string())?;
    let conn = Connection::open(app_dir.join("apex_studio.db")).map_err(|e| e.to_string())?;
    conn.execute_batch(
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
    Ok(conn)
}

pub fn list_matches(app_dir: &Path) -> Result<Vec<MatchRecord>, String> {
    let conn = open_db(app_dir)?;
    let mut stmt = conn
        .prepare(
            "SELECT id, timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta
             FROM (
               SELECT id, timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta
               FROM matches ORDER BY id DESC LIMIT 200
             ) ORDER BY id ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(MatchRecord {
                id: row.get(0)?,
                timestamp: row.get(1)?,
                map_name: row.get(2)?,
                legend: row.get(3)?,
                rp_before: row.get(4)?,
                rp_after: row.get(5)?,
                rp_delta: row.get(6)?,
                kills_delta: row.get(7)?,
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

pub fn insert_match(app_dir: &Path, rec: &NewMatchRecord) -> Result<(), String> {
    let conn = open_db(app_dir)?;
    conn.execute(
        "INSERT INTO matches (timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            rec.timestamp,
            rec.map_name,
            rec.legend,
            rec.rp_before,
            rec.rp_after,
            rec.rp_delta,
            rec.kills_delta,
            rec.damage_delta,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
