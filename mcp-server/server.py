#!/usr/bin/env python3
"""
DrumFlow Local MCP Server (Model Context Protocol over stdio JSON-RPC 2.0)

Exposes 5 diagnostic tools so any MCP-compatible AI Agent can inspect your
DTX430K practice sessions, diagnose why struck notes turned red (Miss),
analyze per-pad timing/velocity stability, and inspect charts.

Data directory: ~/Library/Application Support/com.drumflow.studio
(override with DRUMFLOW_DATA_DIR env var)
"""

import json
import math
import os
import statistics
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {
    "name": "drumflow-mcp",
    "version": "0.1.0",
}


def get_data_dir() -> Path:
    override = os.environ.get("DRUMFLOW_DATA_DIR")
    if override:
        return Path(override).expanduser()
    return Path.home() / "Library" / "Application Support" / "com.drumflow.studio"


def load_json_file(path: Path) -> Optional[Dict[str, Any]]:
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    return None


def load_all_sessions() -> List[Dict[str, Any]]:
    sessions_dir = get_data_dir() / "sessions"
    if not sessions_dir.exists():
        return []
    out: List[Dict[str, Any]] = []
    for p in sessions_dir.glob("*.json"):
        data = load_json_file(p)
        if isinstance(data, dict):
            out.append(data)
    out.sort(key=lambda r: r.get("timestamp", 0), reverse=True)
    return out


def load_all_charts() -> List[Dict[str, Any]]:
    charts_dir = get_data_dir() / "charts"
    if not charts_dir.exists():
        return []
    out: List[Dict[str, Any]] = []
    for entry in charts_dir.iterdir():
        cf = entry / "chart.drumchart.json" if entry.is_dir() else (entry if entry.suffix == ".json" else None)
        if cf and cf.exists():
            data = load_json_file(cf)
            if isinstance(data, dict):
                out.append(data)
    return out


def find_session(session_id: Optional[str]) -> Optional[Dict[str, Any]]:
    sessions = load_all_sessions()
    if not sessions:
        return None
    if not session_id:
        return sessions[0]
    for s in sessions:
        if s.get("id") == session_id:
            return s
    return None


# ---------------- MCP Tool Implementations ----------------


def tool_get_hardware_and_settings(_args: Dict[str, Any]) -> Dict[str, Any]:
    data_dir = get_data_dir()
    cfg = load_json_file(data_dir / "config.json")
    if not cfg:
        return {
            "status": "not_initialized",
            "dataDir": str(data_dir),
            "message": "尚未检测到 config.json，请先启动一次 DrumFlow 桌面端。",
        }
    return {
        "status": "ok",
        "dataDir": str(data_dir),
        "config": cfg,
    }


def tool_get_recent_sessions(args: Dict[str, Any]) -> Dict[str, Any]:
    limit = int(args.get("limit", 10))
    sessions = load_all_sessions()[: max(1, min(50, limit))]
    summaries = []
    for s in sessions:
        summaries.append(
            {
                "id": s.get("id"),
                "chartId": s.get("chartId"),
                "chartTitle": s.get("chartTitle"),
                "timestamp": s.get("timestamp"),
                "bpm": s.get("bpm"),
                "speedPct": s.get("speedPct"),
                "strictness": s.get("strictness"),
                "midiOffsetMs": s.get("midiOffsetMs"),
                "accuracy": s.get("accuracy"),
                "avgDeltaMs": s.get("avgDeltaMs"),
                "durationSec": s.get("durationSec"),
                "hitCount": s.get("hitCount", len(s.get("hitLogs", []))),
                "missedCount": len(s.get("missedNotes", [])),
                "measureAccuracies": s.get("measureAccuracies", {}),
            }
        )
    return {
        "sessionCount": len(summaries),
        "sessions": summaries,
    }


def tool_diagnose_missed_notes(args: Dict[str, Any]) -> Dict[str, Any]:
    session = find_session(args.get("session_id"))
    if not session:
        return {
            "error": "未找到练习记录。请先在 DrumFlow 中完成一次跟打或暂停一次包含至少 4 次击打的练习。"
        }

    measure_filter = args.get("measure")
    window_ms = float(args.get("window_ms", 200))
    bpm = float(session.get("bpm") or 100)
    speed_pct = float(session.get("speedPct") or 100)
    eff_bpm = max(20.0, bpm * speed_pct / 100.0)
    ms_per_beat = 60000.0 / eff_bpm

    missed_notes = session.get("missedNotes", [])
    hit_logs = session.get("hitLogs", [])
    midi_offset_ms = float(session.get("midiOffsetMs") or 0)

    if measure_filter is not None:
        m_int = int(measure_filter)
        missed_notes = [n for n in missed_notes if n.get("measure") == m_int]

    diagnoses = []
    cause_counts: Dict[str, int] = {}
    same_voice_deltas: List[float] = []

    hh_set = {"hihat_closed", "hihat_open", "hihat_pedal"}

    for mn in missed_notes:
        target_beat = float(mn.get("absBeat", 0))
        target_voice = mn.get("voice")
        nearby = []

        for h in hit_logs:
            h_beat = h.get("absBeat")
            if h_beat is None:
                continue
            raw_delta_ms = (float(h_beat) - target_beat) * ms_per_beat - (
                midi_offset_ms if h.get("fromHardware") else 0.0
            )
            if abs(raw_delta_ms) <= window_ms:
                nearby.append(
                    {
                        "playedVoice": h.get("playedVoice"),
                        "rawMidiNote": h.get("rawMidiNote"),
                        "velocity": h.get("velocity"),
                        "deltaMs": round(raw_delta_ms),
                        "status": h.get("status"),
                        "fromHardware": h.get("fromHardware"),
                    }
                )

        nearby.sort(key=lambda x: abs(x["deltaMs"]))

        # Classify exact root cause for this red/missed note
        if not nearby:
            cause = "no_nearby_hit"
            hint = "目标拍点前后 ±200ms 内没有检测到任何敲击信号（可能漏敲，或踏板/鼓垫未触发）。"
        elif any(h["playedVoice"] == "unmapped" for h in nearby):
            unmapped_notes = sorted({h["rawMidiNote"] for h in nearby if h["playedVoice"] == "unmapped"})
            cause = "unmapped_midi_note"
            hint = f"敲下去了！但鼓机发出了未映射的 MIDI 键号 {unmapped_notes}，请到 MIDI Learn 里绑定。"
        elif any(h["playedVoice"] == target_voice for h in nearby):
            same = next(h for h in nearby if h["playedVoice"] == target_voice)
            same_voice_deltas.append(float(same["deltaMs"]))
            cause = "timing_out_of_window"
            direction = "抢拍（偏早）" if same["deltaMs"] < 0 else "拖拍（偏晚）"
            hint = f"鼓件敲对了，但{direction} {abs(same['deltaMs'])}ms，超出了当前判定窗口。"
        elif target_voice in hh_set and any(h["playedVoice"] in hh_set for h in nearby):
            other = next(h for h in nearby if h["playedVoice"] in hh_set)
            cause = "hihat_open_close_mismatch"
            hint = f"踩镲开合状态不一致：谱面要求 {target_voice}，实际触发了 {other['playedVoice']} (MIDI {other['rawMidiNote']})。"
        else:
            closest = nearby[0]
            cause = "wrong_drum_voice"
            hint = f"拍点附近敲成了 {closest['playedVoice']} (MIDI {closest['rawMidiNote']}, {closest['deltaMs']}ms)，而不是 {target_voice}。"

        cause_counts[cause] = cause_counts.get(cause, 0) + 1
        diagnoses.append(
            {
                "measure": mn.get("measure"),
                "beatInMeasure": mn.get("beatInMeasure"),
                "targetVoice": target_voice,
                "likelyCause": cause,
                "hint": hint,
                "nearbyHits": nearby[:4],
            }
        )

    recommendations = []
    if cause_counts.get("unmapped_midi_note", 0) > 0:
        recommendations.append("检测到未映射的原始 MIDI 键号，请打开「DTX430K → MIDI Learn」重新绑定对应鼓垫。")
    if cause_counts.get("hihat_open_close_mismatch", 0) > 0:
        recommendations.append("存在踩镲开合判定差异：如果当前处于标准/严格档，可先切到「宽松档」或检查 HH65 踏板踩合深度。")
    if len(same_voice_deltas) >= 3:
        mean_bias = round(statistics.mean(same_voice_deltas))
        if abs(mean_bias) >= 25:
            suggested_offset = round(midi_offset_ms + mean_bias)
            recommendations.append(
                f"多个红点呈系统性同向偏移（平均 {mean_bias:+d}ms），建议将 AUX IN 校准值从 {midi_offset_ms:+.0f}ms 调至约 {suggested_offset:+d}ms。"
            )

    return {
        "sessionId": session.get("id"),
        "chartTitle": session.get("chartTitle"),
        "bpm": bpm,
        "speedPct": speed_pct,
        "strictness": session.get("strictness"),
        "midiOffsetMs": midi_offset_ms,
        "totalMissedAnalyzed": len(diagnoses),
        "causeBreakdown": cause_counts,
        "recommendations": recommendations,
        "missedDetails": diagnoses[:40],
    }


def tool_get_timing_profile(args: Dict[str, Any]) -> Dict[str, Any]:
    session = find_session(args.get("session_id"))
    if not session:
        return {"error": "未找到练习记录。"}

    hit_logs = session.get("hitLogs", [])
    by_voice: Dict[str, List[Dict[str, Any]]] = {}
    for h in hit_logs:
        v = str(h.get("playedVoice", "unknown"))
        by_voice.setdefault(v, []).append(h)

    profile = {}
    for voice, items in sorted(by_voice.items()):
        valid_deltas = [
            float(x["deltaMs"])
            for x in items
            if x.get("status") in ("perfect", "early", "late")
        ]
        vels = [float(x["velocity"]) for x in items if x.get("velocity") is not None]
        good = sum(1 for x in items if x.get("status") in ("perfect", "early", "late"))
        profile[voice] = {
            "totalHits": len(items),
            "matchedHits": good,
            "avgDeltaMs": round(statistics.mean(valid_deltas), 1) if valid_deltas else None,
            "stdDevMs": round(statistics.pstdev(valid_deltas), 1) if len(valid_deltas) >= 2 else 0.0,
            "avgVelocity": round(statistics.mean(vels), 1) if vels else None,
            "minVelocity": int(min(vels)) if vels else None,
            "maxVelocity": int(max(vels)) if vels else None,
        }

    return {
        "sessionId": session.get("id"),
        "chartTitle": session.get("chartTitle"),
        "accuracy": session.get("accuracy"),
        "avgDeltaMs": session.get("avgDeltaMs"),
        "perVoiceProfile": profile,
    }


def tool_get_chart_measures(args: Dict[str, Any]) -> Dict[str, Any]:
    chart_id = args.get("chart_id")
    start_m = int(args.get("start_measure", 1))
    end_m = int(args.get("end_measure", start_m + 3))

    charts = load_all_charts()
    if not chart_id:
        return {
            "savedCharts": [
                {
                    "id": c.get("id"),
                    "title": c.get("title"),
                    "bpm": c.get("bpm"),
                    "measures": c.get("measures"),
                    "audioOffsetMs": c.get("audioOffsetMs", 0),
                    "noteCount": len(c.get("notes", [])),
                }
                for c in charts
            ]
        }

    target = next((c for c in charts if c.get("id") == chart_id), None)
    if not target:
        return {
            "error": f"未在本地自定义/AI 曲库中找到 chart_id={chart_id}（内置基础课不在磁盘 charts 目录中）。",
            "availableChartIds": [c.get("id") for c in charts],
        }

    notes = [
        n
        for n in target.get("notes", [])
        if start_m <= int(n.get("measure", 0)) <= end_m
    ]
    return {
        "id": target.get("id"),
        "title": target.get("title"),
        "bpm": target.get("bpm"),
        "numerator": target.get("numerator", 4),
        "denominator": target.get("denominator", 4),
        "measures": target.get("measures"),
        "audioOffsetMs": target.get("audioOffsetMs", 0),
        "requestedRange": [start_m, end_m],
        "notesInRange": notes,
    }


TOOLS_SCHEMA = [
    {
        "name": "diagnose_missed_notes",
        "description": "诊断某次练鼓记录中所有标红（Miss）音符的真实原因：把每个标红目标音符与前后 ±200ms 内发出的所有原始 MIDI 敲击配对，自动判断是踩镲开合不一致、未映射 MIDI 键号、AUX IN 系统延迟偏移、敲错鼓件还是漏敲。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "session_id": {
                    "type": "string",
                    "description": "练习记录 ID；留空则自动分析最近一次练习。",
                },
                "measure": {
                    "type": "integer",
                    "description": "可选，只诊断指定小节号（1-based）。",
                },
                "window_ms": {
                    "type": "number",
                    "description": "搜索附近原始敲击的时间窗口毫秒数，默认 200。",
                },
            },
        },
    },
    {
        "name": "get_timing_profile",
        "description": "按每个鼓件（底鼓、军鼓、踩镲、通鼓、镲片）统计平均抢/拖拍毫秒偏移、稳拍标准差及击打力度分布。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "session_id": {
                    "type": "string",
                    "description": "练习记录 ID；留空则分析最近一次练习。",
                },
            },
        },
    },
    {
        "name": "get_hardware_and_settings",
        "description": "读取当前 DTX430K 硬件连接状态、自定义 MIDI 键位映射表、AUX IN 延迟补偿值（midiOffsetMs）以及当前严格度判定窗口。",
        "inputSchema": {
            "type": "object",
            "properties": {},
        },
    },
    {
        "name": "get_recent_sessions",
        "description": "获取最近的练习记录列表，包含曲目、速度、准确率、平均抢/拖拍偏移和各小节准确率分布。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {
                    "type": "integer",
                    "description": "返回条数，默认 10。",
                },
            },
        },
    },
    {
        "name": "get_chart_measures",
        "description": "读取已保存 AI 鼓谱列表或查看指定曲目某几小节的详细音符排版、BPM 与首拍偏移，用于核对是否为 AI 扒谱本身偏差。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "chart_id": {
                    "type": "string",
                    "description": "曲目 ID；留空则返回全部已保存的 AI 曲目列表。",
                },
                "start_measure": {
                    "type": "integer",
                    "description": "起始小节号（默认 1）。",
                },
                "end_measure": {
                    "type": "integer",
                    "description": "结束小节号（默认 start_measure + 3）。",
                },
            },
        },
    },
]

TOOL_HANDLERS = {
    "diagnose_missed_notes": tool_diagnose_missed_notes,
    "get_timing_profile": tool_get_timing_profile,
    "get_hardware_and_settings": tool_get_hardware_and_settings,
    "get_recent_sessions": tool_get_recent_sessions,
    "get_chart_measures": tool_get_chart_measures,
}


# ---------------- JSON-RPC 2.0 Stdio Loop ----------------


def write_response(payload: Dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle_request(req: Dict[str, Any]) -> None:
    method = req.get("method")
    req_id = req.get("id")
    params = req.get("params") or {}

    if method == "initialize":
        write_response(
            {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": SERVER_INFO,
                },
            }
        )
        return

    if method == "notifications/initialized":
        return

    if method == "ping":
        write_response({"jsonrpc": "2.0", "id": req_id, "result": {}})
        return

    if method == "tools/list":
        write_response(
            {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"tools": TOOLS_SCHEMA},
            }
        )
        return

    if method == "tools/call":
        name = params.get("name")
        arguments = params.get("arguments") or {}
        handler = TOOL_HANDLERS.get(name)
        if not handler:
            write_response(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Unknown tool: {name}"},
                }
            )
            return
        try:
            data = handler(arguments)
            write_response(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(data, ensure_ascii=False, indent=2),
                            }
                        ]
                    },
                }
            )
        except Exception as exc:
            write_response(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "isError": True,
                        "content": [{"type": "text", "text": f"Tool execution error: {exc}"}],
                    },
                }
            )
        return

    if req_id is not None:
        write_response(
            {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Method not found: {method}"},
            }
        )


def main() -> None:
    for line in sys.stdin:
        text = line.strip()
        if not text:
            continue
        try:
            req = json.loads(text)
            if isinstance(req, dict):
                handle_request(req)
        except json.JSONDecodeError:
            continue


if __name__ == "__main__":
    main()
