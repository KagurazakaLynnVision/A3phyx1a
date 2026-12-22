use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapRotationEntry {
    pub mode: String,
    pub current_map: String,
    pub current_map_en: String,
    pub next_map: String,
    pub next_map_en: String,
    pub remaining_seconds: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatusEntry {
    pub region: String,
    pub group: String,
    pub status: String,
    pub response_time_ms: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapAndServersResult {
    pub maps: Vec<MapRotationEntry>,
    pub servers: Vec<ServerStatusEntry>,
    pub live: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerTracker {
    pub name: String,
    pub value: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSnapshot {
    pub uid: String,
    pub name: String,
    pub platform: String,
    pub level: i64,
    pub rank_name: String,
    pub rank_div: i64,
    pub rp: i64,
    pub rp_delta: i64,
    pub state: String,
    pub selected_legend: String,
    pub trackers: Vec<PlayerTracker>,
    pub timestamp: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSearchResult {
    pub player: PlayerSnapshot,
    pub live: bool,
}

fn translate_map(name: &str) -> String {
    match name {
        "World's Edge" => "世界尽头",
        "Storm Point" => "风暴点",
        "Olympus" => "奥林匹斯",
        "Broken Moon" => "破碎月球",
        "Kings Canyon" => "诸王峡谷",
        "E-District" => "电流区",
        "Skull Town" => "骷髅镇",
        _ => name,
    }
    .to_string()
}

pub async fn fetch_map_and_servers(
    api_key: &str,
    worker_url: &str,
) -> Result<MapAndServersResult, String> {
    let base = worker_url.trim().trim_end_matches('/');
    let key = api_key.trim();
    if base.is_empty() && key.is_empty() {
        return Ok(MapAndServersResult {
            live: false,
            maps: vec![
                MapRotationEntry {
                    mode: "匹配模式".into(),
                    current_map: "世界尽头".into(),
                    current_map_en: "World's Edge".into(),
                    next_map: "风暴点".into(),
                    next_map_en: "Storm Point".into(),
                    remaining_seconds: 3167,
                },
                MapRotationEntry {
                    mode: "排位模式".into(),
                    current_map: "电流区".into(),
                    current_map_en: "E-District".into(),
                    next_map: "世界尽头".into(),
                    next_map_en: "World's Edge".into(),
                    remaining_seconds: 3167,
                },
            ],
            servers: vec![
                ServerStatusEntry {
                    region: "Tokyo (东京)".into(),
                    group: "Apex 匹配".into(),
                    status: "UP".into(),
                    response_time_ms: 48,
                },
                ServerStatusEntry {
                    region: "Singapore (新加坡)".into(),
                    group: "Apex 匹配".into(),
                    status: "UP".into(),
                    response_time_ms: 62,
                },
            ],
        });
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;

    let map_url = if !base.is_empty() {
        format!("{}/maprotation", base)
    } else {
        format!("https://api.mozambiquehe.re/maprotation?version=2&auth={}", key)
    };
    let srv_url = if !base.is_empty() {
        format!("{}/servers", base)
    } else {
        format!("https://api.mozambiquehe.re/servers?auth={}", key)
    };

    let md: serde_json::Value = client
        .get(&map_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let sd: serde_json::Value = client
        .get(&srv_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let mut maps = Vec::new();
    for (field, label) in [
        ("battle_royale", "匹配模式"),
        ("ranked", "排位模式"),
        ("ltm", "混战 / 限时模式"),
    ] {
        let cur_en = md[field]["current"]["map"].as_str().unwrap_or("Unknown");
        let nxt_en = md[field]["next"]["map"].as_str().unwrap_or("Unknown");
        let rem = md[field]["current"]["remainingSecs"].as_i64().unwrap_or(0);
        maps.push(MapRotationEntry {
            mode: label.into(),
            current_map: translate_map(cur_en),
            current_map_en: cur_en.into(),
            next_map: translate_map(nxt_en),
            next_map_en: nxt_en.into(),
            remaining_seconds: rem,
        });
    }

    let mut servers = Vec::new();
    for (field, group) in [
        ("EA_accounts", "EA 登录"),
        ("ApexOauth_Steam", "Apex 匹配"),
        ("ApexOauth_Crossplay", "跨平台"),
    ] {
        if let Some(obj) = sd[field].as_object() {
            for (region, v) in obj {
                let status = v["Status"].as_str().unwrap_or("DOWN").to_string();
                let rt = v["ResponseTime"].as_i64().unwrap_or(0);
                servers.push(ServerStatusEntry {
                    region: region.clone(),
                    group: group.into(),
                    status,
                    response_time_ms: rt,
                });
            }
        }
    }

    Ok(MapAndServersResult {
        maps,
        servers,
        live: true,
    })
}

pub async fn search_player(
    query: &str,
    platform: &str,
    api_key: &str,
) -> Result<PlayerSearchResult, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Ok(PlayerSearchResult {
            live: false,
            player: PlayerSnapshot {
                uid: query.to_string(),
                name: query.to_string(),
                platform: platform.to_string(),
                level: 619,
                rank_name: "铂金".into(),
                rank_div: 2,
                rp: 10320,
                rp_delta: 103,
                state: "lobby".into(),
                selected_legend: "Ash (艾什)".into(),
                trackers: vec![
                    PlayerTracker { name: "击杀数".into(), value: 1248 },
                    PlayerTracker { name: "伤害量".into(), value: 408935 },
                    PlayerTracker { name: "胜场数".into(), value: 0 },
                ],
                timestamp: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
            },
        });
    }

    let is_uid = query.chars().all(|c| c.is_ascii_digit()) && query.len() >= 6;
    let param = if is_uid {
        format!("uid={}", query)
    } else {
        format!("player={}", query)
    };
    let url = format!(
        "https://api.mozambiquehe.re/bridge?{}&platform={}&auth={}",
        param, platform, key
    );

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;
    let d: serde_json::Value = client
        .get(&url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let mut trackers = Vec::new();
    if let Some(arr) = d["legends"]["selected"]["data"].as_array() {
        for t in arr.iter().take(3) {
            trackers.push(PlayerTracker {
                name: t["name"].as_str().unwrap_or("追踪器").to_string(),
                value: t["value"].as_i64().unwrap_or(0),
            });
        }
    }

    Ok(PlayerSearchResult {
        live: true,
        player: PlayerSnapshot {
            uid: d["global"]["uid"]
                .as_i64()
                .map(|x| x.to_string())
                .unwrap_or_else(|| query.to_string()),
            name: d["global"]["name"].as_str().unwrap_or(query).to_string(),
            platform: platform.to_string(),
            level: d["global"]["level"].as_i64().unwrap_or(0),
            rank_name: d["global"]["rank"]["rankName"]
                .as_str()
                .unwrap_or("Unranked")
                .to_string(),
            rank_div: d["global"]["rank"]["rankDiv"].as_i64().unwrap_or(0),
            rp: d["global"]["rank"]["rankScore"].as_i64().unwrap_or(0),
            rp_delta: 0,
            state: if d["realtime"]["isInGame"].as_i64() == Some(1) {
                "inMatch".into()
            } else if d["realtime"]["isOnline"].as_i64() == Some(1) {
                "lobby".into()
            } else {
                "offline".into()
            },
            selected_legend: d["legends"]["selected"]["LegendName"]
                .as_str()
                .unwrap_or("Unknown")
                .to_string(),
            trackers,
            timestamp: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        },
    })
}
