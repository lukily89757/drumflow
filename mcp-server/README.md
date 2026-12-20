# DrumFlow Local MCP Server

本地 Model Context Protocol (MCP) Server，供 Antigravity / Claude / Cursor 等 AI Agent 直接接入，实时分析你的 DTX430K 练鼓日志并定位“明明敲了却标红（Miss）”的精确原因。

## 提供的 5 个诊断工具
1. `diagnose_missed_notes(session_id?, measure?, window_ms?)`：将标红音符与前后 ±200ms 内的原始 MIDI 击打配对，自动归因（未映射键号、踩镲开合差异、AUX IN 系统延迟偏移、敲错鼓件或漏敲）。
2. `get_timing_profile(session_id?)`：按鼓件统计平均抢/拖拍毫秒数、稳拍标准差和力度分布。
3. `get_hardware_and_settings()`：读取 DTX430K 连接状态、键位映射、`midiOffsetMs` 与判定窗口。
4. `get_recent_sessions(limit?)`：查看最近练习记录与各小节准确率。
5. `get_chart_measures(chart_id?, start_measure?, end_measure?)`：核对 AI 鼓谱具体小节排版、`bpm` 与首拍偏移。

## MCP 客户端接入配置（JSON）

将以下配置添加到你的 MCP 客户端（如 Antigravity MCP 配置 / Claude Desktop / Cursor）：

```json
{
  "mcpServers": {
    "drumflow": {
      "command": "/usr/bin/python3",
      "args": [
        "/Users/chenweijie/Documents/work/drum/mcp-server/server.py"
      ]
    }
  }
}
```
