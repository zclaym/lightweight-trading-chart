// Lightweight Charts "series primitive" that paints all drawings onto the price pane.
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts';
import { FONT_FAMILY, type DrawingGeometry, type Shape } from './geometry';
import type { LineDash } from './types';

interface MediaScope {
  context: CanvasRenderingContext2D;
  mediaSize: { width: number; height: number };
}
interface RenderTarget {
  useMediaCoordinateSpace<T>(f: (scope: MediaScope) => T): T;
}

/** What the primitive needs from the DrawingManager. */
export interface DrawingSource {
  renderList(width: number, height: number): { geom: DrawingGeometry; selected: boolean; hovered: boolean }[];
  axisLabels(): { y: number; text: string; color: string }[];
}

function setDash(ctx: CanvasRenderingContext2D, dash: LineDash, width: number) {
  if (dash === 'dashed') ctx.setLineDash([6 + width * 2, 4 + width]);
  else if (dash === 'dotted') ctx.setLineDash([width, width * 2 + 1]);
  else ctx.setLineDash([]);
}

function drawArrowHead(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, size: number) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - size * Math.cos(ang - Math.PI / 7), y2 - size * Math.sin(ang - Math.PI / 7));
  ctx.lineTo(x2 - size * Math.cos(ang + Math.PI / 7), y2 - size * Math.sin(ang + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

function drawShape(ctx: CanvasRenderingContext2D, s: Shape, emphasize: boolean) {
  switch (s.kind) {
    case 'line': {
      if (s.width <= 0) return;
      const w = s.width + (emphasize ? 0.5 : 0);
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = w;
      setDash(ctx, s.dash, w);
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
      if (s.arrow) {
        ctx.setLineDash([]);
        drawArrowHead(ctx, s.x1, s.y1, s.x2, s.y2, 8 + w * 2);
      }
      break;
    }
    case 'poly': {
      if (s.pts.length < 2) return;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width + (emphasize ? 0.5 : 0);
      setDash(ctx, s.dash, s.width);
      ctx.beginPath();
      ctx.moveTo(s.pts[0][0], s.pts[0][1]);
      for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
      ctx.stroke();
      break;
    }
    case 'fill': {
      ctx.fillStyle = s.fill;
      ctx.beginPath();
      s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'rect': {
      if (s.fill) {
        ctx.fillStyle = s.fill;
        ctx.fillRect(s.x, s.y, s.w, s.h);
      }
      if (s.stroke) {
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = (s.width ?? 1) + (emphasize ? 0.5 : 0);
        setDash(ctx, s.dash ?? 'solid', s.width ?? 1);
        ctx.strokeRect(s.x, s.y, s.w, s.h);
      }
      break;
    }
    case 'text': {
      ctx.setLineDash([]);
      ctx.font = `${s.bold ? '600 ' : ''}${s.size}px ${FONT_FAMILY}`;
      ctx.textAlign = s.align;
      ctx.textBaseline = s.baseline;
      if (s.bg) {
        const w = ctx.measureText(s.text).width + 12;
        const h = s.size + 10;
        let bx = s.align === 'center' ? s.x - w / 2 : s.align === 'right' ? s.x - w + 6 : s.x - 6;
        let by = s.baseline === 'bottom' ? s.y - h + 4 : s.baseline === 'top' ? s.y - 4 : s.y - h / 2;
        ctx.fillStyle = s.bg;
        ctx.beginPath();
        ctx.roundRect(bx, by, w, h, 4);
        ctx.fill();
      }
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, s.x, s.y);
      if (emphasize && s.w) {
        ctx.strokeStyle = 'rgba(41,98,255,0.8)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        const h = s.h ?? s.size;
        ctx.strokeRect(s.x - 4, s.y - h / 2 - 2, s.w + 8, h + 4);
      }
      break;
    }
  }
}

class Renderer implements IPrimitivePaneRenderer {
  constructor(private source: DrawingSource) {}

  draw(target: RenderTarget) {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const list = this.source.renderList(mediaSize.width, mediaSize.height);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const item of list) {
        for (const s of item.geom.shapes) drawShape(ctx, s, item.selected || item.hovered);
      }
      // handles on top
      for (const item of list) {
        if (!item.selected && !item.hovered) continue;
        for (const h of item.geom.handles) {
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(h.x, h.y, item.selected ? 5 : 4, 0, Math.PI * 2);
          ctx.fillStyle = item.selected ? '#131722' : 'rgba(19,23,34,0.6)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#2962ff';
          ctx.stroke();
        }
      }
      ctx.restore();
    });
  }
}

class PaneView implements IPrimitivePaneView {
  private r: Renderer;
  constructor(source: DrawingSource) {
    this.r = new Renderer(source);
  }
  zOrder() {
    return 'top' as const;
  }
  renderer() {
    return this.r;
  }
}

class AxisLabel implements ISeriesPrimitiveAxisView {
  constructor(private y: number, private label: string, private color: string) {}
  coordinate() { return this.y; }
  text() { return this.label; }
  textColor() { return '#ffffff'; }
  backColor() { return this.color; }
}

export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  private views: PaneView[];
  private axisViews: AxisLabel[] = [];
  private requestUpdateFn: (() => void) | null = null;

  constructor(private source: DrawingSource) {
    this.views = [new PaneView(source)];
  }

  attached(param: SeriesAttachedParameter<Time>) {
    this.requestUpdateFn = param.requestUpdate;
  }

  detached() {
    this.requestUpdateFn = null;
  }

  requestUpdate() {
    this.requestUpdateFn?.();
  }

  updateAllViews() {
    this.axisViews = this.source.axisLabels().map((l) => new AxisLabel(l.y, l.text, l.color));
  }

  paneViews() {
    return this.views;
  }

  priceAxisViews() {
    return this.axisViews;
  }
}
