import type { CanonicalDrumVoice } from '../types/drum';

export interface VoiceMeta {
  voice: CanonicalDrumVoice;
  label: string;
  shortLabel: string;
  defaultMidiNote: number;
  keyCode: string;
  keyLabel: string;
  /** Offset in px relative to top staff line (staff line spacing = 16px, lines at 0, 16, 32, 48, 64) */
  staffDy: number;
  head: 'oval' | 'x' | 'x-circle' | 'x-open';
  laneIndex: number;
}

export const VOICE_LIST: VoiceMeta[] = [
  { voice: 'crash',        label: '吊镲 Crash',    shortLabel: '吊镲',   defaultMidiNote: 49, keyCode: 'KeyG',  keyLabel: 'G',     staffDy: -18, head: 'x-circle', laneIndex: 0 },
  { voice: 'ride',         label: '叮叮镲 Ride',   shortLabel: '叮叮镲', defaultMidiNote: 51, keyCode: 'KeyR',  keyLabel: 'R',     staffDy: -10, head: 'x',        laneIndex: 1 },
  { voice: 'hihat_open',   label: '开踩镲 Open',   shortLabel: '开镲',   defaultMidiNote: 46, keyCode: 'KeyU',  keyLabel: 'U',     staffDy: -6,  head: 'x-open',   laneIndex: 2 },
  { voice: 'hihat_closed', label: '闭踩镲 Closed', shortLabel: '踩镲',   defaultMidiNote: 42, keyCode: 'KeyJ',  keyLabel: 'J',     staffDy: -6,  head: 'x',        laneIndex: 2 },
  { voice: 'tom_high',     label: '高通 High Tom', shortLabel: '高通',   defaultMidiNote: 48, keyCode: 'KeyT',  keyLabel: 'T',     staffDy: 8,   head: 'oval',     laneIndex: 3 },
  { voice: 'tom_mid',      label: '中通 Mid Tom',  shortLabel: '中通',   defaultMidiNote: 45, keyCode: 'KeyY',  keyLabel: 'Y',     staffDy: 16,  head: 'oval',     laneIndex: 4 },
  { voice: 'snare',        label: '军鼓 Snare',    shortLabel: '军鼓',   defaultMidiNote: 38, keyCode: 'KeyF',  keyLabel: 'F',     staffDy: 24,  head: 'oval',     laneIndex: 5 },
  { voice: 'tom_floor',    label: '落地通 Floor',  shortLabel: '落地通', defaultMidiNote: 43, keyCode: 'KeyH',  keyLabel: 'H',     staffDy: 40,  head: 'oval',     laneIndex: 6 },
  { voice: 'kick',         label: '底鼓 Kick',     shortLabel: '底鼓',   defaultMidiNote: 36, keyCode: 'Space', keyLabel: 'Space', staffDy: 56,  head: 'oval',     laneIndex: 7 },
  { voice: 'hihat_pedal',  label: '踏镲 Pedal',    shortLabel: '踏镲',   defaultMidiNote: 44, keyCode: 'KeyV',  keyLabel: 'V',     staffDy: 72,  head: 'x',        laneIndex: 8 },
];

export const VOICE_META: Record<CanonicalDrumVoice, VoiceMeta> = VOICE_LIST.reduce(
  (acc, item) => {
    acc[item.voice] = item;
    return acc;
  },
  {} as Record<CanonicalDrumVoice, VoiceMeta>
);

/** Default Yamaha DTX430K (DTX400) + GM smart folding map */
export const DEFAULT_DTX430K_NOTE_MAP: Record<number, CanonicalDrumVoice> = {
  // Kick
  35: 'kick',
  36: 'kick',
  // Snare & Rimshot/Sidestick folding
  37: 'snare',
  38: 'snare',
  40: 'snare',
  // Hi-Hat
  42: 'hihat_closed',
  22: 'hihat_closed',
  44: 'hihat_pedal',
  46: 'hihat_open',
  26: 'hihat_open',
  // Toms (DTX430K 3-tom folding)
  48: 'tom_high',
  50: 'tom_high',
  45: 'tom_mid',
  47: 'tom_mid',
  43: 'tom_floor',
  41: 'tom_floor',
  // Cymbals (Crash 2 / Splash / China folded to Crash; Ride Bell folded to Ride)
  49: 'crash',
  52: 'crash',
  55: 'crash',
  57: 'crash',
  51: 'ride',
  53: 'ride',
  59: 'ride',
};

const STORAGE_KEY = 'drumflow_dtx430k_custom_map_v1';

export function loadMidiNoteMap(): Record<number, CanonicalDrumVoice> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DTX430K_NOTE_MAP };
    const custom = JSON.parse(raw) as Record<string, CanonicalDrumVoice>;
    const merged: Record<number, CanonicalDrumVoice> = { ...DEFAULT_DTX430K_NOTE_MAP };
    for (const [k, v] of Object.entries(custom)) {
      merged[Number(k)] = v;
    }
    return merged;
  } catch {
    return { ...DEFAULT_DTX430K_NOTE_MAP };
  }
}

export function saveCustomMidiBinding(
  currentMap: Record<number, CanonicalDrumVoice>,
  midiNote: number,
  voice: CanonicalDrumVoice
): Record<number, CanonicalDrumVoice> {
  const next = { ...currentMap, [midiNote]: voice };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function resetMidiBindings(): Record<number, CanonicalDrumVoice> {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  return { ...DEFAULT_DTX430K_NOTE_MAP };
}
