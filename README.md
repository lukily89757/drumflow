# DrumFlow — Yamaha DTX430K 电子鼓学习平台

一款面向 **macOS (Apple Silicon)** 与 **Yamaha DTX430K** 的本地离线桌面架子鼓学习工作台，专注解决传统练鼓中**“鼓谱难找”**和**“纸质鼓谱无敲击反馈”**两大痛点。

基于 **Tauri 2 (Rust CoreMIDI) + React 19 / TypeScript + macOS 原生 CoreAudio Process Tap + 本地 Python AI 引擎（Demucs + 鼓点转录）** 构建，附带本地 **MCP Server** 供 AI Agent 深度诊断练习问题。

---

## 硬件连接方案（零延迟硬件混音）

Yamaha DTX430K（DTX400 主机）的 `USB TO HOST` 接口仅传输 MIDI 数据，不支持 USB 音频流。DrumFlow 采用 **USB MIDI + AUX IN 硬件混音**架构：

```text
电脑 USB ──(USB-B 方口线)──▶ DTX430K [USB TO HOST]   （传输敲击 MIDI 信号用于判分）
电脑耳机口 ─(3.5mm 音频线)─▶ DTX430K [AUX IN]        （输入无鼓伴奏与节拍器）
耳机/音箱 ◀──(6.35mm 输出)── DTX430K [PHONES/OUTPUT] （硬件零延迟混合鼓声与伴奏）
```

> 内置 **12 拍 AUX IN 延迟校准向导** 与 **MIDI Learn 鼓件重映射**；硬件连接时自动关闭软件重发声，未接鼓机时也可用电脑键盘试玩（`Space` 底鼓 / `F` 军鼓 / `J` 闭镲 / `U` 开镲 / `T/Y/H` 高中落地通 / `G` 吊镲 / `R` 叮叮镲）。

---

## 核心功能

### 1. macOS 15 原生毛玻璃与极简乐谱工作台
- **macOS 15 原生窗口质感**：启用 AppKit `NSVisualEffectView`（`UnderWindowBackground`）原生毛玻璃与透明一体化标题栏。
- **双视图无缝切换**：
  - **标准 3 行五线谱视图**：每页 3 行共 12 小节完整纸谱排版，长曲自动分页平滑翻页；敲击鼓面时对应线/间亮起轻柔微光提示。
  - **横向滚屏轨道视图**：Melodics 风格水平分轨，直观呈现复杂切分与十六分音符间距。
- **三种练习模式**：
  - **跟打判分（Play-Along）**：支持宽松（±45ms）/ 标准（±28ms）/ 严格（±15ms）三档，音符实时染色（绿=准 / 橙=早 / 蓝=晚 / 红=漏）并显示毫秒偏差。
  - **等待模式（Wait Mode）**：指针停在当前拍点，敲对目标音符（支持和弦复合音）后自动推进。
  - **自由稳拍（Free Play）**：脱离乐谱随节拍器练习基本功，实时绘制抢/拖拍偏移散点曲线与力度均衡图。
- **进阶练琴控制**：点击任意小节号一键 A-B 单小节循环、50%–120% 变速、渐进提速（达标自动 +5%）、1 小节预备拍、首批 5 套内置基础课程。

### 2. Apple Music 系统音频捕获 & 本地 AI 分轨扒谱
- **免虚拟声卡系统内录**：内置 macOS 14.2+ 原生 **CoreAudio Process Tap**（Swift `drumflow-tap`），无需安装 BlackHole 等虚拟声卡，支持实时感知 Apple Music 播放状态、自由片段捕获与一键整曲自动捕获，带实时音量电平监测与静音拦截。
- **本地离线 AI 分轨与扒谱**：在 Apple Silicon GPU（MPS）上离线运行 **Demucs v4 (`htdemucs`)** 分离 `no_drums.wav`（无鼓伴奏）与 `drums.wav`（原曲鼓轨），再经多频段鼓点识别与十六分音符网格量化生成标准鼓谱。
- **一键音轨切换与轻量微调**：顶栏支持 **「原曲 | 去鼓伴奏 | 仅鼓轨」** 一键切换；支持轻量级纠偏微调（BPM `±1 / 0.5x / 2x`、首拍偏移对齐、点击五线谱增删音符），自动落盘保存。

### 3. 结构化打击日志 & DrumFlow MCP Server（红点诊断）
- 每次练习（含中途暂停）自动静默记录逐次敲击的原始 MIDI 键号、目标/实际鼓件、MIDI 力度（Velocity）与抢/拖拍毫秒偏差，支持一键导出 JSON 日志到桌面。
- 附带零依赖本地 **MCP Server**（`mcp-server/server.py`），供 Antigravity / Claude / Cursor 等 AI Agent 直接接入分析“明明敲了却标红”等练鼓问题。

---

## 环境依赖与快速启动

### 前置环境（macOS 14.2+ / Apple Silicon 推荐）
- **Node.js** 20+ & **npm**
- **Rust**（`rustup` / `cargo`）
- **Python 3.11** & **ffmpeg**（用于本地 AI 分轨扒谱）
- **Xcode Command Line Tools**（含 `swiftc`，用于编译 CoreAudio Process Tap 辅助工具）

### 1. 安装前端依赖
```bash
npm install
```

### 2. 编译 macOS 原生系统音频捕获组件（`drumflow-tap`）
```bash
swiftc -O -framework CoreAudio -framework AudioToolbox -framework Foundation \
  src-tauri/audio-tap/main.swift -o src-tauri/audio-tap/drumflow-tap
```

### 3. 配置本地 Python AI 虚拟环境
```bash
python3.11 -m venv ai-engine/.venv
ai-engine/.venv/bin/pip install -r ai-engine/requirements.txt
```

### 4. 启动桌面端开发模式
```bash
PATH="$HOME/.cargo/bin:$PATH" npm run tauri dev
```

> **首次使用系统音频捕获提示**：macOS 会请求一次 **“系统设置 → 隐私与安全性 → 录屏与系统录音（仅系统音频录制）”** 权限；使用 Apple Music 时建议在其设置中关闭杜比全景声以获得标准立体声输入。

---

## 接入 DrumFlow MCP Server

详见 [mcp-server/README.md](mcp-server/README.md)。将以下配置添加到你的 MCP 客户端配置中即可启用 5 个练鼓诊断工具（`diagnose_missed_notes`、`get_timing_profile`、`get_hardware_and_settings`、`get_recent_sessions`、`get_chart_measures`）：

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

---

## 项目结构

```text
drum/
├── src/                        # React 19 + TypeScript + Tailwind CSS 前端
│   ├── api/studioBridge.ts     # Tauri IPC 桥接（曲库/日志/AI 任务/音频捕获）
│   ├── audio/                  # Web Audio 节拍器、合成示范鼓与双音轨同步播放器
│   ├── components/             # 五线谱、横向轨道、自由稳拍、AI 工作台、校准与复盘视图
│   ├── data/builtinCharts.ts   # 内置分级练习曲库
│   ├── engine/judgeEngine.ts   # 实时判定窗口与小节准确率统计
│   └── midi/                   # DTX430K 出厂映射、超规格鼓件折叠与 MIDI Learn
├── src-tauri/                  # Tauri 2 Rust 原生后端
│   ├── src/midi.rs             # CoreMIDI (midir) 微秒级击打事件监听
│   ├── src/ai_studio.rs        # 系统音频捕获与本地 Python AI 进程调度
│   ├── src/storage.rs          # 本地持久化曲库、打击日志、实时配置与音频二进制读取
│   └── audio-tap/main.swift    # macOS 原生 CoreAudio Process Tap + Apple Music 状态查询
├── ai-engine/                  # 本地离线 Python AI 引擎
│   ├── transcribe.py           # Demucs 分轨 + 多频段鼓点识别量化脚本
│   └── requirements.txt        # PyTorch (MPS) / Demucs / librosa 依赖清单
└── mcp-server/                 # 本地 MCP stdio Server（红点诊断与节奏分析）
    ├── server.py
    └── README.md
```

---

## 数据存储目录（macOS）

本地曲库、分轨 WAV、录音缓存、逐次打击日志与实时配置默认保存在：

```text
~/Library/Application Support/com.drumflow.studio/
├── config.json     # 硬件状态、DTX430K 键位映射、AUX IN 延迟补偿与判定窗口
├── captures/       # 系统内录音频片段
├── charts/         # AI 分轨与扒谱产物（chart.drumchart.json / drums.wav / no_drums.wav）
└── sessions/       # 历次练习记录与逐次打击日志（hitLogs / missedNotes）
```

---

## Roadmap

- [x] Phase 1：DTX430K CoreMIDI 接入、AUX IN 延迟校准、双视图、三模式、轻柔敲击亮线与内置基础课
- [x] Phase 3：macOS 原生 Apple Music 系统音频捕获、本地 Demucs 分轨扒谱、双音轨秒切、轻量微调与打击日志
- [x] MCP Server：5 个本地练鼓与红点归因诊断工具
- [ ] Phase 2（后续）：Guitar Pro (`.gp/.gp5/.gpx`) / MIDI / MusicXML 外部鼓谱导入与自动鼓件折叠
- [ ] AI 教练联动：通过 MCP 根据薄弱小节自动生成定制练习鼓谱写入曲库
