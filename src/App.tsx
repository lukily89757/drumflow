import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AiProgressEvent,
  CanonicalDrumVoice,
  DrumChart,
  HitLogEntry,
  JudgeStatus,
  MidiStatus,
  NavPage,
  NoteJudgeResult,
  PracticeMode,
  PracticeRecord,
  StrictnessLevel,
  ViewMode,
} from './types/drum';
import { BUILTIN_CHARTS } from './data/builtinCharts';
import {
  loadMidiNoteMap,
  resetMidiBindings,
  saveCustomMidiBinding,
  VOICE_LIST,
  VOICE_META,
} from './midi/dtx430k';
import {
  connectMidiPort,
  getMidiStatus,
  subscribeMidiHits,
} from './midi/midiBridge';
import {
  deleteSavedChart,
  loadPracticeSessionsFromDisk,
  loadSavedCharts,
  saveChartToDisk,
  savePracticeSessionToDisk,
  saveRuntimeConfig,
  subscribeAiEvents,
} from './api/studioBridge';
import { audioEngine } from './audio/audioEngine';
import { stemPlayer } from './audio/stemPlayer';
import {
  computeMeasureAccuracies,
  loadPracticeRecords,
  matchHitToNote,
  savePracticeRecord,
  STRICTNESS_WINDOWS,
  voicesMatch,
} from './engine/judgeEngine';
import { StaffView } from './components/StaffView';
import { LaneView } from './components/LaneView';
import { FreePlayView } from './components/FreePlayView';
import { CalibrationModal } from './components/CalibrationModal';
import { AiStudioModal } from './components/AiStudioModal';
import { LibraryView } from './components/LibraryView';
import { AnalyticsView } from './components/AnalyticsView';

const OFFSET_STORAGE_KEY = 'drumflow_midi_offset_ms_v1';

const DOCK_PADS: CanonicalDrumVoice[] = [
  'kick',
  'snare',
  'hihat_closed',
  'hihat_open',
  'tom_high',
  'tom_mid',
  'tom_floor',
  'crash',
  'ride',
];

const MODE_LABELS: Record<PracticeMode, string> = {
  playalong: '跟打',
  wait: '等待',
  free: '稳拍',
};

const JUDGE_COLOR_TEXT: Record<JudgeStatus, string> = {
  pending: 'text-[#71717A]',
  perfect: 'text-[#16A34A]',
  early: 'text-[#D97706]',
  late: 'text-[#2563EB]',
  miss: 'text-[#DC2626]',
};

const JUDGE_BG: Record<JudgeStatus, string> = {
  pending: '#71717A',
  perfect: '#16A34A',
  early: '#D97706',
  late: '#2563EB',
  miss: '#DC2626',
};

export function App() {
  // Navigation, Charts & Persisted Sessions
  const [page, setPage] = useState<NavPage>('practice');
  const [savedCharts, setSavedCharts] = useState<DrumChart[]>([]);
  const [activeChart, setActiveChart] = useState<DrumChart>(BUILTIN_CHARTS[0]);
  const [records, setRecords] = useState<PracticeRecord[]>(() => loadPracticeRecords());

  // Practice Settings
  const [mode, setMode] = useState<PracticeMode>('playalong');
  const [viewMode, setViewMode] = useState<ViewMode>('staff');
  const [strictness, setStrictness] = useState<StrictnessLevel>('standard');
  const [speedPct, setSpeedPct] = useState<number>(100);
  const [loopEnabled, setLoopEnabled] = useState<boolean>(true);
  const [loopStartBeat, setLoopStartBeat] = useState<number>(0);
  const [loopEndBeat, setLoopEndBeat] = useState<number>(
    BUILTIN_CHARTS[0].measures * BUILTIN_CHARTS[0].numerator
  );
  const [autoSpeedUp, setAutoSpeedUp] = useState<boolean>(false);
  const [countInEnabled, setCountInEnabled] = useState<boolean>(true);
  const [metronomeEnabled, setMetronomeEnabled] = useState<boolean>(true);
  const [guideDrumVol, setGuideDrumVol] = useState<number>(35);
  const [backingVol, setBackingVol] = useState<number>(90);
  const [stemsLoaded, setStemsLoaded] = useState<boolean>(false);

  // Lightweight Chart Tweak Mode
  const [editMode, setEditMode] = useState<boolean>(false);
  const [editVoice, setEditVoice] = useState<CanonicalDrumVoice>('snare');

  // Popovers & Modals
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [calibrationOpen, setCalibrationOpen] = useState<boolean>(false);
  const [aiStudioOpen, setAiStudioOpen] = useState<boolean>(false);
  const [aiProgress, setAiProgress] = useState<AiProgressEvent | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  // Hardware & MIDI State
  const [midiStatus, setMidiStatus] = useState<MidiStatus>({
    connected: false,
    portName: null,
    ports: [],
    error: null,
    backend: 'virtual',
  });
  const [midiNoteMap, setMidiNoteMap] = useState<Record<number, CanonicalDrumVoice>>(() =>
    loadMidiNoteMap()
  );
  const [midiOffsetMs, setMidiOffsetMs] = useState<number>(() => {
    try {
      const v = localStorage.getItem(OFFSET_STORAGE_KEY);
      return v ? Number(v) : 18;
    } catch {
      return 18;
    }
  });
  const [lastRawMidiNote, setLastRawMidiNote] = useState<{
    note: number;
    velocity: number;
    seq: number;
  } | null>(null);
  const rawSeqRef = useRef(0);

  // Playback & Live Scoring State
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [countInRemaining, setCountInRemaining] = useState<number>(0);
  const [playheadBeat, setPlayheadBeat] = useState<number>(0);
  const [judgments, setJudgments] = useState<Record<string, NoteJudgeResult>>({});
  const [combo, setCombo] = useState<number>(0);
  const [lastJudge, setLastJudge] = useState<{
    status: JudgeStatus;
    deltaMs: number;
    label: string;
  }>({ status: 'pending', deltaMs: 0, label: '准备就绪' });
  const [activePads, setActivePads] = useState<Record<string, boolean>>({});
  const [freeDeltas, setFreeDeltas] = useState<number[]>([]);
  const [freeVelocities, setFreeVelocities] = useState<number[]>([]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Mutable refs for 60fps loop without stale closures
  const playheadRef = useRef<number>(0);
  const judgmentsRef = useRef<Record<string, NoteJudgeResult>>({});
  const hitLogsRef = useRef<HitLogEntry[]>([]);
  const lastFrameRef = useRef<number | null>(null);
  const lastMetroBeatRef = useRef<number>(-1);
  const triggeredGuideIdsRef = useRef<Set<string>>(new Set());
  const sessionStartMsRef = useRef<number>(Date.now());
  const countInBeatRef = useRef<number>(0);
  const settingsPopoverRef = useRef<HTMLDivElement | null>(null);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const padTimersRef = useRef<Record<string, number>>({});

  const allCharts = useMemo(() => [...savedCharts, ...BUILTIN_CHARTS], [savedCharts]);
  const totalBeats = activeChart.measures * activeChart.numerator;
  const effBpm = Math.round((activeChart.bpm * speedPct) / 100);
  const hasRealStems = Boolean(activeChart.audioStems?.backingTrackPath) && stemsLoaded;

  useEffect(() => {
    judgmentsRef.current = judgments;
  }, [judgments]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3000);
  }, []);

  // Load persisted AI charts & practice hit logs from disk on launch
  useEffect(() => {
    void loadSavedCharts().then((charts) => {
      if (charts.length > 0) setSavedCharts(charts);
    });
    void loadPracticeSessionsFromDisk().then((diskSessions) => {
      if (diskSessions.length > 0) setRecords(diskSessions);
    });
  }, []);

  // Load real audio stems whenever activeChart changes
  useEffect(() => {
    let cancelled = false;
    setStemsLoaded(false);
    if (activeChart.audioStems?.backingTrackPath) {
      void stemPlayer.loadStems(activeChart.audioStems).then((ok) => {
        if (!cancelled) setStemsLoaded(ok);
      });
    } else {
      stemPlayer.clear();
    }
    return () => {
      cancelled = true;
      stemPlayer.stop();
    };
  }, [activeChart.id, activeChart.audioStems]);

  // Live volume & playback rate updates for real dual-stem player
  useEffect(() => {
    stemPlayer.setVolumes(backingVol / 100, guideDrumVol / 100);
  }, [backingVol, guideDrumVol]);

  useEffect(() => {
    stemPlayer.setPlaybackRate(speedPct / 100);
  }, [speedPct]);

  // Poll / initialize MIDI status
  const refreshMidi = useCallback(async (portName?: string | null) => {
    try {
      const st =
        portName !== undefined ? await connectMidiPort(portName) : await getMidiStatus();
      setMidiStatus(st);
    } catch {
      // ignore in pure web preview
    }
  }, []);

  useEffect(() => {
    void refreshMidi();
  }, [refreshMidi]);

  // Persist live hardware & judgment settings snapshot for MCP diagnostics
  useEffect(() => {
    void saveRuntimeConfig({
      updatedAt: new Date().toISOString(),
      midiStatus,
      midiOffsetMs,
      strictness,
      strictnessWindows: STRICTNESS_WINDOWS[strictness],
      midiNoteMap,
      activeChartId: activeChart.id,
      activeChartTitle: activeChart.title,
      speedPct,
      mode,
    });
  }, [midiStatus, midiOffsetMs, strictness, midiNoteMap, activeChart.id, activeChart.title, speedPct, mode]);

  // Subscribe to AI transcription events
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void subscribeAiEvents({
      onProgress: (evt) => {
        setAiProgress(evt);
      },
      onComplete: ({ chart }) => {
        setAiProgress(null);
        setAiError(null);
        setAiStudioOpen(false);
        setSavedCharts((prev) => [chart, ...prev.filter((c) => c.id !== chart.id)]);
        setActiveChart(chart);
        setPage('practice');
        setLoopStartBeat(0);
        setLoopEndBeat(chart.measures * chart.numerator);
        playheadRef.current = 0;
        setPlayheadBeat(0);
        judgmentsRef.current = {};
        setJudgments({});
        hitLogsRef.current = [];
        setIsPlaying(false);
        stemPlayer.stop();
        showToast(`AI 扒谱完成：《${chart.title}》（${chart.bpm} BPM · ${chart.measures} 小节）`);
      },
      onError: ({ message }) => {
        setAiProgress(null);
        setAiError(message);
      },
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [showToast]);

  // Close settings popover on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!settingsOpen) return;
      const t = e.target as Node;
      if (
        settingsPopoverRef.current &&
        !settingsPopoverRef.current.contains(t) &&
        settingsBtnRef.current &&
        !settingsBtnRef.current.contains(t)
      ) {
        setSettingsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [settingsOpen]);

  const findNextWaitBeat = useCallback(
    (
      chart: DrumChart,
      curJudgments: Record<string, NoteJudgeResult>,
      startB: number,
      endB: number
    ) => {
      const next = chart.notes.find(
        (n) =>
          n.absBeat >= startB &&
          n.absBeat < endB &&
          (!curJudgments[n.id] || curJudgments[n.id].status === 'pending')
      );
      return next ? next.absBeat : startB;
    },
    []
  );

  const flashPad = useCallback((voice: CanonicalDrumVoice) => {
    setActivePads((prev) => ({ ...prev, [voice]: true }));
    const existing = padTimersRef.current[voice];
    if (existing) window.clearTimeout(existing);
    padTimersRef.current[voice] = window.setTimeout(() => {
      setActivePads((prev) => ({ ...prev, [voice]: false }));
      delete padTimersRef.current[voice];
    }, 180);
  }, []);

  // Core drum hit handler (from DTX430K hardware MIDI or virtual keyboard/buttons)
  const handleVoiceHit = useCallback(
    (
      voice: CanonicalDrumVoice,
      velocity: number,
      fromHardware: boolean,
      rawMidiNote?: number | null
    ) => {
      flashPad(voice);

      // Scheme 1 (AUX IN): only synthesize sound for virtual pads/keyboard so DTX430K stays zero-latency
      if (!fromHardware) {
        audioEngine.playDrum(voice, velocity, 0.72);
      }

      if (calibrationOpen || aiStudioOpen) return;

      const curBeat = playheadRef.current;
      const curMeasure = Math.floor(curBeat / activeChart.numerator) + 1;
      const curBeatInMeasure = Number((curBeat % activeChart.numerator).toFixed(3));

      const pushHitLog = (
        targetVoice: CanonicalDrumVoice | null,
        status: JudgeStatus,
        deltaMs: number
      ) => {
        hitLogsRef.current.push({
          timestampMs: Date.now(),
          measure: curMeasure,
          beatInMeasure: curBeatInMeasure,
          absBeat: Number(curBeat.toFixed(4)),
          targetVoice,
          playedVoice: voice,
          rawMidiNote: rawMidiNote ?? null,
          velocity,
          deltaMs,
          status,
          speedPct,
          fromHardware,
        });
      };

      // Free-Play Mode
      if (mode === 'free') {
        const msPerBeat = 60000 / effBpm;
        const nearestBeat = Math.round(curBeat);
        const signedMs = Math.round(
          (curBeat - nearestBeat) * msPerBeat - (fromHardware ? midiOffsetMs : 0)
        );
        const clamped = Math.max(-90, Math.min(90, signedMs));
        setFreeDeltas((prev) => [...prev.slice(-39), clamped]);
        setFreeVelocities((prev) => [...prev.slice(-39), velocity]);
        const st: JudgeStatus =
          Math.abs(clamped) <= 18 ? 'perfect' : clamped < 0 ? 'early' : 'late';
        const sign = clamped > 0 ? '+' : '';
        setLastJudge({
          status: st,
          deltaMs: clamped,
          label: `${st === 'perfect' ? '稳' : st === 'early' ? '早' : '晚'} ${sign}${clamped}ms`,
        });
        pushHitLog(voice, st, clamped);
        return;
      }

      // Wait Mode
      if (mode === 'wait') {
        const targets = activeChart.notes.filter(
          (n) =>
            Math.abs(n.absBeat - curBeat) < 0.01 &&
            (!judgmentsRef.current[n.id] || judgmentsRef.current[n.id].status === 'pending')
        );
        const matched = targets.find((n) => voicesMatch(n.voice, voice, strictness));
        if (matched) {
          const nextJ: Record<string, NoteJudgeResult> = {
            ...judgmentsRef.current,
            [matched.id]: { status: 'perfect', deltaMs: 0, velocity },
          };
          judgmentsRef.current = nextJ;
          setJudgments(nextJ);
          setCombo((c) => c + 1);
          setLastJudge({ status: 'perfect', deltaMs: 0, label: '命中' });
          pushHitLog(matched.voice, 'perfect', 0);

          const stillLeft = targets.some(
            (t) => t.id !== matched.id && (!nextJ[t.id] || nextJ[t.id].status === 'pending')
          );
          if (!stillLeft) {
            const nextBeat = findNextWaitBeat(activeChart, nextJ, loopStartBeat, loopEndBeat);
            if (nextBeat === loopStartBeat && curBeat >= loopStartBeat) {
              judgmentsRef.current = {};
              setJudgments({});
            }
            playheadRef.current = nextBeat;
            setPlayheadBeat(nextBeat);
          }
        } else {
          setCombo(0);
          setLastJudge({
            status: 'miss',
            deltaMs: 0,
            label: `应敲 ${targets.map((t) => VOICE_META[t.voice].shortLabel).join(' + ') || '下一拍'}`,
          });
          pushHitLog(targets[0]?.voice ?? null, 'miss', 0);
        }
        return;
      }

      // Play-Along Mode
      if (countInRemaining > 0) return;
      const hit = matchHitToNote({
        notes: activeChart.notes,
        judgments: judgmentsRef.current,
        playedVoice: voice,
        playheadBeat: curBeat,
        effBpm,
        midiOffsetMs: fromHardware ? midiOffsetMs : 0,
        strictness,
      });

      if (hit) {
        const nextJ: Record<string, NoteJudgeResult> = {
          ...judgmentsRef.current,
          [hit.note.id]: { ...hit.result, velocity },
        };
        judgmentsRef.current = nextJ;
        setJudgments(nextJ);
        setCombo((c) => c + 1);
        const sign = hit.result.deltaMs > 0 ? '+' : '';
        const name =
          hit.result.status === 'perfect'
            ? 'Perfect'
            : hit.result.status === 'early'
              ? '早'
              : '晚';
        setLastJudge({
          status: hit.result.status,
          deltaMs: hit.result.deltaMs,
          label: `${name} ${sign}${hit.result.deltaMs}ms`,
        });
        pushHitLog(hit.note.voice, hit.result.status, hit.result.deltaMs);
      } else {
        setCombo(0);
        setLastJudge({ status: 'miss', deltaMs: 0, label: '拍外击打' });
        pushHitLog(null, 'miss', 0);
      }
    },
    [
      activeChart,
      aiStudioOpen,
      calibrationOpen,
      countInRemaining,
      effBpm,
      findNextWaitBeat,
      flashPad,
      loopEndBeat,
      loopStartBeat,
      midiOffsetMs,
      mode,
      speedPct,
      strictness,
    ]
  );

  // Subscribe to CoreMIDI / Web MIDI events
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void subscribeMidiHits((evt) => {
      rawSeqRef.current += 1;
      setLastRawMidiNote({
        note: evt.note,
        velocity: evt.velocity,
        seq: rawSeqRef.current,
      });
      const mappedVoice = midiNoteMap[evt.note];
      if (mappedVoice) {
        handleVoiceHit(mappedVoice, evt.velocity, true, evt.note);
      } else if (!calibrationOpen && !aiStudioOpen) {
        // Record unmapped raw MIDI note so MCP diagnose_missed_notes can immediately spot unmapped pads
        const curBeat = playheadRef.current;
        hitLogsRef.current.push({
          timestampMs: Date.now(),
          measure: Math.floor(curBeat / activeChart.numerator) + 1,
          beatInMeasure: Number((curBeat % activeChart.numerator).toFixed(3)),
          absBeat: Number(curBeat.toFixed(4)),
          targetVoice: null,
          playedVoice: 'unmapped',
          rawMidiNote: evt.note,
          velocity: evt.velocity,
          deltaMs: 0,
          status: 'miss',
          speedPct,
          fromHardware: true,
        });
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [midiNoteMap, handleVoiceHit, calibrationOpen, aiStudioOpen, activeChart.numerator, speedPct]);

  // Keyboard shortcuts
  useEffect(() => {
    const codeToVoice = new Map<string, CanonicalDrumVoice>();
    for (const v of VOICE_LIST) {
      codeToVoice.set(v.keyCode, v.voice);
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.repeat) return;
      const v = codeToVoice.get(e.code);
      if (v) {
        e.preventDefault();
        handleVoiceHit(v, 102, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleVoiceHit]);

  // Start real dual-stem audio aligned to current beat
  const startRealAudioAtBeat = useCallback(
    (beat: number) => {
      if (!hasRealStems || mode === 'free') return;
      const offsetMs = activeChart.audioOffsetMs ?? 0;
      const beatSec = (beat * 60) / activeChart.bpm;
      const targetAudioSec = Math.max(0, offsetMs / 1000 + beatSec);
      stemPlayer.start(targetAudioSec, speedPct / 100, backingVol / 100, guideDrumVol / 100);
    },
    [activeChart.audioOffsetMs, activeChart.bpm, backingVol, guideDrumVol, hasRealStems, mode, speedPct]
  );

  // Save finished session (including full hitLogs for LLM analysis!)
  const finalizePass = useCallback(
    (curJudgments: Record<string, NoteJudgeResult>) => {
      const relevant = activeChart.notes.filter(
        (n) => n.absBeat >= loopStartBeat && n.absBeat < loopEndBeat
      );
      const judged = relevant
        .map((n) => curJudgments[n.id])
        .filter((j): j is NoteJudgeResult => Boolean(j && j.status !== 'pending'));
      if (judged.length < 4 && hitLogsRef.current.length < 4) return;

      const good = judged.filter((j) => j.status !== 'miss');
      const acc = judged.length > 0 ? Math.round((good.length / judged.length) * 100) : 100;
      const avgDelta =
        good.length > 0
          ? Math.round(good.reduce((a, b) => a + b.deltaMs, 0) / good.length)
          : 0;
      const mAcc = computeMeasureAccuracies(activeChart.notes, curJudgments, activeChart.measures);
      const durationSec = Math.max(
        5,
        Math.round((Date.now() - sessionStartMsRef.current) / 1000)
      );
      sessionStartMsRef.current = Date.now();

      const missedNotes = relevant
        .filter((n) => curJudgments[n.id]?.status === 'miss')
        .map((n) => ({
          id: n.id,
          measure: n.measure,
          beatInMeasure: n.beatInMeasure,
          absBeat: n.absBeat,
          voice: n.voice,
        }));

      const sessionRecord: PracticeRecord = {
        id: `sess-${Date.now()}`,
        chartId: activeChart.id,
        chartTitle: activeChart.title,
        timestamp: Date.now(),
        bpm: activeChart.bpm,
        strictness,
        midiOffsetMs,
        accuracy: acc,
        avgDeltaMs: avgDelta,
        speedPct,
        durationSec,
        measureAccuracies: mAcc,
        hitCount: hitLogsRef.current.length,
        missedNotes,
        hitLogs: [...hitLogsRef.current],
      };
      hitLogsRef.current = [];

      const updated = savePracticeRecord(sessionRecord);
      setRecords(updated);
      void savePracticeSessionToDisk(sessionRecord);

      if (autoSpeedUp && acc >= 90 && speedPct < 120) {
        const nextSpeed = Math.min(120, speedPct + 5);
        setSpeedPct(nextSpeed);
        showToast(`达标 ${acc}%！渐进提速至 ${nextSpeed}%`);
      }
    },
    [activeChart, autoSpeedUp, loopEndBeat, loopStartBeat, midiOffsetMs, showToast, speedPct, strictness]
  );

  // Main requestAnimationFrame playback loop
  useEffect(() => {
    if (!isPlaying) {
      stemPlayer.stop();
      return;
    }
    let rafId = 0;
    lastFrameRef.current = null;
    let stemsStarted = false;

    if (countInBeatRef.current === 0 && hasRealStems && mode !== 'free') {
      startRealAudioAtBeat(playheadRef.current);
      stemsStarted = true;
    }

    const tick = (ts: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = ts;
      }
      const dtSec = Math.min(0.08, (ts - lastFrameRef.current) / 1000);
      lastFrameRef.current = ts;
      const beatsPerSec = effBpm / 60;

      // 4-beat count-in
      if (countInBeatRef.current > 0) {
        const prevWhole = Math.ceil(countInBeatRef.current);
        countInBeatRef.current = Math.max(0, countInBeatRef.current - dtSec * beatsPerSec);
        const curWhole = Math.ceil(countInBeatRef.current);
        if (curWhole !== prevWhole && prevWhole > 0) {
          audioEngine.playClick(prevWhole === 4, 0.72);
          setCountInRemaining(curWhole);
        }
        if (countInBeatRef.current === 0) {
          setCountInRemaining(0);
          lastMetroBeatRef.current = -1;
          if (hasRealStems && !stemsStarted && mode !== 'free') {
            startRealAudioAtBeat(playheadRef.current);
            stemsStarted = true;
          }
        }
        rafId = requestAnimationFrame(tick);
        return;
      }

      const prevBeat = playheadRef.current;
      const nextBeat = prevBeat + dtSec * beatsPerSec;
      playheadRef.current = nextBeat;

      // Metronome click
      const intBeat = Math.floor(nextBeat);
      if (metronomeEnabled && intBeat !== lastMetroBeatRef.current) {
        lastMetroBeatRef.current = intBeat;
        audioEngine.playClick(intBeat % activeChart.numerator === 0, 0.52);
      }

      if (mode === 'free') {
        setPlayheadBeat(nextBeat);
        rafId = requestAnimationFrame(tick);
        return;
      }

      // Synthesized guide drum stem (only when chart has NO real audio stems)
      if (!hasRealStems && guideDrumVol > 0) {
        for (const n of activeChart.notes) {
          if (
            n.absBeat >= prevBeat - 0.02 &&
            n.absBeat <= nextBeat &&
            !triggeredGuideIdsRef.current.has(n.id)
          ) {
            triggeredGuideIdsRef.current.add(n.id);
            audioEngine.playDrum(n.voice, n.velocity, (guideDrumVol / 100) * 0.55);
          }
        }
      }

      // Mark missed notes
      const missLagBeats = ((STRICTNESS_WINDOWS[strictness].goodMs + 55) / 60000) * effBpm;
      let missedAny = false;
      const nextJ = { ...judgmentsRef.current };
      for (const n of activeChart.notes) {
        if (n.absBeat < loopStartBeat || n.absBeat >= loopEndBeat) continue;
        if ((!nextJ[n.id] || nextJ[n.id].status === 'pending') && nextBeat - n.absBeat > missLagBeats) {
          nextJ[n.id] = { status: 'miss', deltaMs: 0 };
          missedAny = true;
        }
      }
      if (missedAny) {
        judgmentsRef.current = nextJ;
        setJudgments(nextJ);
        setCombo(0);
      }

      // End of loop or chart
      if (nextBeat >= loopEndBeat) {
        finalizePass(judgmentsRef.current);
        if (loopEnabled) {
          playheadRef.current = loopStartBeat;
          lastMetroBeatRef.current = -1;
          triggeredGuideIdsRef.current.clear();
          judgmentsRef.current = {};
          setJudgments({});
          setPlayheadBeat(loopStartBeat);
          if (hasRealStems) {
            startRealAudioAtBeat(loopStartBeat);
          }
        } else {
          playheadRef.current = loopEndBeat;
          setPlayheadBeat(loopEndBeat);
          stemPlayer.stop();
          setIsPlaying(false);
          return;
        }
      } else {
        setPlayheadBeat(nextBeat);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      stemPlayer.stop();
    };
  }, [
    activeChart,
    effBpm,
    finalizePass,
    guideDrumVol,
    hasRealStems,
    isPlaying,
    loopEnabled,
    loopEndBeat,
    loopStartBeat,
    metronomeEnabled,
    mode,
    startRealAudioAtBeat,
    strictness,
  ]);

  // Actions
  const handleReset = useCallback(
    (chartOverride?: DrumChart, startB?: number, endB?: number) => {
      const targetChart = chartOverride ?? activeChart;
      const total = targetChart.measures * targetChart.numerator;
      const sB = startB ?? 0;
      const eB = endB ?? total;
      setIsPlaying(false);
      stemPlayer.stop();
      countInBeatRef.current = 0;
      setCountInRemaining(0);
      setLoopStartBeat(sB);
      setLoopEndBeat(eB);
      triggeredGuideIdsRef.current.clear();
      lastMetroBeatRef.current = -1;
      judgmentsRef.current = {};
      hitLogsRef.current = [];
      setJudgments({});
      setCombo(0);
      setLastJudge({ status: 'pending', deltaMs: 0, label: '准备就绪' });

      const initialBeat =
        mode === 'wait' ? findNextWaitBeat(targetChart, {}, sB, eB) : sB;
      playheadRef.current = initialBeat;
      setPlayheadBeat(initialBeat);
    },
    [activeChart, findNextWaitBeat, mode]
  );

  const handleTogglePlay = () => {
    audioEngine.ensureContext();
    if (mode === 'wait') setMode('playalong');
    if (!isPlaying) {
      sessionStartMsRef.current = Date.now();
      if (playheadRef.current >= loopEndBeat) {
        playheadRef.current = loopStartBeat;
        setPlayheadBeat(loopStartBeat);
        triggeredGuideIdsRef.current.clear();
        judgmentsRef.current = {};
        setJudgments({});
      }
      if (mode !== 'free' && countInEnabled && playheadRef.current === loopStartBeat) {
        countInBeatRef.current = 4.01;
        setCountInRemaining(4);
      } else {
        countInBeatRef.current = 0;
        setCountInRemaining(0);
      }
      lastMetroBeatRef.current = -1;
      setIsPlaying(true);
    } else {
      // Save partial practice diagnostic snapshot when pausing after at least 4 hits
      if (hitLogsRef.current.length >= 4) {
        finalizePass(judgmentsRef.current);
      }
      setIsPlaying(false);
      stemPlayer.stop();
      countInBeatRef.current = 0;
      setCountInRemaining(0);
    }
  };

  const handleSelectMode = (nextMode: PracticeMode) => {
    setMode(nextMode);
    if (nextMode === 'wait') {
      setIsPlaying(false);
      stemPlayer.stop();
      countInBeatRef.current = 0;
      setCountInRemaining(0);
      const nextB = findNextWaitBeat(activeChart, judgmentsRef.current, loopStartBeat, loopEndBeat);
      playheadRef.current = nextB;
      setPlayheadBeat(nextB);
    }
  };

  const handleSelectMeasure = (measure: number) => {
    const mStart = (measure - 1) * activeChart.numerator;
    const mEnd = measure * activeChart.numerator;
    if (loopStartBeat === mStart && loopEndBeat === mEnd) {
      handleReset(activeChart, 0, totalBeats);
      showToast(`已恢复全曲 ${activeChart.measures} 小节循环`);
    } else {
      setLoopEnabled(true);
      handleReset(activeChart, mStart, mEnd);
      showToast(`已锁定第 ${measure} 小节单小节循环`);
    }
  };

  const handleSelectChart = (chart: DrumChart) => {
    setActiveChart(chart);
    setPage('practice');
    setEditMode(false);
    handleReset(chart, 0, chart.measures * chart.numerator);
  };

  const handleDeleteSavedChart = async (chartId: string) => {
    await deleteSavedChart(chartId);
    setSavedCharts((prev) => prev.filter((c) => c.id !== chartId));
    if (activeChart.id === chartId) {
      handleSelectChart(BUILTIN_CHARTS[0]);
    }
    showToast('已删除该 AI 鼓谱');
  };

  // Lightweight chart tweak helpers (BPM, offset, click-to-toggle note)
  const mutateActiveChart = (updater: (c: DrumChart) => DrumChart, toast?: string) => {
    const updated = updater(activeChart);
    setActiveChart(updated);
    if (updated.source === 'ai_audio') {
      setSavedCharts((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      void saveChartToDisk(updated);
    }
    if (toast) showToast(toast);
  };

  const handleToggleEditNote = (absBeat: number, voice: CanonicalDrumVoice) => {
    mutateActiveChart((c) => {
      const idx = c.notes.findIndex(
        (n) => Math.abs(n.absBeat - absBeat) < 0.08 && n.voice === voice
      );
      if (idx >= 0) {
        const nextNotes = [...c.notes];
        nextNotes.splice(idx, 1);
        return { ...c, notes: nextNotes };
      }
      const measure = Math.floor(absBeat / c.numerator) + 1;
      const beatInMeasure = Number((absBeat - (measure - 1) * c.numerator).toFixed(4));
      const newNote = {
        id: `ed_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        measure,
        beatInMeasure,
        absBeat: Number(absBeat.toFixed(4)),
        voice,
        velocity: 96,
      };
      return {
        ...c,
        notes: [...c.notes, newNote].sort((a, b) => a.absBeat - b.absBeat),
      };
    });
  };

  const handleJumpWeakMeasure = (chartId: string, measure: number) => {
    const found = allCharts.find((c) => c.id === chartId) ?? BUILTIN_CHARTS[0];
    setActiveChart(found);
    setPage('practice');
    setLoopEnabled(true);
    const mStart = (measure - 1) * found.numerator;
    const mEnd = measure * found.numerator;
    handleReset(found, mStart, mEnd);
    showToast(`已定位至第 ${measure} 小节循环攻克`);
  };

  const handleChangeOffset = (ms: number) => {
    setMidiOffsetMs(ms);
    try {
      localStorage.setItem(OFFSET_STORAGE_KEY, String(ms));
    } catch {
      // ignore
    }
  };

  const { accuracyPct, measureAccuracies } = useMemo(() => {
    const vals = Object.values(judgments).filter((j) => j.status !== 'pending');
    const good = vals.filter((j) => j.status !== 'miss').length;
    const pct = vals.length > 0 ? Math.round((good / vals.length) * 100) : null;
    const mAcc = computeMeasureAccuracies(activeChart.notes, judgments, activeChart.measures);
    return { accuracyPct: pct, measureAccuracies: mAcc };
  }, [activeChart, judgments]);

  const loopRangeLabel =
    loopStartBeat === 0 && loopEndBeat === totalBeats
      ? `M1–M${activeChart.measures}`
      : `M${Math.floor(loopStartBeat / activeChart.numerator) + 1}–M${Math.ceil(loopEndBeat / activeChart.numerator)}`;

  const needlePct = Math.max(8, Math.min(92, 50 + (lastJudge.deltaMs / 65) * 42));

  return (
    <div className="liquid-canvas min-h-screen w-full px-3 sm:px-4 pb-3 sm:pb-4 pt-9 flex flex-col gap-3 relative">
      {/* Native macOS Overlay Titlebar Drag Strip (clears red/yellow/green buttons cleanly) */}
      <div
        data-tauri-drag-region
        className="fixed top-0 left-0 right-0 h-9 z-40"
      />

      {/* ================= SINGLE FLOATING TOP BAR ================= */}
      <header className="glass-bar rounded-full px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 relative z-30">
        {/* Left: Compact Navigation + Song Title */}
        <div className="flex items-center gap-2.5 min-w-0">
          <nav className="glass-pill-group inline-flex items-center p-0.5 rounded-full text-xs font-medium shrink-0">
            {(
              [
                ['practice', '练习'],
                ['library', '曲库'],
                ['analytics', '复盘'],
              ] as Array<[NavPage, string]>
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => {
                  setPage(k);
                  setSettingsOpen(false);
                }}
                className={`px-3 py-1 rounded-full transition ${
                  page === k ? 'glass-pill-active' : 'glass-pill-idle'
                }`}
              >
                {lbl}
              </button>
            ))}
          </nav>
          <span className="hidden xl:inline text-xs font-semibold text-[#18181B] truncate max-w-[180px]">
            {activeChart.title}
          </span>
        </div>

        {/* Center: Primary Transport & View Switcher */}
        {page === 'practice' && (
          <div className="flex items-center gap-2">
            <button
              onClick={handleTogglePlay}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#18181B] hover:bg-[#27272A] text-white text-xs font-medium shadow-sm transition"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlaying ? '暂停' : '播放'}</span>
            </button>
            <button
              onClick={() => handleReset()}
              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 text-[#52525B] transition"
              title="重置到开头"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <div className="h-4 w-px bg-black/10 mx-0.5" />

            <div className="glass-pill-group inline-flex items-center p-0.5 rounded-full text-xs font-medium">
              <button
                onClick={() => setViewMode('staff')}
                className={`px-2.5 py-1 rounded-full transition ${
                  viewMode === 'staff' ? 'glass-pill-active' : 'glass-pill-idle'
                }`}
              >
                五线谱
              </button>
              <button
                onClick={() => setViewMode('lanes')}
                className={`px-2.5 py-1 rounded-full transition ${
                  viewMode === 'lanes' ? 'glass-pill-active' : 'glass-pill-idle'
                }`}
              >
                轨道
              </button>
            </div>

            <button
              onClick={() => setSettingsOpen((o) => !o)}
              className="px-2.5 py-1 rounded-full text-xs font-medium bg-white/75 hover:bg-white border border-black/5 text-[#27272A] transition"
            >
              {MODE_LABELS[mode]} · <span className="font-mono">{effBpm} BPM</span>
            </button>

            {hasRealStems && (
              <div className="glass-pill-group inline-flex items-center p-0.5 rounded-full text-xs font-medium">
                <button
                  onClick={() => {
                    setBackingVol(90);
                    setGuideDrumVol(85);
                  }}
                  className={`px-2 py-1 rounded-full transition ${
                    backingVol > 0 && guideDrumVol > 0 ? 'glass-pill-active' : 'glass-pill-idle'
                  }`}
                  title="同时播放无鼓伴奏与原曲鼓轨"
                >
                  原曲
                </button>
                <button
                  onClick={() => {
                    setBackingVol(95);
                    setGuideDrumVol(0);
                  }}
                  className={`px-2 py-1 rounded-full transition ${
                    backingVol > 0 && guideDrumVol === 0 ? 'glass-pill-active' : 'glass-pill-idle'
                  }`}
                  title="静音原曲鼓声，只保留无鼓伴奏由你来打"
                >
                  去鼓伴奏
                </button>
                <button
                  onClick={() => {
                    setBackingVol(0);
                    setGuideDrumVol(95);
                  }}
                  className={`px-2 py-1 rounded-full transition ${
                    backingVol === 0 && guideDrumVol > 0 ? 'glass-pill-active' : 'glass-pill-idle'
                  }`}
                  title="只听 AI 分离出的纯原曲鼓轨"
                >
                  仅鼓轨
                </button>
              </div>
            )}
          </div>
        )}

        {/* Right: AI Capture + Settings + Hardware Status */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAiStudioOpen(true)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#18181B] hover:bg-[#27272A] text-white text-xs font-medium shadow-sm transition"
            title="捕获 Apple Music 或导入本地音频自动 AI 扒谱"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{aiProgress ? `${aiProgress.percent}%` : 'AI 扒谱'}</span>
          </button>

          {page === 'practice' && mode !== 'free' && viewMode === 'staff' && (
            <button
              onClick={() => setEditMode((e) => !e)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-medium transition ${
                editMode
                  ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                  : 'bg-white/75 hover:bg-white border-black/5 text-[#27272A]'
              }`}
              title="轻量级纠偏微调（BPM / 首拍对齐 / 增删音符）"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">微调</span>
            </button>
          )}

          <button
            ref={settingsBtnRef}
            onClick={() => setSettingsOpen((o) => !o)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/75 hover:bg-white border border-black/5 text-xs font-medium text-[#27272A] transition"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>调校</span>
          </button>

          <button
            onClick={() => setCalibrationOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-white/70 hover:bg-white border border-black/5 text-xs text-[#27272A] transition"
            title="配置 DTX430K USB MIDI 连接与 AUX IN 延迟校准"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                midiStatus.connected ? 'bg-[#16A34A]' : 'bg-[#D97706]'
              }`}
            />
            <span className="font-medium hidden sm:inline">
              {midiStatus.connected ? 'DTX430K' : '模拟键盘'}
            </span>
          </button>
        </div>

        {/* ================= LIQUID GLASS SETTINGS POPOVER ================= */}
        {settingsOpen && (
          <div
            ref={settingsPopoverRef}
            className="absolute right-3 top-14 w-[320px] sm:w-[360px] rounded-2xl glass-popover p-4 space-y-4 text-xs text-[#27272A] z-40"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sm text-[#18181B]">练琴与设备调校</span>
              <button
                onClick={() => setSettingsOpen(false)}
                className="w-6 h-6 rounded-full hover:bg-black/5 flex items-center justify-center text-[#71717A]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-[#71717A] font-medium">练习模式</div>
              <div className="glass-pill-group grid grid-cols-3 p-0.5 rounded-xl font-medium">
                {(
                  [
                    ['playalong', '跟打判分'],
                    ['wait', '等待模式'],
                    ['free', '自由稳拍'],
                  ] as Array<[PracticeMode, string]>
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    onClick={() => handleSelectMode(m)}
                    className={`py-1.5 rounded-lg transition ${
                      mode === m ? 'glass-pill-active' : 'glass-pill-idle'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-black/5">
              <div className="flex items-center justify-between">
                <span className="text-[#71717A] font-medium">变速播放 (50%–120%)</span>
                <span className="font-mono font-semibold text-[#18181B]">
                  {speedPct}% · {effBpm} BPM
                </span>
              </div>
              <input
                type="range"
                min={50}
                max={120}
                step={5}
                value={speedPct}
                onChange={(e) => setSpeedPct(Number(e.target.value))}
                className="w-full accent-[#18181B]"
              />
              <div className="flex items-center justify-between pt-0.5">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={loopEnabled}
                    onChange={(e) => setLoopEnabled(e.target.checked)}
                    className="accent-[#18181B]"
                  />
                  <span>
                    A-B 循环 (<span className="font-mono">{loopRangeLabel}</span>)
                  </span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSpeedUp}
                    onChange={(e) => setAutoSpeedUp(e.target.checked)}
                    className="accent-[#18181B]"
                  />
                  <span>渐进提速 +5%</span>
                </label>
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-black/5">
              <div className="flex items-center justify-between">
                <span className="text-[#71717A] font-medium">判定档位</span>
                <select
                  value={strictness}
                  onChange={(e) => setStrictness(e.target.value as StrictnessLevel)}
                  className="px-2 py-1 rounded-lg bg-white/90 border border-black/10 outline-none"
                >
                  {(Object.keys(STRICTNESS_WINDOWS) as StrictnessLevel[]).map((k) => (
                    <option key={k} value={k}>
                      {STRICTNESS_WINDOWS[k].label}
                    </option>
                  ))}
                </select>
              </div>

              {hasRealStems && (
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1 text-[#71717A] font-medium shrink-0">
                    <Volume2 className="w-3.5 h-3.5" />
                    无鼓伴奏
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={backingVol}
                    onChange={(e) => setBackingVol(Number(e.target.value))}
                    className="flex-1 accent-[#18181B]"
                  />
                  <span className="font-mono w-9 text-right">{backingVol}%</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1 text-[#71717A] font-medium shrink-0">
                  <Volume2 className="w-3.5 h-3.5" />
                  {hasRealStems ? '原曲鼓轨' : '示范鼓轨'}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={guideDrumVol}
                  onChange={(e) => setGuideDrumVol(Number(e.target.value))}
                  className="flex-1 accent-[#18181B]"
                />
                <span className="font-mono w-9 text-right">{guideDrumVol}%</span>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={metronomeEnabled}
                    onChange={(e) => setMetronomeEnabled(e.target.checked)}
                    className="accent-[#18181B]"
                  />
                  <span>节拍器</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={countInEnabled}
                    onChange={(e) => setCountInEnabled(e.target.checked)}
                    className="accent-[#18181B]"
                  />
                  <span>1 小节预备拍</span>
                </label>
              </div>

              <button
                onClick={() => {
                  setSettingsOpen(false);
                  setCalibrationOpen(true);
                }}
                className="w-full py-1.5 rounded-xl bg-black/[0.06] hover:bg-black/10 font-medium text-[#18181B] transition"
              >
                AUX IN 校准 ({midiOffsetMs >= 0 ? `+${midiOffsetMs}ms` : `${midiOffsetMs}ms`}) · MIDI Learn
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Lightweight Chart Tweak Ribbon (only visible when editMode is ON) */}
      {page === 'practice' && editMode && (
        <div className="glass-bar rounded-2xl px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[#1D4ED8]">微调模式：</span>
            <span className="text-[#52525B]">BPM</span>
            <button
              onClick={() => mutateActiveChart((c) => ({ ...c, bpm: Math.max(40, c.bpm - 1) }))}
              className="px-2 py-0.5 rounded bg-white border border-black/10 font-mono"
            >
              -1
            </button>
            <span className="font-mono font-semibold w-8 text-center">{activeChart.bpm}</span>
            <button
              onClick={() => mutateActiveChart((c) => ({ ...c, bpm: Math.min(220, c.bpm + 1) }))}
              className="px-2 py-0.5 rounded bg-white border border-black/10 font-mono"
            >
              +1
            </button>
            <button
              onClick={() =>
                mutateActiveChart(
                  (c) => ({ ...c, bpm: Math.max(45, Math.round(c.bpm / 2)) }),
                  'BPM 已减半 (0.5x)'
                )
              }
              className="px-2 py-0.5 rounded bg-white border border-black/10 font-mono"
            >
              0.5x
            </button>
            <button
              onClick={() =>
                mutateActiveChart(
                  (c) => ({ ...c, bpm: Math.min(220, Math.round(c.bpm * 2)) }),
                  'BPM 已翻倍 (2x)'
                )
              }
              className="px-2 py-0.5 rounded bg-white border border-black/10 font-mono"
            >
              2x
            </button>

            <span className="text-[#52525B] ml-2">首拍偏移</span>
            <input
              type="range"
              min={-500}
              max={2000}
              step={10}
              value={activeChart.audioOffsetMs ?? 0}
              onChange={(e) =>
                mutateActiveChart((c) => ({ ...c, audioOffsetMs: Number(e.target.value) }))
              }
              className="w-24 accent-[#1D4ED8]"
            />
            <span className="font-mono w-12">{activeChart.audioOffsetMs ?? 0}ms</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[#52525B]">点击谱面增删：</span>
            {(['kick', 'snare', 'hihat_closed', 'hihat_open', 'tom_high', 'tom_floor', 'crash'] as CanonicalDrumVoice[]).map(
              (v) => (
                <button
                  key={v}
                  onClick={() => setEditVoice(v)}
                  className={`px-2 py-0.5 rounded-full transition ${
                    editVoice === v
                      ? 'bg-[#1D4ED8] text-white font-medium'
                      : 'bg-white/80 text-[#3F3F46] border border-black/10'
                  }`}
                >
                  {VOICE_META[v].shortLabel}
                </button>
              )
            )}
            <button
              onClick={() => {
                setEditMode(false);
                showToast('微调修改已自动保存');
              }}
              className="ml-1 px-2.5 py-0.5 rounded-full bg-[#18181B] text-white font-medium"
            >
              完成
            </button>
          </div>
        </div>
      )}

      {/* Subtle Floating Toast */}
      {toastMsg && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-full bg-[#18181B]/90 text-white text-xs font-medium shadow-lg">
          {toastMsg}
        </div>
      )}

      {/* ================= MAIN CONTENT AREA ================= */}
      {page === 'practice' && (
        <main className="flex-1 flex flex-col gap-3.5 min-h-0">
          <section className="sheet-paper rounded-[22px] p-4 sm:p-6 flex-1 relative">
            {countInRemaining > 0 && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/55 backdrop-blur-[2px] rounded-[22px]">
                <div className="glass-popover px-8 py-5 rounded-3xl text-center">
                  <div className="text-xs text-[#71717A] font-medium">预备拍</div>
                  <div className="text-5xl font-bold font-mono text-[#18181B] mt-1">
                    {5 - countInRemaining}
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 mb-2 border-b border-black/[0.06]">
              <div className="flex items-baseline gap-3">
                <h1 className="text-base sm:text-lg font-semibold tracking-tight text-[#111827]">
                  {activeChart.title}
                </h1>
                <span className="text-xs text-[#71717A] font-mono">
                  {activeChart.numerator}/{activeChart.denominator} · ♩={effBpm} · {activeChart.measures} 小节
                  {hasRealStems ? ' · ✦ 真音频无鼓伴奏已加载' : ''}
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs text-[#71717A]">
                <span>
                  {editMode
                    ? `微调中：点击五线谱增删【${VOICE_META[editVoice].shortLabel}】，点击已有音符可删除`
                    : mode === 'wait'
                      ? '等待模式：敲对高亮音符自动推进'
                      : mode === 'free'
                        ? '自由稳拍：随节拍器稳定击打'
                        : '点击任意小节号可设为单小节循环'}
                </span>
                {mode !== 'free' && !editMode && (
                  <>
                    <span className="hidden sm:inline text-black/15">|</span>
                    <span className="hidden sm:inline-flex items-center gap-2">
                      <span className="inline-flex items-center gap-1">
                        <i className="w-2 h-2 rounded-full bg-[#16A34A] inline-block" />准
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <i className="w-2 h-2 rounded-full bg-[#D97706] inline-block" />早
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <i className="w-2 h-2 rounded-full bg-[#2563EB] inline-block" />晚
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <i className="w-2 h-2 rounded-full bg-[#DC2626] inline-block" />漏
                      </span>
                    </span>
                  </>
                )}
              </div>
            </div>

            {mode === 'free' ? (
              <FreePlayView
                currentBeatInBar={Math.floor(playheadBeat) % activeChart.numerator}
                isPlaying={isPlaying}
                bpm={effBpm}
                deltas={freeDeltas}
                velocities={freeVelocities}
              />
            ) : viewMode === 'staff' ? (
              <StaffView
                chart={activeChart}
                judgments={judgments}
                playheadBeat={playheadBeat}
                loopEnabled={loopEnabled}
                loopStartBeat={loopStartBeat}
                loopEndBeat={loopEndBeat}
                mode={mode}
                measureAccuracies={measureAccuracies}
                activePads={activePads}
                editMode={editMode}
                editVoice={editVoice}
                onSelectMeasure={handleSelectMeasure}
                onToggleEditNote={handleToggleEditNote}
                onJumpBeat={(b) => {
                  playheadRef.current = b;
                  setPlayheadBeat(b);
                  if (isPlaying && hasRealStems) startRealAudioAtBeat(b);
                }}
              />
            ) : (
              <LaneView
                chart={activeChart}
                judgments={judgments}
                playheadBeat={playheadBeat}
                mode={mode}
                activePads={activePads}
                onJumpBeat={(b) => {
                  playheadRef.current = b;
                  setPlayheadBeat(b);
                  if (isPlaying && hasRealStems) startRealAudioAtBeat(b);
                }}
              />
            )}
          </section>

          {/* ================= COMPACT FLOATING LIQUID GLASS BOTTOM DOCK ================= */}
          <footer className="glass-bar rounded-[20px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <div className="flex items-baseline gap-3 text-xs text-[#71717A]">
                <span>
                  准确{' '}
                  <strong className="text-sm font-mono text-[#18181B]">
                    {accuracyPct !== null ? `${accuracyPct}%` : '—'}
                  </strong>
                </span>
                <span>
                  连击 <strong className="text-sm font-mono text-[#16A34A]">{combo}</strong>
                </span>
              </div>

              <div className="w-40 sm:w-48">
                <div className="flex justify-between text-[11px] mb-0.5">
                  <span className="text-[#D97706]">早</span>
                  <span className={`font-mono font-semibold ${JUDGE_COLOR_TEXT[lastJudge.status]}`}>
                    {lastJudge.label}
                  </span>
                  <span className="text-[#2563EB]">晚</span>
                </div>
                <div className="relative h-2 rounded-full bg-black/[0.06] overflow-hidden">
                  <div className="absolute inset-y-0 left-[38%] right-[38%] bg-[#DCFCE7]" />
                  <div
                    className="absolute top-0 bottom-0 w-2 -ml-1 rounded-full transition-all duration-100"
                    style={{
                      left: `${needlePct}%`,
                      backgroundColor: JUDGE_BG[lastJudge.status],
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {DOCK_PADS.map((voice) => {
                const meta = VOICE_META[voice];
                const isHit = Boolean(activePads[voice]);
                return (
                  <button
                    key={voice}
                    onMouseDown={() => handleVoiceHit(voice, 102, false)}
                    className={`pad-glass px-2.5 py-1 rounded-full font-medium ${isHit ? 'hit' : ''}`}
                  >
                    {meta.shortLabel}{' '}
                    <span className={`font-mono ${isHit ? 'text-white/75' : 'text-[#71717A]'}`}>
                      {meta.keyLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </footer>
        </main>
      )}

      {page === 'library' && (
        <main className="flex-1">
          <LibraryView
            builtinCharts={BUILTIN_CHARTS}
            savedCharts={savedCharts}
            activeChartId={activeChart.id}
            records={records}
            onSelectChart={handleSelectChart}
            onDeleteSavedChart={(id) => void handleDeleteSavedChart(id)}
            onOpenAiStudio={() => setAiStudioOpen(true)}
          />
        </main>
      )}

      {page === 'analytics' && (
        <main className="flex-1">
          <AnalyticsView
            records={records}
            charts={allCharts}
            onJumpWeakMeasure={handleJumpWeakMeasure}
          />
        </main>
      )}

      {/* Hardware Calibration & MIDI Learn Modal */}
      <CalibrationModal
        open={calibrationOpen}
        onClose={() => setCalibrationOpen(false)}
        midiStatus={midiStatus}
        midiNoteMap={midiNoteMap}
        midiOffsetMs={midiOffsetMs}
        lastRawMidiNote={lastRawMidiNote}
        onChangeOffset={handleChangeOffset}
        onRefreshMidi={(port) => void refreshMidi(port)}
        onBindMidiNote={(note, voice) => {
          setMidiNoteMap((cur) => saveCustomMidiBinding(cur, note, voice));
          showToast(`已绑定 MIDI #${note} → ${VOICE_META[voice].shortLabel}`);
        }}
        onResetBindings={() => {
          setMidiNoteMap(resetMidiBindings());
          showToast('已恢复 Yamaha DTX430K 出厂默认映射');
        }}
      />

      {/* Local AI Transcription & Apple Music Capture Modal */}
      <AiStudioModal
        open={aiStudioOpen}
        onClose={() => setAiStudioOpen(false)}
        aiProgress={aiProgress}
        aiError={aiError}
        onClearError={() => setAiError(null)}
        onJobStarted={(_jobId, title) => {
          setAiProgress({
            jobId: _jobId,
            stage: 'init',
            percent: 5,
            message: `正在准备分析《${title}》...`,
          });
        }}
      />
    </div>
  );
}

export default App;
