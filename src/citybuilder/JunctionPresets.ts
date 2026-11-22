import type { JunctionLayout, JunctionPresetId, RoadPresetId, SignalConfig, SignalHeadStyle } from './types';

/** Road grade and service-road identity are independent of the chosen cross-section. */
export function defaultSignalHeadStyle(grades: readonly RoadPresetId[]): SignalHeadStyle {
  return grades.some(grade => ['arterial','secondary','expressway','highway'].includes(grade)) ? 'arrows' : 'circular';
}

export interface JunctionPreset {
  label: string;
  description: string;
  layout: JunctionLayout;
  signalized?: boolean;
  minRadius: number;
  signalConfig: SignalConfig;
}

const timingDefaults = { timingScale: 1, yellowSeconds: 3, allRedSeconds: 1, timings: [] };

export const JUNCTION_PRESETS: Record<JunctionPresetId, JunctionPreset> = {
  auto: {
    label: '自动匹配', description: '按道路宽度、限速与进口数量判断是否设灯。',
    layout: 'standard', minRadius: 9,
    signalConfig: { ...timingDefaults, headStyle: 'circular', countdown: true },
  },
  neighborhood: {
    label: '支路紧凑路口', description: '较小转角范围，不设信号灯，适合低速支路。',
    layout: 'compact', signalized: false, minRadius: 8,
    signalConfig: { ...timingDefaults, headStyle: 'circular', countdown: true },
  },
  urban: {
    label: '城市信号路口', description: '标准路口；市区大路默认分立箭头，小路之间圆饼，按道路等级自动配时。',
    layout: 'standard', signalized: true, minRadius: 20,
    signalConfig: { ...timingDefaults, headStyle: 'circular', countdown: true },
  },
  arterial: {
    label: '主干路渠化路口', description: '导流岛与直行、左转分立箭头；独立倒计时，整个路口联动。',
    layout: 'channelized', signalized: true, minRadius: 26,
    signalConfig: { ...timingDefaults, headStyle: 'arrows', countdown: true },
  },
  roundabout: {
    label: '环岛', description: '中央岛与逆时针环行连接，默认不设信号灯。',
    layout: 'roundabout', signalized: false, minRadius: 28,
    signalConfig: { ...timingDefaults, headStyle: 'circular', countdown: true },
  },
};

export const JUNCTION_LAYOUT_LABELS: Record<JunctionLayout, string> = {
  standard: '标准平交', compact: '紧凑平交', channelized: '渠化路口', roundabout: '环岛',
};
export const SIGNAL_HEAD_LABELS = { circular: '圆饼（直左统一）', arrows: '箭头（直行、左转分立）' } as const;

export function signalConfigOf(value?: Partial<Omit<SignalConfig, 'headStyle'>> & { headStyle?: string }): SignalConfig {
  const clamp = (v: number | undefined, fallback: number, min: number, max: number) => Number.isFinite(v) ? Math.max(min, Math.min(max, v!)) : fallback;
  return {
    headStyle: value?.headStyle === 'arrows' || value?.headStyle === 'mixed' ? 'arrows' : 'circular',
    countdown: value?.countdown !== false,
    timingScale: 1,
    yellowSeconds: 3,
    allRedSeconds: Math.round(clamp(value?.allRedSeconds, 1, 1, 5)),
    timings: (Array.isArray(value?.timings) ? value.timings : []).filter(item => item && typeof item.key === 'string').map(item => {
      const throughSeconds = Math.round(clamp(item.throughSeconds, 15, 4, 120));
      return { key: item.key, circularSeconds: Math.round(clamp(item.circularSeconds, throughSeconds, 4, 120)),
        throughSeconds, leftSeconds: Math.round(clamp(item.leftSeconds, 10, 2, throughSeconds - 1)) };
    }),
  };
}
