// Turns a Drawing (time/price anchors) into screen-space shapes. The same shapes are used
// for rendering (renderer.ts) and for hit testing (manager.ts), so what you see is what you click.
import { FIB_LEVELS, type Drawing, type LineDash } from './types';

export interface Projector {
  x(t: number): number | null;
  y(p: number): number | null;
  width: number;
  height: number;
  formatPrice(p: number): string;
  /** number of bars between two times (can be fractional / negative) */
  barsBetween(t0: number, t1: number): number;
}

export type Shape =
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width: number; dash: LineDash; arrow?: boolean; hit?: boolean }
  | { kind: 'poly'; pts: [number, number][]; color: string; width: number; dash: LineDash }
  | { kind: 'fill'; pts: [number, number][]; fill: string; hit?: boolean }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; width?: number; dash?: LineDash; hit?: boolean }
  | { kind: 'text'; x: number; y: number; text: string; color: string; size: number; align: CanvasTextAlign; baseline: CanvasTextBaseline; bg?: string; bold?: boolean; hit?: boolean; w?: number; h?: number };

export interface DrawingGeometry {
  shapes: Shape[];
  handles: { x: number; y: number }[];
}

export const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, sans-serif';

let measureCtx: CanvasRenderingContext2D | null = null;
export function measureText(text: string, size: number, bold = false): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.6;
  measureCtx.font = `${bold ? '600 ' : ''}${size}px ${FONT_FAMILY}`;
  return measureCtx.measureText(text).width;
}

export function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** Extend the segment a→b beyond b (and optionally beyond a) far past the visible area. */
function extend(x1: number, y1: number, x2: number, y2: number, both: boolean, size: number) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const k = (size * 4) / len;
  return {
    x1: both ? x1 - dx * k : x1,
    y1: both ? y1 - dy * k : y1,
    x2: x2 + dx * k,
    y2: y2 + dy * k,
  };
}

function formatDuration(seconds: number): string {
  const s = Math.abs(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return h ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

export function computeGeometry(d: Drawing, P: Projector): DrawingGeometry | null {
  const pts = d.points.map((a) => {
    const x = P.x(a.t);
    const y = P.y(a.p);
    return x == null || y == null ? null : { x, y };
  });
  if (pts.some((p) => p == null)) return null;
  const xy = pts as { x: number; y: number }[];
  const { color, width, dash } = d;
  const size = P.width + P.height;
  const shapes: Shape[] = [];
  let handles = xy;

  switch (d.type) {
    case 'trendline':
    case 'arrow': {
      const [a, b] = xy;
      shapes.push({ kind: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, color, width, dash, arrow: d.type === 'arrow', hit: true });
      break;
    }
    case 'ray':
    case 'extended': {
      const [a, b] = xy;
      const e = extend(a.x, a.y, b.x, b.y, d.type === 'extended', size);
      shapes.push({ kind: 'line', ...e, color, width, dash, hit: true });
      break;
    }
    case 'hline': {
      const [a] = xy;
      shapes.push({ kind: 'line', x1: -10, y1: a.y, x2: P.width + 10, y2: a.y, color, width, dash, hit: true });
      handles = [{ x: Math.min(Math.max(a.x, 12), P.width - 12), y: a.y }];
      break;
    }
    case 'hray': {
      const [a] = xy;
      shapes.push({ kind: 'line', x1: a.x, y1: a.y, x2: P.width + 10, y2: a.y, color, width, dash, hit: true });
      const label = P.formatPrice(d.points[0].p);
      shapes.push({ kind: 'text', x: a.x + 4, y: a.y - 4, text: label, color, size: 11, align: 'left', baseline: 'bottom' });
      break;
    }
    case 'vline': {
      const [a] = xy;
      shapes.push({ kind: 'line', x1: a.x, y1: -10, x2: a.x, y2: P.height + 10, color, width, dash, hit: true });
      handles = [{ x: a.x, y: Math.min(Math.max(a.y, 12), P.height - 12) }];
      break;
    }
    case 'rect': {
      const [a, b] = xy;
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      shapes.push({ kind: 'rect', x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y), fill: withAlpha(color, 0.15), stroke: color, width, dash, hit: true });
      handles = [a, b, { x: a.x, y: b.y }, { x: b.x, y: a.y }];
      break;
    }
    case 'channel': {
      const [a, b, c] = xy;
      // offset of the 3rd point perpendicular in price-space: parallel line through c
      const dxab = b.x - a.x;
      const slope = dxab === 0 ? 0 : (b.y - a.y) / dxab;
      const off = c.y - (a.y + slope * (c.x - a.x));
      shapes.push({ kind: 'fill', pts: [[a.x, a.y], [b.x, b.y], [b.x, b.y + off], [a.x, a.y + off]], fill: withAlpha(color, 0.1), hit: true });
      shapes.push({ kind: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, color, width, dash, hit: true });
      shapes.push({ kind: 'line', x1: a.x, y1: a.y + off, x2: b.x, y2: b.y + off, color, width, dash, hit: true });
      shapes.push({ kind: 'line', x1: a.x, y1: a.y + off / 2, x2: b.x, y2: b.y + off / 2, color: withAlpha(color, 0.6), width: 1, dash: 'dashed' });
      handles = [a, b, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + off }];
      break;
    }
    case 'fib': {
      const [a, b] = xy;
      const [pa, pb] = [d.points[0].p, d.points[1].p];
      const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x);
      const levelY = FIB_LEVELS.map((l) => {
        const price = pb + (pa - pb) * l.level;
        return { ...l, price, y: P.y(price) };
      });
      for (let i = 0; i < levelY.length - 1; i++) {
        const l0 = levelY[i], l1 = levelY[i + 1];
        if (l0.y == null || l1.y == null) continue;
        shapes.push({ kind: 'rect', x: x1, y: Math.min(l0.y, l1.y), w: x2 - x1, h: Math.abs(l1.y - l0.y), fill: withAlpha(l1.color, 0.08), hit: true });
      }
      for (const l of levelY) {
        if (l.y == null) continue;
        shapes.push({ kind: 'line', x1, y1: l.y, x2, y2: l.y, color: l.color, width: 1, dash: 'solid', hit: true });
        shapes.push({ kind: 'text', x: x1 - 6, y: l.y, text: `${l.level} (${P.formatPrice(l.price)})`, color: l.color, size: 11, align: 'right', baseline: 'middle' });
      }
      shapes.push({ kind: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, color: withAlpha(color, 0.8), width: 1, dash: 'dashed' });
      break;
    }
    case 'measure': {
      const [a, b] = xy;
      const [A, B] = d.points;
      const up = B.p >= A.p;
      const tone = up ? '#2962ff' : '#f23645';
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      shapes.push({ kind: 'rect', x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y), fill: withAlpha(tone, 0.18), hit: true });
      const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
      shapes.push({ kind: 'line', x1: midX, y1: a.y, x2: midX, y2: b.y, color: tone, width: 1, dash: 'solid', arrow: true });
      shapes.push({ kind: 'line', x1: a.x, y1: midY, x2: b.x, y2: midY, color: tone, width: 1, dash: 'solid', arrow: true });
      const diff = B.p - A.p;
      const pct = A.p !== 0 ? (diff / A.p) * 100 : 0;
      const bars = Math.round(P.barsBetween(A.t, B.t));
      const text = `${diff >= 0 ? '+' : ''}${P.formatPrice(diff)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)  ·  ${bars} bars, ${formatDuration(B.t - A.t)}`;
      const ly = up ? Math.min(a.y, b.y) - 8 : Math.max(a.y, b.y) + 8;
      shapes.push({ kind: 'text', x: midX, y: ly, text, color: '#fff', size: 12, align: 'center', baseline: up ? 'bottom' : 'top', bg: tone, bold: true });
      break;
    }
    case 'text': {
      const [a] = xy;
      const size = d.fontSize ?? 14;
      const text = d.text || 'Text';
      const w = measureText(text, size, true);
      shapes.push({ kind: 'text', x: a.x, y: a.y, text, color, size, align: 'left', baseline: 'middle', bold: true, hit: true, w, h: size * 1.3 });
      handles = [a];
      break;
    }
    case 'brush': {
      shapes.push({ kind: 'poly', pts: xy.map((p) => [p.x, p.y]), color, width, dash });
      // hit testing on brush: use each segment
      for (let i = 1; i < xy.length; i++) {
        shapes.push({ kind: 'line', x1: xy[i - 1].x, y1: xy[i - 1].y, x2: xy[i].x, y2: xy[i].y, color: 'transparent', width: 0, dash: 'solid', hit: true });
      }
      handles = xy.length ? [xy[0], xy[xy.length - 1]] : [];
      break;
    }
  }
  return { shapes, handles };
}

// ---------------------------------------------------------------------------
// Hit testing
// ---------------------------------------------------------------------------
function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInPolygon(x: number, y: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function hitShape(g: DrawingGeometry, x: number, y: number, tol = 6): boolean {
  for (const s of g.shapes) {
    if (!('hit' in s) || !s.hit) continue;
    switch (s.kind) {
      case 'line':
        if (distToSegment(x, y, s.x1, s.y1, s.x2, s.y2) <= tol + s.width / 2) return true;
        break;
      case 'rect':
        if (x >= s.x - tol && x <= s.x + s.w + tol && y >= s.y - tol && y <= s.y + s.h + tol) return true;
        break;
      case 'fill':
        if (pointInPolygon(x, y, s.pts)) return true;
        break;
      case 'text': {
        const w = s.w ?? 0, h = s.h ?? s.size;
        if (x >= s.x - 4 && x <= s.x + w + 4 && y >= s.y - h / 2 - 2 && y <= s.y + h / 2 + 2) return true;
        break;
      }
    }
  }
  return false;
}

export function hitHandle(g: DrawingGeometry, x: number, y: number, tol = 7): number {
  for (let i = 0; i < g.handles.length; i++) {
    if (Math.hypot(g.handles[i].x - x, g.handles[i].y - y) <= tol) return i;
  }
  return -1;
}
