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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub teammates: Option<Vec<String>>,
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
    #[serde(default)]
    pub teammates: Option<Vec<String>>,
}

fn normalize_platform(platform: &str) -> &str {
    let p = platform.trim();
    if p.is_empty() { "legacy" } else { p }
}

pub fn normalize_teammates(list: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for raw in list {
        let name = raw.trim();
        if name.is_empty() {
            continue;
        }
        if !out.iter().any(|existing: &String| existing == name) {
            out.push(name.to_string());
            if out.len() >= 2 {
                break;
            }
        }
    }
    out
}

pub fn is_marker_map(map_name: &str) -> bool {
    matches!(map_name, "初始基准点" | "段位基线同步" | "赛季重置")
}

fn parse_teammates_json(raw: Option<String>) -> Option<Vec<String>> {
    raw.and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
}

pub fn init_schema(conn: &mut Connection) -> Result<(), String> {
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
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
        );
        CREATE TABLE IF NOT EXISTS active_squads (
            platform TEXT NOT NULL,
            uid TEXT NOT NULL,
            teammates_json TEXT NOT NULL DEFAULT '[]',
            PRIMARY KEY (platform, uid)
        );",
    )
    .map_err(|e| e.to_string())?;
    let columns = {
        let mut stmt = tx.prepare("PRAGMA table_info(matches)").map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|e| e.to_string())?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?
    };
    for (name, sql) in [
        ("screenshot_path", "ALTER TABLE matches ADD COLUMN screenshot_path TEXT"),
        ("platform", "ALTER TABLE matches ADD COLUMN platform TEXT NOT NULL DEFAULT 'legacy'"),
        ("uid", "ALTER TABLE matches ADD COLUMN uid TEXT NOT NULL DEFAULT ''"),
        ("teammates", "ALTER TABLE matches ADD COLUMN teammates TEXT"),
    ] {
        if !columns.iter().any(|col| col.eq_ignore_ascii_case(name)) {
            tx.execute(sql, []).map_err(|e| e.to_string())?;
        }
    }
    tx.execute(
        "CREATE INDEX IF NOT EXISTS matches_player_id ON matches(platform, uid, id)",
        [],
    )
    .map_err(|e| e.to_string())?;
    crate::pack_ledger::init_schema_in_tx(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn open_db(app_dir: &Path) -> Result<Connection, String> {
    fs::create_dir_all(app_dir).map_err(|e| e.to_string())?;
    let mut conn = Connection::open(app_dir.join("apex_studio.db")).map_err(|e| e.to_string())?;
    init_schema(&mut conn)?;
    Ok(conn)
}

pub fn get_active_squad(conn: &Connection, platform: &str, uid: &str) -> Result<Vec<String>, String> {
    let norm_platform = normalize_platform(platform);
    let norm_uid = uid.trim();
    let mut stmt = conn
        .prepare("SELECT teammates_json FROM active_squads WHERE platform = ?1 AND uid = ?2")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt
        .query(params![norm_platform, norm_uid])
        .map_err(|e| e.to_string())?;
    if let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let raw: String = row.get(0).map_err(|e| e.to_string())?;
        let parsed = serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default();
        return Ok(normalize_teammates(&parsed));
    }
    Ok(Vec::new())
}

pub fn set_active_squad(
    conn: &Connection,
    platform: &str,
    uid: &str,
    teammates: &[String],
) -> Result<Vec<String>, String> {
    let norm_platform = normalize_platform(platform);
    let norm_uid = uid.trim();
    let normalized = normalize_teammates(teammates);
    let json = serde_json::to_string(&normalized).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO active_squads (platform, uid, teammates_json)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(platform, uid) DO UPDATE SET teammates_json = excluded.teammates_json",
        params![norm_platform, norm_uid, json],
    )
    .map_err(|e| e.to_string())?;
    Ok(normalized)
}

pub fn set_match_teammates(
    conn: &Connection,
    platform: &str,
    uid: &str,
    match_id: i64,
    teammates: &[String],
) -> Result<Vec<String>, String> {
    let norm_platform = normalize_platform(platform);
    let norm_uid = uid.trim();
    let normalized = normalize_teammates(teammates);
    let json = serde_json::to_string(&normalized).map_err(|e| e.to_string())?;
    let changed = conn
        .execute(
            "UPDATE matches SET teammates = ?1 WHERE id = ?2 AND platform = ?3 AND uid = ?4",
            params![json, match_id, norm_platform, norm_uid],
        )
        .map_err(|e| e.to_string())?;
    if changed != 1 {
        return Err("未找到该账号的对局".into());
    }
    Ok(normalized)
}

pub fn get_last_rp(conn: &Connection, platform: &str, uid: &str) -> Result<Option<i64>, String> {
    let norm_platform = normalize_platform(platform);
    let norm_uid = uid.trim();
    let mut stmt = conn
        .prepare(
            "SELECT rp_after FROM matches
             WHERE platform = ?1 AND uid = ?2
             ORDER BY id DESC LIMIT 1",
        )
        .map_err(|e| e.to_string())?;
    let mut rows = stmt
        .query(params![norm_platform, norm_uid])
        .map_err(|e| e.to_string())?;
    if let Some(row) = rows.next().map_err(|e| e.to_string())? {
        return Ok(Some(row.get(0).map_err(|e| e.to_string())?));
    }
    Ok(None)
}

pub fn get_matches(
    conn: &Connection,
    platform: &str,
    uid: &str,
    limit: usize,
) -> Result<Vec<MatchRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta, screenshot_path, teammates
             FROM (
               SELECT id, timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta, screenshot_path, teammates
               FROM matches
               WHERE (?1 = '' AND ?2 = '') OR (platform = ?1 AND uid = ?2)
               ORDER BY id DESC LIMIT ?3
             ) ORDER BY id ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![platform.trim(), uid.trim(), limit as i64], |row| {
            let teammates_raw: Option<String> = row.get(10)?;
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
                teammates: parse_teammates_json(teammates_raw),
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
    conn: &Connection,
    platform: &str,
    uid: &str,
    rec: &NewMatchRecord,
) -> Result<i64, String> {
    let norm_platform = normalize_platform(platform);
    let norm_uid = uid.trim();
    let stamped = if is_marker_map(&rec.map_name) {
        Vec::new()
    } else if let Some(explicit) = &rec.teammates {
        normalize_teammates(explicit)
    } else {
        get_active_squad(conn, norm_platform, norm_uid)?
    };
    let teammates_json = serde_json::to_string(&stamped).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO matches (timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta, platform, uid, screenshot_path, teammates)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            rec.timestamp,
            rec.map_name,
            rec.legend,
            rec.rp_before,
            rec.rp_after,
            rec.rp_delta,
            rec.kills_delta,
            rec.damage_delta,
            norm_platform,
            norm_uid,
            rec.screenshot_path,
            teammates_json,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(conn.last_insert_rowid())
}

/// Atomically checks the latest persisted row for `(platform, uid)` inside an IMMEDIATE transaction,
/// skips inserting if `last.rp_after == rec.rp_after` (preventing manual/search writes and background
/// tracker polls from double-recording the exact same RP delta), and stamps the account's active
/// fixed squad onto real matches once at insert time.
pub fn insert_match_if_changed(
    conn: &mut Connection,
    platform: &str,
    uid: &str,
    rec: &NewMatchRecord,
) -> Result<Option<i64>, String> {
    let norm_platform = normalize_platform(platform);
    let norm_uid = uid.trim();
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let last_rp_after: Option<i64> = {
        let mut stmt = tx
            .prepare(
                "SELECT rp_after FROM matches
                 WHERE platform = ?1 AND uid = ?2
                 ORDER BY id DESC LIMIT 1",
            )
            .map_err(|e| e.to_string())?;
        let mut rows = stmt
            .query(params![norm_platform, norm_uid])
            .map_err(|e| e.to_string())?;
        if let Some(row) = rows.next().map_err(|e| e.to_string())? {
            Some(row.get(0).map_err(|e| e.to_string())?)
        } else {
            None
        }
    };

    if let Some(last_rp) = last_rp_after {
        if last_rp == rec.rp_after || rec.map_name == "初始基准点" {
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(None);
        }
    }

    let is_manual_snapshot = rec.map_name == "手动快照";
    let actual_before = last_rp_after.unwrap_or(rec.rp_before);
    let actual_delta = rec.rp_after - actual_before;
    let map_name = if !is_manual_snapshot
        && !is_marker_map(&rec.map_name)
        && actual_delta.abs() > 600
    {
        "赛季重置"
    } else {
        rec.map_name.as_str()
    };

    let stamped_teammates = if is_marker_map(map_name) {
        Vec::new()
    } else if let Some(explicit) = &rec.teammates {
        normalize_teammates(explicit)
    } else {
        let mut stmt = tx
            .prepare("SELECT teammates_json FROM active_squads WHERE platform = ?1 AND uid = ?2")
            .map_err(|e| e.to_string())?;
        let mut rows = stmt
            .query(params![norm_platform, norm_uid])
            .map_err(|e| e.to_string())?;
        if let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let raw: String = row.get(0).map_err(|e| e.to_string())?;
            let parsed = serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default();
            normalize_teammates(&parsed)
        } else {
            Vec::new()
        }
    };
    let teammates_json = serde_json::to_string(&stamped_teammates).map_err(|e| e.to_string())?;

    tx.execute(
        "INSERT INTO matches (timestamp, map_name, legend, rp_before, rp_after, rp_delta, kills_delta, damage_delta, platform, uid, screenshot_path, teammates)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            rec.timestamp,
            map_name,
            rec.legend,
            actual_before,
            rec.rp_after,
            actual_delta,
            rec.kills_delta,
            rec.damage_delta,
            norm_platform,
            norm_uid,
            rec.screenshot_path,
            teammates_json,
        ],
    )
    .map_err(|e| e.to_string())?;
    let id = tx.last_insert_rowid();
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Some(id))
}

pub fn attach_match_screenshot(
    conn: &Connection,
    platform: &str,
    uid: &str,
    match_id: i64,
    filename: &str,
) -> Result<(), String> {
    let changed = conn
        .execute(
            "UPDATE matches SET screenshot_path = ?1 WHERE id = ?2 AND platform = ?3 AND uid = ?4",
            params![filename, match_id, platform.trim(), uid.trim()],
        )
        .map_err(|e| e.to_string())?;
    if changed != 1 {
        return Err("未找到该账号的对局".into());
    }
    Ok(())
}

pub fn clear_matches(conn: &Connection, platform: &str, uid: &str) -> Result<usize, String> {
    conn.execute(
        "DELETE FROM matches WHERE platform = ?1 AND uid = ?2",
        params![platform.trim(), uid.trim()],
    )
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_db() -> Connection {
        let mut conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&mut conn).expect("init_schema");
        conn
    }

    fn mk_record(map_name: &str, rp_before: i64, rp_after: i64) -> NewMatchRecord {
        NewMatchRecord {
            timestamp: "2026-12-28 20:00".to_string(),
            map_name: map_name.to_string(),
            legend: "Ash".to_string(),
            rp_before,
            rp_after,
            rp_delta: rp_after - rp_before,
            kills_delta: None,
            screenshot_path: None,
            damage_delta: None,
            teammates: None,
        }
    }

    #[test]
    fn insert_time_auto_tagging_handles_multiple_matches_and_excludes_markers() {
        let mut conn = mem_db();
        set_active_squad(&conn, "PC", "1001", &["Alice".into(), "Bob".into()]).unwrap();

        // Baseline row must NOT be tagged
        let b_id = insert_match_if_changed(&mut conn, "PC", "1001", &mk_record("初始基准点", 10000, 10000))
            .unwrap()
            .unwrap();
        // Two consecutive matches recorded while UI is unmounted / hidden must BOTH be tagged
        let m1 = insert_match_if_changed(&mut conn, "PC", "1001", &mk_record("排位对局", 10000, 10120))
            .unwrap()
            .unwrap();
        let m2 = insert_match_if_changed(&mut conn, "PC", "1001", &mk_record("排位对局", 10120, 10075))
            .unwrap()
            .unwrap();

        let rows = get_matches(&conn, "PC", "1001", 20).unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].id, b_id);
        assert_eq!(rows[0].teammates, Some(Vec::<String>::new()));
        assert_eq!(rows[1].id, m1);
        assert_eq!(rows[1].teammates, Some(vec!["Alice".to_string(), "Bob".to_string()]));
        assert_eq!(rows[2].id, m2);
        assert_eq!(rows[2].teammates, Some(vec!["Alice".to_string(), "Bob".to_string()]));
    }

    #[test]
    fn enabling_active_squad_does_not_retroactively_tag_and_manual_untag_persists() {
        let mut conn = mem_db();
        insert_match_if_changed(&mut conn, "PC", "1001", &mk_record("初始基准点", 10000, 10000)).unwrap();
        let pre_id = insert_match_if_changed(&mut conn, "PC", "1001", &mk_record("排位对局", 10000, 10150))
            .unwrap()
            .unwrap();

        // Enable fixed squad AFTER pre_id was recorded
        set_active_squad(&conn, "PC", "1001", &["Alice".into()]).unwrap();
        let post_id = insert_match_if_changed(&mut conn, "PC", "1001", &mk_record("排位对局", 10150, 10200))
            .unwrap()
            .unwrap();

        let rows = get_matches(&conn, "PC", "1001", 20).unwrap();
        let pre = rows.iter().find(|r| r.id == pre_id).unwrap();
        let post = rows.iter().find(|r| r.id == post_id).unwrap();
        assert_eq!(pre.teammates, Some(Vec::<String>::new()));
        assert_eq!(post.teammates, Some(vec!["Alice".to_string()]));

        // Manual untag persists and is never overwritten
        set_match_teammates(&conn, "PC", "1001", post_id, &[]).unwrap();
        let reloaded = get_matches(&conn, "PC", "1001", 20).unwrap();
        assert_eq!(
            reloaded.iter().find(|r| r.id == post_id).unwrap().teammates,
            Some(Vec::<String>::new())
        );
    }

    #[test]
    fn active_squad_is_isolated_per_account() {
        let mut conn = mem_db();
        set_active_squad(&conn, "PC", "A", &["Alice".into()]).unwrap();
        insert_match_if_changed(&mut conn, "PC", "A", &mk_record("排位对局", 10000, 10100)).unwrap();
        insert_match_if_changed(&mut conn, "PC", "B", &mk_record("排位对局", 8000, 8090)).unwrap();

        let rows_a = get_matches(&conn, "PC", "A", 20).unwrap();
        let rows_b = get_matches(&conn, "PC", "B", 20).unwrap();
        assert_eq!(rows_a[0].teammates, Some(vec!["Alice".to_string()]));
        assert_eq!(rows_b[0].teammates, Some(Vec::<String>::new()));
    }

    #[test]
    fn manual_snapshot_with_unchanged_rp_is_deduplicated() {
        let mut conn = mem_db();
        let first = insert_match_if_changed(&mut conn, "PC", "1001", &mk_record("手动快照", 10000, 10185)).unwrap();
        let dup = insert_match_if_changed(&mut conn, "PC", "1001", &mk_record("手动快照", 10185, 10185)).unwrap();
        assert!(first.is_some());
        assert_eq!(dup, None);
        assert_eq!(get_matches(&conn, "PC", "1001", 20).unwrap().len(), 1);
    }
}
