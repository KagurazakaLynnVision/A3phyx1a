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
pub struct TopLegendStat {
    pub name: String,
    pub icon: Option<String>,
    pub kills: Option<i64>,
    pub damage: Option<i64>,
    pub wins: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeasonBadgeInfo {
    pub name: String,
    pub season: Option<String>,
    pub tier: Option<String>,
    pub value: Option<i64>,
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
    pub rank_img: Option<String>,
    pub ranked_season: Option<String>,
    pub ladder_pos: Option<i64>,
    pub top_percent: Option<f64>,
    pub rp: i64,
    pub rp_delta: i64,
    pub state: String,
    pub party_full: Option<bool>,
    pub lobby_state: Option<String>,
    pub selected_legend: String,
    pub selected_legend_icon: Option<String>,
    pub trackers: Vec<PlayerTracker>,
    pub top_legends: Vec<TopLegendStat>,
    pub season_badges: Vec<SeasonBadgeInfo>,
    pub timestamp: String,
}

fn translate_rank(en: &str) -> String {
    match en {
        "Apex Predator" => "Apex 猎杀者",
        "Master" => "大师",
        "Diamond" => "钻石",
        "Platinum" => "铂金",
        "Gold" => "黄金",
        "Silver" => "白银",
        "Bronze" => "青铜",
        "Rookie" => "菜鸟",
        "Unranked" => "未定级",
        _ => en,
    }
    .to_string()
}

fn extract_legend_icon(node: &serde_json::Value) -> Option<String> {
    node["ImgAssets"]["icon"]
        .as_str()
        .or_else(|| node["imgAssets"]["icon"].as_str())
        .filter(|s| s.starts_with("https://"))
        .map(str::to_string)
}

fn extract_top_legends(d: &serde_json::Value) -> Vec<TopLegendStat> {
    let mut items: Vec<TopLegendStat> = Vec::new();
    let Some(map) = d["legends"]["all"].as_object() else {
        return items;
    };
    for (legend_name, node) in map {
        let mut kills: Option<i64> = None;
        let mut damage: Option<i64> = None;
        let mut wins: Option<i64> = None;
        if let Some(arr) = node["data"].as_array() {
            for t in arr {
                let key = t["key"].as_str().unwrap_or("").to_ascii_lowercase();
                let name = t["name"].as_str().unwrap_or("").to_ascii_lowercase();
                let val = t["value"].as_i64();
                if kills.is_none() && (key.contains("kill") || name.contains("kill")) {
                    kills = val;
                } else if damage.is_none() && (key.contains("damage") || name.contains("damage")) {
                    damage = val;
                } else if wins.is_none() && (key.contains("win") || name.contains("win")) {
                    wins = val;
                }
            }
        }
        if kills.unwrap_or(0) > 0 || damage.unwrap_or(0) > 0 || wins.unwrap_or(0) > 0 {
            items.push(TopLegendStat {
                name: legend_name.clone(),
                icon: extract_legend_icon(node),
                kills,
                damage,
                wins,
            });
        }
    }
    items.sort_by(|a, b| {
        b.kills
            .unwrap_or(-1)
            .cmp(&a.kills.unwrap_or(-1))
            .then_with(|| b.damage.unwrap_or(-1).cmp(&a.damage.unwrap_or(-1)))
    });
    items.truncate(3);
    items
}

fn extract_season_badges(d: &serde_json::Value) -> Vec<SeasonBadgeInfo> {
    let mut out = Vec::new();
    let Some(arr) = d["global"]["badges"].as_array() else {
        return out;
    };
    for b in arr {
        let Some(name) = b["name"].as_str() else {
            continue;
        };
        let low = name.to_ascii_lowercase();
        let has_season = low.contains("season") || low.contains("ranked");
        let tier = if low.contains("predator") {
            Some("predator".to_string())
        } else if low.contains("master") {
            Some("master".to_string())
        } else if low.contains("diamond") {
            Some("diamond".to_string())
        } else if low.contains("platinum") {
            Some("platinum".to_string())
        } else if low.contains("gold") {
            Some("gold".to_string())
        } else if low.contains("silver") {
            Some("silver".to_string())
        } else if low.contains("bronze") {
            Some("bronze".to_string())
        } else {
            None
        };
        if has_season && tier.is_some() {
            out.push(SeasonBadgeInfo {
                name: name.to_string(),
                season: None,
                tier,
                value: b["value"].as_i64(),
            });
        }
    }
    out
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

    let map_req = if !base.is_empty() {
        client.get(format!("{}/maprotation", base))
    } else {
        client
            .get("https://api.mozambiquehe.re/maprotation")
            .query(&[("version", "2"), ("auth", key)])
    };
    let srv_req = if !base.is_empty() {
        client.get(format!("{}/servers", base))
    } else {
        client
            .get("https://api.mozambiquehe.re/servers")
            .query(&[("auth", key)])
    };

    let map_resp = map_req
        .send()
        .await
        .map_err(|e| format!("地图轮换请求失败：{}", e.without_url()))?;
    if !map_resp.status().is_success() {
        return Err(format!("地图轮换接口返回 HTTP {}", map_resp.status()));
    }
    let md: serde_json::Value = map_resp.json().await.map_err(|e| e.to_string())?;

    let srv_resp = srv_req
        .send()
        .await
        .map_err(|e| format!("服务器状态请求失败：{}", e.without_url()))?;
    if !srv_resp.status().is_success() {
        return Err(format!("服务器状态接口返回 HTTP {}", srv_resp.status()));
    }
    let sd: serde_json::Value = srv_resp.json().await.map_err(|e| e.to_string())?;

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
        return Err(
            "尚未填入免费 ALS API Key，请在本页上方点击「免费获取 API Key」申请并粘贴保存后再查实时战绩。".to_string(),
        );
    }

    let trimmed_query = query.trim();
    if trimmed_query.is_empty() {
        return Err("玩家 ID 或 UID 不能为空".to_string());
    }
    let all_digits = trimmed_query.chars().all(|c| c.is_ascii_digit());
    let is_steam64 = all_digits && trimmed_query.len() == 17 && trimmed_query.starts_with("7656119");
    let is_uid = all_digits && trimmed_query.len() >= 6;
    let id_param = if is_uid { "uid" } else { "player" };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get("https://api.mozambiquehe.re/bridge")
        .query(&[(id_param, trimmed_query), ("platform", platform.trim()), ("auth", key)])
        .send()
        .await
        .map_err(|e| format!("战绩接口请求失败（请检查网络）：{}", e.without_url()))?;
    let status = resp.status();
    let body_text = resp.text().await.unwrap_or_default();
    let parsed_json: Result<serde_json::Value, _> = serde_json::from_str(&body_text);

    if !status.is_success() {
        let api_err = parsed_json
            .as_ref()
            .ok()
            .and_then(|v| v.get("Error").and_then(|e| e.as_str()))
            .unwrap_or("");
        if is_steam64 {
            return Err(format!(
                "ALS 接口返回 HTTP {}。你输入的是 17 位 Steam64 ID（{}），API 接口可能不支持直接查询 Steam64；请点右侧「在 ALS 官网直查」打开主页后，用页面显示的 EA 名称或 EA UID 重试。{}",
                status,
                trimmed_query,
                if api_err.is_empty() { String::new() } else { format!("（{}）", api_err) }
            ));
        }
        if status.as_u16() == 403 || status.as_u16() == 401 {
            return Err(format!(
                "ALS API Key 无效或已失效（HTTP {}），请重新核对 Key。",
                status
            ));
        }
        if status.as_u16() == 429 {
            return Err("ALS 接口请求过于频繁（HTTP 429），请稍等几秒再试。".to_string());
        }
        return Err(format!(
            "战绩接口返回 HTTP {}{}",
            status,
            if api_err.is_empty() { String::new() } else { format!("（{}）", api_err) }
        ));
    }

    let d: serde_json::Value = parsed_json.map_err(|e| format!("ALS 响应 JSON 解析失败：{}", e))?;
    if let Some(err_msg) = d.get("Error").and_then(|v| v.as_str()) {
        if is_steam64 {
            return Err(format!(
                "ALS 接口无法直接用 17 位 Steam64 ID（{}）返回数据：{}。请点右侧「在 ALS 官网直查」查看你的 EA 名称/UID 再查询。",
                trimmed_query, err_msg
            ));
        }
        return Err(format!("ALS 接口返回错误：{}", err_msg));
    }
    let rank_score = d["global"]["rank"]["rankScore"].as_i64().ok_or_else(|| {
        if is_steam64 {
            format!(
                "Steam64 ID（{}）未返回排位分数。请点右侧「在 ALS 官网直查」查看对应的 EA 名称或 EA UID 后再搜。",
                trimmed_query
            )
        } else {
            "ALS 响应缺少有效的排位分数（可能该账号未绑定/未完成排位或接口临时异常）。".to_string()
        }
    })?;

    let mut trackers = Vec::new();
    if let Some(arr) = d["legends"]["selected"]["data"].as_array() {
        for t in arr.iter().take(3) {
            trackers.push(PlayerTracker {
                name: t["name"].as_str().unwrap_or("追踪器").to_string(),
                value: t["value"].as_i64().unwrap_or(0),
            });
        }
    }

    let resolved_uid = d["global"]["uid"]
        .as_i64()
        .map(|x| x.to_string())
        .or_else(|| d["global"]["uid"].as_u64().map(|x| x.to_string()))
        .or_else(|| d["global"]["uid"].as_str().map(str::to_string))
        .unwrap_or_else(|| trimmed_query.to_string());

    let rank_obj = &d["global"]["rank"];
    let rank_img = rank_obj["rankImg"]
        .as_str()
        .filter(|s| s.starts_with("https://"))
        .map(str::to_string);
    let ranked_season = rank_obj["rankedSeason"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string);
    let ladder_pos = rank_obj["ladderPosPlatform"].as_i64().filter(|p| *p > 0);
    let top_percent = rank_obj["ALStopPercent"].as_f64().filter(|p| *p > 0.0);
    let party_full = d["realtime"]["partyFull"].as_i64().map(|v| v == 1);
    let lobby_state = d["realtime"]["lobbyState"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string);
    let selected_legend_icon = extract_legend_icon(&d["legends"]["selected"]);
    let top_legends = extract_top_legends(&d);
    let season_badges = extract_season_badges(&d);

    Ok(PlayerSearchResult {
        live: true,
        player: PlayerSnapshot {
            uid: resolved_uid,
            name: d["global"]["name"].as_str().unwrap_or(trimmed_query).to_string(),
            platform: platform.to_string(),
            level: d["global"]["level"].as_i64().unwrap_or(0),
            rank_name: translate_rank(rank_obj["rankName"].as_str().unwrap_or("Unranked")),
            rank_div: rank_obj["rankDiv"].as_i64().unwrap_or(0),
            rank_img,
            ranked_season,
            ladder_pos,
            top_percent,
            rp: rank_score,
            rp_delta: 0,
            state: if d["realtime"]["isInGame"].as_i64() == Some(1) {
                "inMatch".into()
            } else if d["realtime"]["isOnline"].as_i64() == Some(1) {
                "lobby".into()
            } else {
                "offline".into()
            },
            party_full,
            lobby_state,
            selected_legend: d["legends"]["selected"]["LegendName"]
                .as_str()
                .unwrap_or("Unknown")
                .to_string(),
            selected_legend_icon,
            trackers,
            top_legends,
            season_badges,
            timestamp: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        },
    })
}
