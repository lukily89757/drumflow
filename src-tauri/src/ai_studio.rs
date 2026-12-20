use crate::storage::{captures_root_dir, charts_root_dir};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiEnvStatus {
    pub python_ready: bool,
    pub tap_helper_ready: bool,
    pub ffmpeg_ready: bool,
    pub python_path: String,
    pub script_path: String,
    pub tap_helper_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppleMusicStatus {
    pub app: String,
    pub state: String,
    pub title: String,
    pub artist: String,
    pub duration_sec: f64,
    pub position_sec: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStartResult {
    pub output_path: String,
    pub title: String,
    pub artist: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStopResult {
    pub output_path: String,
    pub title: String,
    pub artist: String,
    pub file_size_bytes: u64,
}

struct ActiveCapture {
    child: Child,
    output_path: String,
    title: String,
    artist: String,
}

pub struct CaptureState {
    active: Mutex<Option<ActiveCapture>>,
}

impl Default for CaptureState {
    fn default() -> Self {
        Self {
            active: Mutex::new(None),
        }
    }
}

fn project_root() -> PathBuf {
    // CARGO_MANIFEST_DIR is .../drum/src-tauri during dev builds
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    manifest_dir
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or(manifest_dir)
}

fn tap_helper_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("audio-tap")
        .join("drumflow-tap")
}

fn ai_python_path() -> PathBuf {
    project_root()
        .join("ai-engine")
        .join(".venv")
        .join("bin")
        .join("python")
}

fn ai_script_path() -> PathBuf {
    project_root().join("ai-engine").join("transcribe.py")
}

#[tauri::command]
pub fn get_ai_env_status() -> AiEnvStatus {
    let py = ai_python_path();
    let script = ai_script_path();
    let tap = tap_helper_path();
    let ffmpeg_ready = PathBuf::from("/opt/homebrew/bin/ffmpeg").exists()
        || PathBuf::from("/usr/local/bin/ffmpeg").exists();
    AiEnvStatus {
        python_ready: py.exists() && script.exists(),
        tap_helper_ready: tap.exists(),
        ffmpeg_ready,
        python_path: py.to_string_lossy().to_string(),
        script_path: script.to_string_lossy().to_string(),
        tap_helper_path: tap.to_string_lossy().to_string(),
    }
}

#[tauri::command]
pub fn get_apple_music_status() -> Result<AppleMusicStatus, String> {
    let helper = tap_helper_path();
    if !helper.exists() {
        return Err("未找到 macOS 音频捕获工具 drumflow-tap".to_string());
    }
    let output = Command::new(&helper)
        .arg("now-playing")
        .output()
        .map_err(|e| format!("查询 Apple Music 状态失败: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str::<AppleMusicStatus>(stdout.trim())
        .map_err(|e| format!("解析 Apple Music 状态失败: {e} ({stdout})"))
}

#[tauri::command]
pub fn pick_local_audio_file() -> Result<Option<String>, String> {
    let script = r#"
try
    set f to choose file with prompt "选择要 AI 扒谱的音乐文件 (MP3 / WAV / M4A / FLAC)" of type {"public.audio"}
    return POSIX path of f
on error number -128
    return ""
end try
"#;
    let out = Command::new("/usr/bin/osascript")
        .arg("-e")
        .arg(script)
        .output()
        .map_err(|e| format!("打开文件选择器失败: {e}"))?;
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if path.is_empty() {
        Ok(None)
    } else {
        Ok(Some(path))
    }
}

#[tauri::command]
pub fn start_system_audio_capture(
    app: AppHandle,
    state: State<'_, CaptureState>,
    target_app: Option<String>,
    restart_music: Option<bool>,
    title: Option<String>,
    artist: Option<String>,
) -> Result<CaptureStartResult, String> {
    let helper = tap_helper_path();
    if !helper.exists() {
        return Err("音频捕获辅助程序未编译".to_string());
    }

    // Stop any existing capture first
    {
        let mut guard = state.active.lock().map_err(|_| "状态锁异常".to_string())?;
        if let Some(mut old) = guard.take() {
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let out_wav = captures_root_dir(&app)?.join(format!("capture_{ts}.wav"));
    let out_str = out_wav.to_string_lossy().to_string();

    let mut cmd = Command::new(&helper);
    cmd.arg("record")
        .arg("--output")
        .arg(&out_str)
        .arg("--app")
        .arg(target_app.unwrap_or_else(|| "all".to_string()));
    if restart_music.unwrap_or(false) {
        cmd.arg("--restart-music");
    }

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 CoreAudio 音频捕获失败: {e}"))?;

    // Stream live audio level events from drumflow-tap stdout
    if let Some(stdout) = child.stdout.take() {
        let app_handle = app.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().flatten() {
                if let Ok(val) = serde_json::from_str::<Value>(&line) {
                    if val.get("type").and_then(|v| v.as_str()) == Some("level") {
                        let _ = app_handle.emit("capture-level", val);
                    }
                }
            }
        });
    }

    let final_title = title
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("系统录制片段 {ts}"));
    let final_artist = artist.unwrap_or_default();

    {
        let mut guard = state.active.lock().map_err(|_| "状态锁异常".to_string())?;
        *guard = Some(ActiveCapture {
            child,
            output_path: out_str.clone(),
            title: final_title.clone(),
            artist: final_artist.clone(),
        });
    }

    Ok(CaptureStartResult {
        output_path: out_str,
        title: final_title,
        artist: final_artist,
    })
}

#[tauri::command]
pub fn stop_system_audio_capture(
    state: State<'_, CaptureState>,
) -> Result<CaptureStopResult, String> {
    let mut cap = {
        let mut guard = state.active.lock().map_err(|_| "状态锁异常".to_string())?;
        guard
            .take()
            .ok_or_else(|| "当前没有正在进行的音频捕获".to_string())?
    };

    if let Some(mut stdin) = cap.child.stdin.take() {
        let _ = stdin.write_all(b"STOP\n");
        let _ = stdin.flush();
    }

    let status = cap
        .child
        .wait()
        .map_err(|e| format!("等待录音进程结束失败: {e}"))?;

    if !status.success() {
        if let Some(mut stderr) = cap.child.stderr.take() {
            let mut err_buf = String::new();
            let _ = std::io::Read::read_to_string(&mut stderr, &mut err_buf);
            if !err_buf.trim().is_empty() {
                return Err(err_buf.trim().to_string());
            }
        }
    }

    let size = std::fs::metadata(&cap.output_path)
        .map(|m| m.len())
        .unwrap_or(0);
    // 48kHz * 2ch * 2bytes ~= 192,000 bytes/sec; require at least ~2 seconds & non-silence
    if size <= 1024 {
        return Err(
            "未录制到有效音频数据。请确认系统设置 → 隐私与安全性 → 录屏与系统录音中已允许权限，且音乐正在播放。"
                .to_string(),
        );
    }

    // Inspect WAV PCM peak & duration before running Demucs
    if let Ok(raw) = std::fs::read(&cap.output_path) {
        if raw.len() > 44 {
            let sr = u32::from_le_bytes([raw[24], raw[25], raw[26], raw[27]]).max(1) as f64;
            let ch = u16::from_le_bytes([raw[22], raw[23]]).max(1) as f64;
            let data_bytes = (raw.len() - 44) as f64;
            let dur_sec = data_bytes / (sr * ch * 2.0);
            let mut max_abs: i32 = 0;
            // Sample stride for fast peak scan
            let mut idx = 44;
            while idx + 1 < raw.len() {
                let s = i16::from_le_bytes([raw[idx], raw[idx + 1]]) as i32;
                let a = s.abs();
                if a > max_abs {
                    max_abs = a;
                }
                idx += 16;
            }
            let peak_norm = (max_abs as f64) / 32768.0;
            if dur_sec < 2.2 {
                return Err(format!(
                    "录音时长过短（仅 {:.1} 秒），无法准确分析节奏。请至少录制 10–30 秒后再点停止。",
                    dur_sec
                ));
            }
            if peak_norm < 0.004 {
                return Err(format!(
                    "录制了 {:.1} 秒但几乎是静音（峰值 {:.4}）。请检查音乐是否正在出声，并在 Apple Music 设置里关闭杜比全景声后重试。",
                    dur_sec, peak_norm
                ));
            }
        }
    }

    Ok(CaptureStopResult {
        output_path: cap.output_path,
        title: cap.title,
        artist: cap.artist,
        file_size_bytes: size,
    })
}

#[tauri::command]
pub fn start_ai_transcription(
    app: AppHandle,
    input_path: String,
    title: Option<String>,
    artist: Option<String>,
) -> Result<String, String> {
    let py = ai_python_path();
    let script = ai_script_path();
    if !py.exists() {
        return Err(format!(
            "本地 Python AI 环境尚未安装完成 ({})",
            py.display()
        ));
    }
    if !script.exists() {
        return Err(format!("找不到 AI 扒谱脚本 ({})", script.display()));
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let job_id = format!("ai-{ts}");
    let out_dir = charts_root_dir(&app)?.join(&job_id);
    std::fs::create_dir_all(&out_dir).map_err(|e| format!("创建输出目录失败: {e}"))?;

    let job_id_clone = job_id.clone();
    let app_handle = app.clone();
    let final_title = title.unwrap_or_default();
    let final_artist = artist.unwrap_or_default();

    std::thread::spawn(move || {
        let mut cmd = Command::new(&py);
        cmd.arg(&script)
            .arg("--input")
            .arg(&input_path)
            .arg("--out-dir")
            .arg(&out_dir)
            .arg("--title")
            .arg(&final_title)
            .arg("--artist")
            .arg(&final_artist)
            .env(
                "PATH",
                format!(
                    "/opt/homebrew/bin:/usr/local/bin:{}",
                    std::env::var("PATH").unwrap_or_default()
                ),
            )
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let _ = app_handle.emit(
            "ai-progress",
            serde_json::json!({
                "jobId": job_id_clone,
                "stage": "init",
                "percent": 5,
                "message": "正在启动本地 Python AI 引擎..."
            }),
        );

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let _ = app_handle.emit(
                    "ai-error",
                    serde_json::json!({
                        "jobId": job_id_clone,
                        "message": format!("启动 Python AI 引擎失败: {e}")
                    }),
                );
                return;
            }
        };

        if let Some(stdout) = child.stdout.take() {
            let reader = BufReader::new(stdout);
            for line in reader.lines().flatten() {
                if let Ok(mut val) = serde_json::from_str::<Value>(&line) {
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert("jobId".to_string(), Value::String(job_id_clone.clone()));
                    }
                    let evt_type = val
                        .get("type")
                        .and_then(|v| v.as_str())
                        .unwrap_or("progress");
                    match evt_type {
                        "progress" => {
                            let _ = app_handle.emit("ai-progress", val);
                        }
                        "result" => {
                            let _ = app_handle.emit("ai-complete", val);
                        }
                        "error" => {
                            let _ = app_handle.emit("ai-error", val);
                        }
                        _ => {}
                    }
                }
            }
        }

        let status = child.wait();
        if let Ok(st) = status {
            if !st.success() {
                let mut err_msg = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = std::io::Read::read_to_string(&mut stderr, &mut err_msg);
                }
                if !err_msg.trim().is_empty() {
                    let _ = app_handle.emit(
                        "ai-error",
                        serde_json::json!({
                            "jobId": job_id_clone,
                            "message": err_msg.trim()
                        }),
                    );
                }
            }
        }
    });

    Ok(job_id)
}
