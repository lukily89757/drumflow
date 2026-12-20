use midir::{Ignore, MidiInput, MidiInputConnection};
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiPortInfo {
    pub index: usize,
    pub name: String,
    pub is_dtx: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiHitEvent {
    pub note: u8,
    pub velocity: u8,
    pub channel: u8,
    pub timestamp_us: u64,
    pub port_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiCcEvent {
    pub controller: u8,
    pub value: u8,
    pub channel: u8,
    pub timestamp_us: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiStatus {
    pub connected: bool,
    pub port_name: Option<String>,
    pub ports: Vec<MidiPortInfo>,
    pub error: Option<String>,
}

pub struct MidiState {
    connection: Mutex<Option<MidiInputConnection<()>>>,
    active_port: Mutex<Option<String>>,
}

impl Default for MidiState {
    fn default() -> Self {
        Self {
            connection: Mutex::new(None),
            active_port: Mutex::new(None),
        }
    }
}

fn is_dtx_device(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("dtx") || lower.contains("yamaha")
}

pub fn scan_ports() -> Result<Vec<MidiPortInfo>, String> {
    let midi_in = MidiInput::new("DrumFlow-Scanner")
        .map_err(|e| format!("无法初始化 MIDI 输入: {e}"))?;
    let ports = midi_in.ports();
    let mut list = Vec::with_capacity(ports.len());
    for (index, port) in ports.iter().enumerate() {
        if let Ok(name) = midi_in.port_name(port) {
            list.push(MidiPortInfo {
                index,
                is_dtx: is_dtx_device(&name),
                name,
            });
        }
    }
    Ok(list)
}

pub fn connect_internal(
    app: &AppHandle,
    state: &MidiState,
    requested_port: Option<String>,
) -> MidiStatus {
    // Close any existing connection first
    if let Ok(mut conn_guard) = state.connection.lock() {
        *conn_guard = None;
    }
    if let Ok(mut name_guard) = state.active_port.lock() {
        *name_guard = None;
    }

    let mut midi_in = match MidiInput::new("DrumFlow-DTX430K") {
        Ok(m) => m,
        Err(e) => {
            return MidiStatus {
                connected: false,
                port_name: None,
                ports: vec![],
                error: Some(format!("初始化 CoreMIDI 失败: {e}")),
            };
        }
    };
    midi_in.ignore(Ignore::SysexAndTime);

    let raw_ports = midi_in.ports();
    let mut ports_info = Vec::with_capacity(raw_ports.len());
    for (index, port) in raw_ports.iter().enumerate() {
        if let Ok(name) = midi_in.port_name(port) {
            ports_info.push(MidiPortInfo {
                index,
                is_dtx: is_dtx_device(&name),
                name,
            });
        }
    }

    if ports_info.is_empty() {
        return MidiStatus {
            connected: false,
            port_name: None,
            ports: ports_info,
            error: None,
        };
    }

    // Pick requested port, otherwise prefer Yamaha/DTX, otherwise first port
    let selected = if let Some(ref target) = requested_port {
        ports_info.iter().find(|p| &p.name == target)
    } else {
        ports_info
            .iter()
            .find(|p| p.is_dtx)
            .or_else(|| ports_info.first())
    };

    let Some(chosen) = selected else {
        return MidiStatus {
            connected: false,
            port_name: None,
            ports: ports_info,
            error: Some("未找到指定的 MIDI 设备".to_string()),
        };
    };

    let port_ref = &raw_ports[chosen.index];
    let port_name = chosen.name.clone();
    let emit_port_name = port_name.clone();
    let app_handle = app.clone();

    match midi_in.connect(
        port_ref,
        "drumflow-dtx-in",
        move |timestamp_us, message, _| {
            if message.len() < 3 {
                return;
            }
            let status = message[0] & 0xF0;
            let channel = (message[0] & 0x0F) + 1;

            // Note On with velocity > 0 (DTX400 sends Note On on ch 10 / 0x99)
            if status == 0x90 && message[2] > 0 {
                let evt = MidiHitEvent {
                    note: message[1],
                    velocity: message[2],
                    channel,
                    timestamp_us,
                    port_name: emit_port_name.clone(),
                };
                let _ = app_handle.emit("midi-hit", evt);
            } else if status == 0xB0 && message[1] == 4 {
                // CC#4 Hi-Hat foot pedal controller
                let cc = MidiCcEvent {
                    controller: message[1],
                    value: message[2],
                    channel,
                    timestamp_us,
                };
                let _ = app_handle.emit("midi-cc", cc);
            }
        },
        (),
    ) {
        Ok(conn) => {
            if let Ok(mut conn_guard) = state.connection.lock() {
                *conn_guard = Some(conn);
            }
            if let Ok(mut name_guard) = state.active_port.lock() {
                *name_guard = Some(port_name.clone());
            }
            MidiStatus {
                connected: true,
                port_name: Some(port_name),
                ports: ports_info,
                error: None,
            }
        }
        Err(e) => MidiStatus {
            connected: false,
            port_name: None,
            ports: ports_info,
            error: Some(format!("连接 MIDI 设备失败: {e}")),
        },
    }
}

#[tauri::command]
pub fn list_midi_ports() -> Result<Vec<MidiPortInfo>, String> {
    scan_ports()
}

#[tauri::command]
pub fn connect_midi_port(
    app: AppHandle,
    state: State<'_, MidiState>,
    port_name: Option<String>,
) -> MidiStatus {
    connect_internal(&app, &state, port_name)
}

#[tauri::command]
pub fn disconnect_midi(state: State<'_, MidiState>) -> MidiStatus {
    if let Ok(mut conn_guard) = state.connection.lock() {
        *conn_guard = None;
    }
    if let Ok(mut name_guard) = state.active_port.lock() {
        *name_guard = None;
    }
    let ports = scan_ports().unwrap_or_default();
    MidiStatus {
        connected: false,
        port_name: None,
        ports,
        error: None,
    }
}

#[tauri::command]
pub fn get_midi_status(state: State<'_, MidiState>) -> MidiStatus {
    let active = state
        .active_port
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let connected = state
        .connection
        .lock()
        .ok()
        .map(|g| g.is_some())
        .unwrap_or(false);
    let ports = scan_ports().unwrap_or_default();
    MidiStatus {
        connected,
        port_name: active,
        ports,
        error: None,
    }
}
