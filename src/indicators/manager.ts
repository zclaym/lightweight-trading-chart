// Creates/removes the chart series for the active indicators. Overlay indicators live in
// pane 0 (price chart); oscillators each get their own pane below.
import {
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineData,
  type HistogramData,
  type PriceFormat,
  type Time,
  type WhitespaceData,
} from 'lightweight-charts';
import type { Bar } from '../types';
import { INDICATOR_MAP, defaultParams, type IndicatorDef, type Source } from './registry';

export interface IndicatorInstance {
  id: string;
  type: string;
  params: Record<string, number | Source>;
  colors: Record<string, string>;
  visible: boolean;
}

interface Built {
  inst: IndicatorInstance;
  def: IndicatorDef;
  paneIndex: number;
  series: Map<string, ISeriesApi<'Line' | 'Histogram'>>;
  levels: IPriceLine[];
  /** last computed values per output key (aligned with bars) */
  values: Map<string, (number | null)[]>;
}

const OSC_PANE_HEIGHT = 130;

export function createInstance(type: string): IndicatorInstance {
  const def = INDICATOR_MAP.get(type);
  if (!def) throw new Error(`Unknown indicator ${type}`);
  return {
    id: Math.random().toString(36).slice(2, 10),
    type,
    params: defaultParams(def),
    colors: Object.fromEntries(def.outputs.map((o) => [o.key, o.color])),
    visible: true,
  };
}

export function instanceLabel(inst: IndicatorInstance): string {
  const def = INDICATOR_MAP.get(inst.type);
  if (!def) return inst.type;
  const args = def.params
    .map((p) => inst.params[p.key])
    .filter((v) => v !== 'close')
    .join(', ');
  return args ? `${def.short} ${args}` : def.short;
}

export class IndicatorManager {
  instances: IndicatorInstance[] = [];
  private built: Built[] = [];
  private bars: Bar[] = [];
  private mainPriceFormat: PriceFormat = { type: 'price', precision: 2, minMove: 0.01 };

  constructor(private chart: IChartApi, private onChange: () => void) {}

  setInstances(list: IndicatorInstance[]) {
    // Drop unknown types (e.g. from old saved state) and fill in new params/colors.
    this.instances = list
      .filter((i) => INDICATOR_MAP.has(i.type))
      .map((i) => {
        const def = INDICATOR_MAP.get(i.type)!;
        return {
          ...i,
          params: { ...defaultParams(def), ...i.params },
          colors: { ...Object.fromEntries(def.outputs.map((o) => [o.key, o.color])), ...i.colors },
        };
      });
    this.rebuild();
  }

  setMainPriceFormat(pf: PriceFormat) {
    this.mainPriceFormat = pf;
    for (const b of this.built) {
      if (b.def.overlay) b.series.forEach((s) => s.applyOptions({ priceFormat: pf }));
    }
  }

  add(type: string) {
    this.instances.push(createInstance(type));
    this.rebuild();
  }

  remove(id: string) {
    this.instances = this.instances.filter((i) => i.id !== id);
    this.rebuild();
  }

  update(id: string, patch: Partial<IndicatorInstance>) {
    const inst = this.instances.find((i) => i.id === id);
    if (!inst) return;
    Object.assign(inst, patch);
    this.rebuild();
  }

  toggleVisible(id: string) {
    const inst = this.instances.find((i) => i.id === id);
    if (!inst) return;
    inst.visible = !inst.visible;
    const b = this.built.find((x) => x.inst.id === id);
    b?.series.forEach((s) => s.applyOptions({ visible: inst.visible }));
    this.onChange();
  }

  /** New data (symbol/interval change or live refresh): recompute every indicator. */
  setBars(bars: Bar[]) {
    this.bars = bars;
    for (const b of this.built) this.fill(b);
  }

  getBuilt(): readonly Built[] {
    return this.built;
  }

  /** Values of an instance at a given bar index, for the legend. */
  valuesAt(id: string, index: number): { key: string; label: string; value: number | null; color: string }[] {
    const b = this.built.find((x) => x.inst.id === id);
    if (!b) return [];
    return b.def.outputs.map((o) => {
      const v = b.values.get(o.key)?.[index] ?? null;
      return { key: o.key, label: o.label, value: v, color: b.inst.colors[o.key] ?? o.color };
    });
  }

  private teardown() {
    for (const b of this.built) {
      b.series.forEach((s) => this.chart.removeSeries(s));
    }
    this.built = [];
    // Remove now-empty indicator panes (never pane 0 – that's the price chart).
    const panes = this.chart.panes();
    for (let i = panes.length - 1; i >= 1; i--) {
      if (this.chart.panes()[i]?.getSeries().length === 0) this.chart.removePane(i);
    }
  }

  rebuild() {
    this.teardown();
    let nextPane = this.chart.panes().length;
    for (const inst of this.instances) {
      const def = INDICATOR_MAP.get(inst.type)!;
      const paneIndex = def.overlay ? 0 : nextPane++;
      const series = new Map<string, ISeriesApi<'Line' | 'Histogram'>>();
      const pf: PriceFormat = def.overlay
        ? this.mainPriceFormat
        : def.type === 'obv'
          ? { type: 'volume', precision: 0, minMove: 1 }
          : { type: 'price', precision: 2, minMove: 0.01 };

      for (const o of def.outputs) {
        const color = inst.colors[o.key] ?? o.color;
        const common = { priceFormat: pf, visible: inst.visible, lastValueVisible: true, priceLineVisible: false };
        const s =
          o.kind === 'histogram'
            ? this.chart.addSeries(HistogramSeries, { ...common, color }, paneIndex)
            : this.chart.addSeries(
                LineSeries,
                { ...common, color, lineWidth: (o.lineWidth ?? 2) as 1 | 2 | 3 | 4, crosshairMarkerVisible: false },
                paneIndex,
              );
        series.set(o.key, s as ISeriesApi<'Line' | 'Histogram'>);
      }

      const levels: IPriceLine[] = [];
      const first = series.values().next().value;
      if (first && def.levels) {
        for (const lv of def.levels) {
          levels.push(
            first.createPriceLine({
              price: lv,
              color: 'rgba(160,170,190,0.45)',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: false,
            }),
          );
        }
      }

      const b: Built = { inst, def, paneIndex, series, levels, values: new Map() };
      this.built.push(b);
      this.fill(b);
    }

    const panes = this.chart.panes();
    for (let i = 1; i < panes.length; i++) panes[i].setHeight(OSC_PANE_HEIGHT);
    this.onChange();
  }

  private fill(b: Built) {
    const bars = this.bars;
    const outputs = b.def.compute(bars, b.inst.params);
    for (const out of outputs) {
      const s = b.series.get(out.key);
      if (!s) continue;
      b.values.set(out.key, out.values);
      const data: (LineData | HistogramData | WhitespaceData)[] = bars.map((bar, i) => {
        const v = out.values[i];
        const time = bar.time as Time;
        if (v == null || !Number.isFinite(v)) return { time };
        const color = out.colors?.[i];
        return color ? { time, value: v, color } : { time, value: v };
      });
      s.setData(data);
    }
  }
}
