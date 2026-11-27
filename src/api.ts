import type { ChartResponse, Interval, SearchResult } from './types';

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
  return body as T;
}

export function fetchChart(symbol: string, interval: Interval, signal?: AbortSignal): Promise<ChartResponse> {
  const qs = new URLSearchParams({ symbol, interval });
  return getJson<ChartResponse>(`/api/chart?${qs}`, signal);
}

export function searchSymbols(q: string, signal?: AbortSignal): Promise<SearchResult[]> {
  return getJson<SearchResult[]>(`/api/search?q=${encodeURIComponent(q)}`, signal);
}
