// Drawing state + mouse/keyboard interaction (create, select, drag, delete, undo).
import type { IChartApi, ISeriesApi, Logical, SeriesType } from 'lightweight-charts';
import type { Bar } from '../types';
import { computeGeometry, hitHandle, hitShape, type DrawingGeometry, type Projector } from './geometry';
import { DrawingsPrimitive, type DrawingSource } from './primitive';
import { DEFAULT_COLORS, TOOL_MAP, TOOLS, type Anchor, type Drawing, type DrawingType, type Tool } from './types';

export interface DrawingCallbacks {
  onChange(drawings: Drawing[]): void;
  onSelect(drawing: Drawing | null): void;
  onToolChange(tool: Tool): void;
}

interface Creating {
  d: Drawing;
  placed: number;
  downX: number;
  downY: number;
}

interface Drag {
  id: string;
  handle: number;
  startL: number;
  startP: number;
  orig: Drawing;
  snapshot: string;
  moved: boolean;
}

const uid = () => Math.random().toString(36).slice(2, 10);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const MAX_UNDO = 100;

export class DrawingManager implements DrawingSource {
  drawings: Drawing[] = [];
  tool: Tool = 'cursor';
  magnet = false;
  stayInDrawMode = false;
  hidden = false;

  private series: ISeriesApi<SeriesType> | null = null;
  private primitive: DrawingsPrimitive;
  private bars: Bar[] = [];
  private times: number[] = [];
  private step = 86400;

  private selectedId: string | null = null;
  private hoverId: string | null = null;
  private creating: Creating | null = null;
  private brushing = false;
  private drag: Drag | null = null;
  private capturing = false;
  private undoStack: string[] = [];
  private redoStack: string[] = [];

  constructor(private chart: IChartApi, private host: HTMLElement, private cb: DrawingCallbacks) {
    this.primitive = new DrawingsPrimitive(this);
    host.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    host.addEventListener('mousedown', this.swallow, { capture: true });
    host.addEventListener('touchstart', this.swallow, { capture: true, passive: false });
    host.addEventListener('dblclick', this.onDblClick);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
  }

  // ------------------------------------------------------------------ public API

  setSeries(series: ISeriesApi<SeriesType>) {
    if (this.series) {
      try {
        this.series.detachPrimitive(this.primitive);
      } catch {
        /* series already removed */
      }
    }
    this.series = series;
    series.attachPrimitive(this.primitive);
  }

  setBars(bars: Bar[]) {
    this.bars = bars;
    this.times = bars.map((b) => b.time);
    const diffs: number[] = [];
    for (let i = Math.max(1, bars.length - 60); i < bars.length; i++) diffs.push(bars[i].time - bars[i - 1].time);
    diffs.sort((a, b) => a - b);
    this.step = diffs.length ? diffs[Math.floor(diffs.length / 2)] : 86400;
    this.redraw();
  }

  setDrawings(list: Drawing[]) {
    this.drawings = clone(list);
    this.creating = null;
    this.drag = null;
    this.undoStack = [];
    this.redoStack = [];
    this.select(null);
    this.redraw();
  }

  setTool(tool: Tool) {
    this.tool = tool;
    this.creating = null;
    this.brushing = false;
    this.host.classList.toggle('drawing-mode', tool !== 'cursor');
    this.cb.onToolChange(tool);
    this.redraw();
  }

  setHidden(hidden: boolean) {
    this.hidden = hidden;
    if (hidden) this.select(null);
    this.redraw();
  }

  getSelected(): Drawing | null {
    return this.drawings.find((d) => d.id === this.selectedId) ?? null;
  }

  updateSelected(patch: Partial<Drawing>) {
    const d = this.getSelected();
    if (!d) return;
    this.pushUndo();
    Object.assign(d, patch);
    this.changed();
  }

  deleteSelected() {
    if (!this.selectedId) return;
    this.pushUndo();
    this.drawings = this.drawings.filter((d) => d.id !== this.selectedId);
    this.select(null);
    this.changed();
  }

  removeAll() {
    if (!this.drawings.length) return;
    this.pushUndo();
    this.drawings = [];
    this.select(null);
    this.changed();
  }

  undo() {
    const prev = this.undoStack.pop();
    if (prev == null) return;
    this.redoStack.push(JSON.stringify(this.drawings));
    this.drawings = JSON.parse(prev);
    if (!this.getSelected()) this.select(null);
    this.changed();
  }

  redo() {
    const next = this.redoStack.pop();
    if (next == null) return;
    this.undoStack.push(JSON.stringify(this.drawings));
    this.drawings = JSON.parse(next);
    if (!this.getSelected()) this.select(null);
    this.changed();
  }

  redraw() {
    this.primitive.requestUpdate();
  }

  // ------------------------------------------------------------------ DrawingSource (used by renderer)

  renderList(width: number, height: number) {
    if (this.hidden || !this.series) return [];
    const P = this.projector(width, height);
    const out: { geom: DrawingGeometry; selected: boolean; hovered: boolean }[] = [];
    const list = this.creating ? [...this.drawings, this.creating.d] : this.drawings;
    for (const d of list) {
      const geom = computeGeometry(d, P);
      if (geom) out.push({ geom, selected: d.id === this.selectedId || d === this.creating?.d, hovered: d.id === this.hoverId });
    }
    return out;
  }

  axisLabels() {
    if (this.hidden || !this.series) return [];
    const out: { y: number; text: string; color: string }[] = [];
    const add = (p: number, color: string) => {
      const y = this.series!.priceToCoordinate(p);
      if (y != null) out.push({ y, text: this.formatPrice(p), color });
    };
    for (const d of this.drawings) {
      if (d.type === 'hline' || d.type === 'hray') add(d.points[0].p, d.color);
    }
    const sel = this.getSelected() ?? this.creating?.d;
    if (sel && sel.type !== 'hline' && sel.type !== 'hray' && sel.type !== 'vline' && sel.type !== 'brush') {
      for (const pt of sel.points) add(pt.p, '#2962ff');
    }
    return out;
  }

  // ------------------------------------------------------------------ coordinate conversion

  private timeToLogical(t: number): number | null {
    const T = this.times;
    const n = T.length;
    if (!n) return null;
    if (t <= T[0]) return (t - T[0]) / this.step;
    if (t >= T[n - 1]) return n - 1 + (t - T[n - 1]) / this.step;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (T[mid] <= t) lo = mid;
      else hi = mid;
    }
    return lo + (t - T[lo]) / (T[hi] - T[lo]);
  }

  private logicalToTime(l: number): number {
    const T = this.times;
    const n = T.length;
    if (!n) return 0;
    if (l <= 0) return Math.round(T[0] + l * this.step);
    if (l >= n - 1) return Math.round(T[n - 1] + (l - (n - 1)) * this.step);
    const i = Math.floor(l);
    return Math.round(T[i] + (l - i) * (T[i + 1] - T[i]));
  }

  private formatPrice(p: number): string {
    return this.series ? this.series.priceFormatter().format(p) : p.toFixed(2);
  }

  private projector(width: number, height: number): Projector {
    const ts = this.chart.timeScale();
    const s = this.series!;
    return {
      width,
      height,
      x: (t) => {
        const l = this.timeToLogical(t);
        return l == null ? null : ts.logicalToCoordinate(l as Logical);
      },
      y: (p) => s.priceToCoordinate(p),
      formatPrice: (p) => this.formatPrice(p),
      barsBetween: (t0, t1) => (this.timeToLogical(t1) ?? 0) - (this.timeToLogical(t0) ?? 0),
    };
  }

  private paneSize() {
    return { width: this.chart.timeScale().width(), height: this.chart.panes()[0]?.getHeight() ?? 0 };
  }

  private local(e: MouseEvent) {
    const r = this.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private inPane(x: number, y: number) {
    const { width, height } = this.paneSize();
    return x >= 0 && y >= 0 && x < width && y < height;
  }

  /** Mouse position -> anchor. `snap` rounds to the nearest bar; magnet snaps to O/H/L/C. */
  private anchorAt(x: number, y: number, snap: boolean): Anchor | null {
    if (!this.series) return null;
    let l = this.chart.timeScale().coordinateToLogical(x) as number | null;
    let p = this.series.coordinateToPrice(y) as number | null;
    if (l == null || p == null) return null;
    if (snap) l = Math.round(l);
    if (snap && this.magnet) {
      const bar = this.bars[l];
      if (bar) {
        let best = p, bestDist = Infinity;
        for (const v of [bar.open, bar.high, bar.low, bar.close]) {
          const vy = this.series.priceToCoordinate(v);
          if (vy == null) continue;
          const dist = Math.abs(vy - y);
          if (dist < bestDist) { bestDist = dist; best = v; }
        }
        p = best;
      }
    }
    return { t: this.logicalToTime(l), p };
  }

  private hitTest(x: number, y: number): { d: Drawing; handle: number } | null {
    if (this.hidden) return null;
    const { width, height } = this.paneSize();
    const P = this.projector(width, height);
    // selected drawing first (so its handles win), then top-most first
    const order = [...this.drawings].reverse().sort((a, b) => Number(b.id === this.selectedId) - Number(a.id === this.selectedId));
    for (const d of order) {
      const g = computeGeometry(d, P);
      if (!g) continue;
      if (d.id === this.selectedId || d.id === this.hoverId) {
        const h = hitHandle(g, x, y);
        if (h >= 0) return { d, handle: d.type === 'brush' ? -1 : h };
      }
      if (hitShape(g, x, y)) return { d, handle: -1 };
    }
    return null;
  }

  // ------------------------------------------------------------------ helpers

  private newDrawing(type: DrawingType, points: Anchor[]): Drawing {
    return {
      id: uid(),
      type,
      points,
      color: DEFAULT_COLORS[type] ?? '#2962ff',
      width: type === 'brush' ? 2 : type === 'text' ? 1 : 2,
      dash: 'solid',
      ...(type === 'text' ? { text: 'Text', fontSize: 14 } : {}),
    };
  }

  private select(id: string | null) {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.cb.onSelect(this.getSelected());
    this.redraw();
  }

  private pushUndo(snapshot = JSON.stringify(this.drawings)) {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
  }

  private changed() {
    this.cb.onChange(this.drawings);
    this.cb.onSelect(this.getSelected());
    this.redraw();
  }

  private beginCapture(e: PointerEvent) {
    this.capturing = true;
    e.stopPropagation();
    e.preventDefault(); // also suppresses the compatibility mousedown
    this.chart.applyOptions({ handleScroll: false, handleScale: false });
  }

  private endCapture() {
    if (!this.capturing) return;
    this.capturing = false;
    this.chart.applyOptions({ handleScroll: true, handleScale: true });
  }

  private swallow = (e: Event) => {
    if (this.capturing) {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    }
  };

  private finishCreate() {
    const c = this.creating;
    if (!c) return;
    this.creating = null;
    const d = c.d;
    if (d.type === 'text') {
      const text = window.prompt('Text:', d.text ?? '');
      if (!text) { this.redraw(); return; }
      d.text = text;
    }
    if (d.type === 'brush' && d.points.length < 2) { this.redraw(); return; }
    this.pushUndo();
    this.drawings.push(d);
    this.selectedId = d.id;
    if (!this.stayInDrawMode) this.setTool('cursor');
    this.changed();
  }

  // ------------------------------------------------------------------ event handlers

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !this.series) return;
    const { x, y } = this.local(e);
    if (!this.inPane(x, y)) return;

    if (this.tool !== 'cursor') {
      this.beginCapture(e);
      if (this.hidden) this.setHidden(false);
      const isBrush = this.tool === 'brush';
      const a = this.anchorAt(x, y, !isBrush);
      if (!a) return;
      if (isBrush) {
        this.creating = { d: this.newDrawing('brush', [a]), placed: 1, downX: x, downY: y };
        this.brushing = true;
        this.redraw();
        return;
      }
      const need = TOOL_MAP.get(this.tool)!.points;
      if (!this.creating) {
        const pts = Array.from({ length: need }, () => ({ ...a }));
        this.creating = { d: this.newDrawing(this.tool, pts), placed: 1, downX: x, downY: y };
        if (need === 1) this.finishCreate();
      } else {
        const c = this.creating;
        for (let i = c.placed; i < need; i++) c.d.points[i] = { ...a };
        c.placed++;
        c.downX = x;
        c.downY = y;
        if (c.placed >= need) this.finishCreate();
      }
      this.redraw();
      return;
    }

    const hit = this.hitTest(x, y);
    if (!hit) {
      this.select(null);
      return;
    }
    this.beginCapture(e);
    this.select(hit.d.id);
    const l = this.chart.timeScale().coordinateToLogical(x) ?? 0;
    const p = this.series.coordinateToPrice(y) ?? 0;
    this.drag = { id: hit.d.id, handle: hit.handle, startL: l, startP: p, orig: clone(hit.d), snapshot: JSON.stringify(this.drawings), moved: false };
    this.host.classList.add('dragging');
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.series) return;
    const { x, y } = this.local(e);

    if (this.creating) {
      const c = this.creating;
      if (this.brushing) {
        const a = this.anchorAt(x, y, false);
        const last = c.d.points[c.d.points.length - 1];
        const lx = this.projector(0, 0).x(last.t);
        const ly = this.series.priceToCoordinate(last.p);
        if (a && (lx == null || ly == null || Math.hypot(lx - x, ly - y) > 2)) c.d.points.push(a);
      } else {
        const a = this.anchorAt(x, y, true);
        if (a) for (let i = c.placed; i < c.d.points.length; i++) c.d.points[i] = { ...a };
      }
      this.redraw();
      return;
    }

    if (this.drag) {
      this.applyDrag(x, y);
      return;
    }

    if (this.tool !== 'cursor' || this.capturing) return;
    const over = this.inPane(x, y) && e.target instanceof Node && this.host.contains(e.target);
    const hit = over ? this.hitTest(x, y) : null;
    const id = hit?.d.id ?? null;
    this.host.classList.toggle('hover-drawing', !!hit && hit.handle < 0);
    this.host.classList.toggle('hover-handle', !!hit && hit.handle >= 0);
    if (id !== this.hoverId) {
      this.hoverId = id;
      this.redraw();
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    const { x, y } = this.local(e);
    if (this.brushing) {
      this.brushing = false;
      this.finishCreate();
    } else if (this.creating && this.creating.placed === 1 && Math.hypot(x - this.creating.downX, y - this.creating.downY) > 6) {
      // click-and-drag creation: release = second point
      const c = this.creating;
      const a = this.anchorAt(x, y, true);
      if (a) {
        for (let i = 1; i < c.d.points.length; i++) c.d.points[i] = { ...a };
        c.placed = 2;
        if (c.d.points.length <= 2) this.finishCreate();
      }
    }
    if (this.drag) {
      if (this.drag.moved) {
        this.pushUndo(this.drag.snapshot);
        this.changed();
      }
      this.drag = null;
      this.host.classList.remove('dragging');
    }
    this.endCapture();
  };

  private applyDrag(x: number, y: number) {
    const drag = this.drag!;
    const d = this.drawings.find((v) => v.id === drag.id);
    if (!d || !this.series) return;
    const o = drag.orig;

    if (drag.handle >= 0) {
      const a = this.anchorAt(x, y, true);
      if (!a) return;
      const pts = clone(o.points);
      if (d.type === 'hline') pts[0].p = a.p;
      else if (d.type === 'vline') pts[0].t = a.t;
      else if (d.type === 'rect' && drag.handle >= 2) {
        if (drag.handle === 2) { pts[0].t = a.t; pts[1].p = a.p; }
        else { pts[1].t = a.t; pts[0].p = a.p; }
      } else pts[drag.handle] = a;
      d.points = pts;
    } else {
      const l = this.chart.timeScale().coordinateToLogical(x);
      const p = this.series.coordinateToPrice(y);
      if (l == null || p == null) return;
      let dl = l - drag.startL;
      if (d.type !== 'brush') dl = Math.round(dl);
      const dp = p - drag.startP;
      d.points = o.points.map((pt) => ({
        t: d.type === 'hline' ? pt.t : this.logicalToTime((this.timeToLogical(pt.t) ?? 0) + dl),
        p: d.type === 'vline' ? pt.p : pt.p + dp,
      }));
    }
    drag.moved = true;
    this.redraw();
  }

  private onDblClick = (e: MouseEvent) => {
    const { x, y } = this.local(e);
    const hit = this.hitTest(x, y);
    if (hit?.d.type === 'text') {
      const text = window.prompt('Text:', hit.d.text ?? '');
      if (text) {
        this.selectedId = hit.d.id;
        this.updateSelected({ text });
      }
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.redo();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selectedId) {
        e.preventDefault();
        this.deleteSelected();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (this.creating) { this.creating = null; this.brushing = false; this.redraw(); }
      else if (this.tool !== 'cursor') this.setTool('cursor');
      else this.select(null);
      return;
    }
    if (e.altKey && !mod) {
      const tool = TOOLS.find((tl) => tl.key && tl.key.length === 1 && tl.key === e.key.toLowerCase());
      // Alt+key can produce special characters on some layouts, so also check e.code
      const byCode = TOOLS.find((tl) => tl.key && tl.key.length === 1 && e.code === `Key${tl.key.toUpperCase()}`);
      const pick = tool ?? byCode;
      if (pick) {
        e.preventDefault();
        this.setTool(pick.type);
      }
    }
  };
}
