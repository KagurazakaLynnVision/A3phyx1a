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
    pub source_mode: String,
    pub cache_state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fetched_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_age_sec: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub countdown_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_fetched_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_sec: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_retry_paused: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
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

#[derive(Debug, PartialEq, Eq)]
enum AlsMapServerSource {
    CustomProxy(String),
    PersonalKey(String),
    SharedProxy(String),
    Demo,
}

impl AlsMapServerSource {
    fn mode_label(&self) -> &'static str {
        match self {
            AlsMapServerSource::CustomProxy(_) => "custom-proxy",
            AlsMapServerSource::PersonalKey(_) => "personal-key",
            AlsMapServerSource::SharedProxy(_) => "shared-proxy",
            AlsMapServerSource::Demo => "demo",
        }
    }
}

const MAX_AUTO_RETRY_AFTER_SEC: u64 = 3600;
const MAX_TIMESTAMP_LEN: usize = 64;

#[derive(Debug, PartialEq, Eq)]
enum ParsedRetryAfter {
    None,
    Valid(u64),
    Excessive,
}

fn normalize_rfc3339_timestamp(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_TIMESTAMP_LEN {
        return None;
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let parsed = chrono::DateTime::parse_from_rfc3339(trimmed).ok()?;
    Some(
        parsed
            .with_timezone(&chrono::Utc)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
    )
}

fn normalize_proxy_base_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    if trimmed.contains('?') || trimmed.contains('#') {
        return None;
    }
    let rest = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))?;
    let raw_authority = rest.split('/').next().unwrap_or("");
    if raw_authority.is_empty() || raw_authority.contains('@') {
        return None;
    }

    let parsed = reqwest::Url::parse(trimmed).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    if !parsed.has_host() || parsed.host_str().map(str::is_empty).unwrap_or(true) {
        return None;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return None;
    }

    let origin = parsed.origin().ascii_serialization();
    if origin == "null" || origin.is_empty() {
        return None;
    }
    let path = parsed.path().trim_end_matches('/');
    Some(format!("{}{}", origin, path))
}

fn resolve_map_server_source(
    api_key: &str,
    worker_url: &str,
    shared_proxy_url: &str,
) -> AlsMapServerSource {
    if let Some(custom) = normalize_proxy_base_url(worker_url) {
        return AlsMapServerSource::CustomProxy(custom);
    }
    let key = api_key.trim();
    if !key.is_empty() {
        return AlsMapServerSource::PersonalKey(key.to_string());
    }
    if let Some(shared) = normalize_proxy_base_url(shared_proxy_url) {
        return AlsMapServerSource::SharedProxy(shared);
    }
    AlsMapServerSource::Demo
}

fn compute_cache_age_secs(fetched_at: Option<&str>, now: chrono::DateTime<chrono::Utc>) -> i64 {
    let Some(normalized) = normalize_rfc3339_timestamp(fetched_at) else {
        return 0;
    };
    let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(&normalized) else {
        return 0;
    };
    let delta = now.signed_duration_since(parsed.with_timezone(&chrono::Utc));
    delta.num_seconds().max(0)
}

fn remaining_from_server_age(
    duration_sec: i64,
    server_age_sec: i64,
    elapsed_monotonic_sec: i64,
) -> Option<i64> {
    if duration_sec < 0 || server_age_sec < 0 || elapsed_monotonic_sec < 0 {
        return None;
    }
    Some(
        duration_sec
            .saturating_sub(server_age_sec)
            .saturating_sub(elapsed_monotonic_sec)
            .max(0),
    )
}

fn parse_server_age_secs(raw: Option<&str>) -> Option<i64> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || !trimmed.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    trimmed.parse::<i64>().ok().filter(|&v| v >= 0)
}

fn resolve_countdown_source(server_age_sec: Option<i64>, fetched_at: Option<&str>) -> &'static str {
    if server_age_sec.is_some() {
        "server-age"
    } else if fetched_at.is_some() {
        "fetched-at-fallback"
    } else {
        "raw-remaining"
    }
}

fn adjust_remaining_secs_with_age(
    raw_remaining: i64,
    fetched_at: Option<&str>,
    now: chrono::DateTime<chrono::Utc>,
    server_age_sec: Option<i64>,
    elapsed_monotonic_sec: i64,
) -> i64 {
    if raw_remaining <= 0 {
        return 0;
    }
    if let Some(age) = server_age_sec {
        if let Some(rem) = remaining_from_server_age(raw_remaining, age, elapsed_monotonic_sec) {
            return rem;
        }
    }
    (raw_remaining - compute_cache_age_secs(fetched_at, now)).max(0)
}


fn parse_retry_after_str_at(raw: &str, now: chrono::DateTime<chrono::Utc>) -> ParsedRetryAfter {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return ParsedRetryAfter::None;
    }
    if trimmed.chars().all(|c| c.is_ascii_digit()) {
        return match trimmed.parse::<u64>() {
            Ok(0) => ParsedRetryAfter::None,
            Ok(n) if n > MAX_AUTO_RETRY_AFTER_SEC => ParsedRetryAfter::Excessive,
            Ok(n) => ParsedRetryAfter::Valid(n),
            Err(_) => ParsedRetryAfter::Excessive,
        };
    }
    let mut parts = trimmed.split('.');
    if let (Some(int_part), Some(frac_part), None) = (parts.next(), parts.next(), parts.next()) {
        if !int_part.is_empty()
            && !frac_part.is_empty()
            && int_part.chars().all(|c| c.is_ascii_digit())
            && frac_part.chars().all(|c| c.is_ascii_digit())
        {
            let has_nonzero_frac = frac_part.chars().any(|c| c != '0');
            return match int_part.parse::<u64>() {
                Ok(n) => {
                    let sec = if has_nonzero_frac { n.saturating_add(1) } else { n };
                    if sec == 0 {
                        ParsedRetryAfter::None
                    } else if sec > MAX_AUTO_RETRY_AFTER_SEC {
                        ParsedRetryAfter::Excessive
                    } else {
                        ParsedRetryAfter::Valid(sec)
                    }
                }
                Err(_) => ParsedRetryAfter::Excessive,
            };
        }
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc2822(trimmed) {
        let delta_ms = dt
            .with_timezone(&chrono::Utc)
            .signed_duration_since(now)
            .num_milliseconds();
        if delta_ms <= 0 {
            return ParsedRetryAfter::None;
        }
        let sec = (delta_ms as u64).saturating_add(999) / 1000;
        return if sec > MAX_AUTO_RETRY_AFTER_SEC {
            ParsedRetryAfter::Excessive
        } else {
            ParsedRetryAfter::Valid(sec)
        };
    }
    ParsedRetryAfter::None
}

fn parse_retry_after_json_at(
    val: &serde_json::Value,
    now: chrono::DateTime<chrono::Utc>,
) -> ParsedRetryAfter {
    if let Some(s) = val.as_str() {
        return parse_retry_after_str_at(s, now);
    }
    if let Some(n) = val.as_u64() {
        if n == 0 {
            return ParsedRetryAfter::None;
        }
        return if n > MAX_AUTO_RETRY_AFTER_SEC {
            ParsedRetryAfter::Excessive
        } else {
            ParsedRetryAfter::Valid(n)
        };
    }
    if let Some(f) = val.as_f64() {
        if f.is_nan() || f <= 0.0 {
            return ParsedRetryAfter::None;
        }
        if !f.is_finite() || f > MAX_AUTO_RETRY_AFTER_SEC as f64 {
            return ParsedRetryAfter::Excessive;
        }
        let sec = f.ceil() as u64;
        return if sec > MAX_AUTO_RETRY_AFTER_SEC {
            ParsedRetryAfter::Excessive
        } else {
            ParsedRetryAfter::Valid(sec)
        };
    }
    ParsedRetryAfter::None
}

fn sanitize_als_error_response(
    status: u16,
    cache_state_hdr: Option<&str>,
    retry_after_hdr: Option<&str>,
    last_fetched_at_hdr: Option<&str>,
    body: Option<&serde_json::Value>,
) -> (String, String, Option<u64>, Option<bool>, Option<String>) {
    sanitize_als_error_response_at(
        status,
        cache_state_hdr,
        retry_after_hdr,
        last_fetched_at_hdr,
        body,
        chrono::Utc::now(),
    )
}

fn sanitize_als_error_response_at(
    status: u16,
    cache_state_hdr: Option<&str>,
    retry_after_hdr: Option<&str>,
    last_fetched_at_hdr: Option<&str>,
    body: Option<&serde_json::Value>,
    now: chrono::DateTime<chrono::Utc>,
) -> (String, String, Option<u64>, Option<bool>, Option<String>) {
    let raw_state = cache_state_hdr
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| body.and_then(|v| v.get("cacheState")).and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_ascii_lowercase();
    let cache_state = if raw_state == "expired" {
        "expired".to_string()
    } else {
        "unavailable".to_string()
    };

    let header_retry = retry_after_hdr
        .map(|raw| parse_retry_after_str_at(raw, now))
        .unwrap_or(ParsedRetryAfter::None);
    let parsed_retry = if header_retry != ParsedRetryAfter::None {
        header_retry
    } else {
        body.and_then(|v| v.get("retryAfter"))
            .map(|val| parse_retry_after_json_at(val, now))
            .unwrap_or(ParsedRetryAfter::None)
    };

    let last_fetched_at = normalize_rfc3339_timestamp(last_fetched_at_hdr).or_else(|| {
        normalize_rfc3339_timestamp(
            body.and_then(|v| v.get("lastFetchedAt")).and_then(|v| v.as_str()),
        )
    });

    if parsed_retry == ParsedRetryAfter::Excessive {
        let msg = if cache_state == "expired" {
            "ALS 缓存已过期，上游返回异常限流等待时长，已暂停自动重试，请稍后手动刷新".to_string()
        } else {
            "ALS 上游返回异常限流等待时长，已暂停自动重试，请稍后手动刷新".to_string()
        };
        let final_state = if matches!(status, 429 | 503) {
            cache_state
        } else {
            "unavailable".to_string()
        };
        return (msg, final_state, None, Some(true), last_fetched_at);
    }

    let retry_after_sec = match parsed_retry {
        ParsedRetryAfter::Valid(sec) => Some(sec),
        _ => None,
    };

    let retry_hint = match retry_after_sec {
        Some(sec) => format!("，约 {} 秒后重试", sec),
        None => "，请稍后重试".to_string(),
    };

    let message = match status {
        429 | 503 if cache_state == "expired" => {
            format!("ALS 缓存已过期，当前服务限流或暂不可用{}", retry_hint)
        }
        429 | 503 => {
            format!("ALS 请求过于频繁或共享服务暂不可用{}", retry_hint)
        }
        401 | 403 => "ALS 鉴权失败或来源未授权，请检查个人 Key 或代理配置".to_string(),
        _ => "地图或服务器请求失败，请检查网络、ALS Key 或代理状态".to_string(),
    };

    (message, cache_state, retry_after_sec, None, last_fetched_at)
}

fn header_str<'a>(headers: &'a reqwest::header::HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

pub async fn fetch_map_and_servers(
    api_key: &str,
    worker_url: &str,
    shared_proxy_url: &str,
) -> Result<MapAndServersResult, String> {
    let source = resolve_map_server_source(api_key, worker_url, shared_proxy_url);
    let source_mode = source.mode_label().to_string();

    if matches!(source, AlsMapServerSource::Demo) {
        return Ok(MapAndServersResult {
            live: false,
            source_mode,
            cache_state: "unavailable".into(),
            fetched_at: None,
            server_age_sec: None,
            countdown_source: None,
            last_fetched_at: None,
            retry_after_sec: None,
            auto_retry_paused: None,
            error: None,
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
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "HTTP 客户端初始化失败".to_string())?;

    if let AlsMapServerSource::PersonalKey(key) = &source {
        match try_consume_direct_als_budget(key, 2) {
            DirectAlsBudgetOutcome::Allowed => {}
            DirectAlsBudgetOutcome::AutoRetryPaused => {
                return Ok(MapAndServersResult {
                    maps: vec![],
                    servers: vec![],
                    live: false,
                    source_mode,
                    cache_state: "unavailable".into(),
                    fetched_at: None,
                    server_age_sec: None,
                    countdown_source: None,
                    last_fetched_at: None,
                    retry_after_sec: None,
                    auto_retry_paused: Some(true),
                    error: Some("ALS 上游返回异常限流等待时长，已暂停自动重试，请稍后手动刷新".into()),
                });
            }
            DirectAlsBudgetOutcome::Cooldown(sec) => {
                return Ok(MapAndServersResult {
                    maps: vec![],
                    servers: vec![],
                    live: false,
                    source_mode,
                    cache_state: "unavailable".into(),
                    fetched_at: None,
                    server_age_sec: None,
                    countdown_source: None,
                    last_fetched_at: None,
                    retry_after_sec: Some(sec),
                    auto_retry_paused: None,
                    error: Some(format!("ALS 请求过于频繁，约 {} 秒后重试", sec)),
                });
            }
            DirectAlsBudgetOutcome::WindowLimited => {
                return Ok(MapAndServersResult {
                    maps: vec![],
                    servers: vec![],
                    live: false,
                    source_mode,
                    cache_state: "unavailable".into(),
                    fetched_at: None,
                    server_age_sec: None,
                    countdown_source: None,
                    last_fetched_at: None,
                    retry_after_sec: Some(1),
                    auto_retry_paused: None,
                    error: Some("ALS 请求节流保护中（保守 ≤ 4 次/秒），请稍后重试".into()),
                });
            }
        }
    }

    let (map_req, srv_req) = match &source {
        AlsMapServerSource::CustomProxy(base) | AlsMapServerSource::SharedProxy(base) => (
            client.get(format!("{}/maprotation", base)),
            client.get(format!("{}/servers", base)),
        ),
        AlsMapServerSource::PersonalKey(key) => (
            client
                .get("https://api.mozambiquehe.re/maprotation")
                .query(&[("version", "2")])
                .header("Authorization", key),
            client
                .get("https://api.mozambiquehe.re/servers")
                .header("Authorization", key),
        ),
        AlsMapServerSource::Demo => unreachable!(),
    };

    let map_resp = match map_req.send().await {
        Ok(r) => r,
        Err(_) => {
            return Ok(MapAndServersResult {
                maps: vec![],
                servers: vec![],
                live: false,
                source_mode,
                cache_state: "unavailable".into(),
                fetched_at: None,
                server_age_sec: None,
                countdown_source: None,
                last_fetched_at: None,
                retry_after_sec: None,
                auto_retry_paused: None,
                error: Some("地图或服务器请求失败，请检查网络、ALS Key 或代理状态".into()),
            });
        }
    };

    if !map_resp.status().is_success() {
        let status = map_resp.status().as_u16();
        let cs = header_str(map_resp.headers(), "X-ALS-Cache-State").map(str::to_string);
        let ra = header_str(map_resp.headers(), "Retry-After").map(str::to_string);
        let lfa = header_str(map_resp.headers(), "X-ALS-Last-Fetched-At").map(str::to_string);
        let body = map_resp.json::<serde_json::Value>().await.ok();
        let (msg, cache_state, retry_after_sec, auto_retry_paused, last_fetched_at) =
            sanitize_als_error_response(
                status,
                cs.as_deref(),
                ra.as_deref(),
                lfa.as_deref(),
                body.as_ref(),
            );
        if matches!(status, 429 | 503) {
            if let AlsMapServerSource::PersonalKey(key) = &source {
                record_direct_als_rate_limit(key, retry_after_sec, auto_retry_paused.unwrap_or(false));
            }
        }
        return Ok(MapAndServersResult {
            maps: vec![],
            servers: vec![],
            live: false,
            source_mode,
            cache_state,
            fetched_at: None,
            server_age_sec: None,
            countdown_source: None,
            last_fetched_at,
            retry_after_sec,
            auto_retry_paused,
            error: Some(msg),
        });
    }

    let server_age_sec = parse_server_age_secs(header_str(map_resp.headers(), "X-ALS-Age"));
    let fetched_at = normalize_rfc3339_timestamp(header_str(map_resp.headers(), "X-ALS-Fetched-At"));
    let md: serde_json::Value = match map_resp.json().await {
        Ok(v) => v,
        Err(_) => {
            return Ok(MapAndServersResult {
                maps: vec![],
                servers: vec![],
                live: false,
                source_mode,
                cache_state: "unavailable".into(),
                fetched_at: None,
                server_age_sec: None,
                countdown_source: None,
                last_fetched_at: None,
                retry_after_sec: None,
                auto_retry_paused: None,
                error: Some("地图或服务器响应格式无效，请稍后重试".into()),
            });
        }
    };

    let srv_resp = match srv_req.send().await {
        Ok(r) => r,
        Err(_) => {
            return Ok(MapAndServersResult {
                maps: vec![],
                servers: vec![],
                live: false,
                source_mode,
                cache_state: "unavailable".into(),
                fetched_at: None,
                server_age_sec: None,
                countdown_source: None,
                last_fetched_at: None,
                retry_after_sec: None,
                auto_retry_paused: None,
                error: Some("地图或服务器请求失败，请检查网络、ALS Key 或代理状态".into()),
            });
        }
    };

    if !srv_resp.status().is_success() {
        let status = srv_resp.status().as_u16();
        let cs = header_str(srv_resp.headers(), "X-ALS-Cache-State").map(str::to_string);
        let ra = header_str(srv_resp.headers(), "Retry-After").map(str::to_string);
        let lfa = header_str(srv_resp.headers(), "X-ALS-Last-Fetched-At").map(str::to_string);
        let body = srv_resp.json::<serde_json::Value>().await.ok();
        let (msg, cache_state, retry_after_sec, auto_retry_paused, last_fetched_at) =
            sanitize_als_error_response(
                status,
                cs.as_deref(),
                ra.as_deref(),
                lfa.as_deref(),
                body.as_ref(),
            );
        if matches!(status, 429 | 503) {
            if let AlsMapServerSource::PersonalKey(key) = &source {
                record_direct_als_rate_limit(key, retry_after_sec, auto_retry_paused.unwrap_or(false));
            }
        }
        return Ok(MapAndServersResult {
            maps: vec![],
            servers: vec![],
            live: false,
            source_mode,
            cache_state,
            fetched_at: None,
            server_age_sec: None,
            countdown_source: None,
            last_fetched_at,
            retry_after_sec,
            auto_retry_paused,
            error: Some(msg),
        });
    }

    let sd: serde_json::Value = match srv_resp.json().await {
        Ok(v) => v,
        Err(_) => {
            return Ok(MapAndServersResult {
                maps: vec![],
                servers: vec![],
                live: false,
                source_mode,
                cache_state: "unavailable".into(),
                fetched_at: None,
                server_age_sec: None,
                countdown_source: None,
                last_fetched_at: None,
                retry_after_sec: None,
                auto_retry_paused: None,
                error: Some("地图或服务器响应格式无效，请稍后重试".into()),
            });
        }
    };

    if md["battle_royale"]["current"]["map"].as_str().is_none() || sd.get("Error").is_some() {
        return Ok(MapAndServersResult {
            maps: vec![],
            servers: vec![],
            live: false,
            source_mode,
            cache_state: "unavailable".into(),
            fetched_at: None,
            server_age_sec: None,
            countdown_source: None,
            last_fetched_at: None,
            retry_after_sec: None,
            auto_retry_paused: None,
            error: Some("地图或服务器响应格式无效，请稍后重试".into()),
        });
    }

    let now_utc = chrono::Utc::now();
    let mut maps = Vec::new();
    for (field, label) in [
        ("battle_royale", "匹配模式"),
        ("ranked", "排位模式"),
        ("ltm", "混战 / 限时模式"),
    ] {
        let cur_en = md[field]["current"]["map"].as_str().unwrap_or("Unknown");
        let nxt_en = md[field]["next"]["map"].as_str().unwrap_or("Unknown");
        let raw_rem = md[field]["current"]["remainingSecs"].as_i64().unwrap_or(0);
        let rem = adjust_remaining_secs_with_age(raw_rem, fetched_at.as_deref(), now_utc, server_age_sec, 0);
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

    let countdown_source = Some(
        resolve_countdown_source(server_age_sec, fetched_at.as_deref()).to_string(),
    );
    Ok(MapAndServersResult {
        maps,
        servers,
        live: true,
        source_mode,
        cache_state: "fresh".into(),
        fetched_at,
        server_age_sec,
        countdown_source,
        last_fetched_at: None,
        retry_after_sec: None,
        auto_retry_paused: None,
        error: None,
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

    match try_consume_direct_als_budget(key, 1) {
        DirectAlsBudgetOutcome::Allowed => {}
        DirectAlsBudgetOutcome::AutoRetryPaused => {
            return Err("ALS 上游返回异常限流等待时长，已暂停自动重试，请稍后手动刷新".to_string());
        }
        DirectAlsBudgetOutcome::Cooldown(sec) => {
            return Err(format!("ALS 接口限流退避中，请约 {} 秒后再试。", sec));
        }
        DirectAlsBudgetOutcome::WindowLimited => {
            return Err("ALS 请求节流保护中（保守 ≤ 4 次/秒），请稍等再试。".to_string());
        }
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get("https://api.mozambiquehe.re/bridge")
        .query(&[(id_param, trimmed_query), ("platform", platform.trim())])
        .header("Authorization", key)
        .send()
        .await
        .map_err(|e| format!("战绩接口请求失败（请检查网络）：{}", e.without_url()))?;
    let status = resp.status();
    let retry_after_hdr = header_str(resp.headers(), "Retry-After").map(str::to_string);
    let body_text = resp.text().await.unwrap_or_default();
    let parsed_json: Result<serde_json::Value, _> = serde_json::from_str(&body_text);

    if !status.is_success() {
        if matches!(status.as_u16(), 429 | 503) {
            let (_, _, retry_after_sec, auto_retry_paused, _) = sanitize_als_error_response(
                status.as_u16(),
                None,
                retry_after_hdr.as_deref(),
                None,
                parsed_json.as_ref().ok(),
            );
            record_direct_als_rate_limit(key, retry_after_sec, auto_retry_paused.unwrap_or(false));
        }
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

const OFFICIAL_PREDATOR_URL: &str = "https://api.apexlegendsstatus.com/predator";
const DIRECT_ALS_MAX_REQS_PER_SEC: usize = 4;
const DIRECT_ALS_WINDOW_MS: u64 = 1000;

#[derive(Default)]
struct DirectAlsKeyBudget {
    timestamps: std::collections::VecDeque<std::time::Instant>,
    cooldown_until: Option<std::time::Instant>,
    auto_retry_paused: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum DirectAlsBudgetOutcome {
    Allowed,
    Cooldown(u64),
    AutoRetryPaused,
    WindowLimited,
}

static DIRECT_ALS_BUDGET:
    std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<u64, DirectAlsKeyBudget>>> =
        std::sync::OnceLock::new();

fn hash_als_key_non_secret(api_key: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in api_key.trim().as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn try_consume_direct_als_budget_in_map(
    map: &mut std::collections::HashMap<u64, DirectAlsKeyBudget>,
    api_key: &str,
    cost: usize,
    now: std::time::Instant,
) -> DirectAlsBudgetOutcome {
    let key_hash = hash_als_key_non_secret(api_key);
    let entry = map.entry(key_hash).or_default();
    let window = std::time::Duration::from_millis(DIRECT_ALS_WINDOW_MS);
    while let Some(&front) = entry.timestamps.front() {
        if now.saturating_duration_since(front) >= window {
            entry.timestamps.pop_front();
        } else {
            break;
        }
    }
    if entry.auto_retry_paused {
        return DirectAlsBudgetOutcome::AutoRetryPaused;
    }
    if let Some(until) = entry.cooldown_until {
        if until > now {
            let rem = until.saturating_duration_since(now).as_secs().max(1);
            return DirectAlsBudgetOutcome::Cooldown(rem);
        }
        entry.cooldown_until = None;
    }
    let req_cost = cost.max(1);
    if entry.timestamps.len() + req_cost > DIRECT_ALS_MAX_REQS_PER_SEC {
        return DirectAlsBudgetOutcome::WindowLimited;
    }
    for _ in 0..req_cost {
        entry.timestamps.push_back(now);
    }
    DirectAlsBudgetOutcome::Allowed
}

fn try_consume_direct_als_budget(api_key: &str, cost: usize) -> DirectAlsBudgetOutcome {
    let lock = DIRECT_ALS_BUDGET.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    try_consume_direct_als_budget_in_map(&mut guard, api_key, cost, std::time::Instant::now())
}

fn record_direct_als_rate_limit_in_map(
    map: &mut std::collections::HashMap<u64, DirectAlsKeyBudget>,
    api_key: &str,
    retry_after_sec: Option<u64>,
    auto_retry_paused: bool,
    now: std::time::Instant,
) {
    let key_hash = hash_als_key_non_secret(api_key);
    let entry = map.entry(key_hash).or_default();
    if auto_retry_paused {
        entry.auto_retry_paused = true;
        return;
    }
    let wait_sec = retry_after_sec.unwrap_or(30).clamp(1, MAX_AUTO_RETRY_AFTER_SEC);
    let candidate = now + std::time::Duration::from_secs(wait_sec);
    entry.cooldown_until = Some(match entry.cooldown_until {
        Some(existing) if existing > candidate => existing,
        _ => candidate,
    });
}

fn record_direct_als_rate_limit(
    api_key: &str,
    retry_after_sec: Option<u64>,
    auto_retry_paused: bool,
) {
    let lock = DIRECT_ALS_BUDGET.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    record_direct_als_rate_limit_in_map(
        &mut guard,
        api_key,
        retry_after_sec,
        auto_retry_paused,
        std::time::Instant::now(),
    );
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PredatorRawResponse {
    pub status: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_header: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_state_header: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_fetched_at_header: Option<String>,
    pub network_error: bool,
}

/// Fixed-endpoint, minimal-privilege native fetcher for the official ALS Predator endpoint.
/// - Only allows the hardcoded HTTPS endpoint `https://api.apexlegendsstatus.com/predator`.
/// - Sends personal API key strictly via `Authorization` header (never query string).
/// - Shares unified per-key direct-ALS sliding window (<= 4 req/s) & 429 cooldown with
///   `/maprotation`, `/servers`, and `/bridge`.
/// - Never echoes API keys or raw URLs in error responses.
pub async fn fetch_predator_cutoff(api_key: &str) -> Result<PredatorRawResponse, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Ok(PredatorRawResponse {
            status: 401,
            body: None,
            retry_after_header: None,
            cache_state_header: None,
            last_fetched_at_header: None,
            network_error: false,
        });
    }

    match try_consume_direct_als_budget(key, 1) {
        DirectAlsBudgetOutcome::Allowed => {}
        DirectAlsBudgetOutcome::AutoRetryPaused => {
            return Ok(PredatorRawResponse {
                status: 429,
                body: None,
                retry_after_header: Some((MAX_AUTO_RETRY_AFTER_SEC + 1).to_string()),
                cache_state_header: Some("unavailable".to_string()),
                last_fetched_at_header: None,
                network_error: false,
            });
        }
        DirectAlsBudgetOutcome::Cooldown(sec) => {
            return Ok(PredatorRawResponse {
                status: 429,
                body: None,
                retry_after_header: Some(sec.to_string()),
                cache_state_header: Some("unavailable".to_string()),
                last_fetched_at_header: None,
                network_error: false,
            });
        }
        DirectAlsBudgetOutcome::WindowLimited => {
            return Ok(PredatorRawResponse {
                status: 429,
                body: None,
                retry_after_header: Some("1".to_string()),
                cache_state_header: Some("unavailable".to_string()),
                last_fetched_at_header: None,
                network_error: false,
            });
        }
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "HTTP 客户端初始化失败".to_string())?;

    let resp = match client
        .get(OFFICIAL_PREDATOR_URL)
        .header("Accept", "application/json")
        .header("Authorization", key)
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => {
            return Ok(PredatorRawResponse {
                status: 0,
                body: None,
                retry_after_header: None,
                cache_state_header: None,
                last_fetched_at_header: None,
                network_error: true,
            });
        }
    };

    let status = resp.status().as_u16();
    let retry_after_header = header_str(resp.headers(), "Retry-After").map(str::to_string);
    let cache_state_header = header_str(resp.headers(), "X-ALS-Cache-State").map(str::to_string);
    let last_fetched_at_header =
        header_str(resp.headers(), "X-ALS-Last-Fetched-At").map(str::to_string);
    let body = resp.json::<serde_json::Value>().await.ok();

    if matches!(status, 429 | 503) {
        let (_, _, retry_after_sec, auto_retry_paused, _) = sanitize_als_error_response(
            status,
            cache_state_header.as_deref(),
            retry_after_header.as_deref(),
            last_fetched_at_header.as_deref(),
            body.as_ref(),
        );
        record_direct_als_rate_limit(key, retry_after_sec, auto_retry_paused.unwrap_or(false));
    }

    Ok(PredatorRawResponse {
        status,
        body,
        retry_after_header,
        cache_state_header,
        last_fetched_at_header,
        network_error: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_proxy_url_rejects_malformed_and_preserves_valid_local_and_paths() {
        let bad_cases = [
            String::new(),
            "   ".to_string(),
            format!("{}[", "https://"),
            format!("{}[::1", "http://"),
            format!("{}proxy.example.invalid:99999", "https://"),
            format!("{}:8080", "https://"),
            format!("{}user:FAKE_KEY@proxy.example.invalid", "https://"),
            format!("{}@proxy.example.invalid", "https://"),
            format!("{}proxy.example.invalid?auth=FAKE_KEY", "https://"),
            format!("{}proxy.example.invalid?", "https://"),
            format!("{}proxy.example.invalid#frag", "https://"),
            format!("{}proxy.example.invalid#", "https://"),
            format!("{}exa mple.invalid", "https://"),
            format!("{}proxy.example.invalid\n/als", "https://"),
            format!("{}proxy.example.invalid", "ftp://"),
            format!("{}alert(1)", "javascript:"),
        ];
        for bad in &bad_cases {
            assert_eq!(
                normalize_proxy_base_url(bad),
                None,
                "expected malformed proxy URL to be rejected: {:?}",
                bad
            );
        }

        let localhost = format!("{}localhost:8787/", "http://");
        assert_eq!(
            normalize_proxy_base_url(&localhost),
            Some(format!("{}localhost:8787", "http://"))
        );
        let loopback = format!("{}127.0.0.1:8787/als/v1///", "http://");
        assert_eq!(
            normalize_proxy_base_url(&loopback),
            Some(format!("{}127.0.0.1:8787/als/v1", "http://"))
        );
        let ipv6_local = format!("{}[::1]:8787/", "http://");
        assert_eq!(
            normalize_proxy_base_url(&ipv6_local),
            Some(format!("{}[::1]:8787", "http://"))
        );
        let with_path = format!("  {}proxy.example.invalid/custom/path/  ", "https://");
        assert_eq!(
            normalize_proxy_base_url(&with_path),
            Some(format!("{}proxy.example.invalid/custom/path", "https://"))
        );
    }

    #[test]
    fn malformed_proxy_falls_back_to_personal_key_and_preserves_priority() {
        let malformed = format!("{}[", "https://");
        assert_eq!(
            resolve_map_server_source("FAKE_PERSONAL_KEY", &malformed, ""),
            AlsMapServerSource::PersonalKey("FAKE_PERSONAL_KEY".to_string())
        );
        let custom = format!("{}proxy.example.invalid/als/", "https://");
        let shared = format!("{}shared.example.invalid", "https://");
        assert_eq!(
            resolve_map_server_source("FAKE_PERSONAL_KEY", &custom, &shared),
            AlsMapServerSource::CustomProxy(format!("{}proxy.example.invalid/als", "https://"))
        );
        assert_eq!(
            resolve_map_server_source("", "", &malformed),
            AlsMapServerSource::Demo
        );
    }

    #[test]
    fn strict_rfc3339_timestamp_validation_and_normalization() {
        assert_eq!(
            normalize_rfc3339_timestamp(Some("2026-12-30T08:00:00Z")),
            Some("2026-12-30T08:00:00.000Z".to_string())
        );
        assert_eq!(
            normalize_rfc3339_timestamp(Some("2026-12-30T16:00:00+08:00")),
            Some("2026-12-30T08:00:00.000Z".to_string())
        );
        for bad in [
            "",
            "FAKE_NOT_A_TIMESTAMP",
            "2026-02-31T00:00:00Z",
            "2026-12-30 08:00:00",
            "2026-12-30T08:00:00Z\nextra",
            "2026-12-30T08:00:00.00000000000000000000000000000000000000000000000000Z",
        ] {
            assert_eq!(
                normalize_rfc3339_timestamp(Some(bad)),
                None,
                "expected invalid timestamp to be rejected: {:?}",
                bad
            );
        }
    }

    #[test]
    fn sanitize_error_pauses_auto_retry_on_excessive_retry_after_and_keeps_valid_429() {
        let (msg, state, retry_sec, paused, last_at) = sanitize_als_error_response(
            429,
            Some("expired"),
            Some("999999999999"),
            Some("FAKE_NOT_A_TIMESTAMP"),
            None,
        );
        assert_eq!(state, "expired");
        assert_eq!(retry_sec, None);
        assert_eq!(paused, Some(true));
        assert_eq!(last_at, None);
        assert!(msg.contains("已暂停自动重试"));
        assert!(!msg.contains("999999999999"));
        assert!(!msg.contains("FAKE_NOT_A_TIMESTAMP"));

        let (_, _, retry_overflow, paused_overflow, _) = sanitize_als_error_response(
            429,
            Some("unavailable"),
            Some("99999999999999999999999999999"),
            None,
            None,
        );
        assert_eq!(retry_overflow, None);
        assert_eq!(paused_overflow, Some(true));

        let (ok_msg, ok_state, ok_retry, ok_paused, ok_last_at) = sanitize_als_error_response(
            429,
            Some("expired"),
            Some("45"),
            Some("2026-12-30T16:00:00+08:00"),
            None,
        );
        assert_eq!(ok_state, "expired");
        assert_eq!(ok_retry, Some(45));
        assert_eq!(ok_paused, None);
        assert_eq!(ok_last_at, Some("2026-12-30T08:00:00.000Z".to_string()));
        assert!(ok_msg.contains("45 秒"));

        let base_now = chrono::DateTime::parse_from_rfc3339("2026-12-31T08:00:00Z")
            .unwrap()
            .with_timezone(&chrono::Utc);
        let (_, http48_state, http48_retry, http48_paused, _) = sanitize_als_error_response_at(
            429,
            Some("expired"),
            Some("Sat, 02 Jan 2027 08:00:00 GMT"),
            None,
            None,
            base_now,
        );
        assert_eq!(http48_state, "expired");
        assert_eq!(http48_retry, None);
        assert_eq!(http48_paused, Some(true));

        let (_, _, http60_retry, http60_paused, _) = sanitize_als_error_response_at(
            429,
            None,
            Some("Thu, 31 Dec 2026 08:01:00 GMT"),
            None,
            None,
            base_now,
        );
        assert_eq!(http60_retry, Some(60));
        assert_eq!(http60_paused, None);
    }

    #[test]
    fn server_age_countdown_ignores_clock_skew_and_falls_back_safely() {
        assert_eq!(parse_server_age_secs(Some("0")), Some(0));
        assert_eq!(parse_server_age_secs(Some(" 42 ")), Some(42));
        for bad in ["", "-1", "12.5", "1e3", "abc", "999999999999999999999"] {
            assert_eq!(parse_server_age_secs(Some(bad)), None, "bad age: {:?}", bad);
        }
        assert_eq!(remaining_from_server_age(1800, 30, 5), Some(1765));
        assert_eq!(remaining_from_server_age(20, 30, 0), Some(0));
        assert_eq!(remaining_from_server_age(-1, 0, 0), None);
        assert_eq!(remaining_from_server_age(100, -1, 0), None);
        assert_eq!(remaining_from_server_age(100, 0, -1), None);

        let fetched = "2026-12-30T08:00:00.000Z";
        let server_now = chrono::DateTime::parse_from_rfc3339("2026-12-30T08:00:30.000Z")
            .unwrap()
            .with_timezone(&chrono::Utc);
        let skewed_fast = server_now + chrono::Duration::seconds(900);
        let skewed_slow = server_now - chrono::Duration::seconds(900);

        assert_eq!(
            adjust_remaining_secs_with_age(1800, Some(fetched), skewed_fast, Some(30), 0),
            1770
        );
        assert_eq!(
            adjust_remaining_secs_with_age(1800, Some(fetched), skewed_slow, Some(30), 0),
            1770
        );
        assert_eq!(resolve_countdown_source(Some(30), Some(fetched)), "server-age");
        assert_eq!(resolve_countdown_source(None, Some(fetched)), "fetched-at-fallback");
        assert_eq!(resolve_countdown_source(None, None), "raw-remaining");
    }

    #[test]
    fn unified_direct_als_budget_and_predator_contract() {
        assert_eq!(
            OFFICIAL_PREDATOR_URL,
            "https://api.apexlegendsstatus.com/predator"
        );
        assert!(OFFICIAL_PREDATOR_URL.starts_with("https://"));
        assert!(DIRECT_ALS_MAX_REQS_PER_SEC <= 4);

        let mut map = std::collections::HashMap::new();
        let t0 = std::time::Instant::now();
        // Shared window across map+servers (2) + predator (1) + bridge (1) = 4 allowed, next blocked
        assert_eq!(
            try_consume_direct_als_budget_in_map(&mut map, "FAKE_KEY_A", 2, t0),
            DirectAlsBudgetOutcome::Allowed
        );
        assert_eq!(
            try_consume_direct_als_budget_in_map(&mut map, "FAKE_KEY_A", 1, t0),
            DirectAlsBudgetOutcome::Allowed
        );
        assert_eq!(
            try_consume_direct_als_budget_in_map(&mut map, "FAKE_KEY_A", 1, t0),
            DirectAlsBudgetOutcome::Allowed
        );
        assert_eq!(
            try_consume_direct_als_budget_in_map(&mut map, "FAKE_KEY_A", 1, t0),
            DirectAlsBudgetOutcome::WindowLimited
        );

        // 429 cooldown blocks same key across endpoints but isolates different key
        record_direct_als_rate_limit_in_map(&mut map, "FAKE_KEY_A", Some(30), false, t0);
        assert!(matches!(
            try_consume_direct_als_budget_in_map(&mut map, "FAKE_KEY_A", 1, t0 + std::time::Duration::from_secs(1)),
            DirectAlsBudgetOutcome::Cooldown(_)
        ));
        assert_eq!(
            try_consume_direct_als_budget_in_map(&mut map, "FAKE_KEY_B", 1, t0),
            DirectAlsBudgetOutcome::Allowed
        );
    }
}
