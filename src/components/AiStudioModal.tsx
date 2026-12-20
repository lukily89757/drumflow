import React, { useEffect, useRef, useState } from 'react';
import { Disc3, FolderOpen, Mic, Sparkles, Square, X } from 'lucide-react';
import type { AiEnvStatus, AiProgressEvent, AppleMusicStatus } from '../types/drum';
import {
  getAiEnvStatus,
  getAppleMusicStatus,
  pickLocalAudioFile,
  startAiTranscription,
  startSystemAudioCapture,
  stopSystemAudioCapture,
  subscribeCaptureLevel,
} from '../api/studioBridge';

interface AiStudioModalProps {
  open: boolean;
  onClose: () => void;
  aiProgress: AiProgressEvent | null;
  aiError: string | null;
  onClearError: () => void;
  onJobStarted: (jobId: string, title: string) => void;
}

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const AiStudioModal: React.FC<AiStudioModalProps> = ({
  open,
  onClose,
  aiProgress,
  aiError,
  onClearError,
  onJobStarted,
}) => {
  const [tab, setTab] = useState<'apple_music' | 'local_file'>('apple_music');
  const [envStatus, setEnvStatus] = useState<AiEnvStatus | null>(null);
  const [musicStatus, setMusicStatus] = useState<AppleMusicStatus | null>(null);
  const [captureMode, setCaptureMode] = useState<'auto_full' | 'clip'>('clip');
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [livePeak, setLivePeak] = useState(0);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [customTitle, setCustomTitle] = useState('');
  const [customArtist, setCustomArtist] = useState('');
  const [selectedFile, setSelectedFile] = useState<string | null>(null);

  const recordingTrackRef = useRef<string>('');
  const sawPlayingDuringRecRef = useRef<boolean>(false);
  const recTimerRef = useRef<number | null>(null);

  // Refresh AI env & poll Apple Music status while open
  useEffect(() => {
    if (!open) return;
    void getAiEnvStatus().then(setEnvStatus);

    let active = true;
    const poll = async () => {
      try {
        const st = await getAppleMusicStatus();
        if (!active) return;
        setMusicStatus(st);
      } catch {
        // ignore outside Tauri
      }
    };
    void poll();
    const id = window.setInterval(poll, 1200);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [open]);

  // Subscribe to live CoreAudio capture volume meter
  useEffect(() => {
    if (!open) return;
    let unlisten: (() => void) | undefined;
    void subscribeCaptureLevel((evt) => {
      setLivePeak(evt.peak);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [open]);

  // Auto-stop full-song Apple Music capture ONLY if Apple Music was confirmed playing first
  useEffect(() => {
    if (!isRecording || captureMode !== 'auto_full' || !musicStatus) return;
    if (musicStatus.state === 'playing') {
      sawPlayingDuringRecRef.current = true;
    }
    if (!sawPlayingDuringRecRef.current || recSeconds < 5) return;
    const endedByState = musicStatus.state !== 'playing';
    const endedBySwitch =
      recordingTrackRef.current !== '' &&
      musicStatus.title !== '' &&
      musicStatus.title !== recordingTrackRef.current;
    const endedByDuration =
      musicStatus.durationSec > 10 &&
      musicStatus.positionSec >= musicStatus.durationSec - 1.2;

    if (endedByState || endedBySwitch || endedByDuration) {
      void handleStopCaptureAndTranscribe();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [musicStatus, isRecording, captureMode, recSeconds]);

  useEffect(() => {
    if (!isRecording) {
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      return;
    }
    setRecSeconds(0);
    recTimerRef.current = window.setInterval(() => {
      setRecSeconds((s) => s + 1);
    }, 1000);
    return () => {
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
    };
  }, [isRecording]);

  if (!open) return null;

  const isTranscribing = Boolean(aiProgress && aiProgress.percent < 100);

  async function handleStartCapture() {
    setCaptureError(null);
    onClearError();
    setLivePeak(0);
    sawPlayingDuringRecRef.current = musicStatus?.state === 'playing';
    const title = customTitle.trim() || musicStatus?.title || '';
    const artist = customArtist.trim() || musicStatus?.artist || '';
    recordingTrackRef.current = musicStatus?.title || '';
    try {
      await startSystemAudioCapture({
        targetApp: 'all',
        restartMusic: captureMode === 'auto_full',
        title,
        artist,
      });
      setIsRecording(true);
    } catch (err) {
      setCaptureError(String(err));
    }
  }

  async function handleStopCaptureAndTranscribe() {
    setCaptureError(null);
    setIsRecording(false);
    try {
      const res = await stopSystemAudioCapture();
      const jobId = await startAiTranscription({
        inputPath: res.outputPath,
        title: res.title,
        artist: res.artist,
      });
      onJobStarted(jobId, res.title);
    } catch (err) {
      setCaptureError(String(err));
    }
  }

  async function handlePickLocalFile() {
    setCaptureError(null);
    onClearError();
    try {
      const path = await pickLocalAudioFile();
      if (path) {
        setSelectedFile(path);
        const base = path.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '';
        if (!customTitle.trim()) setCustomTitle(base);
      }
    } catch (err) {
      setCaptureError(String(err));
    }
  }

  async function handleStartLocalFileAi() {
    if (!selectedFile) return;
    setCaptureError(null);
    onClearError();
    try {
      const title =
        customTitle.trim() || selectedFile.split('/').pop()?.replace(/\.[^.]+$/, '') || '未命名曲目';
      const jobId = await startAiTranscription({
        inputPath: selectedFile,
        title,
        artist: customArtist.trim(),
      });
      onJobStarted(jobId, title);
    } catch (err) {
      setCaptureError(String(err));
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-sm p-4">
      <div className="glass-popover w-full max-w-xl rounded-[26px] p-5 space-y-4 text-xs text-[#27272A]">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#18181B] text-white flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#18181B]">本地 AI 音乐扒谱与分轨</h2>
              <p className="text-[#71717A]">
                Apple Silicon 本地离线运行 Demucs 分轨 + 鼓点识别，自动得到五线谱与无鼓伴奏
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full hover:bg-black/5 flex items-center justify-center text-[#71717A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Local AI Env Readiness Pill */}
        {envStatus && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span
              className={`px-2.5 py-0.5 rounded-full font-medium ${
                envStatus.pythonReady
                  ? 'bg-[#DCFCE7] text-[#166534]'
                  : 'bg-[#FEF3C7] text-[#92400E]'
              }`}
            >
              {envStatus.pythonReady ? '✓ 本地 AI 引擎已就绪' : '⏳ 本地 Python AI 环境配置中'}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full font-medium ${
                envStatus.tapHelperReady
                  ? 'bg-[#DCFCE7] text-[#166534]'
                  : 'bg-[#FEE2E2] text-[#991B1B]'
              }`}
            >
              {envStatus.tapHelperReady ? '✓ macOS CoreAudio 捕获就绪' : '未编译捕获组件'}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full font-medium ${
                envStatus.ffmpegReady
                  ? 'bg-[#DCFCE7] text-[#166534]'
                  : 'bg-[#FEF3C7] text-[#92400E]'
              }`}
            >
              {envStatus.ffmpegReady ? '✓ ffmpeg 就绪' : '⏳ ffmpeg 安装中'}
            </span>
          </div>
        )}

        {/* Source Switch Tabs */}
        <div className="glass-pill-group grid grid-cols-2 p-0.5 rounded-xl font-medium">
          <button
            onClick={() => setTab('apple_music')}
            disabled={isRecording || isTranscribing}
            className={`py-1.5 rounded-lg transition inline-flex items-center justify-center gap-1.5 ${
              tab === 'apple_music' ? 'glass-pill-active' : 'glass-pill-idle'
            }`}
          >
            <Disc3 className="w-3.5 h-3.5" />
            Apple Music 系统捕获
          </button>
          <button
            onClick={() => setTab('local_file')}
            disabled={isRecording || isTranscribing}
            className={`py-1.5 rounded-lg transition inline-flex items-center justify-center gap-1.5 ${
              tab === 'local_file' ? 'glass-pill-active' : 'glass-pill-idle'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            导入本地音频文件
          </button>
        </div>

        {/* TAB 1: Apple Music Live System Audio Capture */}
        {tab === 'apple_music' && (
          <div className="space-y-3.5">
            {/* Live Apple Music Now Playing Card */}
            <div className="rounded-2xl bg-white/80 border border-black/[0.06] p-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      musicStatus?.state === 'playing'
                        ? 'bg-[#16A34A] animate-pulse'
                        : 'bg-[#A1A1AA]'
                    }`}
                  />
                  <span className="font-semibold text-[#18181B] truncate">
                    {musicStatus?.title
                      ? musicStatus.title
                      : '等待 Apple Music 播放歌曲…'}
                  </span>
                </div>
                <div className="text-[#71717A] mt-0.5 truncate">
                  {musicStatus?.artist
                    ? `${musicStatus.artist} · ${
                        musicStatus.state === 'playing' ? '正在播放' : '已暂停'
                      }`
                    : '请先在 Apple Music 中打开一首歌（建议关闭杜比全景声以获得最佳立体声捕获）'}
                </div>
              </div>
              {musicStatus && musicStatus.durationSec > 0 && (
                <div className="font-mono text-[11px] text-[#52525B] shrink-0">
                  {fmtSec(musicStatus.positionSec)} / {fmtSec(musicStatus.durationSec)}
                </div>
              )}
            </div>

            {/* Capture Mode Selector */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={() => setCaptureMode('clip')}
                disabled={isRecording || isTranscribing}
                className={`text-left rounded-xl p-3 border transition ${
                  captureMode === 'clip'
                    ? 'bg-white border-[#18181B] shadow-sm'
                    : 'bg-white/60 border-black/[0.06] hover:bg-white'
                }`}
              >
                <div className="font-semibold text-[#18181B]">自由片段捕获（推荐）</div>
                <div className="text-[11px] text-[#71717A] mt-0.5">
                  听到想练的副歌随时录 20–40 秒，停止后几秒即出谱
                </div>
              </button>
              <button
                onClick={() => setCaptureMode('auto_full')}
                disabled={isRecording || isTranscribing}
                className={`text-left rounded-xl p-3 border transition ${
                  captureMode === 'auto_full'
                    ? 'bg-white border-[#18181B] shadow-sm'
                    : 'bg-white/60 border-black/[0.06] hover:bg-white'
                }`}
              >
                <div className="font-semibold text-[#18181B]">一键整曲自动捕获</div>
                <div className="text-[11px] text-[#71717A] mt-0.5">
                  自动从 00:00 开始播放录制，播完自动停止并开始扒谱
                </div>
              </button>
            </div>

            {/* Recording Action + Live Audio Level Meter */}
            <div className="space-y-2.5 pt-1">
              {isRecording && (
                <div className="rounded-xl bg-white/80 border border-black/[0.06] px-3 py-2 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={livePeak > 0.01 ? 'text-[#16A34A] font-medium' : 'text-[#D97706] font-medium'}>
                      {livePeak > 0.01 ? '● 已检测到音乐信号' : '○ 等待音频信号（请确认音乐正在播放）'}
                    </span>
                    <span className="font-mono text-[#71717A]">
                      音量 {Math.min(100, Math.round(livePeak * 180))}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-black/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-100 ${
                        livePeak > 0.01 ? 'bg-[#16A34A]' : 'bg-[#D97706]'
                      }`}
                      style={{ width: `${Math.max(2, Math.min(100, Math.round(livePeak * 180)))}%` }}
                    />
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                {isRecording ? (
                  <>
                    <div className="flex items-center gap-2 text-[#DC2626] font-medium">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] animate-pulse" />
                      <span>
                        正在捕获系统音频 · <strong className="font-mono">{fmtSec(recSeconds)}</strong>
                      </span>
                    </div>
                    <button
                      onClick={() => void handleStopCaptureAndTranscribe()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium shadow-sm"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      停止并开始 AI 扒谱
                    </button>
                  </>
                ) : (
                  <>
                    <span className="text-[11px] text-[#71717A]">
                      全局系统音频捕获 · 兼容 Apple Music 及任意浏览器/播放器
                    </span>
                    <button
                      onClick={() => void handleStartCapture()}
                      disabled={isTranscribing || !envStatus?.tapHelperReady}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#18181B] hover:bg-[#27272A] disabled:opacity-45 text-white font-medium shadow-sm shrink-0"
                    >
                      <Mic className="w-3.5 h-3.5" />
                      {captureMode === 'auto_full' ? '从头自动捕获整曲' : '开始捕获当前片段'}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Local Audio File */}
        {tab === 'local_file' && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white/80 border border-dashed border-black/15 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium text-[#18181B] truncate">
                  {selectedFile ? selectedFile.split('/').pop() : '尚未选择音频文件'}
                </div>
                <div className="text-[11px] text-[#71717A] mt-0.5">
                  支持 MP3 / WAV / M4A / FLAC，直接本地分轨扒谱
                </div>
              </div>
              <button
                onClick={() => void handlePickLocalFile()}
                disabled={isTranscribing}
                className="px-3.5 py-1.5 rounded-full bg-white border border-black/10 hover:bg-black/5 font-medium text-[#18181B]"
              >
                选择文件…
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="曲目名称（可选）"
                className="px-3 py-2 rounded-xl bg-white/80 border border-black/10 outline-none focus:border-[#18181B]"
              />
              <input
                type="text"
                value={customArtist}
                onChange={(e) => setCustomArtist(e.target.value)}
                placeholder="歌手 / 乐队（可选）"
                className="px-3 py-2 rounded-xl bg-white/80 border border-black/10 outline-none focus:border-[#18181B]"
              />
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => void handleStartLocalFileAi()}
                disabled={!selectedFile || isTranscribing || !envStatus?.pythonReady}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#18181B] hover:bg-[#27272A] disabled:opacity-45 text-white font-medium shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5" />
                开始本地 AI 分轨扒谱
              </button>
            </div>
          </div>
        )}

        {/* Live AI Progress Bar */}
        {aiProgress && (
          <div className="rounded-2xl bg-white/85 border border-black/[0.06] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#18181B]">{aiProgress.message}</span>
              <span className="font-mono font-semibold text-[#18181B]">{aiProgress.percent}%</span>
            </div>
            <div className="h-2 rounded-full bg-black/[0.06] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#18181B] transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(4, aiProgress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {/* Error Banner */}
        {(captureError || aiError) && (
          <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-[#991B1B] leading-relaxed">
            {captureError || aiError}
          </div>
        )}
      </div>
    </div>
  );
};
