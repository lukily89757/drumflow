import React from 'react';
import type {
  CanonicalDrumVoice,
  DrumChart,
  JudgeStatus,
  NoteJudgeResult,
  PracticeMode,
} from '../types/drum';
import { VOICE_META } from '../midi/dtx430k';

interface LaneViewProps {
  chart: DrumChart;
  judgments: Record<string, NoteJudgeResult>;
  playheadBeat: number;
  mode: PracticeMode;
  activePads: Record<string, boolean>;
  onJumpBeat: (beat: number) => void;
}

const STATUS_COLORS: Record<JudgeStatus, string> = {
  pending: '#18181B',
  perfect: '#16A34A',
  early: '#D97706',
  late: '#2563EB',
  miss: '#DC2626',
};

const CORE_LANES: Array<{ key: string; label: string; voices: CanonicalDrumVoice[] }> = [
  { key: 'crash', label: '吊镲', voices: ['crash'] },
  { key: 'ride', label: '叮叮镲', voices: ['ride'] },
  { key: 'hihat', label: '踩镲', voices: ['hihat_closed', 'hihat_open', 'hihat_pedal'] },
  { key: 'tom_high', label: '高通', voices: ['tom_high'] },
  { key: 'tom_mid', label: '中通', voices: ['tom_mid'] },
  { key: 'snare', label: '军鼓', voices: ['snare'] },
  { key: 'tom_floor', label: '落地通', voices: ['tom_floor'] },
  { key: 'kick', label: '底鼓', voices: ['kick'] },
];

export const LaneView: React.FC<LaneViewProps> = ({
  chart,
  judgments,
  playheadBeat,
  mode,
  activePads,
  onJumpBeat,
}) => {
  const beatsPerRow = 16;
  const rowCount = Math.ceil((chart.measures * chart.numerator) / beatsPerRow);
  const activeRow = Math.min(rowCount - 1, Math.floor(playheadBeat / beatsPerRow));
  const rowStartBeat = activeRow * beatsPerRow;
  const rowEndBeat = rowStartBeat + beatsPerRow;

  // Show only lanes that appear in this chart (always keep hihat/snare/kick)
  const usedVoices = new Set(chart.notes.map((n) => n.voice));
  const visibleLanes = CORE_LANES.filter(
    (lane) =>
      lane.key === 'hihat' ||
      lane.key === 'snare' ||
      lane.key === 'kick' ||
      lane.voices.some((v) => usedVoices.has(v))
  );

  const rowH = 38;
  const startY = 26;
  const leftX = 88;
  const rightX = 958;
  const beatToX = (bInRow: number) => leftX + (bInRow / beatsPerRow) * (rightX - leftX);
  const svgHeight = startY + visibleLanes.length * rowH + 16;

  const rowNotes = chart.notes.filter(
    (n) => n.absBeat >= rowStartBeat && n.absBeat < rowEndBeat
  );

  return (
    <div className="w-full space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#71717A] px-1">
        <span>横向轨道视图 · 按行自动翻页（每行 4 小节）</span>
        <div className="glass-pill-group inline-flex p-0.5 rounded-full">
          {Array.from({ length: rowCount }).map((_, r) => (
            <button
              key={r}
              onClick={() => onJumpBeat(r * beatsPerRow)}
              className={`px-2.5 py-0.5 rounded-full transition ${
                r === activeRow ? 'glass-pill-active font-medium' : 'glass-pill-idle'
              }`}
            >
              第 {r + 1} 行 (M{r * 4 + 1}–M{Math.min(chart.measures, (r + 1) * 4)})
            </button>
          ))}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 980 ${svgHeight}`} className="w-full h-auto select-none">
          {/* Lanes */}
          {visibleLanes.map((lane, idx) => {
            const y = startY + idx * rowH;
            const isLit = lane.voices.some((v) => activePads[v]);
            return (
              <g key={lane.key}>
                <rect
                  x={10}
                  y={y}
                  width={956}
                  height={rowH}
                  rx={5}
                  fill={isLit ? '#EFF6FF' : idx % 2 === 0 ? '#F8FAFC' : '#FFFFFF'}
                  stroke={isLit ? '#BFDBFE' : '#E4E4E7'}
                  strokeWidth={isLit ? 1.1 : 0.8}
                />
                <text
                  x={22}
                  y={y + 23}
                  fontSize={12}
                  fontWeight={600}
                  fill={isLit ? '#3B82F6' : '#3F3F46'}
                >
                  {lane.label}
                </text>
              </g>
            );
          })}

          {/* Beat Grid */}
          {Array.from({ length: beatsPerRow + 1 }).map((_, b) => {
            const x = beatToX(b);
            const isMeasure = b % 4 === 0;
            return (
              <g key={b}>
                <line
                  x1={x}
                  y1={startY}
                  x2={x}
                  y2={startY + visibleLanes.length * rowH}
                  stroke={isMeasure ? '#71717A' : '#E4E4E7'}
                  strokeWidth={isMeasure ? 1.3 : 0.9}
                />
                {isMeasure && b < beatsPerRow && (
                  <text
                    x={x + 5}
                    y={16}
                    fontSize={12}
                    fontWeight={600}
                    fill="#71717A"
                    fontFamily="ui-monospace, monospace"
                  >
                    M{activeRow * 4 + b / 4 + 1}
                  </text>
                )}
              </g>
            );
          })}

          {/* Notes */}
          {rowNotes.map((n) => {
            const laneIdx = visibleLanes.findIndex((l) => l.voices.includes(n.voice));
            if (laneIdx === -1) return null;
            const x = beatToX(n.absBeat - rowStartBeat);
            const y = startY + laneIdx * rowH + rowH / 2;
            const j = judgments[n.id];
            const status: JudgeStatus = j?.status ?? 'pending';
            const col = STATUS_COLORS[status];
            const meta = VOICE_META[n.voice];
            const isWaitTarget =
              mode === 'wait' &&
              Math.abs(n.absBeat - playheadBeat) < 0.01 &&
              status === 'pending';

            return (
              <g key={n.id}>
                {isWaitTarget && (
                  <rect
                    x={x - 14}
                    y={y - 12}
                    width={28}
                    height={24}
                    rx={7}
                    fill="#FEF3C7"
                    stroke="#D97706"
                    strokeWidth={1.8}
                  />
                )}
                {meta.head === 'oval' ? (
                  <rect
                    x={x - (n.isGhost ? 6 : 8)}
                    y={y - (n.isGhost ? 5 : 7)}
                    width={n.isGhost ? 12 : 16}
                    height={n.isGhost ? 10 : 14}
                    rx={4}
                    fill={col}
                    opacity={n.isGhost ? 0.65 : 1}
                  />
                ) : (
                  <polygon
                    points={`${x},${y - 8} ${x + 8},${y} ${x},${y + 8} ${x - 8},${y}`}
                    fill={n.voice === 'hihat_open' ? '#FFFFFF' : col}
                    stroke={col}
                    strokeWidth={2}
                  />
                )}
              </g>
            );
          })}

          {/* Playhead */}
          <line
            x1={beatToX(playheadBeat - rowStartBeat)}
            y1={14}
            x2={beatToX(playheadBeat - rowStartBeat)}
            y2={startY + visibleLanes.length * rowH + 6}
            stroke="#18181B"
            strokeWidth={2.2}
          />
        </svg>
      </div>
    </div>
  );
};
