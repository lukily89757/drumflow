import type { CanonicalDrumVoice, DrumChart, DrumNote } from '../types/drum';

class ChartBuilder {
  private notes: DrumNote[] = [];
  private seq = 1;

  add(
    measure: number,
    beatInMeasure: number,
    voice: CanonicalDrumVoice,
    opts?: { velocity?: number; isAccent?: boolean; isGhost?: boolean }
  ) {
    const absBeat = (measure - 1) * 4 + beatInMeasure;
    this.notes.push({
      id: `n${this.seq++}`,
      measure,
      beatInMeasure,
      absBeat,
      voice,
      velocity: opts?.velocity ?? (opts?.isGhost ? 42 : opts?.isAccent ? 115 : 92),
      isAccent: opts?.isAccent,
      isGhost: opts?.isGhost,
    });
  }

  build(): DrumNote[] {
    return this.notes.sort((a, b) => a.absBeat - b.absBeat);
  }
}

function buildClassicRockChart(): DrumChart {
  const b = new ChartBuilder();
  for (let m = 1; m <= 12; m++) {
    const isFill = m === 4 || m === 8 || m === 12;
    if (!isFill) {
      for (let e = 0; e < 8; e++) {
        const beat = e * 0.5;
        if ((m === 1 || m === 5 || m === 9) && e === 0) {
          b.add(m, beat, 'crash', { isAccent: true });
        } else {
          b.add(m, beat, 'hihat_closed');
        }
      }
      b.add(m, 0.0, 'kick', { isAccent: true });
      b.add(m, 1.0, 'snare', { isAccent: true });
      b.add(m, 2.0, 'kick');
      if (m >= 5) b.add(m, 2.5, 'kick');
      if (m === 7 || m === 11) b.add(m, 1.5, 'kick');
      b.add(m, 3.0, 'snare', { isAccent: true });
    } else {
      b.add(m, 0.0, 'hihat_closed');
      b.add(m, 0.0, 'kick');
      b.add(m, 0.5, 'hihat_closed');
      b.add(m, 1.0, 'hihat_closed');
      b.add(m, 1.0, 'snare', { isAccent: true });
      b.add(m, 1.5, 'hihat_closed');
      if (m === 4) {
        b.add(m, 2.0, 'snare', { isAccent: true });
        b.add(m, 2.5, 'snare');
        b.add(m, 3.0, 'tom_high');
        b.add(m, 3.5, 'tom_floor', { isAccent: true });
      } else if (m === 8) {
        b.add(m, 2.0, 'tom_high', { isAccent: true });
        b.add(m, 2.5, 'tom_high');
        b.add(m, 3.0, 'tom_mid');
        b.add(m, 3.5, 'tom_floor', { isAccent: true });
      } else {
        b.add(m, 2.0, 'snare', { isAccent: true });
        b.add(m, 2.5, 'tom_high');
        b.add(m, 3.0, 'tom_floor');
        b.add(m, 3.5, 'crash', { isAccent: true });
        b.add(m, 3.5, 'kick', { isAccent: true });
      }
    }
  }
  return {
    id: 'classic-rock-01',
    title: 'Classic Rock Groove & Fill #01',
    subtitle: '基础 8 分摇滚律动 · 底鼓切分进阶与三行通鼓加花',
    category: 'groove',
    difficulty: 'beginner',
    bpm: 96,
    numerator: 4,
    denominator: 4,
    measures: 12,
    source: 'builtin',
    notes: b.build(),
  };
}

function buildSingleStrokeRudiment(): DrumChart {
  const b = new ChartBuilder();
  for (let m = 1; m <= 12; m++) {
    // Steady quarter-note kick pulse for foot independence
    for (let q = 0; q < 4; q++) {
      if (m >= 5) b.add(m, q, 'kick', { velocity: 82 });
    }
    if (m <= 4) {
      // Quarter & eighth snare warm-up
      for (let e = 0; e < 8; e++) {
        b.add(m, e * 0.5, 'snare', { isAccent: e % 2 === 0 });
      }
    } else if (m <= 8) {
      // Snare toms orchestration
      for (let e = 0; e < 8; e++) {
        const voice: CanonicalDrumVoice =
          e < 2 ? 'snare' : e < 4 ? 'tom_high' : e < 6 ? 'tom_mid' : 'tom_floor';
        b.add(m, e * 0.5, voice, { isAccent: e % 2 === 0 });
      }
    } else {
      // Accent shift on beat 1 & 3 + hi-hat pulse
      for (let e = 0; e < 8; e++) {
        b.add(m, e * 0.5, 'snare', { isAccent: e === 0 || e === 4, isGhost: e % 2 === 1 });
      }
    }
  }
  return {
    id: 'rudiment-single-01',
    title: 'Single Stroke 基本功稳拍与移位',
    subtitle: '军鼓均衡力度 → 通鼓过鼓移位 → 重音与鬼音控制',
    category: 'rudiments',
    difficulty: 'beginner',
    bpm: 84,
    numerator: 4,
    denominator: 4,
    measures: 12,
    source: 'builtin',
    notes: b.build(),
  };
}

function buildPopSyncopationChart(): DrumChart {
  const b = new ChartBuilder();
  for (let m = 1; m <= 12; m++) {
    const useRide = m >= 5 && m <= 8;
    for (let e = 0; e < 8; e++) {
      const beat = e * 0.5;
      if ((m === 1 || m === 5 || m === 9) && e === 0) {
        b.add(m, beat, 'crash', { isAccent: true });
      } else if (!useRide && m % 2 === 0 && e === 7) {
        b.add(m, beat, 'hihat_open', { isAccent: true });
      } else {
        b.add(m, beat, useRide ? 'ride' : 'hihat_closed');
      }
    }
    b.add(m, 0.0, 'kick', { isAccent: true });
    b.add(m, 1.0, 'snare', { isAccent: true });
    b.add(m, 1.5, 'kick');
    b.add(m, 2.5, 'kick');
    b.add(m, 3.0, 'snare', { isAccent: true });
    if (m === 12) {
      b.add(m, 3.5, 'tom_floor', { isAccent: true });
    }
  }
  return {
    id: 'pop-syncopation-02',
    title: 'Pop 流行切分与开镲律动',
    subtitle: '踩镲/叮叮镲切换 · 反拍底鼓切分 · 末拍开镲呼吸感',
    category: 'groove',
    difficulty: 'intermediate',
    bpm: 102,
    numerator: 4,
    denominator: 4,
    measures: 12,
    source: 'builtin',
    notes: b.build(),
  };
}

function buildFunkGhostChart(): DrumChart {
  const b = new ChartBuilder();
  for (let m = 1; m <= 12; m++) {
    for (let e = 0; e < 8; e++) {
      b.add(m, e * 0.5, m === 1 && e === 0 ? 'crash' : 'hihat_closed');
    }
    b.add(m, 0.0, 'kick', { isAccent: true });
    b.add(m, 1.0, 'snare', { isAccent: true });
    b.add(m, 1.5, 'snare', { isGhost: true });
    b.add(m, 2.5, 'kick');
    b.add(m, 3.0, 'snare', { isAccent: true });
    if (m % 2 === 0) {
      b.add(m, 3.5, 'snare', { isGhost: true });
    }
  }
  return {
    id: 'funk-ghost-01',
    title: 'Funk 军鼓鬼音 (Ghost Notes)',
    subtitle: '强拍重音与弱拍轻击动态对比训练（标准/严格档推荐）',
    category: 'funk',
    difficulty: 'intermediate',
    bpm: 90,
    numerator: 4,
    denominator: 4,
    measures: 12,
    source: 'builtin',
    notes: b.build(),
  };
}

function buildTomFillsChart(): DrumChart {
  const b = new ChartBuilder();
  for (let m = 1; m <= 12; m++) {
    if (m % 2 === 1) {
      // Odd measure: clean 4/4 rock groove
      for (let e = 0; e < 8; e++) {
        b.add(m, e * 0.5, e === 0 ? 'crash' : 'hihat_closed');
      }
      b.add(m, 0.0, 'kick', { isAccent: true });
      b.add(m, 1.0, 'snare', { isAccent: true });
      b.add(m, 2.0, 'kick');
      b.add(m, 3.0, 'snare', { isAccent: true });
    } else {
      // Even measure: escalating tom fill into crash
      b.add(m, 0.0, 'snare', { isAccent: true });
      b.add(m, 0.5, 'snare');
      b.add(m, 1.0, 'tom_high', { isAccent: true });
      b.add(m, 1.5, 'tom_high');
      b.add(m, 2.0, 'tom_mid', { isAccent: true });
      b.add(m, 2.5, 'tom_mid');
      b.add(m, 3.0, 'tom_floor', { isAccent: true });
      b.add(m, 3.5, 'tom_floor');
    }
  }
  return {
    id: 'fills-tom-01',
    title: '经典通鼓加花循环模板',
    subtitle: '1 小节律动 + 1 小节下行过鼓交替，攻克进镲抢拍难题',
    category: 'fills',
    difficulty: 'intermediate',
    bpm: 100,
    numerator: 4,
    denominator: 4,
    measures: 12,
    source: 'builtin',
    notes: b.build(),
  };
}

export const BUILTIN_CHARTS: DrumChart[] = [
  buildClassicRockChart(),
  buildSingleStrokeRudiment(),
  buildPopSyncopationChart(),
  buildFunkGhostChart(),
  buildTomFillsChart(),
];
