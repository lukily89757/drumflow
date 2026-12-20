import React from 'react';

interface FreePlayViewProps {
  currentBeatInBar: number;
  isPlaying: boolean;
  bpm: number;
  deltas: number[];
  velocities: number[];
}

export const FreePlayView: React.FC<FreePlayViewProps> = ({
  currentBeatInBar,
  isPlaying,
  bpm,
  deltas,
  velocities,
}) => {
  const recentDeltas = deltas.slice(-20);
  const recentVels = velocities.slice(-16);

  const stability =
    recentDeltas.length > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              100 -
                (recentDeltas.reduce((acc, d) => acc + Math.abs(d), 0) /
                  recentDeltas.length) *
                  1.4
            )
          )
        )
      : 100;

  const avgBias =
    recentDeltas.length > 0
      ? Math.round(recentDeltas.reduce((a, b) => a + b, 0) / recentDeltas.length)
      : 0;

  const stepX = 500 / Math.max(1, recentDeltas.length - 1);
  const polyPoints = recentDeltas
    .map((ms, i) => {
      const cx = 42 + i * stepX;
      const cy = Math.max(14, Math.min(116, 65 + (ms / 50) * 48));
      return `${cx},${cy}`;
    })
    .join(' ');

  return (
    <div className="py-3 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[#18181B]">自由节拍器稳拍训练</h2>
          <p className="text-xs text-[#71717A] mt-0.5">
            脱离乐谱专注基本功：按 {bpm} BPM 敲击任意鼓垫，实时监测抢/拖拍稳定度与左右手力度均衡
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {[0, 1, 2, 3].map((b) => {
            const active = isPlaying && currentBeatInBar === b;
            return (
              <div
                key={b}
                className={`w-10 h-10 rounded-full flex items-center justify-center font-mono text-sm font-bold transition-transform duration-100 ${
                  active
                    ? 'bg-[#18181B] text-white scale-110 shadow-md'
                    : b === 0
                      ? 'border-2 border-[#18181B] text-[#18181B]'
                      : 'border border-black/15 text-[#71717A]'
                }`}
              >
                {b + 1}
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-2 rounded-2xl bg-[#F8FAFC] border border-black/[0.06] p-4">
          <div className="flex justify-between text-xs text-[#71717A] mb-2">
            <span>击打时值偏差曲线（毫秒）</span>
            <span className="font-mono">
              平均倾向：
              <strong
                className={
                  Math.abs(avgBias) <= 10
                    ? 'text-[#16A34A]'
                    : avgBias < 0
                      ? 'text-[#D97706]'
                      : 'text-[#2563EB]'
                }
              >
                {avgBias > 0 ? `偏晚 +${avgBias}ms` : avgBias < 0 ? `偏早 ${avgBias}ms` : '居中 0ms'}
              </strong>
            </span>
          </div>
          <svg viewBox="0 0 560 130" className="w-full h-36">
            <rect x={32} y={45} width={518} height={40} rx={6} fill="#DCFCE7" opacity={0.75} />
            <line
              x1={32}
              y1={65}
              x2={550}
              y2={65}
              stroke="#18181B"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            <text x={2} y={22} fontSize={10} fill="#D97706" fontFamily="monospace">
              -45
            </text>
            <text x={12} y={69} fontSize={10} fill="#18181B" fontFamily="monospace">
              0
            </text>
            <text x={2} y={118} fontSize={10} fill="#2563EB" fontFamily="monospace">
              +45
            </text>
            {recentDeltas.length > 1 && (
              <polyline
                points={polyPoints}
                fill="none"
                stroke="#94A3B8"
                strokeWidth={1.6}
              />
            )}
            {recentDeltas.map((ms, i) => {
              const cx = 42 + i * stepX;
              const cy = Math.max(14, Math.min(116, 65 + (ms / 50) * 48));
              const col =
                Math.abs(ms) <= 18 ? '#16A34A' : ms < 0 ? '#D97706' : '#2563EB';
              return <circle key={i} cx={cx} cy={cy} r={4.5} fill={col} />;
            })}
            {recentDeltas.length === 0 && (
              <text
                x={290}
                y={69}
                textAnchor="middle"
                fontSize={12}
                fill="#94A3B8"
              >
                点击“播放”后随节拍器敲击任意鼓面开始记录
              </text>
            )}
          </svg>
        </div>

        <div className="rounded-2xl bg-[#F8FAFC] border border-black/[0.06] p-4 flex flex-col justify-between">
          <div className="text-xs text-[#71717A]">最近敲击力度均衡 (Velocity)</div>
          <div className="flex items-end gap-1.5 h-28 pt-2">
            {recentVels.length === 0 ? (
              <div className="w-full h-full flex items-center justify-center text-xs text-[#A1A1AA]">
                等待敲击…
              </div>
            ) : (
              recentVels.map((v, i) => (
                <div
                  key={i}
                  className={`flex-1 rounded-t ${i % 2 === 0 ? 'bg-[#18181B]' : 'bg-[#71717A]'}`}
                  style={{ height: `${Math.max(10, Math.round((v / 127) * 100))}%` }}
                  title={`Velocity ${v}`}
                />
              ))
            )}
          </div>
          <div className="flex justify-between items-baseline text-xs text-[#52525B] pt-2 border-t border-black/5">
            <span>综合稳拍度</span>
            <span className="text-base font-mono font-bold text-[#16A34A]">{stability}%</span>
          </div>
        </div>
      </div>
    </div>
  );
};
