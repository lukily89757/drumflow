mod ai_studio;
mod midi;
mod storage;

use ai_studio::{
    get_ai_env_status, get_apple_music_status, pick_local_audio_file, start_ai_transcription,
    start_system_audio_capture, stop_system_audio_capture, CaptureState,
};
use midi::{
    connect_internal, connect_midi_port, disconnect_midi, get_midi_status, list_midi_ports,
    MidiState,
};
use storage::{
    delete_saved_chart, export_hit_logs_to_desktop, load_practice_sessions, load_saved_charts,
    read_audio_bytes, save_chart, save_practice_session, save_runtime_config,
};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(MidiState::default())
        .manage(CaptureState::default())
        .setup(|app| {
            // Apply authentic macOS 15 AppKit Vibrancy (NSVisualEffectView) to main window
            #[cfg(target_os = "macos")]
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_effects(
                    tauri::window::EffectsBuilder::new()
                        .effect(tauri::window::Effect::UnderWindowBackground)
                        .state(tauri::window::EffectState::FollowsWindowActiveState)
                        .build(),
                );
            }

            // Silently attempt auto-connect to Yamaha DTX430K if plugged in on launch
            let handle = app.handle().clone();
            let state = app.state::<MidiState>();
            let _ = connect_internal(&handle, &state, None);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_midi_ports,
            connect_midi_port,
            disconnect_midi,
            get_midi_status,
            load_saved_charts,
            save_chart,
            delete_saved_chart,
            load_practice_sessions,
            save_practice_session,
            save_runtime_config,
            export_hit_logs_to_desktop,
            read_audio_bytes,
            get_ai_env_status,
            get_apple_music_status,
            pick_local_audio_file,
            start_system_audio_capture,
            stop_system_audio_capture,
            start_ai_transcription
        ])
        .run(tauri::generate_context!())
        .expect("error while running DrumFlow Tauri application");
}
