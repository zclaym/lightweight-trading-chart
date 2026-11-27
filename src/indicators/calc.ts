// Pure indicator math. Every function returns an array aligned with the input bars;
// `null` marks positions where the indicator isn't defined yet (warm-up period).
import type { Bar } from '../types';

export type Series = (number | null)[];

export function sma(values: Series, period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) { sum = 0; count = 0; continue; }
    sum += v;
    count++;
    if (count > period) { sum -= values[i - period] as number; count = period; }
    if (count === period) out[i] = sum / period;
  }
  return out;
}

export function ema(values: Series, period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev: number | null = null;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) continue;
    if (prev == null) {
      seedSum += v;
      seedCount++;
      if (seedCount === period) { prev = seedSum / period; out[i] = prev; }
    } else {
      prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

/** Wilder's smoothing (RMA) – used by RSI and ATR. */
export function rma(values: Series, period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  let prev: number | null = null;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) continue;
    if (prev == null) {
      seedSum += v;
      seedCount++;
      if (seedCount === period) { prev = seedSum / period; out[i] = prev; }
    } else {
      prev = (prev * (period - 1) + v) / period;
      out[i] = prev;
    }
  }
  return out;
}

export function wma(values: Series, period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < period; j++) {
      const v = values[i - j];
      if (v == null) { ok = false; break; }
      s += v * (period - j);
    }
    if (ok) out[i] = s / denom;
  }
  return out;
}

export function stdev(values: Series, period: number): Series {
  const mean = sma(values, period);
  return values.map((_, i) => {
    const m = mean[i];
    if (m == null) return null;
    let s = 0;
    for (let j = 0; j < period; j++) s += ((values[i - j] as number) - m) ** 2;
    return Math.sqrt(s / period);
  });
}

export function bollinger(values: Series, period: number, mult: number) {
  const mid = sma(values, period);
  const sd = stdev(values, period);
  return {
    mid,
    upper: mid.map((m, i) => (m == null ? null : m + mult * (sd[i] as number))),
    lower: mid.map((m, i) => (m == null ? null : m - mult * (sd[i] as number))),
  };
}

export function rsi(values: Series, period: number): Series {
  if (!values.length) return [];
  const gains: Series = [null];
  const losses: Series = [null];
  for (let i = 1; i < values.length; i++) {
    const a = values[i], b = values[i - 1];
    if (a == null || b == null) { gains.push(null); losses.push(null); continue; }
    const d = a - b;
    gains.push(Math.max(d, 0));
    losses.push(Math.max(-d, 0));
  }
  const ag = rma(gains, period);
  const al = rma(losses, period);
  return ag.map((g, i) => {
    const l = al[i];
    if (g == null || l == null) return null;
    if (l === 0) return 100;
    return 100 - 100 / (1 + g / l);
  });
}

export function macd(values: Series, fast: number, slow: number, signal: number) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line: Series = f.map((v, i) => (v == null || s[i] == null ? null : v - (s[i] as number)));
  const sig = ema(line, signal);
  const hist: Series = line.map((v, i) => (v == null || sig[i] == null ? null : v - (sig[i] as number)));
  return { line, signal: sig, hist };
}

export function trueRange(bars: Bar[]): Series {
  return bars.map((b, i) =>
    i === 0
      ? b.high - b.low
      : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)),
  );
}

export function atr(bars: Bar[], period: number): Series {
  return rma(trueRange(bars), period);
}

export function stochastic(bars: Bar[], kPeriod: number, kSmooth: number, dPeriod: number) {
  const raw: Series = bars.map((_, i) => {
    if (i < kPeriod - 1) return null;
    let hh = -Infinity, ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].high);
      ll = Math.min(ll, bars[j].low);
    }
    return hh === ll ? 50 : ((bars[i].close - ll) / (hh - ll)) * 100;
  });
  const k = sma(raw, kSmooth);
  const d = sma(k, dPeriod);
  return { k, d };
}

/** Session VWAP – resets every calendar day (bars are in exchange-local time). */
export function vwap(bars: Bar[]): Series {
  let day = -1;
  let pv = 0;
  let vol = 0;
  return bars.map((b) => {
    const d = Math.floor(b.time / 86400);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * b.volume;
    vol += b.volume;
    return vol > 0 ? pv / vol : tp;
  });
}

export function donchian(bars: Bar[], period: number) {
  const upper: Series = [], lower: Series = [], mid: Series = [];
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) { upper.push(null); lower.push(null); mid.push(null); continue; }
    let hh = -Infinity, ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].high);
      ll = Math.min(ll, bars[j].low);
    }
    upper.push(hh); lower.push(ll); mid.push((hh + ll) / 2);
  }
  return { upper, lower, mid };
}

export function obv(bars: Bar[]): Series {
  let acc = 0;
  return bars.map((b, i) => {
    if (i > 0) {
      if (b.close > bars[i - 1].close) acc += b.volume;
      else if (b.close < bars[i - 1].close) acc -= b.volume;
    }
    return acc;
  });
}

/** Supertrend: returns the line plus the direction (1 = up, -1 = down). */
export function supertrend(bars: Bar[], period: number, mult: number) {
  const a = atr(bars, period);
  const line: Series = new Array(bars.length).fill(null);
  const dir: (1 | -1 | null)[] = new Array(bars.length).fill(null);
  let upper = 0, lower = 0, trend: 1 | -1 = 1;
  for (let i = 0; i < bars.length; i++) {
    const av = a[i];
    if (av == null) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const bu = hl2 + mult * av;
    const bl = hl2 - mult * av;
    const prevClose = i > 0 ? bars[i - 1].close : bars[i].close;
    const first = line[i - 1] == null;
    upper = first || bu < upper || prevClose > upper ? bu : upper;
    lower = first || bl > lower || prevClose < lower ? bl : lower;
    if (first) trend = bars[i].close >= hl2 ? 1 : -1;
    else if (trend === -1 && bars[i].close > upper) trend = 1;
    else if (trend === 1 && bars[i].close < lower) trend = -1;
    line[i] = trend === 1 ? lower : upper;
    dir[i] = trend;
  }
  return { line, dir };
}

export function heikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const close = (b.open + b.high + b.low + b.close) / 4;
    const open = i === 0 ? (b.open + b.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    out.push({ time: b.time, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close), volume: b.volume });
  }
  return out;
}
