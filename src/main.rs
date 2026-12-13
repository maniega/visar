use axum::{
    extract::{Query, State},
    http::StatusCode,
    routing::get,
    Json, Router,
};
use chrono::{DateTime, Datelike, NaiveDateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::PathBuf,
    process::Stdio,
    sync::Arc,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    process::Command,
    sync::Semaphore,
};
use tower_http::{compression::CompressionLayer, services::ServeDir};
#[derive(Clone)]
struct App {
    dir: PathBuf,
    slots: Arc<Semaphore>,
    demo: bool,
}
type Err = (StatusCode, String);
fn err(s: impl ToString) -> Err {
    (StatusCode::BAD_REQUEST, s.to_string())
}
#[derive(Deserialize)]
struct Params {
    from: i64,
    to: i64,
    group: String,
    device: Option<String>,
    points: Option<usize>,
    summary: Option<bool>,
}
fn args(g: &str) -> Option<&'static [&'static str]> {
    Some(match g {
        "cpu" => &["-u", "ALL", "-P", "ALL"],
        "memory" => &["-r", "ALL"],
        "disk" => &["-d"],
        "network" => &["-n", "DEV"],
        "load" => &["-q"],
        "swap" => &["-S"],
        _ => return None,
    })
}
fn is_sa(name: &str) -> bool {
    match name.strip_prefix("sa") {
        Some(s) => {
            (s.len() == 2 || s.len() == 8) && !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
        }
        None => false,
    }
}
fn day_matches(name: &str, from: i64, to: i64) -> bool {
    let Some(start) = DateTime::<Utc>::from_timestamp(from.saturating_sub(86400), 0) else {
        return false;
    };
    let Some(end) = DateTime::<Utc>::from_timestamp(to.saturating_add(86400), 0) else {
        return false;
    };
    let mut day = start.date_naive();
    while day <= end.date_naive() {
        if name == format!("sa{}", day.format("%Y%m%d")) || name == format!("sa{:02}", day.day()) {
            return true;
        }
        let Some(next) = day.succ_opt() else { break };
        day = next;
    }
    false
}
fn all_files(a: &App) -> std::io::Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(&a.dir)? {
        let entry = entry?;
        if is_sa(&entry.file_name().to_string_lossy()) && entry.file_type()?.is_file() {
            files.push(entry.path());
        }
    }
    files.sort();
    Ok(files)
}
fn stamp(s: &str) -> Option<i64> {
    let s = s.trim().trim_end_matches(" UTC");
    DateTime::parse_from_rfc3339(s)
        .ok()
        .map(|d| d.timestamp())
        .or_else(|| {
            NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S")
                .ok()
                .map(|d| d.and_utc().timestamp())
        })
}
fn clip(s: &str, n: usize) -> String {
    let mut it = s.chars();
    let out: String = it.by_ref().take(n).collect();
    if it.next().is_some() {
        out + "…"
    } else {
        out
    }
}
#[derive(Clone, Copy)]
struct Sample {
    t: i64,
    v: f64,
}
#[derive(Default)]
struct Bucket {
    first: Option<Sample>,
    last: Option<Sample>,
    min: Option<Sample>,
    max: Option<Sample>,
}
impl Bucket {
    fn add(&mut self, s: Sample) {
        if self.first.map_or(true, |x| s.t < x.t) {
            self.first = Some(s)
        }
        if self.last.map_or(true, |x| s.t >= x.t) {
            self.last = Some(s)
        }
        if self.min.map_or(true, |x| s.v < x.v) {
            self.min = Some(s)
        }
        if self.max.map_or(true, |x| s.v > x.v) {
            self.max = Some(s)
        }
    }
}
#[derive(Default)]
struct Stats {
    min: f64,
    max: f64,
    sum: f64,
    count: usize,
}
struct Data {
    stats: BTreeMap<String, Stats>,
    truncated: bool,
    summary: bool,
    series: BTreeMap<String, BTreeMap<usize, Bucket>>,
    devices: BTreeSet<String>,
    from: i64,
    to: i64,
    bins: usize,
}
impl Data {
    fn add(&mut self, t: i64, k: &str, v: f64) {
        if t < self.from || t > self.to || !v.is_finite() {
            return;
        }
        if !self.series.contains_key(k) && self.series.len() >= 64 && !self.summary {
            self.truncated = true;
            return;
        }
        let stats = self.stats.entry(k.into()).or_insert(Stats {
            min: v,
            max: v,
            ..Stats::default()
        });
        stats.min = stats.min.min(v);
        stats.max = stats.max.max(v);
        stats.sum += v;
        stats.count += 1;
        let i =
            (((t - self.from) as f64 / (self.to - self.from) as f64) * self.bins as f64) as usize;
        self.series
            .entry(k.into())
            .or_default()
            .entry(i.min(self.bins - 1))
            .or_default()
            .add(Sample { t, v });
    }
}
async fn info(State(a): State<App>) -> Json<Value> {
    Json(
        json!({"demo":a.demo,"files":all_files(&a).map(|files| files.len()).unwrap_or_default(),"now":Utc::now().timestamp()}),
    )
}
async fn query(State(a): State<App>, Query(p): Query<Params>) -> Result<Json<Value>, Err> {
    let flags = args(&p.group).ok_or_else(|| err("Grupo desconocido"))?;
    if p.from < 0 || p.to <= p.from || p.to - p.from > 366 * 86400 {
        return Err(err("Intervalo inválido (máximo 366 días)"));
    }
    let _permit = a
        .slots
        .try_acquire()
        .map_err(|_| (StatusCode::TOO_MANY_REQUESTS, "Servidor ocupado".into()))?;
    let summary = p.summary.unwrap_or(false);
    let mut d = Data {
        stats: BTreeMap::new(),
        truncated: false,
        summary,
        series: BTreeMap::new(),
        devices: BTreeSet::new(),
        from: p.from,
        to: p.to,
        bins: if summary {
            1
        } else {
            p.points.unwrap_or(800).clamp(16, 1600) / 4
        },
    };
    let mut warnings = Vec::new();
    let mut unavailable = 0usize;
    let mut scanned = 0usize;
    let mut activity_rows = 0usize;
    if a.demo {
        let names: &[&str] = match p.group.as_str() {
            "cpu" => &["%usr", "%sys", "%iowait", "%idle", "%steal"],
            "memory" => &["kbmemused", "kbavail", "kbcached", "%memused"],
            "disk" => &["tps", "rkB/s", "wkB/s", "await", "%util"],
            "network" => &["rxkB/s", "txkB/s", "rxpck/s", "txpck/s"],
            "load" => &["ldavg-1", "ldavg-5", "ldavg-15"],
            _ => &["kbswpused", "kbswpfree", "%swpused"],
        };
        let devs: &[&str] = match p.group.as_str() {
            "cpu" => &["all", "0", "1", "2", "3"],
            "disk" => &["nvme0n1", "sda"],
            "network" => &["eth0", "lo"],
            _ => &["global"],
        };
        for x in devs {
            d.devices.insert(x.to_string());
        }
        let steps = (p.to - p.from).min(999);
        for i in 0..=steps {
            let t = p.from + (p.to - p.from) * i / steps;
            for (device_index, dev) in devs.iter().enumerate() {
                let selected =
                    p.device
                        .as_deref()
                        .unwrap_or(if p.group == "cpu" { "all" } else { dev });
                if selected != *dev {
                    continue;
                }
                for (j, k) in names.iter().enumerate() {
                    let wave = (i as f64 * 0.07 + j as f64 + device_index as f64).sin();
                    let v = match *k {
                        "%usr" => 18.0 + wave * 10.0,
                        "%sys" => 4.0 + wave,
                        "%iowait" => 1.0 + wave * 0.5,
                        "%steal" => 0.0,
                        "%idle" => {
                            77.0 - (i as f64 * 0.07 + device_index as f64).sin() * 10.0
                                - (i as f64 * 0.07 + 1.0 + device_index as f64).sin()
                                - (i as f64 * 0.07 + 2.0 + device_index as f64).sin() * 0.5
                        }
                        "kbmemused" => 4_194_304.0 + wave * 262_144.0,
                        "kbavail" => 4_194_304.0 - (i as f64 * 0.07).sin() * 262_144.0,
                        "%memused" => 50.0 + (i as f64 * 0.07).sin() * 3.125,
                        "kbswpused" => 65_536.0,
                        "kbswpfree" => 983_040.0,
                        "%swpused" => 6.25,
                        _ => 15.0 + j as f64 * 7.0 + wave * 8.0,
                    };
                    let key =
                        if p.device.is_none() && matches!(p.group.as_str(), "disk" | "network") {
                            format!("{dev}:{k}")
                        } else {
                            k.to_string()
                        };
                    d.add(t, &key, v);
                }
            }
        }
    } else {
        let paths: Vec<_> = all_files(&a)
            .map_err(|e| {
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    format!("No se pudo abrir el directorio SAR: {e}"),
                )
            })?
            .into_iter()
            .filter(|path| {
                path.file_name()
                    .is_some_and(|name| day_matches(&name.to_string_lossy(), p.from, p.to))
            })
            .collect();
        if paths.is_empty() {
            warnings.push("No hay ficheros SAR para ese periodo".into());
        }
        for path in paths {
            scanned += 1;
            let mut child = Command::new("sadf")
                .arg("-d")
                .arg("-U")
                .arg(&path)
                .arg("--")
                .args(flags)
                .env("LC_ALL", "C")
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true)
                .spawn()
                .map_err(err)?;
            let stdout = child
                .stdout
                .take()
                .ok_or_else(|| err("stdout no disponible"))?;
            let stderr = child.stderr.take();
            let errtask = tokio::spawn(async move {
                let mut s = String::new();
                if let Some(mut e) = stderr {
                    let _ = e.read_to_string(&mut s).await;
                }
                s
            });
            let mut lines = BufReader::new(stdout).lines();
            let mut header = Vec::<String>::new();
            let mut produced = false;
            while let Some(line) = lines.next_line().await.map_err(err)? {
                if let Some(h) = line.strip_prefix("# ") {
                    header = h.split(';').map(str::to_string).collect();
                    continue;
                }
                let cols: Vec<_> = line.split(';').collect();
                if cols.len() != header.len() || cols.len() < 4 {
                    continue;
                }
                let t = cols[2].parse::<i64>().ok().or_else(|| stamp(cols[2]));
                let Some(t) = t else { continue };
                produced = true;
                if t < p.from || t > p.to {
                    continue;
                }
                activity_rows += 1;
                let dim = header
                    .iter()
                    .position(|x| matches!(x.as_str(), "CPU" | "DEV" | "IFACE"));
                let device = dim.map(|i| cols[i]).unwrap_or("global");
                let device = if device == "-1" { "all" } else { device };
                d.devices.insert(device.into());
                let selected = p
                    .device
                    .as_deref()
                    .filter(|x| !x.is_empty())
                    .unwrap_or(if p.group == "cpu" { "all" } else { device });
                if selected != device {
                    continue;
                }
                for i in 3..cols.len() {
                    if Some(i) == dim
                        || (summary
                            && match p.group.as_str() {
                                "disk" => header[i] != "%util",
                                "network" => !matches!(header[i].as_str(), "rxkB/s" | "txkB/s"),
                                _ => false,
                            })
                    {
                        continue;
                    }
                    if let Ok(v) = cols[i].parse::<f64>() {
                        let key = if p.device.is_none()
                            && matches!(p.group.as_str(), "disk" | "network")
                        {
                            format!("{}:{}", device, header[i])
                        } else {
                            header[i].clone()
                        };
                        d.add(t, &key, v)
                    }
                }
            }
            let status = child.wait().await.map_err(err)?;
            let errout = errtask.await.unwrap_or_default();
            if !status.success() {
                if status.code() == Some(1)
                    && !produced
                    && errout.contains("Requested activities not available")
                {
                    unavailable += 1
                } else {
                    let reason = errout
                        .lines()
                        .rev()
                        .find(|l| !l.trim().is_empty())
                        .map(|l| l.trim().to_string())
                        .unwrap_or_else(|| format!("código {}", status.code().unwrap_or(-1)));
                    warnings.push(format!(
                        "{} {}: {}",
                        if produced {
                            "Lectura parcial de"
                        } else {
                            "No se pudo leer"
                        },
                        path.file_name().unwrap_or_default().to_string_lossy(),
                        clip(&reason, 140)
                    ))
                }
            }
        }
    }
    if d.truncated {
        warnings.push("Se alcanzó el límite de 64 series; selecciona un dispositivo".into());
    }
    let series: Vec<_> = d.series.into_iter().map(|(name, buckets)| {
        let mut points = BTreeMap::new();
        for bucket in buckets.into_values() {
            for sample in [bucket.first, bucket.min, bucket.max, bucket.last].into_iter().flatten() {
                points.insert(sample.t, sample.v);
            }
        }
        let stats = &d.stats[&name];
        json!({
            "name": name,
            "points": points.into_iter().collect::<Vec<_>>(),
            "stats": {"min": stats.min, "max": stats.max, "avg": stats.sum / stats.count as f64},
        })
    }).collect();
    Ok(Json(json!({
        "series": series,
        "devices": d.devices,
        "warnings": warnings,
        "demo": a.demo,
        "filesScanned": scanned,
        "activityRows": activity_rows,
        "activityMissing": scanned > 0 && unavailable == scanned,
    })))
}
#[tokio::main(flavor = "current_thread")]
async fn main() {
    let a = App {
        dir: std::env::var("SAR_PATH")
            .unwrap_or("/data/sar".into())
            .into(),
        slots: Arc::new(Semaphore::new(2)),
        demo: std::env::var("VISAR_DEMO").as_deref() == Ok("1"),
    };
    let app = Router::new()
        .route("/api/info", get(info))
        .route(
            "/api/query",
            get(|s, q| async move {
                tokio::time::timeout(std::time::Duration::from_secs(60), query(s, q))
                    .await
                    .unwrap_or_else(|_| {
                        Err((StatusCode::GATEWAY_TIMEOUT, "Consulta agotada".into()))
                    })
            }),
        )
        .route("/healthz", get(|| async { "ok" }))
        .fallback_service(ServeDir::new("/app/web"))
        .layer(CompressionLayer::new())
        .with_state(a);
    let listener = tokio::net::TcpListener::bind("0.0.0.0:8080").await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn extrema() {
        let mut b = Bucket::default();
        for (t, v) in [(1, 3.), (2, 99.), (3, -2.), (4, 4.)] {
            b.add(Sample { t, v });
        }
        assert_eq!(b.max.unwrap().v, 99.);
        assert_eq!(b.min.unwrap().v, -2.);
        assert_eq!(b.last.unwrap().t, 4);
    }
    #[test]
    fn sa_names() {
        assert!(is_sa("sa09"));
        assert!(is_sa("sa20261209"));
        assert!(!is_sa("sa9"));
        assert!(!is_sa("sax9"));
        assert!(!is_sa("sa"));
    }
    #[test]
    fn days() {
        let from = 1795996800;
        let to = 1798761600;
        assert!(day_matches("sa15", from, to));
        assert!(day_matches("sa20261215", from, to));
        assert!(!day_matches("sa20260215", from, to));
    }
}
