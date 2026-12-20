import type { MidiHitEvent, MidiStatus } from '../types/drum';

type HitCallback = (evt: MidiHitEvent) => void;

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function getMidiStatus(): Promise<MidiStatus> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<Omit<MidiStatus, 'backend'>>('get_midi_status');
    return { ...res, backend: 'tauri-coremidi' };
  }
  return {
    connected: false,
    portName: null,
    ports: [],
    error: null,
    backend: 'virtual',
  };
}

export async function connectMidiPort(portName?: string | null): Promise<MidiStatus> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<Omit<MidiStatus, 'backend'>>('connect_midi_port', {
      portName: portName ?? null,
    });
    return { ...res, backend: 'tauri-coremidi' };
  }
  return {
    connected: false,
    portName: null,
    ports: [],
    error: '当前为浏览器预览环境，请运行 Tauri 桌面端以接入 CoreMIDI，或使用下方模拟鼓垫与键盘试玩',
    backend: 'virtual',
  };
}

export async function disconnectMidi(): Promise<MidiStatus> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<Omit<MidiStatus, 'backend'>>('disconnect_midi');
    return { ...res, backend: 'tauri-coremidi' };
  }
  return {
    connected: false,
    portName: null,
    ports: [],
    error: null,
    backend: 'virtual',
  };
}

export async function subscribeMidiHits(onHit: HitCallback): Promise<() => void> {
  if (isTauriEnv()) {
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<MidiHitEvent>('midi-hit', (event) => {
      onHit(event.payload);
    });
    return unlisten;
  }

  // Fallback: Web MIDI API in Chromium if available
  if (typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function') {
    try {
      const access = await navigator.requestMIDIAccess();
      const attached: MIDIInput[] = [];
      access.inputs.forEach((input) => {
        input.onmidimessage = (msg) => {
          const data = msg.data;
          if (!data || data.length < 3) return;
          const status = data[0] & 0xf0;
          if (status === 0x90 && data[2] > 0) {
            onHit({
              note: data[1],
              velocity: data[2],
              channel: (data[0] & 0x0f) + 1,
              timestampUs: Math.round(msg.timeStamp * 1000),
              portName: input.name || 'Web MIDI',
            });
          }
        };
        attached.push(input);
      });
      return () => {
        attached.forEach((inp) => {
          inp.onmidimessage = null;
        });
      };
    } catch {
      return () => {};
    }
  }
  return () => {};
}
