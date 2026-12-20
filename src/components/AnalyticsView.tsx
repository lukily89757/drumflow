import React, { useState } from 'react';
import { Download } from 'lucide-react';
import type { DrumChart, PracticeRecord } from '../types/drum';
import { exportHitLogsFile } from '../api/studioBridge';

interface AnalyticsViewProps {
  records: PracticeRecord[];
  charts: DrumChart[];
  onJumpWeakMeasure: (chartId: string, measure: number) => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  records,
  charts,
  onJumpWeakMeasure,
}) => {
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const avgAcc =
    records.length > 0
      ? Math.round(records.reduce((a, r) => a + r.accuracy, 0) / records.length)
      : null;

  const avgBias =
    records.length > 0
      ? Math.round(records.reduce((a, r) => a + r.avgDeltaMs, 0) / records.length)
      : null;

  const totalMinutes = Math.max(
    0,
    Math.round(records.reduce((a, r) => a + r.durationSec, 0) / 60)
  );

  const totalHitLogs = records.reduce(
    (sum, r) => sum + (r.hitLogs?.length ?? r.hitCount ?? 0),
    0
  );

  // Find weakest measure across recent sessions
  let weakest: { chartId: string; title: string; measure: number; acc: number } | null = null;
  for (const r of records.slice(0, 12)) {
    for (const [mStr, acc] of Object.entries(r.measureAccuracies)) {
      const m = Number(mStr);
      if (!weakest || acc < weakest.acc) {
        weakest = { chartId: r.chartId, title: r.chartTitle, measure: m, acc };
      }
    }
  }

  async function handleExportLogs() {
    try {
      const savedPath = await exportHitLogsFile(records);
      setExportMsg(`已导出完整打击日志（共 ${totalHitLogs} 次击打记录）：${savedPath}`);
    } catch (err) {
      setExportMsg(`导出失败：${String(err)}`);
    }
  }

  return (
    <section className="sheet-paper rounded-[22px] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#18181B]">练习复盘与大模型打击日志</h2>
          <p className="text-xs text-[#71717A] mt-0.5">
            每次练鼓自动本地归档逐次击打 MIDI 力度、目标/实际鼓件与毫秒偏差，支持导出给大模型深度诊断
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-full bg-white/80 border border-black/5 font-mono text-[#18181B]">
            {records.length} 次记录 · {totalHitLogs} 次击打 · {totalMinutes} 分钟
          </span>
          <button
            onClick={() => void handleExportLogs()}
            disabled={records.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#18181B] hover:bg-[#27272A] disabled:opacity-40 text-white font-medium shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            导出打击日志 (JSON)
          </button>
        </div>
      </div>

      {exportMsg && (
        <div className="rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] px-3.5 py-2 text-xs text-[#166534] flex items-center justify-between">
          <span className="truncate">{exportMsg}</span>
          <button onClick={() => setExportMsg(null)} className="ml-3 underline shrink-0">
            关闭
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-white/75 border border-black/[0.06] p-4">
          <div className="text-xs text-[#71717A]">平均准确率</div>
          <div className="text-2xl font-bold font-mono text-[#18181B] mt-1">
            {avgAcc !== null ? `${avgAcc}%` : '—'}
          </div>
          <div className="text-xs text-[#52525B] mt-2">
            {avgAcc !== null
              ? avgAcc >= 90
                ? '节奏稳定，可以开启“渐进提速”挑战更快速度'
                : '建议降低速度至 75%–85%，先稳准再提速'
              : '完成一次练习循环后即可生成统计'}
          </div>
        </div>

        <div className="rounded-2xl bg-white/75 border border-black/[0.06] p-4">
          <div className="text-xs text-[#71717A]">平均节奏倾向</div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              avgBias === null
                ? 'text-[#18181B]'
                : Math.abs(avgBias) <= 10
                  ? 'text-[#16A34A]'
                  : avgBias < 0
                    ? 'text-[#D97706]'
                    : 'text-[#2563EB]'
            }`}
          >
            {avgBias === null
              ? '—'
              : avgBias < 0
                ? `偏早 ${avgBias}ms`
                : avgBias > 0
                  ? `偏晚 +${avgBias}ms`
                  : '精准 0ms'}
          </div>
          <div className="text-xs text-[#52525B] mt-2">
            如果持续同向偏移超过 20ms，建议先运行一次 AUX IN 延迟校准
          </div>
        </div>

        <div className="rounded-2xl bg-white/75 border border-black/[0.06] p-4 flex flex-col justify-between">
          <div>
            <div className="text-xs text-[#71717A]">最需攻克的薄弱小节</div>
            {weakest ? (
              <div className="text-sm font-semibold text-[#991B1B] mt-1">
                {weakest.title} · 第 {weakest.measure} 小节 ({weakest.acc}%)
              </div>
            ) : (
              <div className="text-sm font-medium text-[#71717A] mt-1">暂无薄弱小节数据</div>
            )}
          </div>
          <button
            onClick={() => {
              if (weakest) {
                onJumpWeakMeasure(weakest.chartId, weakest.measure);
              } else if (charts[0]) {
                onJumpWeakMeasure(charts[0].id, 1);
              }
            }}
            className="mt-3 w-full py-1.5 rounded-full bg-[#18181B] text-white text-xs font-medium"
          >
            {weakest ? `一键循环第 ${weakest.measure} 小节` : '去练习室开始首轮练习'}
          </button>
        </div>
      </div>

      {/* Recent Sessions Table */}
      <div className="rounded-2xl bg-white/75 border border-black/[0.06] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-black/5 text-xs font-semibold text-[#18181B]">
          最近练习与打击日志归档
        </div>
        {records.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-[#71717A]">
            还没有练习记录。回到“练习”页面打完一轮即可自动永久保存。
          </div>
        ) : (
          <div className="divide-y divide-black/5 text-xs">
            {records.slice(0, 10).map((r) => (
              <div
                key={r.id}
                className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-medium text-[#18181B]">{r.chartTitle}</span>
                  <span className="ml-2 text-[#71717A] font-mono">
                    {new Date(r.timestamp).toLocaleString('zh-CN', {
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <div className="flex items-center gap-4 font-mono">
                  <span className="text-[#71717A]">
                    {r.hitLogs?.length ?? r.hitCount ?? 0} 击打
                  </span>
                  <span className="text-[#52525B]">{r.speedPct}% 速</span>
                  <span
                    className={
                      r.accuracy >= 90
                        ? 'text-[#16A34A] font-semibold'
                        : r.accuracy >= 75
                          ? 'text-[#D97706] font-semibold'
                          : 'text-[#DC2626] font-semibold'
                    }
                  >
                    {r.accuracy}%
                  </span>
                  <span className="text-[#71717A]">
                    {r.avgDeltaMs >= 0 ? `+${r.avgDeltaMs}ms` : `${r.avgDeltaMs}ms`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
