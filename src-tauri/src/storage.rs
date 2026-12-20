use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

pub fn drumflow_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
    fs::create_dir_all(&base).map_err(|e| format!("创建数据目录失败: {e}"))?;
    Ok(base)
}

pub fn charts_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = drumflow_data_dir(app)?.join("charts");
    fs::create_dir_all(&dir).map_err(|e| format!("创建曲库目录失败: {e}"))?;
    Ok(dir)
}

pub fn sessions_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = drumflow_data_dir(app)?.join("sessions");
    fs::create_dir_all(&dir).map_err(|e| format!("创建日志目录失败: {e}"))?;
    Ok(dir)
}

pub fn captures_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = drumflow_data_dir(app)?.join("captures");
    fs::create_dir_all(&dir).map_err(|e| format!("创建录音目录失败: {e}"))?;
    Ok(dir)
}

#[tauri::command]
pub fn load_saved_charts(app: AppHandle) -> Result<Vec<Value>, String> {
    let root = charts_root_dir(&app)?;
    let mut charts = Vec::new();
    let entries = fs::read_dir(&root).map_err(|e| format!("读取曲库目录失败: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let chart_file = if path.is_dir() {
            path.join("chart.drumchart.json")
        } else if path.extension().and_then(|s| s.to_str()) == Some("json") {
            path
        } else {
            continue;
        };
        if chart_file.exists() {
            if let Ok(raw) = fs::read_to_string(&chart_file) {
                if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                    charts.push(val);
                }
            }
        }
    }
    Ok(charts)
}

#[tauri::command]
pub fn save_chart(app: AppHandle, chart: Value) -> Result<String, String> {
    let chart_id = chart
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "鼓谱缺少 id 字段".to_string())?;
    let safe_id: String = chart_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let dir = charts_root_dir(&app)?.join(&safe_id);
    fs::create_dir_all(&dir).map_err(|e| format!("创建鼓谱目录失败: {e}"))?;
    let file_path = dir.join("chart.drumchart.json");
    let serialized =
        serde_json::to_string_pretty(&chart).map_err(|e| format!("序列化鼓谱失败: {e}"))?;
    fs::write(&file_path, serialized).map_err(|e| format!("写入鼓谱失败: {e}"))?;
    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn delete_saved_chart(app: AppHandle, chart_id: String) -> Result<(), String> {
    let safe_id: String = chart_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let dir = charts_root_dir(&app)?.join(&safe_id);
    if dir.exists() && dir.is_dir() {
        fs::remove_dir_all(&dir).map_err(|e| format!("删除鼓谱目录失败: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn load_practice_sessions(app: AppHandle) -> Result<Vec<Value>, String> {
    let root = sessions_root_dir(&app)?;
    let mut records: Vec<(u64, Value)> = Vec::new();
    let entries = fs::read_dir(&root).map_err(|e| format!("读取练习日志目录失败: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&p) {
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                let ts = val
                    .get("timestamp")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                records.push((ts, val));
            }
        }
    }
    records.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(records.into_iter().take(100).map(|(_, v)| v).collect())
}

#[tauri::command]
pub fn save_practice_session(app: AppHandle, session: Value) -> Result<String, String> {
    let root = sessions_root_dir(&app)?;
    let id = session
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("session");
    let safe_id: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let path = root.join(format!("{safe_id}.json"));
    let serialized =
        serde_json::to_string_pretty(&session).map_err(|e| format!("序列化打击日志失败: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("写入打击日志失败: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn export_hit_logs_to_desktop(app: AppHandle, payload: Value) -> Result<String, String> {
    let target_dir = app
        .path()
        .desktop_dir()
        .or_else(|_| app.path().download_dir())
        .map_err(|e| format!("无法定位导出目录: {e}"))?;
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let path = target_dir.join(format!("drumflow_hit_logs_{ts}.json"));
    let serialized = serde_json::to_string_pretty(&payload)
        .map_err(|e| format!("序列化导出日志失败: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("导出打击日志失败: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn save_runtime_config(app: AppHandle, config: Value) -> Result<String, String> {
    let dir = drumflow_data_dir(&app)?;
    let path = dir.join("config.json");
    let serialized =
        serde_json::to_string_pretty(&config).map_err(|e| format!("序列化配置失败: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("写入配置失败: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn read_audio_bytes(path: String) -> Result<Response, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("音频文件不存在: {path}"));
    }
    let bytes = fs::read(p).map_err(|e| format!("读取音频文件失败: {e}"))?;
    Ok(Response::new(bytes))
}
