#!/usr/bin/env python3
"""
DrumFlow Local AI Engine (Apple Silicon MPS accelerated)
Pipeline:
  1. Demucs (htdemucs --two-stems=drums) -> drums.wav + no_drums.wav
  2. Multi-band drum onset detection, classification & beat-grid quantization
  3. Outputs canonical DrumChart JSON compatible with DrumFlow frontend
"""

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np


def emit(event_type: str, **payload):
    msg = {"type": event_type, **payload}
    print(json.dumps(msg, ensure_ascii=False), flush=True)


def run_demucs(input_path: Path, out_dir: Path) -> Tuple[Path, Path]:
    import torch

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    emit(
        "progress",
        stage="demucs",
        percent=15,
        message=f"正在运行 Demucs 分离鼓轨与无鼓伴奏（加速设备: {device.upper()}）...",
    )

    demucs_tmp = out_dir / "_demucs_tmp"
    demucs_tmp.mkdir(parents=True, exist_ok=True)

    cmd = [
        sys.executable,
        "-m",
        "demucs.separate",
        "--two-stems=drums",
        "-n",
        "htdemucs",
        "-d",
        device,
        "-o",
        str(demucs_tmp),
        str(input_path),
    ]

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )

    last_pct = 15
    assert proc.stdout is not None
    for line in proc.stdout:
        line_str = line.strip()
        if "%" in line_str:
            # Parse tqdm percentage if present
            for token in line_str.split():
                if token.endswith("%") and token[:-1].isdigit():
                    raw = int(token[:-1])
                    mapped = 15 + int(raw * 0.50)
                    if mapped > last_pct:
                        last_pct = mapped
                        emit(
                            "progress",
                            stage="demucs",
                            percent=mapped,
                            message=f"正在分离鼓轨与无鼓伴奏 ({raw}%)...",
                        )
                    break

    ret = proc.wait()
    if ret != 0:
        raise RuntimeError(f"Demucs 分轨失败 (exit code {ret})")

    stem_folder = demucs_tmp / "htdemucs" / input_path.stem
    drums_src = stem_folder / "drums.wav"
    no_drums_src = stem_folder / "no_drums.wav"
    if not drums_src.exists() or not no_drums_src.exists():
        # Search fallback if filename sanitization occurred
        found_drums = list(demucs_tmp.rglob("drums.wav"))
        found_bg = list(demucs_tmp.rglob("no_drums.wav"))
        if not found_drums or not found_bg:
            raise RuntimeError("未找到 Demucs 输出的 drums.wav / no_drums.wav")
        drums_src = found_drums[0]
        no_drums_src = found_bg[0]

    drums_dst = out_dir / "drums.wav"
    no_drums_dst = out_dir / "no_drums.wav"
    shutil.move(str(drums_src), str(drums_dst))
    shutil.move(str(no_drums_src), str(no_drums_dst))
    shutil.rmtree(demucs_tmp, ignore_errors=True)

    emit("progress", stage="demucs", percent=68, message="分轨完成，开始节奏网格与鼓点识别...")
    return drums_dst, no_drums_dst


def bandpass(y: np.ndarray, sr: int, low_hz: float, high_hz: float) -> np.ndarray:
    from scipy.signal import butter, sosfiltfilt

    nyq = 0.5 * sr
    low = max(10.0, low_hz) / nyq
    high = min(nyq - 100.0, high_hz) / nyq
    sos = butter(4, [low, high], btype="band", output="sos")
    return sosfiltfilt(sos, y)


def detect_band_onsets(
    y_band: np.ndarray,
    sr: int,
    hop_length: int,
    delta: float,
    wait_frames: int,
) -> Tuple[np.ndarray, np.ndarray]:
    import librosa

    env = librosa.onset.onset_strength(y=y_band, sr=sr, hop_length=hop_length)
    if np.max(env) <= 1e-6:
        return np.array([]), np.array([])
    env_norm = env / (np.max(env) + 1e-8)
    frames = librosa.onset.onset_detect(
        onset_envelope=env_norm,
        sr=sr,
        hop_length=hop_length,
        delta=delta,
        wait=wait_frames,
        backtrack=False,
    )
    times = librosa.frames_to_time(frames, sr=sr, hop_length=hop_length)
    strengths = env_norm[frames] if len(frames) > 0 else np.array([])
    return times, strengths


def transcribe_drums(
    drums_wav: Path,
    full_or_bg_wav: Path,
    title: str,
    artist: str = "",
    max_measures: int = 128,
) -> Dict:
    import librosa

    sr = 44100
    hop_length = 256  # ~5.8 ms resolution

    emit("progress", stage="transcribe", percent=72, message="正在加载鼓轨并分析速度 (BPM) 与首拍...")
    y_drums, _ = librosa.load(str(drums_wav), sr=sr, mono=True)
    duration_sec = float(len(y_drums) / sr)

    # Estimate global tempo and beat positions
    onset_env_full = librosa.onset.onset_strength(y=y_drums, sr=sr, hop_length=hop_length)
    tempo_raw, beat_frames = librosa.beat.beat_track(
        onset_envelope=onset_env_full,
        sr=sr,
        hop_length=hop_length,
        trim=False,
    )
    bpm = float(np.atleast_1d(tempo_raw)[0])
    if bpm <= 1.0 or math.isnan(bpm):
        bpm = 100.0
    # Keep BPM in comfortable drummer reading range
    while bpm < 68.0:
        bpm *= 2.0
    while bpm > 168.0:
        bpm /= 2.0
    bpm = round(bpm)

    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop_length)
    first_beat_sec = float(beat_times[0]) if len(beat_times) > 0 else 0.0
    sec_per_beat = 60.0 / bpm

    # Find strongest initial drum hit near beat grid to anchor downbeat cleanly
    audio_offset_ms = int(round(first_beat_sec * 1000.0))

    emit("progress", stage="transcribe", percent=80, message="正在分离底鼓、军鼓、通鼓与镲片频段...")

    # Multi-band filtering for drum kit voices
    y_kick = bandpass(y_drums, sr, 35.0, 125.0)
    y_tom = bandpass(y_drums, sr, 110.0, 320.0)
    y_snare_body = bandpass(y_drums, sr, 170.0, 420.0)
    y_snare_wire = bandpass(y_drums, sr, 1800.0, 5200.0)
    y_cymbal = bandpass(y_drums, sr, 6000.0, 15500.0)

    # Detect onsets per primary kit layer
    kick_times, kick_str = detect_band_onsets(y_kick, sr, hop_length, delta=0.14, wait_frames=12)
    snare_times, snare_str = detect_band_onsets(
        0.55 * y_snare_body + 0.45 * y_snare_wire,
        sr,
        hop_length,
        delta=0.13,
        wait_frames=10,
    )
    cym_times, cym_str = detect_band_onsets(y_cymbal, sr, hop_length, delta=0.11, wait_frames=8)

    emit("progress", stage="transcribe", percent=88, message="正在识别鼓件类型并量化到十六分音符网格...")

    def rms_window(sig: np.ndarray, t_sec: float, win_ms: float) -> float:
        i0 = max(0, int(t_sec * sr))
        i1 = min(len(sig), i0 + int((win_ms / 1000.0) * sr))
        if i1 <= i0:
            return 0.0
        seg = sig[i0:i1]
        return float(np.sqrt(np.mean(seg * seg) + 1e-12))

    raw_hits: List[Tuple[float, str, int, bool, bool]] = []

    # 1) Kick hits
    for t, s in zip(kick_times, kick_str):
        if t < first_beat_sec - 0.12:
            continue
        # Confirm low-end dominance over cymbal bleed
        e_low = rms_window(y_kick, t, 55)
        e_hi = rms_window(y_cymbal, t, 35)
        if e_low < e_hi * 0.45 and s < 0.25:
            continue
        vel = int(max(55, min(124, 58 + s * 68)))
        raw_hits.append((float(t), "kick", vel, vel >= 105, False))

    # 2) Snare & Tom hits
    for t, s in zip(snare_times, snare_str):
        if t < first_beat_sec - 0.12:
            continue
        e_wire = rms_window(y_snare_wire, t, 65)
        e_body = rms_window(y_snare_body, t, 65)
        e_tom = rms_window(y_tom, t, 90)
        e_kick = rms_window(y_kick, t, 45)

        # Reject pure kick bleed
        if e_kick > (e_body + e_wire) * 1.45 and e_wire < 0.015:
            continue

        vel = int(max(36, min(125, 42 + s * 84)))
        # Distinguish Snare (strong wire fizz) vs Toms (strong tonal decay, less wire)
        if e_wire >= e_body * 0.28 or e_wire >= e_tom * 0.25:
            is_ghost = vel < 62
            is_accent = vel >= 102
            raw_hits.append((float(t), "snare", vel, is_accent, is_ghost))
        else:
            # Estimate dominant pitch in tom window to pick high/mid/floor tom
            i0 = max(0, int(t * sr))
            i1 = min(len(y_tom), i0 + int(0.08 * sr))
            seg = y_tom[i0:i1]
            if len(seg) > 64:
                spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
                freqs = np.fft.rfftfreq(len(seg), 1.0 / sr)
                peak_hz = float(freqs[int(np.argmax(spec))])
            else:
                peak_hz = 150.0
            voice = "tom_high" if peak_hz >= 185 else ("tom_mid" if peak_hz >= 135 else "tom_floor")
            raw_hits.append((float(t), voice, vel, vel >= 102, False))

    # 3) Cymbals: Closed Hi-Hat / Open Hi-Hat / Ride / Crash
    for t, s in zip(cym_times, cym_str):
        if t < first_beat_sec - 0.12:
            continue
        e_attack = rms_window(y_cymbal, t, 35)
        e_tail = rms_window(y_cymbal, t + 0.14, 120)
        e_long_tail = rms_window(y_cymbal, t + 0.28, 160)
        decay_ratio = e_tail / (e_attack + 1e-8)
        long_ratio = e_long_tail / (e_attack + 1e-8)

        vel = int(max(50, min(122, 52 + s * 70)))
        if long_ratio > 0.34 and s > 0.42:
            voice = "crash"
        elif decay_ratio > 0.38:
            voice = "hihat_open"
        else:
            voice = "hihat_closed"
        raw_hits.append((float(t), voice, vel, voice == "crash" or vel >= 104, False))

    # Quantize to 16th-note grid (0.25 beat resolution) & deduplicate per (grid_slot, voice)
    numerator = 4
    denominator = 4
    total_beats_est = max(16.0, (duration_sec - first_beat_sec) / sec_per_beat)
    measures = max(4, min(max_measures, int(math.ceil(total_beats_est / numerator))))
    max_abs_beat = measures * numerator

    slot_map: Dict[Tuple[int, str], Tuple[int, bool, bool]] = {}
    for t_sec, voice, vel, is_accent, is_ghost in raw_hits:
        rel_beat = (t_sec - first_beat_sec) / sec_per_beat
        grid_idx = int(round(rel_beat * 4.0))  # 16th-note index
        if grid_idx < 0 or grid_idx >= max_abs_beat * 4:
            continue
        key = (grid_idx, voice)
        prev = slot_map.get(key)
        if prev is None or vel > prev[0]:
            slot_map[key] = (vel, is_accent, is_ghost)

    notes = []
    seq = 1
    for (grid_idx, voice), (vel, is_accent, is_ghost) in sorted(slot_map.items()):
        abs_beat = grid_idx / 4.0
        measure = int(abs_beat // numerator) + 1
        beat_in_measure = round(abs_beat - (measure - 1) * numerator, 4)
        notes.append(
            {
                "id": f"ai_{seq}",
                "measure": measure,
                "beatInMeasure": beat_in_measure,
                "absBeat": round(abs_beat, 4),
                "voice": voice,
                "velocity": vel,
                "isAccent": is_accent,
                "isGhost": is_ghost,
            }
        )
        seq += 1

    chart = {
        "id": f"ai-{uuid.uuid4().hex[:8]}",
        "title": title,
        "subtitle": f"{artist + ' · ' if artist else ''}AI 自动分轨扒谱 ({bpm} BPM · {measures} 小节 · {len(notes)} 音符)",
        "category": "groove",
        "difficulty": "intermediate",
        "bpm": bpm,
        "numerator": numerator,
        "denominator": denominator,
        "measures": measures,
        "source": "ai_audio",
        "audioOffsetMs": audio_offset_ms,
        "durationSec": round(duration_sec, 3),
        "audioStems": {
            "drumsPath": str(drums_wav),
            "backingTrackPath": str(full_or_bg_wav),
        },
        "notes": notes,
    }

    emit("progress", stage="done", percent=100, message=f"扒谱完成！共识别 {len(notes)} 个鼓点（{bpm} BPM）")
    return chart


def main():
    parser = argparse.ArgumentParser(description="DrumFlow Local AI Drum Transcriber")
    parser.add_argument("--input", required=True, help="Input audio file (.mp3/.wav/.m4a/.flac)")
    parser.add_argument("--out-dir", required=True, help="Output directory for stems and chart JSON")
    parser.add_argument("--title", default="", help="Song title")
    parser.add_argument("--artist", default="", help="Artist name")
    parser.add_argument("--skip-demucs", action="store_true", help="Skip Demucs if input is already a drum stem")
    args = parser.parse_args()

    input_path = Path(args.input).expanduser().resolve()
    out_dir = Path(args.out_dir).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    if not input_path.exists():
        emit("error", message=f"找不到输入音频文件: {input_path}")
        sys.exit(1)

    title = args.title.strip() or input_path.stem

    try:
        if args.skip_demucs:
            drums_wav = out_dir / "drums.wav"
            shutil.copy(str(input_path), str(drums_wav))
            backing_wav = drums_wav
        else:
            drums_wav, backing_wav = run_demucs(input_path, out_dir)

        chart = transcribe_drums(drums_wav, backing_wav, title=title, artist=args.artist.strip())
        chart_path = out_dir / "chart.drumchart.json"
        with open(chart_path, "w", encoding="utf-8") as f:
            json.dump(chart, f, ensure_ascii=False, indent=2)

        emit("result", chartPath=str(chart_path), chart=chart)
    except Exception as exc:
        emit("error", message=f"AI 分析失败: {exc}")
        sys.exit(1)


if __name__ == "__main__":
    main()
