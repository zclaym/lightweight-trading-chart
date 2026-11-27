export type DrawingType =
  | 'trendline'
  | 'ray'
  | 'extended'
  | 'arrow'
  | 'hline'
  | 'hray'
  | 'vline'
  | 'channel'
  | 'rect'
  | 'fib'
  | 'measure'
  | 'text'
  | 'brush';

export type Tool = 'cursor' | DrawingType;

export type LineDash = 'solid' | 'dashed' | 'dotted';

/** A point anchored in chart space: time (unix seconds) + price. */
export interface Anchor {
  t: number;
  p: number;
}

export interface Drawing {
  id: string;
  type: DrawingType;
  points: Anchor[];
  color: string;
  width: number;
  dash: LineDash;
  text?: string;
  fontSize?: number;
}

export interface ToolDef {
  type: Tool;
  label: string;
  /** keyboard shortcut (Alt + key) */
  key?: string;
  /** number of clicks needed; 0 = freehand */
  points: number;
  icon: string;
}

const s = (body: string) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const TOOLS: ToolDef[] = [
  { type: 'cursor', label: 'Cursor / select', key: 'Escape', points: 0, icon: s('<path d="M5 3l13 8-6 1.5L9 19z"/>') },
  { type: 'trendline', label: 'Trend line', key: 't', points: 2, icon: s('<path d="M4 19L20 5"/><circle cx="4" cy="19" r="1.8"/><circle cx="20" cy="5" r="1.8"/>') },
  { type: 'ray', label: 'Ray', points: 2, icon: s('<path d="M4 19L22 3"/><circle cx="4" cy="19" r="1.8"/><circle cx="12" cy="12" r="1.8"/>') },
  { type: 'extended', label: 'Extended line', points: 2, icon: s('<path d="M2 21L22 3"/><circle cx="8" cy="15.6" r="1.8"/><circle cx="16" cy="8.4" r="1.8"/>') },
  { type: 'arrow', label: 'Arrow', points: 2, icon: s('<path d="M4 20L19 5"/><path d="M11 5h8v8"/>') },
  { type: 'hline', label: 'Horizontal line', key: 'h', points: 1, icon: s('<path d="M2 12h20"/><circle cx="12" cy="12" r="1.8"/>') },
  { type: 'hray', label: 'Horizontal ray', points: 1, icon: s('<path d="M6 12h16"/><circle cx="6" cy="12" r="1.8"/>') },
  { type: 'vline', label: 'Vertical line', key: 'v', points: 1, icon: s('<path d="M12 2v20"/><circle cx="12" cy="12" r="1.8"/>') },
  { type: 'channel', label: 'Parallel channel', points: 3, icon: s('<path d="M3 15L15 4"/><path d="M9 20L21 9"/>') },
  { type: 'rect', label: 'Rectangle', key: 'r', points: 2, icon: s('<rect x="4" y="6" width="16" height="12" rx="1"/>') },
  { type: 'fib', label: 'Fib retracement', key: 'f', points: 2, icon: s('<path d="M3 5h18M3 10h18M3 14h18M3 19h18"/><path d="M5 19L19 5" stroke-dasharray="2 2"/>') },
  { type: 'measure', label: 'Price / date range', key: 'm', points: 2, icon: s('<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/><path d="M3 12h4M17 12h4"/>') },
  { type: 'text', label: 'Text', points: 1, icon: s('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>') },
  { type: 'brush', label: 'Brush (freehand)', key: 'b', points: 0, icon: s('<path d="M3 17c3-6 5 2 8-3s4-7 7-5 2 6-2 8"/>') },
];

export const TOOL_MAP = new Map(TOOLS.map((t) => [t.type, t]));

export const FIB_LEVELS: { level: number; color: string }[] = [
  { level: 0, color: '#787b86' },
  { level: 0.236, color: '#f23645' },
  { level: 0.382, color: '#ff9800' },
  { level: 0.5, color: '#4caf50' },
  { level: 0.618, color: '#089981' },
  { level: 0.786, color: '#00bcd4' },
  { level: 1, color: '#787b86' },
  { level: 1.618, color: '#2962ff' },
];

export const DEFAULT_COLORS: Partial<Record<DrawingType, string>> = {
  trendline: '#2962ff',
  ray: '#2962ff',
  extended: '#2962ff',
  arrow: '#f7525f',
  hline: '#f7a600',
  hray: '#f7a600',
  vline: '#9c27b0',
  channel: '#2962ff',
  rect: '#9c27b0',
  fib: '#787b86',
  measure: '#2962ff',
  text: '#d1d4dc',
  brush: '#f7525f',
};

export const PALETTE = ['#2962ff', '#089981', '#f23645', '#f7a600', '#9c27b0', '#00bcd4', '#e91e63', '#d1d4dc', '#ffffff'];
