use serde::Serialize;
use std::net::{TcpStream, ToSocketAddrs};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerLatencyResult {
    pub id: String,
    pub name: String,
    pub region_group: String,
    pub host: String,
    pub min_ms: Option<u32>,
    pub avg_ms: Option<u32>,
    pub jitter_ms: Option<u32>,
    pub loss_pct: u8,
    pub status: String,
    pub probe_method: String,
}

type Region = (&'static str, &'static str, &'static str, &'static str);

const REGIONS: [Region; 10] = [
    ("tokyo", "东京 (Tokyo)", "APAC-N", "dynamodb.ap-northeast-1.amazonaws.com"),
    ("hongkong", "Hong Kong, China (中国香港)", "APAC-S", "dynamodb.ap-east-1.amazonaws.com"),
    ("singapore", "新加坡 (Singapore)", "APAC-S", "dynamodb.ap-southeast-1.amazonaws.com"),
    ("seoul", "首尔 (Seoul)", "APAC-N", "dynamodb.ap-northeast-2.amazonaws.com"),
    ("sydney", "悉尼 (Sydney)", "APAC-S", "dynamodb.ap-southeast-2.amazonaws.com"),
    ("oregon", "俄勒冈 (Oregon)", "NA", "dynamodb.us-west-2.amazonaws.com"),
    ("virginia", "弗吉尼亚 (Virginia)", "NA", "dynamodb.us-east-1.amazonaws.com"),
    ("frankfurt", "法兰克福 (Frankfurt)", "EMEA", "dynamodb.eu-central-1.amazonaws.com"),
    ("london", "伦敦 (London)", "EMEA", "dynamodb.eu-west-2.amazonaws.com"),
    ("saopaulo", "圣保罗 (São Paulo)", "SA", "dynamodb.sa-east-1.amazonaws.com"),
];

fn probe_region((id, name, region_group, host): Region) -> ServerLatencyResult {
    let mut samples = Vec::with_capacity(3);
    let address = (host, 443).to_socket_addrs().ok().and_then(|mut addrs| addrs.next());
    if let Some(addr) = address {
        for _ in 0..3 {
            let start = Instant::now();
            if let Ok(_stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(2500)) {
                samples.push(start.elapsed().as_secs_f64() * 1000.0);
            }
        }
    }

    let (min_ms, avg_ms, jitter_ms) = if samples.is_empty() {
        (None, None, None)
    } else {
        let min = samples.iter().copied().fold(f64::INFINITY, f64::min);
        let max = samples.iter().copied().fold(0.0, f64::max);
        let avg = samples.iter().sum::<f64>() / samples.len() as f64;
        (Some(min.round() as u32), Some(avg.round() as u32), Some((max - min).round() as u32))
    };
    let status = match avg_ms {
        Some(0..=65) => "good",
        Some(66..=130) => "fair",
        Some(_) => "poor",
        None => "timeout",
    };

    ServerLatencyResult {
        id: id.into(),
        name: name.into(),
        region_group: region_group.into(),
        host: host.into(),
        min_ms,
        avg_ms,
        jitter_ms,
        loss_pct: ((3 - samples.len()) * 100 / 3) as u8,
        status: status.into(),
        probe_method: "tcp".into(),
    }
}

pub async fn probe_apex_servers() -> Vec<ServerLatencyResult> {
    tokio::task::spawn_blocking(|| {
        thread::scope(|scope| {
            let workers: Vec<_> = REGIONS
                .into_iter()
                .map(|region| scope.spawn(move || probe_region(region)))
                .collect();
            workers.into_iter().map(|worker| worker.join().expect("probe worker panicked")).collect()
        })
    })
    .await
    .unwrap_or_default()
}
