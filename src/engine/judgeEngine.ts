import type {
  CanonicalDrumVoice,
  DrumNote,
  NoteJudgeResult,
  PracticeRecord,
  StrictnessLevel,
} from '../types/drum';

export interface TimingWindow {
  perfectMs: number;
  goodMs: number;
  label: string;
}

export const STRICTNESS_WINDOWS: Record<StrictnessLevel, TimingWindow> = {
  loose: { perfectMs: 45, goodMs: 100, label: '宽松 (±45ms)' },
  standard: { perfectMs: 28, goodMs: 65, label: '标准 (±28ms)' },
  strict: { perfectMs: 15, goodMs: 40, label: '严格 (±15ms)' },
};

export function voicesMatch(
  target: CanonicalDrumVoice,
  played: CanonicalDrumVoice,
  strictness: StrictnessLevel
): boolean {
  if (target === played) return true;
  // In loose mode, closed/open hi-hat differences are forgiven
  if (strictness === 'loose') {
    const hh = new Set<CanonicalDrumVoice>(['hihat_closed', 'hihat_open']);
    if (hh.has(target) && hh.has(played)) return true;
  }
  return false;
}

export function matchHitToNote(params: {
  notes: DrumNote[];
  judgments: Record<string, NoteJudgeResult>;
  playedVoice: CanonicalDrumVoice;
  playheadBeat: number;
  effBpm: number;
  midiOffsetMs: number;
  strictness: StrictnessLevel;
}): { note: DrumNote; result: NoteJudgeResult } | null {
  const { notes, judgments, playedVoice, playheadBeat, effBpm, midiOffsetMs, strictness } = params;
  const msPerBeat = 60000 / effBpm;
  const win = STRICTNESS_WINDOWS[strictness];
  const maxCaptureMs = win.goodMs + 45;

  let bestNote: DrumNote | null = null;
  let bestAbsMs = Infinity;
  let bestSignedMs = 0;

  for (const n of notes) {
    const existing = judgments[n.id];
    if (existing && existing.status !== 'pending') continue;
    if (!voicesMatch(n.voice, playedVoice, strictness)) continue;

    // Positive delta means user played late; subtract midiOffsetMs to compensate AUX IN output latency
    const rawDeltaMs = (playheadBeat - n.absBeat) * msPerBeat - midiOffsetMs;
    const absMs = Math.abs(rawDeltaMs);
    if (absMs < bestAbsMs && absMs <= maxCaptureMs) {
      bestNote = n;
      bestAbsMs = absMs;
      bestSignedMs = Math.round(rawDeltaMs);
    }
  }

  if (!bestNote) return null;

  let status: NoteJudgeResult['status'];
  if (bestAbsMs <= win.perfectMs) {
    status = 'perfect';
  } else if (bestSignedMs < 0) {
    status = 'early';
  } else {
    status = 'late';
  }

  return {
    note: bestNote,
    result: {
      status,
      deltaMs: bestSignedMs,
    },
  };
}

export function computeMeasureAccuracies(
  notes: DrumNote[],
  judgments: Record<string, NoteJudgeResult>,
  totalMeasures: number
): Record<number, number> {
  const result: Record<number, number> = {};
  for (let m = 1; m <= totalMeasures; m++) {
    const mNotes = notes.filter((n) => n.measure === m);
    const judged = mNotes.filter((n) => {
      const st = judgments[n.id]?.status;
      return st && st !== 'pending';
    });
    if (judged.length === 0) continue;
    const good = judged.filter((n) => {
      const st = judgments[n.id]?.status;
      return st === 'perfect' || st === 'early' || st === 'late';
    }).length;
    result[m] = Math.round((good / judged.length) * 100);
  }
  return result;
}

const RECORDS_KEY = 'drumflow_practice_records_v1';

export function loadPracticeRecords(): PracticeRecord[] {
  try {
    const raw = localStorage.getItem(RECORDS_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as PracticeRecord[];
  } catch {
    return [];
  }
}

export function savePracticeRecord(record: PracticeRecord): PracticeRecord[] {
  const prev = loadPracticeRecords();
  const next = [record, ...prev].slice(0, 60);
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
