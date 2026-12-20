export type CanonicalDrumVoice =
  | 'kick'
  | 'snare'
  | 'hihat_closed'
  | 'hihat_open'
  | 'hihat_pedal'
  | 'tom_high'
  | 'tom_mid'
  | 'tom_floor'
  | 'crash'
  | 'ride';

export type PracticeMode = 'playalong' | 'wait' | 'free';
export type ViewMode = 'staff' | 'lanes';
export type StrictnessLevel = 'loose' | 'standard' | 'strict';
export type JudgeStatus = 'pending' | 'perfect' | 'early' | 'late' | 'miss';
export type NavPage = 'practice' | 'library' | 'analytics';

export interface DrumNote {
  id: string;
  measure: number; // 1-based
  beatInMeasure: number; // 0.0 .. <numerator
  absBeat: number; // 0-based across chart
  voice: CanonicalDrumVoice;
  velocity: number; // 1..127
  isAccent?: boolean;
  isGhost?: boolean;
}

export interface AudioStems {
  drumsPath?: string;
  backingTrackPath?: string;
}

export interface DrumChart {
  id: string;
  title: string;
  subtitle: string;
  category: 'rudiments' | 'groove' | 'funk' | 'fills';
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  bpm: number;
  numerator: number;
  denominator: number;
  measures: number;
  source: 'builtin' | 'guitar_pro' | 'midi' | 'musicxml' | 'ai_audio';
  audioOffsetMs?: number;
  durationSec?: number;
  audioStems?: AudioStems;
  notes: DrumNote[];
}

export interface NoteJudgeResult {
  status: JudgeStatus;
  deltaMs: number;
  velocity?: number;
}

export interface HitLogEntry {
  timestampMs: number;
  measure: number;
  beatInMeasure: number;
  absBeat: number;
  targetVoice: CanonicalDrumVoice | null;
  playedVoice: CanonicalDrumVoice | 'unmapped';
  rawMidiNote?: number | null;
  velocity: number;
  deltaMs: number;
  status: JudgeStatus;
  speedPct: number;
  fromHardware: boolean;
}

export interface MissedNoteEntry {
  id: string;
  measure: number;
  beatInMeasure: number;
  absBeat: number;
  voice: CanonicalDrumVoice;
}

export interface MidiPortInfo {
  index: number;
  name: string;
  isDtx: boolean;
}

export interface MidiStatus {
  connected: boolean;
  portName: string | null;
  ports: MidiPortInfo[];
  error: string | null;
  backend: 'tauri-coremidi' | 'web-midi' | 'virtual';
}

export interface MidiHitEvent {
  note: number;
  velocity: number;
  channel: number;
  timestampUs: number;
  portName: string;
}

export interface PracticeRecord {
  id: string;
  chartId: string;
  chartTitle: string;
  timestamp: number;
  bpm?: number;
  strictness?: StrictnessLevel;
  midiOffsetMs?: number;
  accuracy: number;
  avgDeltaMs: number;
  speedPct: number;
  durationSec: number;
  measureAccuracies: Record<number, number>;
  hitCount?: number;
  missedNotes?: MissedNoteEntry[];
  hitLogs?: HitLogEntry[];
}

export interface AiEnvStatus {
  pythonReady: boolean;
  tapHelperReady: boolean;
  ffmpegReady: boolean;
  pythonPath: string;
  scriptPath: string;
  tapHelperPath: string;
}

export interface AppleMusicStatus {
  app: string;
  state: 'playing' | 'paused' | 'stopped' | 'not_running' | string;
  title: string;
  artist: string;
  durationSec: number;
  positionSec: number;
}

export interface AiProgressEvent {
  jobId: string;
  stage: string;
  percent: number;
  message: string;
}
