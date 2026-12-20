import Foundation
import CoreAudio
import AudioToolbox

// MARK: - Apple Music Now Playing Query via AppleScript

func runAppleScript(_ script: String) -> String? {
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
    proc.arguments = ["-e", script]
    let pipe = Pipe()
    proc.standardOutput = pipe
    proc.standardError = FileHandle.nullDevice
    do {
        try proc.run()
        proc.waitUntilExit()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        return String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
    } catch {
        return nil
    }
}

func printNowPlaying() {
    let script = """
    if application "Music" is running then
        tell application "Music"
            set st to player state as string
            if st is "playing" or st is "paused" then
                set tr to current track
                set nm to name of tr
                set ar to artist of tr
                set dur to duration of tr
                set pos to player position
                return st & "\t" & nm & "\t" & ar & "\t" & (dur as string) & "\t" & (pos as string)
            else
                return "stopped\t\t\t0\t0"
            end if
        end tell
    else
        return "not_running\t\t\t0\t0"
    end if
    """

    let raw = runAppleScript(script) ?? "not_running\t\t\t0\t0"
    let parts = raw.components(separatedBy: "\t")
    let state = (parts.count > 0 && !parts[0].isEmpty) ? parts[0] : "not_running"
    let title = parts.count > 1 ? parts[1] : ""
    let artist = parts.count > 2 ? parts[2] : ""
    let duration = parts.count > 3 ? (Double(parts[3]) ?? 0.0) : 0.0
    let position = parts.count > 4 ? (Double(parts[4]) ?? 0.0) : 0.0

    let payload: [String: Any] = [
        "app": "Music",
        "state": state,
        "title": title,
        "artist": artist,
        "durationSec": duration,
        "positionSec": position
    ]
    if let json = try? JSONSerialization.data(withJSONObject: payload),
       let text = String(data: json, encoding: .utf8) {
        print(text)
    }
}

func restartAppleMusicFromBeginning() {
    let script = """
    if application "Music" is running then
        tell application "Music"
            set player position to 0
            play
        end tell
    end if
    """
    _ = runAppleScript(script)
}

// MARK: - macOS 14.2+ CoreAudio Process Tap Recorder

@available(macOS 14.2, *)
func findAudioObjectIDsForBundle(_ targetBundleID: String) -> [AudioObjectID] {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyProcessObjectList,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var dataSize: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &dataSize) == noErr,
          dataSize > 0 else {
        return []
    }
    let count = Int(dataSize) / MemoryLayout<AudioObjectID>.size
    var objectIDs = [AudioObjectID](repeating: 0, count: count)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &dataSize, &objectIDs) == noErr else {
        return []
    }

    var matched: [AudioObjectID] = []
    for objID in objectIDs {
        var bAddr = AudioObjectPropertyAddress(
            mSelector: kAudioProcessPropertyBundleID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var bundleRef: Unmanaged<CFString>?
        var bSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        if AudioObjectGetPropertyData(objID, &bAddr, 0, nil, &bSize, &bundleRef) == noErr,
           let cfStr = bundleRef?.takeRetainedValue() {
            let bid = cfStr as String
            if bid == targetBundleID {
                matched.append(objID)
            }
        }
    }
    return matched
}

@available(macOS 14.2, *)
func getDefaultOutputDeviceUID() -> String? {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDefaultOutputDevice,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var deviceID = AudioDeviceID(0)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &deviceID) == noErr else {
        return nil
    }
    var uidAddr = AudioObjectPropertyAddress(
        mSelector: kAudioDevicePropertyDeviceUID,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var uidRef: Unmanaged<CFString>?
    var uidSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(deviceID, &uidAddr, 0, nil, &uidSize, &uidRef) == noErr,
          let cfUID = uidRef?.takeRetainedValue() else {
        return nil
    }
    return cfUID as String
}

final class WavWriter {
    private let fileHandle: FileHandle
    private var dataBytesWritten: UInt32 = 0
    private let sampleRate: UInt32
    private let channels: UInt16
    private var lastLevelEmit = Date.distantPast
    private var recentPeak: Float = 0.0
    public var maxPeakOverall: Float = 0.0

    var durationSec: Double {
        let bytesPerSec = Double(sampleRate) * Double(channels) * 2.0
        return bytesPerSec > 0 ? Double(dataBytesWritten) / bytesPerSec : 0.0
    }

    init(path: String, sampleRate: UInt32, channels: UInt16) throws {
        FileManager.default.createFile(atPath: path, contents: nil)
        self.fileHandle = try FileHandle(forWritingTo: URL(fileURLWithPath: path))
        self.sampleRate = sampleRate
        self.channels = channels
        self.fileHandle.write(Data(count: 44))
    }

    private func recordSamplePeak(_ peak: Float) {
        if peak > recentPeak { recentPeak = peak }
        if peak > maxPeakOverall { maxPeakOverall = peak }
        let now = Date()
        if now.timeIntervalSince(lastLevelEmit) >= 0.2 {
            lastLevelEmit = now
            let p = min(1.0, recentPeak)
            recentPeak = 0.0
            let dur = durationSec
            fputs(String(format: "{\"type\":\"level\",\"peak\":%.4f,\"durationSec\":%.2f}\n", p, dur), stdout)
            fflush(stdout)
        }
    }

    func appendFloatInterleaved(_ ptr: UnsafePointer<Float>, frameCount: Int, inputChannels: Int) {
        let outCh = Int(channels)
        var pcm = [Int16](repeating: 0, count: frameCount * outCh)
        var localPeak: Float = 0.0
        for f in 0..<frameCount {
            for c in 0..<outCh {
                let srcIdx = f * inputChannels + min(c, inputChannels - 1)
                let clamped = max(-1.0, min(1.0, ptr[srcIdx]))
                let a = abs(clamped)
                if a > localPeak { localPeak = a }
                pcm[f * outCh + c] = Int16(clamped * 32767.0)
            }
        }
        let byteCount = pcm.count * MemoryLayout<Int16>.size
        pcm.withUnsafeBytes { rawBuf in
            fileHandle.write(Data(rawBuf))
        }
        dataBytesWritten &+= UInt32(byteCount)
        recordSamplePeak(localPeak)
    }

    func appendFloatNonInterleaved(_ buffers: UnsafeMutableAudioBufferListPointer, frameCount: Int) {
        let outCh = Int(channels)
        var pcm = [Int16](repeating: 0, count: frameCount * outCh)
        let numBufs = buffers.count
        var localPeak: Float = 0.0
        for f in 0..<frameCount {
            for c in 0..<outCh {
                let bIdx = min(c, numBufs - 1)
                if let mData = buffers[bIdx].mData {
                    let fPtr = mData.assumingMemoryBound(to: Float.self)
                    let clamped = max(-1.0, min(1.0, fPtr[f]))
                    let a = abs(clamped)
                    if a > localPeak { localPeak = a }
                    pcm[f * outCh + c] = Int16(clamped * 32767.0)
                }
            }
        }
        let byteCount = pcm.count * MemoryLayout<Int16>.size
        pcm.withUnsafeBytes { rawBuf in
            fileHandle.write(Data(rawBuf))
        }
        dataBytesWritten &+= UInt32(byteCount)
        recordSamplePeak(localPeak)
    }

    func close() {
        var header = Data()
        func appendLE<T: FixedWidthInteger>(_ v: T) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { header.append(contentsOf: $0) }
        }
        let byteRate = sampleRate * UInt32(channels) * 2
        let blockAlign = channels * 2
        header.append(contentsOf: "RIFF".utf8)
        appendLE(UInt32(36) &+ dataBytesWritten)
        header.append(contentsOf: "WAVE".utf8)
        header.append(contentsOf: "fmt ".utf8)
        appendLE(UInt32(16))
        appendLE(UInt16(1))
        appendLE(channels)
        appendLE(sampleRate)
        appendLE(byteRate)
        appendLE(blockAlign)
        appendLE(UInt16(16))
        header.append(contentsOf: "data".utf8)
        appendLE(dataBytesWritten)

        try? fileHandle.seek(toOffset: 0)
        fileHandle.write(header)
        try? fileHandle.close()
    }
}

var shouldStop = false

@available(macOS 14.2, *)
func recordProcessTap(outputPath: String, bundleID: String?, restartMusic: Bool) -> Int32 {
    // Global system audio tap (excluding DrumFlow itself if found) is far more reliable
    // for Apple Music on macOS 15, since Apple Music often routes playback through helper audio daemons.
    let tapDesc: CATapDescription
    if let bid = bundleID, !bid.isEmpty, bid != "all" {
        let matchedIDs = findAudioObjectIDsForBundle(bid)
        if !matchedIDs.isEmpty {
            tapDesc = CATapDescription(stereoMixdownOfProcesses: matchedIDs)
            fputs("{\"type\":\"status\",\"message\":\"已锁定应用音频捕获: \(bid) (\(matchedIDs.count) 进程)\"}\n", stdout)
            fflush(stdout)
        } else {
            tapDesc = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
            fputs("{\"type\":\"status\",\"message\":\"已启用系统全局音频捕获\"}\n", stdout)
            fflush(stdout)
        }
    } else {
        let selfIDs = findAudioObjectIDsForBundle("com.drumflow.studio")
        tapDesc = CATapDescription(stereoGlobalTapButExcludeProcesses: selfIDs)
        fputs("{\"type\":\"status\",\"message\":\"已启用系统全局音频捕获（适配 Apple Music 与所有播放器）\"}\n", stdout)
        fflush(stdout)
    }

    tapDesc.name = "DrumFlow-AudioTap"
    tapDesc.muteBehavior = .unmuted

    var tapID = AudioObjectID(kAudioObjectUnknown)
    let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &tapID)
    guard tapStatus == noErr else {
        fputs("{\"type\":\"error\",\"message\":\"创建 CoreAudio Process Tap 失败 (OSStatus \(tapStatus))，请在系统设置→隐私与安全性→录屏与系统录音中允许权限\"}\n", stderr)
        return 1
    }
    defer { AudioHardwareDestroyProcessTap(tapID) }

    var fmtAddr = AudioObjectPropertyAddress(
        mSelector: kAudioTapPropertyFormat,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var asbd = AudioStreamBasicDescription()
    var fmtSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
    AudioObjectGetPropertyData(tapID, &fmtAddr, 0, nil, &fmtSize, &asbd)

    let sampleRate = UInt32(asbd.mSampleRate > 0 ? asbd.mSampleRate : 48000)
    let channels: UInt16 = 2

    guard let outputUID = getDefaultOutputDeviceUID() else {
        fputs("{\"type\":\"error\",\"message\":\"未找到默认音频输出设备\"}\n", stderr)
        return 1
    }

    let tapUID = tapDesc.uuid.uuidString
    let aggDict: [String: Any] = [
        kAudioAggregateDeviceNameKey as String: "DrumFlow-Tap-Aggregate",
        kAudioAggregateDeviceUIDKey as String: "com.drumflow.tap.\(UUID().uuidString)",
        kAudioAggregateDeviceMainSubDeviceKey as String: outputUID,
        kAudioAggregateDeviceIsPrivateKey as String: true,
        kAudioAggregateDeviceIsStackedKey as String: false,
        kAudioAggregateDeviceTapAutoStartKey as String: true,
        kAudioAggregateDeviceSubDeviceListKey as String: [
            [kAudioSubDeviceUIDKey as String: outputUID]
        ],
        kAudioAggregateDeviceTapListKey as String: [
            [
                kAudioSubTapDriftCompensationKey as String: true,
                kAudioSubTapUIDKey as String: tapUID
            ]
        ]
    ]

    var aggDeviceID = AudioDeviceID(kAudioObjectUnknown)
    let aggStatus = AudioHardwareCreateAggregateDevice(aggDict as CFDictionary, &aggDeviceID)
    guard aggStatus == noErr else {
        fputs("{\"type\":\"error\",\"message\":\"创建聚合捕获设备失败 (OSStatus \(aggStatus))\"}\n", stderr)
        return 1
    }
    defer { AudioHardwareDestroyAggregateDevice(aggDeviceID) }

    let writer: WavWriter
    do {
        writer = try WavWriter(path: outputPath, sampleRate: sampleRate, channels: channels)
    } catch {
        fputs("{\"type\":\"error\",\"message\":\"无法创建录音文件: \(error.localizedDescription)\"}\n", stderr)
        return 1
    }
    defer { writer.close() }

    let writeQueue = DispatchQueue(label: "com.drumflow.wavwriter")
    let isNonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
    let inputChannels = max(1, Int(asbd.mChannelsPerFrame))

    var ioProcID: AudioDeviceIOProcID?
    let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&ioProcID, aggDeviceID, writeQueue) { _, inInputData, _, _, _ in
        if shouldStop { return }
        let bufs = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inInputData))
        guard bufs.count > 0, let firstData = bufs[0].mData else { return }
        let bytesPerSample = MemoryLayout<Float>.size
        if isNonInterleaved {
            let frames = Int(bufs[0].mDataByteSize) / bytesPerSample
            if frames > 0 { writer.appendFloatNonInterleaved(bufs, frameCount: frames) }
        } else {
            let frames = Int(bufs[0].mDataByteSize) / (bytesPerSample * inputChannels)
            if frames > 0 {
                let fPtr = firstData.assumingMemoryBound(to: Float.self)
                writer.appendFloatInterleaved(fPtr, frameCount: frames, inputChannels: inputChannels)
            }
        }
    }

    guard ioStatus == noErr, let procID = ioProcID else {
        fputs("{\"type\":\"error\",\"message\":\"启动音频捕获回调失败 (OSStatus \(ioStatus))\"}\n", stderr)
        return 1
    }

    guard AudioDeviceStart(aggDeviceID, procID) == noErr else {
        fputs("{\"type\":\"error\",\"message\":\"AudioDeviceStart 失败\"}\n", stderr)
        AudioDeviceDestroyIOProcID(aggDeviceID, procID)
        return 1
    }

    if restartMusic {
        restartAppleMusicFromBeginning()
    }

    fputs("{\"type\":\"recording\",\"sampleRate\":\(sampleRate),\"output\":\"\(outputPath)\"}\n", stdout)
    fflush(stdout)

    signal(SIGTERM) { _ in shouldStop = true }
    signal(SIGINT) { _ in shouldStop = true }

    DispatchQueue.global(qos: .utility).async {
        while let line = readLine() {
            if line.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() == "STOP" {
                shouldStop = true
                break
            }
        }
    }

    while !shouldStop {
        usleep(50_000)
    }

    AudioDeviceStop(aggDeviceID, procID)
    AudioDeviceDestroyIOProcID(aggDeviceID, procID)
    writeQueue.sync {}

    fputs(String(format: "{\"type\":\"stopped\",\"output\":\"%@\",\"durationSec\":%.2f,\"maxPeak\":%.4f}\n", outputPath, writer.durationSec, writer.maxPeakOverall), stdout)
    fflush(stdout)
    return 0
}

// MARK: - CLI Entry

let args = CommandLine.arguments
if args.count < 2 {
    fputs("Usage: drumflow-tap <now-playing | record --output path [--app all|com.apple.Music] [--restart-music]>\n", stderr)
    exit(1)
}

switch args[1] {
case "now-playing":
    printNowPlaying()
    exit(0)
case "record":
    var outputPath = ""
    var bundleID: String? = "all"
    var restartMusic = false
    var i = 2
    while i < args.count {
        switch args[i] {
        case "--output":
            if i + 1 < args.count { outputPath = args[i + 1]; i += 1 }
        case "--app":
            if i + 1 < args.count {
                let v = args[i + 1]
                bundleID = (v == "all" || v.isEmpty) ? nil : v
                i += 1
            }
        case "--restart-music":
            restartMusic = true
        default:
            break
        }
        i += 1
    }
    if outputPath.isEmpty {
        fputs("{\"type\":\"error\",\"message\":\"缺少 --output 参数\"}\n", stderr)
        exit(1)
    }
    if #available(macOS 14.2, *) {
        exit(recordProcessTap(outputPath: outputPath, bundleID: bundleID, restartMusic: restartMusic))
    } else {
        fputs("{\"type\":\"error\",\"message\":\"需要 macOS 14.2 或更高版本\"}\n", stderr)
        exit(1)
    }
default:
    fputs("Unknown subcommand: \(args[1])\n", stderr)
    exit(1)
}
