// Indicator definitions: parameters, default colors and how to compute the plotted outputs.
import type { Bar } from '../types';
import * as c from './calc';

export type Source = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4';
export const SOURCES: Source[] = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'];

export interface ParamDef {
  key: string;
  label: string;
  type: 'number' | 'source';
  default: number | Source;
  min?: number;
  max?: number;
  step?: number;
}

export interface OutputDef {
  key: string;
  label: string;
  kind: 'line' | 'histogram';
  color: string;
  lineWidth?: number;
}

export interface ComputedOutput {
  key: string;
  values: c.Series;
  /** optional per-point colors (MACD histogram, Supertrend…) */
  colors?: (string | undefined)[];
}

export interface IndicatorDef {
  type: string;
  name: string;
  short: string;
  description: string;
  /** true = drawn on top of the price chart, false = own pane below */
  overlay: boolean;
  params: ParamDef[];
  outputs: OutputDef[];
  /** horizontal reference lines (e.g. RSI 30/70) */
  levels?: number[];
  compute(bars: Bar[], p: Record<string, number | Source>): ComputedOutput[];
}

export function sourceValues(bars: Bar[], src: Source): number[] {
  switch (src) {
    case 'open': return bars.map((b) => b.open);
    case 'high': return bars.map((b) => b.high);
    case 'low': return bars.map((b) => b.low);
    case 'hl2': return bars.map((b) => (b.high + b.low) / 2);
    case 'hlc3': return bars.map((b) => (b.high + b.low + b.close) / 3);
    case 'ohlc4': return bars.map((b) => (b.open + b.high + b.low + b.close) / 4);
    default: return bars.map((b) => b.close);
  }
}

const n = (v: number | Source) => Number(v);
const src = (default_: Source = 'close'): ParamDef => ({ key: 'source', label: 'Source', type: 'source', default: default_ });
const len = (d: number, label = 'Length'): ParamDef => ({ key: 'length', label, type: 'number', default: d, min: 1, max: 1000, step: 1 });

export const INDICATORS: IndicatorDef[] = [
  {
    type: 'sma', name: 'Simple Moving Average', short: 'SMA', overlay: true,
    description: 'Arithmetic mean of the last N prices',
    params: [len(20), src()],
    outputs: [{ key: 'ma', label: 'SMA', kind: 'line', color: '#f5a623' }],
    compute: (bars, p) => [{ key: 'ma', values: c.sma(sourceValues(bars, p.source as Source), n(p.length)) }],
  },
  {
    type: 'ema', name: 'Exponential Moving Average', short: 'EMA', overlay: true,
    description: 'Moving average that weights recent prices more',
    params: [len(50), src()],
    outputs: [{ key: 'ma', label: 'EMA', kind: 'line', color: '#4fc3f7' }],
    compute: (bars, p) => [{ key: 'ma', values: c.ema(sourceValues(bars, p.source as Source), n(p.length)) }],
  },
  {
    type: 'wma', name: 'Weighted Moving Average', short: 'WMA', overlay: true,
    description: 'Linearly weighted moving average',
    params: [len(20), src()],
    outputs: [{ key: 'ma', label: 'WMA', kind: 'line', color: '#ba68c8' }],
    compute: (bars, p) => [{ key: 'ma', values: c.wma(sourceValues(bars, p.source as Source), n(p.length)) }],
  },
  {
    type: 'bb', name: 'Bollinger Bands', short: 'BB', overlay: true,
    description: 'SMA with bands at ±k standard deviations',
    params: [len(20), { key: 'mult', label: 'StdDev', type: 'number', default: 2, min: 0.1, max: 10, step: 0.1 }, src()],
    outputs: [
      { key: 'upper', label: 'Upper', kind: 'line', color: '#26a69a', lineWidth: 1 },
      { key: 'mid', label: 'Basis', kind: 'line', color: '#ff9800', lineWidth: 1 },
      { key: 'lower', label: 'Lower', kind: 'line', color: '#26a69a', lineWidth: 1 },
    ],
    compute: (bars, p) => {
      const r = c.bollinger(sourceValues(bars, p.source as Source), n(p.length), n(p.mult));
      return [{ key: 'upper', values: r.upper }, { key: 'mid', values: r.mid }, { key: 'lower', values: r.lower }];
    },
  },
  {
    type: 'donchian', name: 'Donchian Channels', short: 'DC', overlay: true,
    description: 'Highest high / lowest low of the last N bars',
    params: [len(20)],
    outputs: [
      { key: 'upper', label: 'Upper', kind: 'line', color: '#42a5f5', lineWidth: 1 },
      { key: 'mid', label: 'Basis', kind: 'line', color: '#ef6c00', lineWidth: 1 },
      { key: 'lower', label: 'Lower', kind: 'line', color: '#42a5f5', lineWidth: 1 },
    ],
    compute: (bars, p) => {
      const r = c.donchian(bars, n(p.length));
      return [{ key: 'upper', values: r.upper }, { key: 'mid', values: r.mid }, { key: 'lower', values: r.lower }];
    },
  },
  {
    type: 'vwap', name: 'VWAP (session)', short: 'VWAP', overlay: true,
    description: 'Volume weighted average price, resets daily – best on intraday',
    params: [],
    outputs: [{ key: 'vwap', label: 'VWAP', kind: 'line', color: '#e91e63' }],
    compute: (bars) => [{ key: 'vwap', values: c.vwap(bars) }],
  },
  {
    type: 'supertrend', name: 'Supertrend', short: 'ST', overlay: true,
    description: 'ATR based trailing trend line',
    params: [len(10, 'ATR length'), { key: 'mult', label: 'Factor', type: 'number', default: 3, min: 0.1, max: 20, step: 0.1 }],
    outputs: [{ key: 'st', label: 'Supertrend', kind: 'line', color: '#26a69a' }],
    compute: (bars, p) => {
      const r = c.supertrend(bars, n(p.length), n(p.mult));
      return [{ key: 'st', values: r.line, colors: r.dir.map((d) => (d === -1 ? '#ef5350' : undefined)) }];
    },
  },
  {
    type: 'rsi', name: 'Relative Strength Index', short: 'RSI', overlay: false,
    description: 'Momentum oscillator between 0 and 100',
    params: [len(14), src()],
    outputs: [{ key: 'rsi', label: 'RSI', kind: 'line', color: '#b388ff' }],
    levels: [70, 50, 30],
    compute: (bars, p) => [{ key: 'rsi', values: c.rsi(sourceValues(bars, p.source as Source), n(p.length)) }],
  },
  {
    type: 'macd', name: 'MACD', short: 'MACD', overlay: false,
    description: 'Difference of two EMAs plus signal line',
    params: [
      { key: 'fast', label: 'Fast', type: 'number', default: 12, min: 1, max: 500, step: 1 },
      { key: 'slow', label: 'Slow', type: 'number', default: 26, min: 1, max: 500, step: 1 },
      { key: 'signal', label: 'Signal', type: 'number', default: 9, min: 1, max: 500, step: 1 },
      src(),
    ],
    outputs: [
      { key: 'hist', label: 'Histogram', kind: 'histogram', color: '#26a69a' },
      { key: 'macd', label: 'MACD', kind: 'line', color: '#2196f3', lineWidth: 2 },
      { key: 'signal', label: 'Signal', kind: 'line', color: '#ff9800', lineWidth: 2 },
    ],
    levels: [0],
    compute: (bars, p) => {
      const r = c.macd(sourceValues(bars, p.source as Source), n(p.fast), n(p.slow), n(p.signal));
      const colors = r.hist.map((h, i) => {
        if (h == null) return undefined;
        const prev = r.hist[i - 1] ?? 0;
        if (h >= 0) return h >= prev ? '#26a69a' : '#b2dfdb';
        return h <= prev ? '#ef5350' : '#ffcdd2';
      });
      return [{ key: 'hist', values: r.hist, colors }, { key: 'macd', values: r.line }, { key: 'signal', values: r.signal }];
    },
  },
  {
    type: 'stoch', name: 'Stochastic', short: 'Stoch', overlay: false,
    description: 'Close relative to the high/low range',
    params: [
      { key: 'k', label: '%K length', type: 'number', default: 14, min: 1, max: 500, step: 1 },
      { key: 'smooth', label: '%K smoothing', type: 'number', default: 3, min: 1, max: 100, step: 1 },
      { key: 'd', label: '%D smoothing', type: 'number', default: 3, min: 1, max: 100, step: 1 },
    ],
    outputs: [
      { key: 'k', label: '%K', kind: 'line', color: '#2196f3' },
      { key: 'd', label: '%D', kind: 'line', color: '#ff9800' },
    ],
    levels: [80, 20],
    compute: (bars, p) => {
      const r = c.stochastic(bars, n(p.k), n(p.smooth), n(p.d));
      return [{ key: 'k', values: r.k }, { key: 'd', values: r.d }];
    },
  },
  {
    type: 'atr', name: 'Average True Range', short: 'ATR', overlay: false,
    description: 'Volatility – average of the true range',
    params: [len(14)],
    outputs: [{ key: 'atr', label: 'ATR', kind: 'line', color: '#ef5350' }],
    compute: (bars, p) => [{ key: 'atr', values: c.atr(bars, n(p.length)) }],
  },
  {
    type: 'obv', name: 'On Balance Volume', short: 'OBV', overlay: false,
    description: 'Cumulative volume flow',
    params: [],
    outputs: [{ key: 'obv', label: 'OBV', kind: 'line', color: '#00bcd4' }],
    compute: (bars) => [{ key: 'obv', values: c.obv(bars) }],
  },
];

export const INDICATOR_MAP = new Map(INDICATORS.map((d) => [d.type, d]));

export function defaultParams(def: IndicatorDef): Record<string, number | Source> {
  return Object.fromEntries(def.params.map((p) => [p.key, p.default]));
}
