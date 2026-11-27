export interface Bar {
  /** Unix seconds, already shifted into the exchange's local time. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartMeta {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  instrumentType: string;
  timezone: string;
  priceHint: number;
  regularMarketPrice: number | null;
  previousClose: number | null;
}

export interface ChartResponse {
  meta: ChartMeta;
  interval: Interval;
  bars: Bar[];
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

export type Interval = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1wk' | '1mo';

export const INTERVALS: { value: Interval; label: string; intraday: boolean }[] = [
  { value: '1m', label: '1m', intraday: true },
  { value: '5m', label: '5m', intraday: true },
  { value: '15m', label: '15m', intraday: true },
  { value: '30m', label: '30m', intraday: true },
  { value: '1h', label: '1H', intraday: true },
  { value: '4h', label: '4H', intraday: true },
  { value: '1d', label: '1D', intraday: false },
  { value: '1wk', label: '1W', intraday: false },
  { value: '1mo', label: '1M', intraday: false },
];

export type ChartType = 'candles' | 'hollow' | 'heikin' | 'bars' | 'line' | 'area';

export const CHART_TYPES: { value: ChartType; label: string }[] = [
  { value: 'candles', label: 'Candles' },
  { value: 'hollow', label: 'Hollow candles' },
  { value: 'heikin', label: 'Heikin Ashi' },
  { value: 'bars', label: 'OHLC bars' },
  { value: 'line', label: 'Line' },
  { value: 'area', label: 'Area' },
];
