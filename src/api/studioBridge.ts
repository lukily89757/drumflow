import type {
  AiEnvStatus,
  AiProgressEvent,
  AppleMusicStatus,
  DrumChart,
  PracticeRecord,
} from '../types/drum';

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function loadSavedCharts(): Promise<DrumChart[]> {
  if (!isTauriEnv()) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<DrumChart[]>('load_saved_charts');
}

export async function saveChartToDisk(chart: DrumChart): Promise<string | null> {
  if (!isTauriEnv()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('save_chart', { chart });
}

export async function deleteSavedChart(chartId: string): Promise<void> {
  if (!isTauriEnv()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('delete_saved_chart', { chartId });
}

export async function loadPracticeSessionsFromDisk(): Promise<PracticeRecord[]> {
  if (!isTauriEnv()) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<PracticeRecord[]>('load_practice_sessions');
}

export async function savePracticeSessionToDisk(session: PracticeRecord): Promise<void> {
  if (!isTauriEnv()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('save_practice_session', { session });
}

export async function saveRuntimeConfig(config: Record<string, unknown>): Promise<void> {
  if (!isTauriEnv()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('save_runtime_config', { config });
}

export async function exportHitLogsFile(records: PracticeRecord[]): Promise<string> {
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'DrumFlow',
    description:
      'Structured DTX430K electronic drum practice hit logs for LLM rhythm & technique coaching.',
    sessionCount: records.length,
    sessions: records,
  };

  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('export_hit_logs_to_desktop', { payload });
  }

  // Browser fallback download
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `drumflow_hit_logs_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  return '浏览器已下载 drumflow_hit_logs.json';
}

export async function readAudioBytes(path: string): Promise<ArrayBuffer> {
  if (!isTauriEnv()) {
    throw new Error('音频分轨读取需要在 Tauri 桌面端运行');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<ArrayBuffer>('read_audio_bytes', { path });
}

export async function getAiEnvStatus(): Promise<AiEnvStatus> {
  if (!isTauriEnv()) {
    return {
      pythonReady: false,
      tapHelperReady: false,
      ffmpegReady: false,
      pythonPath: '',
      scriptPath: '',
      tapHelperPath: '',
    };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<AiEnvStatus>('get_ai_env_status');
}

export async function getAppleMusicStatus(): Promise<AppleMusicStatus> {
  if (!isTauriEnv()) {
    return {
      app: 'Music',
      state: 'not_running',
      title: '',
      artist: '',
      durationSec: 0,
      positionSec: 0,
    };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<AppleMusicStatus>('get_apple_music_status');
}

export async function pickLocalAudioFile(): Promise<string | null> {
  if (!isTauriEnv()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('pick_local_audio_file');
}

export async function startSystemAudioCapture(opts: {
  targetApp?: string;
  restartMusic?: boolean;
  title?: string;
  artist?: string;
}): Promise<{ outputPath: string; title: string; artist: string }> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('start_system_audio_capture', {
    targetApp: opts.targetApp ?? 'all',
    restartMusic: opts.restartMusic ?? false,
    title: opts.title ?? null,
    artist: opts.artist ?? null,
  });
}

export async function subscribeCaptureLevel(
  onLevel: (evt: { peak: number; durationSec: number }) => void
): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<{ peak: number; durationSec: number }>('capture-level', (e) => {
    onLevel(e.payload);
  });
}

export async function stopSystemAudioCapture(): Promise<{
  outputPath: string;
  title: string;
  artist: string;
  fileSizeBytes: number;
}> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke('stop_system_audio_capture');
}

export async function startAiTranscription(opts: {
  inputPath: string;
  title?: string;
  artist?: string;
}): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('start_ai_transcription', {
    inputPath: opts.inputPath,
    title: opts.title ?? null,
    artist: opts.artist ?? null,
  });
}

export async function subscribeAiEvents(handlers: {
  onProgress: (evt: AiProgressEvent) => void;
  onComplete: (payload: { jobId: string; chart: DrumChart }) => void;
  onError: (payload: { jobId: string; message: string }) => void;
}): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const un1 = await listen<AiProgressEvent>('ai-progress', (e) => handlers.onProgress(e.payload));
  const un2 = await listen<{ jobId: string; chart: DrumChart }>('ai-complete', (e) =>
    handlers.onComplete(e.payload)
  );
  const un3 = await listen<{ jobId: string; message: string }>('ai-error', (e) =>
    handlers.onError(e.payload)
  );
  return () => {
    un1();
    un2();
    un3();
  };
}
