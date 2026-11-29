// Shared Yahoo Finance proxy logic.
// Used by the Vite dev server (vite.config.ts), the Express server (server/index.js)
// and the optional Vercel functions (api/*.js).
//
// Browsers can't call Yahoo directly (CORS), so the frontend talks to /api/* and
// this module fetches + normalizes the data server-side.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const DAY = 86400;

/**
 * Intervals the app offers. `yahoo` is the interval sent to Yahoo, `lookback` is how far
 * back (in seconds) we request – Yahoo limits intraday history.
 * `aggregate` = number of source bars merged into one (e.g. 4h = 4 x 1h).
 */
export const INTERVALS = {
  '1m': { yahoo: '1m', lookback: 7 * DAY, cache: 10 },
  '5m': { yahoo: '5m', lookback: 59 * DAY, cache: 15 },
  '15m': { yahoo: '15m', lookback: 59 * DAY, cache: 20 },
  '30m': { yahoo: '30m', lookback: 59 * DAY, cache: 20 },
  '1h': { yahoo: '60m', lookback: 729 * DAY, cache: 30 },
  '4h': { yahoo: '60m', lookback: 729 * DAY, cache: 30, aggregate: 4 },
  '1d': { yahoo: '1d', lookback: null, cache: 60 },
  '1wk': { yahoo: '1wk', lookback: null, cache: 300 },
  '1mo': { yahoo: '1mo', lookback: null, cache: 300 },
};

const cache = new Map(); // key -> { expires, value }

function cached(key, ttlSeconds, fn) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = fn().catch((err) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, { expires: Date.now() + ttlSeconds * 1000, value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw httpError(502, `Yahoo returned a non-JSON response (HTTP ${res.status})`);
  }
  if (!res.ok) {
    const msg = json?.chart?.error?.description || json?.finance?.error?.description || `HTTP ${res.status}`;
    throw httpError(res.status === 404 ? 404 : 502, msg);
  }
  return json;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Merge `n` consecutive bars of the same trading day into one (used for 4h). */
function aggregateBars(bars, n) {
  const out = [];
  let cur = null;
  let count = 0;
  let curDay = null;
  for (const b of bars) {
    const day = Math.floor(b.time / DAY);
    if (!cur || count >= n || day !== curDay) {
      if (cur) out.push(cur);
      cur = { ...b };
      count = 1;
      curDay = day;
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
      count++;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export async function getChart(symbol, interval = '1d') {
  if (!symbol || typeof symbol !== 'string' || symbol.length > 32) throw httpError(400, 'Invalid symbol');
  const cfg = INTERVALS[interval];
  if (!cfg) throw httpError(400, `Unsupported interval "${interval}"`);

  if (process.env.MOCK === '1') return mockChart(symbol, interval);

  return cached(`chart:${symbol}:${interval}`, cfg.cache, async () => {
    const now = Math.floor(Date.now() / 1000);
    const period1 = cfg.lookback ? now - cfg.lookback : -2208988800; // 1900-01-01 => "max"
    const url =
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
      `?interval=${cfg.yahoo}&period1=${period1}&period2=${now}&includePrePost=false&events=div%2Csplit`;

    const json = await getJson(url);
    const result = json?.chart?.result?.[0];
    if (!result) throw httpError(404, json?.chart?.error?.description || 'No data for symbol');

    const meta = result.meta || {};
    const ts = result.timestamp || [];
    const q = result.indicators?.quote?.[0] || {};
    // Shift timestamps into the exchange's local time so the chart's (UTC) axis shows
    // exchange time – e.g. 09:30 for the NYSE open.
    const offset = meta.gmtoffset || 0;

    let bars = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
      if (o == null || h == null || l == null || c == null) continue;
      const time = ts[i] + offset;
      const bar = { time, open: o, high: h, low: l, close: c, volume: q.volume?.[i] ?? 0 };
      // Yahoo occasionally repeats the last timestamp (live bar) – keep the newest one.
      if (bars.length && bars[bars.length - 1].time >= time) bars[bars.length - 1] = bar;
      else bars.push(bar);
    }
    if (cfg.aggregate) bars = aggregateBars(bars, cfg.aggregate);

    return {
      meta: {
        symbol: meta.symbol || symbol,
        name: meta.longName || meta.shortName || meta.symbol || symbol,
        currency: meta.currency || '',
        exchange: meta.fullExchangeName || meta.exchangeName || '',
        instrumentType: meta.instrumentType || '',
        timezone: meta.exchangeTimezoneName || meta.timezone || 'UTC',
        priceHint: meta.priceHint ?? 2,
        regularMarketPrice: meta.regularMarketPrice ?? null,
        previousClose: meta.chartPreviousClose ?? meta.previousClose ?? null,
      },
      interval,
      bars,
    };
  });
}

export async function search(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  if (process.env.MOCK === '1') {
    return ['AAPL', 'MSFT', 'TSLA', 'BTC-USD', 'EURUSD=X', '^GSPC']
      .filter((s) => s.toLowerCase().includes(q.toLowerCase()))
      .map((s) => ({ symbol: s, name: `${s} (mock)`, exchange: 'MOCK', type: 'EQUITY' }));
  }
  return cached(`search:${q.toLowerCase()}`, 600, async () => {
    const url =
      `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}` +
      `&quotesCount=10&newsCount=0&listsCount=0&enableFuzzyQuery=false`;
    const json = await getJson(url);
    return (json.quotes || [])
      .filter((x) => x.symbol)
      .map((x) => ({
        symbol: x.symbol,
        name: x.longname || x.shortname || x.symbol,
        exchange: x.exchDisp || x.exchange || '',
        type: x.typeDisp || x.quoteType || '',
      }));
  });
}

// ---------------------------------------------------------------------------
// Mock data (MOCK=1) – lets you develop/test without network access to Yahoo.
// ---------------------------------------------------------------------------
function mockChart(symbol, interval) {
  const step = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': DAY, '1wk': 7 * DAY, '1mo': 30 * DAY }[interval];
  let seed = [...symbol].reduce((a, c) => a + c.charCodeAt(0), 0);
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const n = 600;
  // different price level per symbol (2 … 400) so switching symbols behaves like real data
  const hash = [...symbol].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  let price = 2 + (hash % 400);
  const end = Math.floor(Date.now() / 1000 / step) * step;
  const bars = [];
  for (let i = n; i > 0; i--) {
    const time = end - i * step;
    if (step === DAY) {
      const wd = new Date(time * 1000).getUTCDay();
      if (wd === 0 || wd === 6) continue;
    }
    const open = price;
    const close = Math.max(1, open * (1 + (rand() - 0.49) * 0.04));
    const high = Math.max(open, close) * (1 + rand() * 0.015);
    const low = Math.min(open, close) * (1 - rand() * 0.015);
    bars.push({ time, open, high, low, close, volume: Math.round(1e6 + rand() * 5e6) });
    price = close;
  }
  return {
    meta: {
      symbol, name: `${symbol} Mock Inc.`, currency: 'USD', exchange: 'MOCK', instrumentType: 'EQUITY',
      timezone: 'UTC', priceHint: 2, regularMarketPrice: price, previousClose: bars.at(-2)?.close ?? null,
    },
    interval,
    bars,
  };
}

/** Tiny framework-agnostic request handler: returns { status, body } for /api/* paths. */
export async function handleApi(pathname, searchParams) {
  try {
    if (pathname === '/api/chart') {
      return { status: 200, body: await getChart(searchParams.get('symbol'), searchParams.get('interval') || '1d') };
    }
    if (pathname === '/api/search') {
      return { status: 200, body: await search(searchParams.get('q')) };
    }
    return { status: 404, body: { error: 'Not found' } };
  } catch (err) {
    return { status: err.status || 500, body: { error: err.message || 'Server error' } };
  }
}
