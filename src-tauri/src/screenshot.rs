use std::{fs, io::{Read, Write}, path::{Path, PathBuf}, sync::atomic::{AtomicU64, Ordering}};

const MAX: usize = 8 * 1024 * 1024;
const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static SEQ: AtomicU64 = AtomicU64::new(0);

fn encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let n = u32::from_be_bytes([0, chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)]);
        for i in 0..4 {
            out.push(if i > chunk.len() { '=' } else { TABLE[((n >> (18 - 6*i)) & 63) as usize] as char });
        }
    }
    out
}

pub fn decode(data: &str) -> Result<Vec<u8>, String> {
    let data = data.strip_prefix("data:image/png;base64,")
        .or_else(|| data.strip_prefix("data:image/jpeg;base64,")).unwrap_or(data);
    if data.len() > (MAX + 2) / 3 * 4 || data.len() % 4 != 0 {
        return Err("截图编码无效或超过 8 MB".into());
    }
    let mut lookup = [255u8; 256];
    for (i, b) in TABLE.iter().enumerate() { lookup[*b as usize] = i as u8; }
    let raw = data.trim_end_matches('=');
    let mut out = Vec::with_capacity(data.len() / 4 * 3);
    let (mut bits, mut n) = (0, 0u16);
    for b in raw.bytes() {
        let x = lookup[b as usize];
        if x == 255 { return Err("Base64 无效".into()); }
        n = (n << 6) | x as u16;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((n >> bits) as u8);
        }
    }
    if data.len() - raw.len() > 2 || n & ((1 << bits) - 1) != 0 {
        return Err("Base64 填充无效".into());
    }
    Ok(out)
}

fn valid(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else { return false };
    matches!(ext, "png" | "jpg") && stem.starts_with("match_") && stem.len() > 6
        && stem.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn directory(app: &Path) -> Result<PathBuf, String> {
    let dir = app.join("match_screenshots");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let root = app.canonicalize().map_err(|e| e.to_string())?;
    let real = dir.canonicalize().map_err(|e| e.to_string())?;
    if real != root.join("match_screenshots") { return Err("截图目录无效".into()); }
    Ok(real)
}

pub fn resolve(app: &Path, name: &str) -> Result<PathBuf, String> {
    if !valid(name) { return Err("截图名称无效".into()); }
    let path = directory(app)?.join(name);
    let real = path.canonicalize().map_err(|_| "截图已过期或不存在")?;
    if real != path || !real.is_file() { return Err("截图路径无效".into()); }
    Ok(real)
}

fn format_of(bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.len() > MAX { return Err("截图超过 8 MB".into()); }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { return Ok("png"); }
    if bytes.starts_with(&[255, 216, 255]) { return Ok("jpg"); }
    Err("请上传 PNG 或 JPEG 图片".into())
}

pub fn read_screenshot_data_url(app: &Path, name: &str) -> Result<String, String> {
    let file = fs::File::open(resolve(app, name)?).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(MAX as u64 + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    let mime = if format_of(&bytes)? == "png" { "png" } else { "jpeg" };
    Ok(format!("data:image/{mime};base64,{}", encode(&bytes)))
}

fn prune(dir: &Path) -> std::io::Result<()> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if valid(&entry.file_name().to_string_lossy()) && entry.file_type()?.is_file() {
            files.push((entry.metadata()?.modified()?, entry.path()));
        }
    }
    files.sort_unstable();
    for (_, path) in files.into_iter().rev().skip(100) { fs::remove_file(path)?; }
    Ok(())
}

pub fn save_screenshot_bytes(app: &Path, bytes: &[u8]) -> Result<String, String> {
    static WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let ext = format_of(bytes)?;
    let _guard = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let dir = directory(app)?;
    let ms = chrono::Utc::now().timestamp_millis();
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let name = format!("match_{ms}_{seq:010}.{ext}");
    let tmp = dir.join(format!("{name}.tmp"));
    let mut file = fs::OpenOptions::new().create_new(true).write(true).open(&tmp).map_err(|e| e.to_string())?;
    let result = file.write_all(bytes);
    drop(file);
    if let Err(e) = result.and_then(|_| fs::rename(&tmp, dir.join(&name))) {
        let _ = fs::remove_file(tmp);
        return Err(e.to_string());
    }
    prune(&dir).map_err(|e| e.to_string())?;
    Ok(name)
}

#[cfg(not(windows))]
pub fn capture(_: &Path) -> Result<String, String> {
    Err("仅 Windows 桌面端支持自动抓取游戏画面".into())
}

#[cfg(windows)]
pub fn capture(app: &Path) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let script = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$r = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$b = [System.Drawing.Bitmap]::new($r.Width, $r.Height)
$g = [System.Drawing.Graphics]::FromImage($b)
try {
    $g.CopyFromScreen($r.Location, [System.Drawing.Point]::Empty, $r.Size)
    $lit = 0
    for ($i=0; $i -lt 64; $i++) {
        for ($j=0; $j -lt 36; $j++) {
            $p = $b.GetPixel([math]::Floor(($i+0.5)*$r.Width/64), [math]::Floor(($j+0.5)*$r.Height/36))
            if ($p.R -gt 20 -or $p.G -gt 20 -or $p.B -gt 20) { $lit++ }
        }
    }
    if ($lit -lt 116) { exit 1 }
    $s = [System.IO.MemoryStream]::new()
    $b.Save($s, [System.Drawing.Imaging.ImageFormat]::Png)
    if ($s.Length -gt 8388608) { exit 1 }
    $s.WriteTo([Console]::OpenStandardOutput())
} finally { $g.Dispose(); $b.Dispose() }
"#;
    let output = std::process::Command::new("powershell.exe")
        .creation_flags(0x0800_0000)
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output().map_err(|e| e.to_string())?;
    if !output.status.success() || output.stdout.len() < 12 * 1024 {
        return Err("抓拍失败或检测到黑屏".into());
    }
    save_screenshot_bytes(app, &output.stdout)
}
