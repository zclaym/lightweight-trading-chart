import './style.css';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  PriceScaleMode,
  createChart,
  type ISeriesApi,
  type MouseEventParams,
  type PriceFormat,
  type SeriesType,
  type Time,
} from 'lightweight-charts';
import { fetchChart, searchSymbols } from './api';
import { DrawingManager } from './drawings/manager';
import { PALETTE, TOOLS, type Drawing, type LineDash, type Tool } from './drawings/types';
import { heikinAshi } from './indicators/calc';
import { IndicatorManager, createInstance, instanceLabel, type IndicatorInstance } from './indicators/manager';
import { INDICATORS, INDICATOR_MAP, SOURCES, defaultParams, type Source } from './indicators/registry';
import { load, save } from './storage';
import { CHART_TYPES, INTERVALS, type Bar, type ChartMeta, type ChartType, type Interval, type SearchResult } from './types';
import { ICONS, closeModal, formatCompact, h, icon, openModal, toast } from './ui';

// ============================================================================
// State
// ============================================================================
interface AppState {
  symbol: string;
  interval: Interval;
  chartType: ChartType;
  log: boolean;
  volume: boolean;
  magnet: boolean;
  stayInDrawMode: boolean;
  drawingsHidden: boolean;
}

const state: AppState = {
  symbol: 'AAPL',
  interval: '1d',
  chartType: 'candles',
  log: false,
  volume: true,
  magnet: false,
  stayInDrawMode: false,
  drawingsHidden: false,
  ...load<Partial<AppState>>('state', {}),
};
const saveState = () => save('state', state);

let bars: Bar[] = [];
let displayBars: Bar[] = [];
let meta: ChartMeta | null = null;
let hoverIndex: number | null = null;

const UP = '#089981';
const DOWN = '#f23645';

// ============================================================================
// Chart
// ============================================================================
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const chartEl = $('chart');
const wrapEl = $('chart-wrap');
const legendLayer = $('legend-layer');

const chart = createChart(chartEl, {
  autoSize: true,
  layout: {
    background: { type: ColorType.Solid, color: '#131722' },
    textColor: '#b2b5be',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, sans-serif',
    panes: { separatorColor: '#2a2e39', separatorHoverColor: 'rgba(41,98,255,0.25)', enableResize: true },
  },
  grid: { vertLines: { color: '#1c202b' }, horzLines: { color: '#1c202b' } },
  crosshair: {
    mode: CrosshairMode.Normal,
    vertLine: { color: '#758696', labelBackgroundColor: '#2a2e39' },
    horzLine: { color: '#758696', labelBackgroundColor: '#2a2e39' },
  },
  rightPriceScale: { borderColor: '#2a2e39' },
  timeScale: { borderColor: '#2a2e39', rightOffset: 12, minBarSpacing: 0.5 },
});

const volumeSeries = chart.addSeries(
  HistogramSeries,
  { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false },
  0,
);
chart.priceScale('volume', 0).applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

let mainSeries: ISeriesApi<SeriesType>;

const indicators = new IndicatorManager(chart, () => {
  save('indicators', indicators.instances);
  requestAnimationFrame(renderLegends);
});

const drawings = new DrawingManager(chart, chartEl, {
  onChange: (list) => save(`drawings:${state.symbol}`, list),
  onSelect: (d) => renderProps(d),
  onToolChange: () => renderTools(),
});
drawings.magnet = state.magnet;
drawings.stayInDrawMode = state.stayInDrawMode;
drawings.hidden = state.drawingsHidden;

function priceFormat(): PriceFormat {
  const precision = Math.min(Math.max(meta?.priceHint ?? 2, 0), 8);
  return { type: 'price', precision, minMove: 1 / 10 ** precision };
}

function createMainSeries(): ISeriesApi<SeriesType> {
  const common = { priceFormat: priceFormat(), priceLineVisible: true, lastValueVisible: true };
  switch (state.chartType) {
    case 'bars':
      return chart.addSeries(BarSeries, { ...common, upColor: UP, downColor: DOWN, thinBars: false }, 0);
    case 'line':
      return chart.addSeries(LineSeries, { ...common, color: '#2962ff', lineWidth: 2 }, 0);
    case 'area':
      return chart.addSeries(
        AreaSeries,
        { ...common, lineColor: '#2962ff', topColor: 'rgba(41,98,255,0.35)', bottomColor: 'rgba(41,98,255,0.02)', lineWidth: 2 },
        0,
      );
    case 'hollow':
      return chart.addSeries(
        CandlestickSeries,
        { ...common, upColor: 'rgba(0,0,0,0)', downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: true },
        0,
      );
    default:
      return chart.addSeries(
        CandlestickSeries,
        { ...common, upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN },
        0,
      );
  }
}

function seriesData(list: Bar[]) {
  if (state.chartType === 'line' || state.chartType === 'area') {
    return list.map((b) => ({ time: b.time as Time, value: b.close }));
  }
  return list.map((b) => ({ time: b.time as Time, open: b.open, high: b.high, low: b.low, close: b.close }));
}

function volumeData(list: Bar[]) {
  return list.map((b) => ({
    time: b.time as Time,
    value: b.volume,
    color: b.close >= b.open ? 'rgba(8,153,129,0.45)' : 'rgba(242,54,69,0.45)',
  }));
}

function applyScaleOptions() {
  mainSeries.priceScale().applyOptions({
    mode: state.log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
    scaleMargins: { top: 0.1, bottom: state.volume ? 0.2 : 0.08 },
  });
  volumeSeries.applyOptions({ visible: state.volume });
}

/** (Re)create the main price series – needed when the chart type changes. */
function rebuildMainSeries() {
  const old = mainSeries as ISeriesApi<SeriesType> | undefined;
  mainSeries = createMainSeries();
  if (old) chart.removeSeries(old);
  drawings.setSeries(mainSeries);
  applyScaleOptions();
  if (bars.length) mainSeries.setData(seriesData(displayBars));
  // re-add indicators so overlays are drawn on top of the new price series
  indicators.rebuild();
}

function setTimeScaleForInterval() {
  const intraday = INTERVALS.find((i) => i.value === state.interval)?.intraday ?? false;
  chart.applyOptions({ timeScale: { timeVisible: intraday, secondsVisible: false } });
}

// ============================================================================
// Data loading + live refresh
// ============================================================================
let loadController: AbortController | null = null;
let refreshTimer = 0;

async function loadData() {
  loadController?.abort();
  const ctrl = new AbortController();
  loadController = ctrl;
  $('loading').classList.remove('hidden');
  $('error').classList.add('hidden');
  const symbol = state.symbol;
  const interval = state.interval;
  try {
    const res = await fetchChart(symbol, interval, ctrl.signal);
    if (ctrl.signal.aborted) return;
    if (!res.bars.length) throw new Error(`No ${interval} data for ${symbol}`);
    meta = res.meta;
    if (meta.symbol && meta.symbol !== state.symbol) {
      state.symbol = meta.symbol.toUpperCase();
      saveState();
    }
    setBars(res.bars, false);
    // Dragging/zooming the price axis turns autoScale off. Without resetting it, the axis keeps
    // the previous symbol's price range and a $7 stock ends up far below the visible area.
    mainSeries.priceScale().applyOptions({ autoScale: true });
    const n = bars.length;
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 160), to: n + 12 });
    document.title = `${meta.symbol} ${formatLast()} · Lightweight Trading Chart`;
    scheduleRefresh();
  } catch (err) {
    if ((err as Error).name === 'AbortError') return;
    const el = $('error');
    el.textContent = `Could not load ${symbol}: ${(err as Error).message}`;
    el.classList.remove('hidden');
  } finally {
    if (loadController === ctrl) $('loading').classList.add('hidden');
  }
}

function setBars(newBars: Bar[], incremental: boolean) {
  const prev = displayBars;
  bars = newBars;
  displayBars = state.chartType === 'heikin' ? heikinAshi(bars) : bars;
  mainSeries.applyOptions({ priceFormat: priceFormat() });
  indicators.setMainPriceFormat(priceFormat());

  const canPatch =
    incremental && prev.length >= 2 && displayBars.length >= prev.length && displayBars[prev.length - 2]?.time === prev[prev.length - 2].time;
  if (canPatch) {
    // Only the last (live) bar changed or new bars were appended: update() keeps the user's scroll position.
    const main = seriesData(displayBars);
    const vol = volumeData(displayBars);
    for (let i = prev.length - 1; i < displayBars.length; i++) {
      mainSeries.update(main[i]);
      volumeSeries.update(vol[i]);
    }
  } else {
    mainSeries.setData(seriesData(displayBars));
    volumeSeries.setData(volumeData(displayBars));
  }
  indicators.setBars(bars);
  drawings.setBars(displayBars);
  renderLegends();
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  const intraday = INTERVALS.find((i) => i.value === state.interval)?.intraday ?? false;
  const ms = intraday ? 15_000 : 60_000;
  const live = $('live');
  live.classList.add('on');
  live.textContent = intraday ? 'Live · 15s' : 'Live · 60s';
  const symbol = state.symbol;
  const interval = state.interval;
  refreshTimer = window.setTimeout(async () => {
    if (document.visibilityState !== 'visible') return; // resumes via visibilitychange
    try {
      const res = await fetchChart(symbol, interval);
      if (symbol !== state.symbol || interval !== state.interval) return; // user switched meanwhile
      if (res.bars.length) {
        meta = res.meta;
        setBars(res.bars, true);
        document.title = `${meta.symbol} ${formatLast()} · Lightweight Trading Chart`;
      }
    } catch {
      /* keep the old data, try again next time */
    }
    if (symbol === state.symbol && interval === state.interval) scheduleRefresh();
  }, ms);
}

function formatLast() {
  const last = bars[bars.length - 1];
  return last ? mainSeries.priceFormatter().format(last.close) : '';
}

function changeSymbol(sym: string) {
  // allow cashtags like "$WYFI"
  sym = sym.trim().replace(/^\$+/, '').toUpperCase();
  if (!sym) return;
  state.symbol = sym;
  saveState();
  ($('symbol-input') as HTMLInputElement).value = sym;
  drawings.setDrawings(load<Drawing[]>(`drawings:${sym}`, []));
  void loadData();
}

function changeInterval(iv: Interval) {
  state.interval = iv;
  saveState();
  renderIntervals();
  setTimeScaleForInterval();
  void loadData();
}

// ============================================================================
// Legends (OHLC + one row per indicator, positioned at the top of each pane)
// ============================================================================
chart.subscribeCrosshairMove((param: MouseEventParams<Time>) => {
  if (param.logical == null || param.point == null) hoverIndex = null;
  else hoverIndex = Math.max(0, Math.min(displayBars.length - 1, Math.round(param.logical)));
  renderLegends();
});

new ResizeObserver(() => requestAnimationFrame(renderLegends)).observe(wrapEl);

function fmtPrice(v: number | null | undefined) {
  return v == null || !Number.isFinite(v) ? '—' : mainSeries.priceFormatter().format(v);
}

function paneTop(index: number): number {
  const el = chart.panes()[index]?.getHTMLElement();
  if (!el) return 0;
  return el.getBoundingClientRect().top - wrapEl.getBoundingClientRect().top;
}

function indicatorRow(inst: IndicatorInstance, index: number): HTMLElement {
  const def = INDICATOR_MAP.get(inst.type)!;
  const vals = indicators.valuesAt(inst.id, index);
  const fmt = (v: number | null) => {
    if (v == null || !Number.isFinite(v)) return '—';
    if (inst.type === 'obv') return formatCompact(v);
    return def.overlay ? fmtPrice(v) : v.toFixed(2);
  };
  return h(
    'div',
    { class: `legend-row${inst.visible ? '' : ' off'}` },
    h('span', { class: 'label' }, instanceLabel(inst)),
    h('span', { class: 'vals' }, ...vals.map((v) => h('span', { style: `color:${v.color}` }, fmt(v.value)))),
    h(
      'span',
      { class: 'actions' },
      h('button', { title: inst.visible ? 'Hide' : 'Show', html: inst.visible ? ICONS.eye : ICONS.eyeOff, onclick: () => indicators.toggleVisible(inst.id) }),
      h('button', { title: 'Settings', html: ICONS.gear, onclick: () => openIndicatorSettings(inst) }),
      h('button', { title: 'Remove', html: ICONS.close, onclick: () => indicators.remove(inst.id) }),
    ),
  );
}

function renderLegends() {
  legendLayer.innerHTML = '';
  if (!displayBars.length || !mainSeries) return;
  const idx = hoverIndex ?? displayBars.length - 1;
  const b = displayBars[idx];
  const prevClose = idx > 0 ? displayBars[idx - 1].close : b.open;
  const chg = b.close - prevClose;
  const pct = prevClose ? (chg / prevClose) * 100 : 0;
  const color = chg >= 0 ? UP : DOWN;
  const ivLabel = INTERVALS.find((i) => i.value === state.interval)?.label ?? state.interval;

  const main = h(
    'div',
    { class: 'legend', style: `top:${paneTop(0) + 8}px` },
    h(
      'div',
      { class: 'legend-title' },
      h('span', { class: 'sym' }, meta?.symbol ?? state.symbol),
      h('span', { class: 'meta' }, [meta?.name, ivLabel, meta?.exchange, meta?.currency].filter(Boolean).join(' · ')),
    ),
    h(
      'div',
      { class: 'ohlc', style: `color:${color}` },
      h('span', {}, h('b', {}, 'O'), fmtPrice(b.open)),
      h('span', {}, h('b', {}, 'H'), fmtPrice(b.high)),
      h('span', {}, h('b', {}, 'L'), fmtPrice(b.low)),
      h('span', {}, h('b', {}, 'C'), fmtPrice(b.close)),
      h('span', {}, `${chg >= 0 ? '+' : ''}${fmtPrice(chg)} (${chg >= 0 ? '+' : ''}${pct.toFixed(2)}%)`),
      state.volume ? h('span', { style: 'color:var(--muted)' }, h('b', {}, 'Vol'), formatCompact(bars[idx]?.volume ?? 0)) : null,
    ),
  );
  legendLayer.append(main);

  for (const built of indicators.getBuilt()) {
    const row = indicatorRow(built.inst, idx);
    if (built.paneIndex === 0) main.append(row);
    else {
      legendLayer.append(h('div', { class: 'legend', style: `top:${paneTop(built.paneIndex) + 4}px` }, row));
    }
  }
}

// ============================================================================
// Top bar: symbol search, intervals, chart type, toggles
// ============================================================================
const symbolInput = $<HTMLInputElement>('symbol-input');
const resultsEl = $('search-results');
let searchCtrl: AbortController | null = null;
let searchTimer = 0;
let results: SearchResult[] = [];
let activeResult = -1;

function renderResults() {
  resultsEl.innerHTML = '';
  if (!results.length) {
    resultsEl.append(h('div', { class: 'search-empty' }, 'Press Enter to load the symbol as typed'));
  }
  results.forEach((r, i) => {
    resultsEl.append(
      h(
        'div',
        {
          class: `search-item${i === activeResult ? ' active' : ''}`,
          onmousedown: ((e: Event) => {
            e.preventDefault();
            pickResult(r.symbol);
          }) as EventListener,
        },
        h('span', { class: 'sym' }, r.symbol),
        h('span', { class: 'name' }, r.name),
        h('span', { class: 'exch' }, [r.type, r.exchange].filter(Boolean).join(' · ')),
      ),
    );
  });
  resultsEl.classList.remove('hidden');
}

function pickResult(sym: string) {
  resultsEl.classList.add('hidden');
  symbolInput.blur();
  changeSymbol(sym);
}

symbolInput.addEventListener('input', () => {
  const q = symbolInput.value.trim();
  clearTimeout(searchTimer);
  if (!q) {
    resultsEl.classList.add('hidden');
    return;
  }
  searchTimer = window.setTimeout(async () => {
    searchCtrl?.abort();
    searchCtrl = new AbortController();
    try {
      results = await searchSymbols(q, searchCtrl.signal);
      activeResult = results.length ? 0 : -1;
      if (document.activeElement === symbolInput) renderResults();
    } catch {
      /* ignore */
    }
  }, 220);
});
symbolInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!results.length) return;
    activeResult = (activeResult + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
    renderResults();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const typed = symbolInput.value.trim().toUpperCase();
    const pick = results[activeResult];
    // prefer an exact match with what was typed, otherwise the highlighted result
    pickResult(results.some((r) => r.symbol === typed) ? typed : pick?.symbol ?? typed);
  } else if (e.key === 'Escape') {
    symbolInput.value = state.symbol;
    symbolInput.blur();
  }
});
symbolInput.addEventListener('focus', () => symbolInput.select());
symbolInput.addEventListener('blur', () => {
  resultsEl.classList.add('hidden');
  if (!symbolInput.value.trim()) symbolInput.value = state.symbol;
});

// Typing a letter anywhere jumps into the symbol search (like TradingView).
window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('input, textarea, select, .modal')) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '/') {
    e.preventDefault();
    openIndicatorPicker();
  } else if (/^[a-z0-9^]$/i.test(e.key)) {
    symbolInput.focus();
    symbolInput.value = '';
  }
});

function renderIntervals() {
  const el = $('intervals');
  el.innerHTML = '';
  for (const iv of INTERVALS) {
    el.append(
      h('button', { class: `interval-btn${iv.value === state.interval ? ' active' : ''}`, onclick: () => changeInterval(iv.value) }, iv.label),
    );
  }
}

const chartTypeSel = $<HTMLSelectElement>('chart-type');
for (const ct of CHART_TYPES) chartTypeSel.append(h('option', { value: ct.value }, ct.label));
chartTypeSel.value = state.chartType;
chartTypeSel.addEventListener('change', () => {
  state.chartType = chartTypeSel.value as ChartType;
  saveState();
  displayBars = state.chartType === 'heikin' ? heikinAshi(bars) : bars;
  rebuildMainSeries();
  if (bars.length) {
    volumeSeries.setData(volumeData(displayBars));
    drawings.setBars(displayBars);
  }
  chartTypeSel.blur();
});

function syncToggles() {
  $('btn-volume').classList.toggle('active', state.volume);
  $('btn-log').classList.toggle('active', state.log);
}
$('btn-volume').addEventListener('click', () => {
  state.volume = !state.volume;
  saveState();
  syncToggles();
  applyScaleOptions();
  renderLegends();
});
$('btn-log').addEventListener('click', () => {
  state.log = !state.log;
  saveState();
  syncToggles();
  applyScaleOptions();
});
$('btn-fit').addEventListener('click', () => {
  const n = displayBars.length;
  chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 160), to: n + 12 });
  chart.priceScale('right', 0).applyOptions({ autoScale: true });
});
$('btn-screenshot').addEventListener('click', () => {
  const canvas = chart.takeScreenshot(true, false);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const a = h('a', { href: URL.createObjectURL(blob), download: `${state.symbol}-${state.interval}.png` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
});
$('btn-indicators').addEventListener('click', () => openIndicatorPicker());

// ============================================================================
// Indicator dialogs
// ============================================================================
function openIndicatorPicker() {
  const search = h('input', { type: 'search', placeholder: 'Search indicators…' }) as HTMLInputElement;
  const list = h('div', { class: 'ind-list' });
  const render = () => {
    const q = search.value.toLowerCase();
    list.innerHTML = '';
    for (const def of INDICATORS) {
      if (q && !`${def.name} ${def.short} ${def.description}`.toLowerCase().includes(q)) continue;
      list.append(
        h(
          'div',
          {
            class: 'ind-item',
            onclick: () => {
              indicators.add(def.type);
              toast(`${def.name} added`);
            },
          },
          h('span', { class: 'short' }, def.short),
          h('div', {}, h('div', {}, def.name), h('div', { class: 'desc' }, def.description)),
          h('span', { class: 'tag' }, def.overlay ? 'overlay' : 'pane'),
        ),
      );
    }
  };
  search.addEventListener('input', render);
  render();
  openModal('Indicators', h('div', {}, search, list));
  setTimeout(() => search.focus(), 0);
}

function openIndicatorSettings(inst: IndicatorInstance) {
  const def = INDICATOR_MAP.get(inst.type)!;
  const inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
  const colorInputs = new Map<string, HTMLInputElement>();
  const grid = h('div', { class: 'form-grid' });

  if (def.params.length) grid.append(h('h4', {}, 'Inputs'));
  for (const p of def.params) {
    let input: HTMLInputElement | HTMLSelectElement;
    if (p.type === 'source') {
      input = h('select', {}, ...SOURCES.map((s) => h('option', { value: s }, s))) as HTMLSelectElement;
      input.value = String(inst.params[p.key]);
    } else {
      input = h('input', { type: 'number', min: p.min, max: p.max, step: p.step ?? 1, value: String(inst.params[p.key]) }) as HTMLInputElement;
    }
    inputs.set(p.key, input);
    grid.append(h('label', {}, p.label), input);
  }
  grid.append(h('h4', {}, 'Style'));
  for (const o of def.outputs) {
    const c = h('input', { type: 'color', value: inst.colors[o.key] ?? o.color }) as HTMLInputElement;
    colorInputs.set(o.key, c);
    grid.append(h('label', {}, o.label), c);
  }

  const apply = () => {
    const params: Record<string, number | Source> = {};
    for (const p of def.params) {
      const raw = inputs.get(p.key)!.value;
      if (p.type === 'source') params[p.key] = raw as Source;
      else {
        let v = Number(raw);
        if (!Number.isFinite(v)) v = Number(p.default);
        if (p.min != null) v = Math.max(p.min, v);
        if (p.max != null) v = Math.min(p.max, v);
        params[p.key] = v;
      }
    }
    const colors: Record<string, string> = {};
    colorInputs.forEach((el, k) => (colors[k] = el.value));
    indicators.update(inst.id, { params, colors });
    closeModal();
  };
  const reset = () => {
    const fresh = createInstance(inst.type);
    for (const p of def.params) inputs.get(p.key)!.value = String(defaultParams(def)[p.key]);
    colorInputs.forEach((el, k) => (el.value = fresh.colors[k]));
  };
  grid.addEventListener('keydown', (e) => (e as KeyboardEvent).key === 'Enter' && apply());

  openModal(
    `${def.name} settings`,
    grid,
    h(
      'div',
      { style: 'display:flex;gap:8px;width:100%' },
      h('button', { class: 'btn ghost', onclick: reset }, 'Defaults'),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn ghost', onclick: () => closeModal() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: apply }, 'OK'),
    ),
  );
}

// ============================================================================
// Drawing toolbar (left) + properties bar for the selected drawing
// ============================================================================
function renderTools() {
  const el = $('tools');
  el.innerHTML = '';
  for (const t of TOOLS) {
    const key = t.key ? (t.key === 'Escape' ? ' (Esc)' : ` (Alt+${t.key.toUpperCase()})`) : '';
    el.append(
      h('button', {
        class: `tool-btn${drawings.tool === t.type ? ' active' : ''}`,
        title: t.label + key,
        html: t.icon,
        onclick: () => drawings.setTool(drawings.tool === t.type && t.type !== 'cursor' ? 'cursor' : (t.type as Tool)),
      }),
    );
    if (t.type === 'cursor' || t.type === 'arrow' || t.type === 'channel' || t.type === 'measure') el.append(h('div', { class: 'tool-sep' }));
  }
  el.append(h('div', { class: 'tool-sep' }));
  el.append(
    h('button', {
      class: `tool-btn${state.magnet ? ' active' : ''}`,
      title: 'Magnet mode – snap to open/high/low/close',
      html: ICONS.magnet,
      onclick: () => {
        state.magnet = drawings.magnet = !state.magnet;
        saveState();
        renderTools();
      },
    }),
    h('button', {
      class: `tool-btn${state.stayInDrawMode ? ' active' : ''}`,
      title: 'Stay in drawing mode',
      html: ICONS.lock,
      onclick: () => {
        state.stayInDrawMode = drawings.stayInDrawMode = !state.stayInDrawMode;
        saveState();
        renderTools();
      },
    }),
    h('button', {
      class: `tool-btn${state.drawingsHidden ? ' active' : ''}`,
      title: state.drawingsHidden ? 'Show drawings' : 'Hide drawings',
      html: (state.drawingsHidden ? ICONS.eyeOff : ICONS.eye).replace(/15/g, '20'),
      onclick: () => {
        state.drawingsHidden = !state.drawingsHidden;
        drawings.setHidden(state.drawingsHidden);
        saveState();
        renderTools();
      },
    }),
    h('button', { class: 'tool-btn', title: 'Undo (Ctrl+Z)', html: ICONS.undo, onclick: () => drawings.undo() }),
    h('button', {
      class: 'tool-btn',
      title: 'Remove all drawings',
      html: ICONS.trash,
      onclick: () => {
        if (drawings.drawings.length && confirm(`Remove all ${drawings.drawings.length} drawings on ${state.symbol}?`)) drawings.removeAll();
      },
    }),
  );
}

function renderProps(d: Drawing | null) {
  const el = $('props');
  el.innerHTML = '';
  if (!d) {
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  for (const c of PALETTE) {
    el.append(
      h('button', {
        class: `swatch${d.color.toLowerCase() === c ? ' active' : ''}`,
        style: `background:${c}`,
        title: c,
        onclick: () => drawings.updateSelected({ color: c }),
      }),
    );
  }
  const custom = h('input', { type: 'color', value: d.color, title: 'Custom color' }) as HTMLInputElement;
  custom.addEventListener('change', () => drawings.updateSelected({ color: custom.value }));
  el.append(custom);

  if (d.type !== 'text' && d.type !== 'fib' && d.type !== 'measure') {
    const width = h('select', { title: 'Line width' }, ...[1, 2, 3, 4].map((w) => h('option', { value: w }, `${w}px`))) as HTMLSelectElement;
    width.value = String(d.width);
    width.addEventListener('change', () => drawings.updateSelected({ width: Number(width.value) }));
    const dash = h('select', { title: 'Line style' }, ...['solid', 'dashed', 'dotted'].map((s) => h('option', { value: s }, s))) as HTMLSelectElement;
    dash.value = d.dash;
    dash.addEventListener('change', () => drawings.updateSelected({ dash: dash.value as LineDash }));
    el.append(width, dash);
  }
  if (d.type === 'text') {
    const size = h('select', { title: 'Font size' }, ...[10, 12, 14, 18, 24, 32].map((s) => h('option', { value: s }, `${s}px`))) as HTMLSelectElement;
    size.value = String(d.fontSize ?? 14);
    size.addEventListener('change', () => drawings.updateSelected({ fontSize: Number(size.value) }));
    el.append(
      size,
      h('button', {
        class: 'btn',
        title: 'Edit text',
        html: ICONS.edit,
        onclick: () => {
          const text = prompt('Text:', d.text ?? '');
          if (text) drawings.updateSelected({ text });
        },
      }),
    );
  }
  el.append(h('button', { class: 'btn danger', title: 'Delete (Del)', onclick: () => drawings.deleteSelected() }, icon(ICONS.trash)));
}

// ============================================================================
// Boot
// ============================================================================
symbolInput.value = state.symbol;
renderIntervals();
renderTools();
syncToggles();
setTimeScaleForInterval();

// Read saved indicators BEFORE the first rebuild (rebuild persists the current list).
const savedIndicators = load<IndicatorInstance[] | null>('indicators', null);
rebuildMainSeries();
if (savedIndicators) indicators.setInstances(savedIndicators);
else {
  const ema20 = createInstance('ema');
  ema20.params.length = 20;
  ema20.colors.ma = '#f5a623';
  const ema50 = createInstance('ema');
  indicators.setInstances([ema20, ema50, createInstance('rsi')]);
}

drawings.setDrawings(load<Drawing[]>(`drawings:${state.symbol}`, []));
void loadData();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && bars.length) scheduleRefresh();
});
