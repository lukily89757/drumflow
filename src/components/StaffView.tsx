import React from 'react';
import type {
  CanonicalDrumVoice,
  DrumChart,
  JudgeStatus,
  NoteJudgeResult,
  PracticeMode,
} from '../types/drum';
import { VOICE_META } from '../midi/dtx430k';

interface StaffViewProps {
  chart: DrumChart;
  judgments: Record<string, NoteJudgeResult>;
  playheadBeat: number;
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  mode: PracticeMode;
  measureAccuracies: Record<number, number>;
  activePads: Record<string, boolean>;
  editMode?: boolean;
  editVoice?: CanonicalDrumVoice;
  onSelectMeasure: (measure: number) => void;
  onToggleEditNote?: (absBeat: number, voice: CanonicalDrumVoice) => void;
  onJumpBeat?: (beat: number) => void;
}

const STATUS_COLORS: Record<JudgeStatus, string> = {
  pending: '#18181B',
  perfect: '#16A34A',
  early: '#D97706',
  late: '#2563EB',
  miss: '#DC2626',
};

const TOP_VOICES = new Set(['crash', 'ride', 'hihat_closed', 'hihat_open']);

export const StaffView: React.FC<StaffViewProps> = ({
  chart,
  judgments,
  playheadBeat,
  loopEnabled,
  loopStartBeat,
  loopEndBeat,
  mode,
  measureAccuracies,
  activePads,
  editMode = false,
  editVoice = 'snare',
  onSelectMeasure,
  onToggleEditNote,
  onJumpBeat,
}) => {
  const measuresPerRow = 4;
  const rowsPerPage = 3; // Always render clean 3-row (12-measure) sheet pages
  const measuresPerPage = measuresPerRow * rowsPerPage;
  const beatsPerMeasure = chart.numerator;
  const beatsPerRow = measuresPerRow * beatsPerMeasure;
  const beatsPerPage = measuresPerPage * beatsPerMeasure;
  const totalBeats = chart.measures * beatsPerMeasure;

  const totalPages = Math.max(1, Math.ceil(chart.measures / measuresPerPage));
  const currentPage = Math.min(
    totalPages - 1,
    Math.max(0, Math.floor(playheadBeat / beatsPerPage))
  );
  const pageStartMeasure = currentPage * measuresPerPage + 1;
  const pageEndMeasure = Math.min(chart.measures, (currentPage + 1) * measuresPerPage);
  const pageMeasuresCount = pageEndMeasure - pageStartMeasure + 1;
  const rowCount = Math.max(1, Math.ceil(pageMeasuresCount / measuresPerRow));

  const rowHeight = 166;
  const staffSpacing = 16;
  const svgHeight = 46 + rowCount * rowHeight;

  const pageStartBeat = currentPage * beatsPerPage;
  const activeRowIndex = Math.min(
    rowCount - 1,
    Math.max(0, Math.floor((playheadBeat - pageStartBeat) / beatsPerRow))
  );
  const litVoices = (Object.keys(activePads) as CanonicalDrumVoice[]).filter(
    (v) => activePads[v] && Boolean(VOICE_META[v])
  );

  function handleRowClick(
    e: React.MouseEvent<SVGRectElement>,
    rowStartBeat: number,
    leftX: number,
    rightX: number
  ) {
    if (!editMode || !onToggleEditNote) return;
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const viewX = ((e.clientX - rect.left) / rect.width) * 980;
    const frac = (viewX - leftX) / (rightX - leftX);
    if (frac < -0.02 || frac > 1.02) return;
    // Snap to 16th-note grid (0.25 beat)
    const snappedInRow = Math.round(frac * beatsPerRow * 4) / 4;
    const absBeat = Math.max(
      rowStartBeat,
      Math.min(totalBeats - 0.25, rowStartBeat + snappedInRow)
    );
    onToggleEditNote(absBeat, editVoice);
  }

  return (
    <div className="w-full space-y-2">
      {/* Multi-page pagination strip (shown automatically for songs > 12 measures) */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[#71717A] px-1">
          <span className="font-mono">
            第 {currentPage + 1} / {totalPages} 页 · 小节 M{pageStartMeasure}–M{pageEndMeasure}
          </span>
          <div className="glass-pill-group inline-flex items-center p-0.5 rounded-full">
            <button
              onClick={() => onJumpBeat?.(Math.max(0, (currentPage - 1) * beatsPerPage))}
              disabled={currentPage === 0}
              className="px-2.5 py-0.5 rounded-full glass-pill-idle disabled:opacity-35"
            >
              ◀ 上一页
            </button>
            <button
              onClick={() =>
                onJumpBeat?.(Math.min((totalPages - 1) * beatsPerPage, (currentPage + 1) * beatsPerPage))
              }
              disabled={currentPage >= totalPages - 1}
              className="px-2.5 py-0.5 rounded-full glass-pill-idle disabled:opacity-35"
            >
              下一页 ▶
            </button>
          </div>
        </div>
      )}

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 980 ${svgHeight}`}
          className="w-full h-auto select-none"
          role="img"
          aria-label={`${chart.title} 五线谱`}
        >
          {Array.from({ length: rowCount }).map((_, row) => {
            const y0 = 50 + row * rowHeight;
            const rowStartBeat = pageStartBeat + row * beatsPerRow;
            const rowEndBeat = Math.min(totalBeats, rowStartBeat + beatsPerRow);
            const measuresInThisRow = Math.ceil((rowEndBeat - rowStartBeat) / beatsPerMeasure);
            const isVeryFirstRow = currentPage === 0 && row === 0;
            const leftX = isVeryFirstRow ? 86 : 56;
            const rightX = 958;
            const beatToX = (bInRow: number) =>
              leftX + (bInRow / beatsPerRow) * (rightX - leftX);

            const isSubLoop = !(loopStartBeat === 0 && loopEndBeat === totalBeats);
            const showLoopTint =
              loopEnabled && isSubLoop && loopEndBeat > rowStartBeat && loopStartBeat < rowEndBeat;
            const lx1 = showLoopTint
              ? beatToX(Math.max(loopStartBeat, rowStartBeat) - rowStartBeat) - 10
              : 0;
            const lx2 = showLoopTint
              ? beatToX(Math.min(loopEndBeat, rowEndBeat) - rowStartBeat) + 4
              : 0;

            const rowNotes = chart.notes.filter(
              (n) => n.absBeat >= rowStartBeat && n.absBeat < rowEndBeat
            );

            return (
              <g key={row}>
                {/* Loop Selection Highlight */}
                {showLoopTint && (
                  <rect
                    x={lx1}
                    y={y0 - 32}
                    width={Math.max(12, lx2 - lx1)}
                    height={126}
                    rx={8}
                    fill="#EFF6FF"
                    stroke="#BFDBFE"
                    strokeWidth={1}
                  />
                )}

                {/* Edit-mode subtle interactive hit target */}
                {editMode && (
                  <rect
                    x={leftX - 8}
                    y={y0 - 26}
                    width={rightX - leftX + 16}
                    height={114}
                    rx={6}
                    fill="#F8FAFC"
                    opacity={0.45}
                    className="cursor-crosshair"
                    onClick={(e) => handleRowClick(e, rowStartBeat, leftX, rightX)}
                  />
                )}

                {/* 5 Staff Lines */}
                {[0, 1, 2, 3, 4].map((lineIdx) => (
                  <line
                    key={lineIdx}
                    x1={16}
                    y1={y0 + lineIdx * staffSpacing}
                    x2={962}
                    y2={y0 + lineIdx * staffSpacing}
                    stroke="#27272A"
                    strokeWidth={1.15}
                    style={{ pointerEvents: 'none' }}
                  />
                ))}

                {/* Real-time Hit Line/Space Subtle Glow on Active Row */}
                {row === activeRowIndex &&
                  litVoices.map((voice) => {
                    const meta = VOICE_META[voice];
                    const hitY = y0 + meta.staffDy;
                    return (
                      <g key={`glow-${voice}`} style={{ pointerEvents: 'none' }}>
                        <rect
                          x={16}
                          y={hitY - 5}
                          width={946}
                          height={10}
                          rx={5}
                          fill="#60A5FA"
                          opacity={0.09}
                        />
                        <line
                          x1={16}
                          y1={hitY}
                          x2={962}
                          y2={hitY}
                          stroke="#3B82F6"
                          strokeWidth={1.35}
                          strokeLinecap="round"
                          opacity={0.38}
                        />
                        <rect
                          x={16}
                          y={hitY - 8}
                          width={38}
                          height={16}
                          rx={8}
                          fill="#EFF6FF"
                          stroke="#BFDBFE"
                          strokeWidth={0.8}
                          opacity={0.9}
                        />
                        <text
                          x={35}
                          y={hitY + 3.2}
                          textAnchor="middle"
                          fontSize={9.5}
                          fontWeight={600}
                          fill="#3B82F6"
                          opacity={0.85}
                        >
                          {meta.shortLabel}
                        </text>
                      </g>
                    );
                  })}

                {/* Percussion Clef */}
                <rect x={24} y={y0 + 16} width={3.8} height={32} fill="#18181B" rx={1} />
                <rect x={31.5} y={y0 + 16} width={3.8} height={32} fill="#18181B" rx={1} />

                {/* Time Signature on Page 1 Row 1 */}
                {isVeryFirstRow && (
                  <>
                    <text
                      x={49}
                      y={y0 + 29}
                      fontSize={21}
                      fontWeight={800}
                      fill="#18181B"
                      fontFamily="Georgia, serif"
                    >
                      {chart.numerator}
                    </text>
                    <text
                      x={49}
                      y={y0 + 53}
                      fontSize={21}
                      fontWeight={800}
                      fill="#18181B"
                      fontFamily="Georgia, serif"
                    >
                      {chart.denominator}
                    </text>
                  </>
                )}

                {/* Barlines & Clickable Measure Numbers + Subtle Accuracy Underlines */}
                {Array.from({ length: measuresInThisRow + 1 }).map((__, mInRow) => {
                  const bx =
                    mInRow === 0 ? leftX - 10 : beatToX(mInRow * beatsPerMeasure) - 8;
                  const absM = pageStartMeasure + row * measuresPerRow + mInRow;
                  const isFinal =
                    currentPage === totalPages - 1 &&
                    row === rowCount - 1 &&
                    mInRow === measuresInThisRow;
                  const acc = measureAccuracies[absM];
                  const barColor =
                    acc === undefined
                      ? '#E4E4E7'
                      : acc >= 90
                        ? '#86EFAC'
                        : acc >= 80
                          ? '#FDE68A'
                          : '#FCA5A5';
                  const nextBx = beatToX((mInRow + 1) * beatsPerMeasure) - 12;

                  return (
                    <g key={mInRow}>
                      <line
                        x1={bx}
                        y1={y0}
                        x2={bx}
                        y2={y0 + 64}
                        stroke="#18181B"
                        strokeWidth={isFinal ? 3 : 1.2}
                        style={{ pointerEvents: 'none' }}
                      />
                      {isFinal && (
                        <line
                          x1={bx - 5}
                          y1={y0}
                          x2={bx - 5}
                          y2={y0 + 64}
                          stroke="#18181B"
                          strokeWidth={1.1}
                        />
                      )}
                      {mInRow < measuresInThisRow && (
                        <g className="cursor-pointer" onClick={() => onSelectMeasure(absM)}>
                          <text
                            x={bx + 5}
                            y={y0 - 26}
                            fontSize={11}
                            fontWeight={600}
                            fill={acc !== undefined && acc < 80 ? '#DC2626' : '#71717A'}
                            fontFamily="ui-monospace, monospace"
                          >
                            {absM}
                            {acc !== undefined ? ` · ${acc}%` : ''}
                          </text>
                          <rect
                            x={bx + 4}
                            y={y0 + 96}
                            width={Math.max(10, nextBx - (bx + 4))}
                            height={3}
                            rx={1.5}
                            fill={barColor}
                            opacity={acc === undefined ? 0.5 : 0.95}
                          />
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Top-voice beams per half-measure */}
                {Array.from({ length: measuresInThisRow }).map((__, mInRow) => {
                  const absM = pageStartMeasure + row * measuresPerRow + mInRow;
                  return [0, 1].map((half) => {
                    const group = rowNotes.filter(
                      (n) =>
                        n.measure === absM &&
                        TOP_VOICES.has(n.voice) &&
                        n.beatInMeasure >= half * 2 &&
                        n.beatInMeasure < (half + 1) * 2
                    );
                    if (group.length < 2) return null;
                    const x1 = beatToX(group[0].absBeat - rowStartBeat) + 4.5;
                    const x2 = beatToX(group[group.length - 1].absBeat - rowStartBeat) + 4.5;
                    return (
                      <line
                        key={`${absM}-${half}`}
                        x1={x1}
                        y1={y0 - 22}
                        x2={x2}
                        y2={y0 - 22}
                        stroke="#18181B"
                        strokeWidth={3}
                        strokeLinecap="round"
                        style={{ pointerEvents: 'none' }}
                      />
                    );
                  });
                })}

                {/* Notes */}
                {rowNotes.map((n) => {
                  const meta = VOICE_META[n.voice];
                  const x = beatToX(n.absBeat - rowStartBeat);
                  const y = y0 + meta.staffDy;
                  const j = judgments[n.id];
                  const status: JudgeStatus = j?.status ?? 'pending';
                  const col = STATUS_COLORS[status];
                  const isWaitTarget =
                    mode === 'wait' &&
                    Math.abs(n.absBeat - playheadBeat) < 0.01 &&
                    status === 'pending';

                  return (
                    <g
                      key={n.id}
                      className={editMode ? 'cursor-pointer' : undefined}
                      onClick={(e) => {
                        if (editMode && onToggleEditNote) {
                          e.stopPropagation();
                          onToggleEditNote(n.absBeat, n.voice);
                        }
                      }}
                    >
                      {isWaitTarget && (
                        <circle
                          cx={x}
                          cy={y}
                          r={11}
                          fill="#FEF3C7"
                          stroke="#D97706"
                          strokeWidth={1.6}
                        />
                      )}

                      {n.voice === 'crash' && (
                        <line
                          x1={x - 8}
                          y1={y}
                          x2={x + 8}
                          y2={y}
                          stroke="#27272A"
                          strokeWidth={1.1}
                        />
                      )}

                      {n.voice === 'kick' || n.voice === 'hihat_pedal' ? (
                        <line
                          x1={x - 4.8}
                          y1={y}
                          x2={x - 4.8}
                          y2={y + 24}
                          stroke={col}
                          strokeWidth={1.35}
                        />
                      ) : (
                        <line
                          x1={x + 4.5}
                          y1={y}
                          x2={x + 4.5}
                          y2={TOP_VOICES.has(n.voice) ? y0 - 22 : y - 28}
                          stroke={col}
                          strokeWidth={1.35}
                        />
                      )}

                      {meta.head === 'oval' ? (
                        <g>
                          <ellipse
                            cx={x}
                            cy={y}
                            rx={n.isGhost ? 4.2 : 5.2}
                            ry={n.isGhost ? 3.2 : 3.9}
                            transform={`rotate(-18 ${x} ${y})`}
                            fill={col}
                          />
                          {n.isGhost && (
                            <text x={x - 9.5} y={y + 3.5} fontSize={11} fill={col}>
                              ( )
                            </text>
                          )}
                        </g>
                      ) : (
                        <g>
                          <line
                            x1={x - 4.2}
                            y1={y - 4.2}
                            x2={x + 4.2}
                            y2={y + 4.2}
                            stroke={col}
                            strokeWidth={1.9}
                          />
                          <line
                            x1={x + 4.2}
                            y1={y - 4.2}
                            x2={x - 4.2}
                            y2={y + 4.2}
                            stroke={col}
                            strokeWidth={1.9}
                          />
                          {meta.head === 'x-circle' && (
                            <circle
                              cx={x}
                              cy={y}
                              r={6.8}
                              fill="none"
                              stroke={col}
                              strokeWidth={1.3}
                            />
                          )}
                          {meta.head === 'x-open' && (
                            <circle
                              cx={x}
                              cy={y - 12}
                              r={3.2}
                              fill="none"
                              stroke={col}
                              strokeWidth={1.3}
                            />
                          )}
                        </g>
                      )}

                      {(status === 'early' || status === 'late') && j && (
                        <text
                          x={x - 10}
                          y={y + 17}
                          fontSize={9.5}
                          fontWeight={700}
                          fill={col}
                          fontFamily="ui-monospace, monospace"
                        >
                          {j.deltaMs > 0 ? `+${j.deltaMs}` : j.deltaMs}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Playhead Cursor */}
                {playheadBeat >= rowStartBeat && playheadBeat < rowEndBeat && (
                  <g style={{ pointerEvents: 'none' }}>
                    <line
                      x1={beatToX(playheadBeat - rowStartBeat)}
                      y1={y0 - 28}
                      x2={beatToX(playheadBeat - rowStartBeat)}
                      y2={y0 + 90}
                      stroke="#18181B"
                      strokeWidth={2}
                    />
                    <polygon
                      points={`${beatToX(playheadBeat - rowStartBeat) - 4.5},${y0 - 32} ${beatToX(playheadBeat - rowStartBeat) + 4.5},${y0 - 32} ${beatToX(playheadBeat - rowStartBeat)},${y0 - 25}`}
                      fill="#18181B"
                    />
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
