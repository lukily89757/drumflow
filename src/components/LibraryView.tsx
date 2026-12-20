import React, { useState } from 'react';
import { Sparkles, Trash2 } from 'lucide-react';
import type { DrumChart, PracticeRecord } from '../types/drum';

interface LibraryViewProps {
  builtinCharts: DrumChart[];
  savedCharts: DrumChart[];
  activeChartId: string;
  records: PracticeRecord[];
  onSelectChart: (chart: DrumChart) => void;
  onDeleteSavedChart: (chartId: string) => void;
  onOpenAiStudio: () => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  all: '全部课程',
  ai: '我的 AI 扒谱',
  rudiments: '基本功 Rudiments',
  groove: '流行/摇滚律动',
  funk: 'Funk 鬼音力度',
  fills: '经典加花模板',
};

const DIFFICULTY_BADGE: Record<DrumChart['difficulty'], { text: string; cls: string }> = {
  beginner: { text: '初级', cls: 'bg-[#DCFCE7] text-[#166534]' },
  intermediate: { text: '中级', cls: 'bg-[#FEF3C7] text-[#92400E]' },
  advanced: { text: '进阶', cls: 'bg-[#FEE2E2] text-[#991B1B]' },
};

export const LibraryView: React.FC<LibraryViewProps> = ({
  builtinCharts,
  savedCharts,
  activeChartId,
  records,
  onSelectChart,
  onDeleteSavedChart,
  onOpenAiStudio,
}) => {
  const [filter, setFilter] = useState<string>('all');

  const allCharts = [...savedCharts, ...builtinCharts];
  const visibleCharts =
    filter === 'all'
      ? allCharts
      : filter === 'ai'
        ? savedCharts
        : builtinCharts.filter((c) => c.category === filter);

  const getBestScore = (chartId: string): number | null => {
    const matched = records.filter((r) => r.chartId === chartId);
    if (matched.length === 0) return null;
    return Math.max(...matched.map((r) => r.accuracy));
  };

  return (
    <section className="sheet-paper rounded-[22px] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#18181B]">课程与鼓谱库</h2>
          <p className="text-xs text-[#71717A] mt-0.5">
            内置分级基本功 + 本地 AI 扒谱曲库（含自动分离的无鼓伴奏与永久本地保存）
          </p>
        </div>

        <button
          onClick={onOpenAiStudio}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#18181B] hover:bg-[#27272A] text-white text-xs font-medium shadow-sm transition"
        >
          <Sparkles className="w-3.5 h-3.5" />
          捕获 Apple Music / AI 扒谱
        </button>
      </div>

      {/* Category Pills */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className={`px-3 py-1.5 rounded-full transition font-medium ${
              filter === key
                ? 'bg-[#18181B] text-white'
                : 'bg-black/[0.05] text-[#52525B] hover:bg-black/[0.09]'
            }`}
          >
            {label}
            {key === 'ai' && savedCharts.length > 0 ? ` (${savedCharts.length})` : ''}
          </button>
        ))}
      </div>

      {/* Course Cards */}
      {visibleCharts.length === 0 ? (
        <div className="rounded-2xl bg-white/70 border border-dashed border-black/15 p-10 text-center space-y-2">
          <div className="text-sm font-medium text-[#18181B]">还没有 AI 扒谱曲目</div>
          <p className="text-xs text-[#71717A]">
            点击右上角“捕获 Apple Music / AI 扒谱”，即可直接录制正在听的歌或导入本地音频生成鼓谱与无鼓伴奏。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleCharts.map((chart) => {
            const isAi = chart.source === 'ai_audio';
            const diff = DIFFICULTY_BADGE[chart.difficulty];
            const best = getBestScore(chart.id);
            const isActive = chart.id === activeChartId;
            return (
              <div
                key={chart.id}
                className={`rounded-2xl p-4 border transition flex flex-col justify-between space-y-3 ${
                  isActive
                    ? 'bg-white border-[#18181B] shadow-md'
                    : 'bg-white/75 border-black/[0.06] hover:bg-white'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full font-medium ${
                        isAi ? 'bg-[#DBEAFE] text-[#1D4ED8]' : diff.cls
                      }`}
                    >
                      {isAi ? '✦ AI 无鼓分轨' : `${diff.text} · ${CATEGORY_LABELS[chart.category]}`}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[#71717A]">{chart.bpm} BPM</span>
                      {isAi && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSavedChart(chart.id);
                          }}
                          className="p-1 rounded-full text-[#A1A1AA] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                          title="删除此 AI 曲目"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <h3 className="text-sm font-semibold text-[#18181B]">{chart.title}</h3>
                  <p className="text-xs text-[#71717A] leading-relaxed">{chart.subtitle}</p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-black/5 text-xs">
                  <span className="font-mono text-[#52525B]">
                    {best !== null
                      ? `最佳 ${best}%`
                      : `${chart.measures} 小节 · ${chart.numerator}/${chart.denominator}`}
                  </span>
                  <button
                    onClick={() => onSelectChart(chart)}
                    className={`px-3.5 py-1.5 rounded-full font-medium transition ${
                      isActive
                        ? 'bg-[#18181B] text-white'
                        : 'bg-black/[0.06] hover:bg-[#18181B] hover:text-white text-[#18181B]'
                    }`}
                  >
                    {isActive ? '继续练习' : '开始练习'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
