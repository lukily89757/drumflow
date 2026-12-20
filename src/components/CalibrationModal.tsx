import React, { useEffect, useRef, useState } from 'react';
import type { CanonicalDrumVoice, MidiStatus } from '../types/drum';
import { VOICE_LIST } from '../midi/dtx430k';
import { audioEngine } from '../audio/audioEngine';

interface CalibrationModalProps {
  open: boolean;
  onClose: () => void;
  midiStatus: MidiStatus;
  midiNoteMap: Record<number, CanonicalDrumVoice>;
  midiOffsetMs: number;
  lastRawMidiNote: { note: number; velocity: number; seq: number } | null;
  onChangeOffset: (ms: number) => void;
  onRefreshMidi: (portName?: string | null) => void;
  onBindMidiNote: (midiNote: number, voice: CanonicalDrumVoice) => void;
  onResetBindings: () => void;
}

export const CalibrationModal: React.FC<CalibrationModalProps> = ({
  open,
  onClose,
  midiStatus,
  midiNoteMap,
  midiOffsetMs,
  lastRawMidiNote,
  onChangeOffset,
  onRefreshMidi,
  onBindMidiNote,
  onResetBindings,
}) => {
  const [tab, setTab] = useState<'latency' | 'learn'>('latency');
  const [learningVoice, setLearningVoice] = useState<CanonicalDrumVoice | null>(null);
  const [calRunning, setCalRunning] = useState(false);
  const [calSamples, setCalSamples] = useState<number[]>([]);
  const [calBeat, setCalBeat] = useState(0);
  const beatTimesRef = useRef<number[]>([]);
  const calTimerRef = useRef<number | null>(null);
  const prevMidiSeqRef = useRef<number>(lastRawMidiNote?.seq ?? 0);

  // Stop calibration on close
  useEffect(() => {
    if (!open) {
      stopCalibration();
      setLearningVoice(null);
    }
  }, [open]);

  // Listen to incoming raw MIDI notes for MIDI Learn or Latency Calibration
  useEffect(() => {
    if (!open || !lastRawMidiNote) return;
    if (lastRawMidiNote.seq === prevMidiSeqRef.current) return;
    prevMidiSeqRef.current = lastRawMidiNote.seq;

    if (tab === 'learn' && learningVoice) {
      onBindMidiNote(lastRawMidiNote.note, learningVoice);
      setLearningVoice(null);
      return;
    }

    if (tab === 'latency' && calRunning && beatTimesRef.current.length > 0) {
      const now = performance.now();
      let closest = Infinity;
      let signed = 0;
      for (const bt of beatTimesRef.current) {
        const d = now - bt;
        if (Math.abs(d) < Math.abs(closest)) {
          closest = d;
          signed = Math.round(d);
        }
      }
      if (Math.abs(signed) <= 180) {
        setCalSamples((prev) => [...prev, signed].slice(-8));
      }
    }
  }, [lastRawMidiNote, open, tab, learningVoice, calRunning, onBindMidiNote]);

  function stopCalibration() {
    setCalRunning(false);
    if (calTimerRef.current !== null) {
      window.clearInterval(calTimerRef.current);
      calTimerRef.current = null;
    }
  }

  function startCalibration() {
    stopCalibration();
    audioEngine.ensureContext();
    setCalSamples([]);
    setCalBeat(0);
    beatTimesRef.current = [];
    setCalRunning(true);

    let step = 0;
    const intervalMs = 600; // 100 BPM
    const fire = () => {
      const now = performance.now();
      beatTimesRef.current.push(now);
      if (beatTimesRef.current.length > 12) beatTimesRef.current.shift();
      audioEngine.playClick(step % 4 === 0, 0.75);
      setCalBeat((step % 4) + 1);
      step++;
      if (step >= 12) {
        stopCalibration();
      }
    };
    fire();
    calTimerRef.current = window.setInterval(fire, intervalMs);
  }

  if (!open) return null;

  const avgSample =
    calSamples.length > 0
      ? Math.round(calSamples.reduce((a, b) => a + b, 0) / calSamples.length)
      : null;

  const getBoundNotesForVoice = (voice: CanonicalDrumVoice): number[] =>
    Object.entries(midiNoteMap)
      .filter(([, v]) => v === voice)
      .map(([k]) => Number(k))
      .sort((a, b) => a - b);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-sm p-4">
      <div className="glass-popover w-full max-w-xl rounded-[24px] p-5 space-y-4 text-xs text-[#27272A]">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#18181B]">DTX430K 硬件连接与校准</h2>
            <p className="text-[#71717A] mt-0.5">
              方案一：USB 传 MIDI 信号 + 电脑音频线接鼓机 AUX IN 零延迟硬件混音
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full hover:bg-black/5 flex items-center justify-center text-[#71717A]"
          >
            ✕
          </button>
        </div>

        {/* Device Selector */}
        <div className="rounded-2xl bg-white/75 border border-black/[0.06] p-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                midiStatus.connected ? 'bg-[#16A34A]' : 'bg-[#D97706]'
              }`}
            />
            <div>
              <div className="font-semibold text-[#18181B]">
                {midiStatus.connected
                  ? `已连接：${midiStatus.portName}`
                  : '未检测到实体 MIDI 鼓机（当前可用键盘模拟）'}
              </div>
              {midiStatus.error && (
                <div className="text-[#DC2626] mt-0.5">{midiStatus.error}</div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {midiStatus.ports.length > 0 && (
              <select
                value={midiStatus.portName ?? ''}
                onChange={(e) => onRefreshMidi(e.target.value || null)}
                className="px-2 py-1 rounded-lg bg-white border border-black/10 outline-none"
              >
                {midiStatus.ports.map((p) => (
                  <option key={p.index} value={p.name}>
                    {p.isDtx ? '★ ' : ''}
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => onRefreshMidi(null)}
              className="px-3 py-1 rounded-full bg-[#18181B] text-white font-medium"
            >
              重新扫描
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="glass-pill-group grid grid-cols-2 p-0.5 rounded-xl font-medium">
          <button
            onClick={() => setTab('latency')}
            className={`py-1.5 rounded-lg transition ${
              tab === 'latency' ? 'glass-pill-active' : 'glass-pill-idle'
            }`}
          >
            AUX IN 延迟校准
          </button>
          <button
            onClick={() => setTab('learn')}
            className={`py-1.5 rounded-lg transition ${
              tab === 'learn' ? 'glass-pill-active' : 'glass-pill-idle'
            }`}
          >
            MIDI Learn 鼓件映射
          </button>
        </div>

        {tab === 'latency' ? (
          <div className="space-y-3.5">
            <div className="rounded-2xl bg-white/75 border border-black/[0.06] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#18181B]">自动测算延迟向导</span>
                <button
                  onClick={calRunning ? stopCalibration : startCalibration}
                  className="px-3.5 py-1.5 rounded-full bg-[#18181B] text-white font-medium"
                >
                  {calRunning ? `校准中（第 ${calBeat} 拍）· 停止` : '▶ 开始 12 拍校准'}
                </button>
              </div>
              <p className="text-[#71717A] leading-relaxed">
                点击开始后，跟着耳机里的节拍器稳定敲击 DTX430K 军鼓（或任意鼓面），系统会自动计算电脑输出到鼓机 AUX IN 的偏移量。
              </p>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[#71717A]">
                  已采集 {calSamples.length} 次击打
                  {avgSample !== null && (
                    <>
                      {' · '}建议偏移：
                      <strong className="font-mono text-[#18181B]">
                        {avgSample >= 0 ? `+${avgSample}ms` : `${avgSample}ms`}
                      </strong>
                    </>
                  )}
                </span>
                {avgSample !== null && (
                  <button
                    onClick={() => onChangeOffset(avgSample)}
                    className="px-2.5 py-1 rounded-full bg-[#DCFCE7] text-[#166534] font-medium"
                  >
                    应用建议值
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#18181B]">手动微调补偿 (midiOffsetMs)</span>
                <span className="font-mono font-semibold text-[#18181B]">
                  {midiOffsetMs >= 0 ? `+${midiOffsetMs}ms` : `${midiOffsetMs}ms`}
                </span>
              </div>
              <input
                type="range"
                min={-100}
                max={120}
                value={midiOffsetMs}
                onChange={(e) => onChangeOffset(Number(e.target.value))}
                className="w-full accent-[#18181B]"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[#71717A]">
              <span>点击任意鼓件的“学习”，再敲一下 DTX430K 对应鼓垫即可绑定</span>
              <button
                onClick={onResetBindings}
                className="text-[#18181B] underline hover:opacity-75"
              >
                恢复出厂默认
              </button>
            </div>
            <div className="max-h-60 overflow-y-auto rounded-2xl bg-white/75 border border-black/[0.06] divide-y divide-black/5">
              {VOICE_LIST.map((v) => {
                const isLearning = learningVoice === v.voice;
                const notes = getBoundNotesForVoice(v.voice);
                return (
                  <div
                    key={v.voice}
                    className="flex items-center justify-between px-3.5 py-2"
                  >
                    <div>
                      <span className="font-medium text-[#18181B]">{v.label}</span>
                      <span className="ml-2 font-mono text-[11px] text-[#71717A]">
                        MIDI: {notes.join(', ')}
                      </span>
                    </div>
                    <button
                      onClick={() =>
                        setLearningVoice(isLearning ? null : v.voice)
                      }
                      className={`px-2.5 py-1 rounded-full font-medium transition ${
                        isLearning
                          ? 'bg-[#D97706] text-white'
                          : 'bg-black/[0.06] hover:bg-black/10 text-[#18181B]'
                      }`}
                    >
                      {isLearning ? '请敲击鼓垫…' : '学习'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
