import type { Frame, Point } from "./model";

export type ShapeKind = "rectangle" | "rounded" | "circle" | "ellipse";
export type VectorKind = "highlight" | "underline" | "strike" | "pen" | ShapeKind | "line" | "arrow";
export interface VectorStyle {
  color: string;
  fill: string | null;
  thickness: number;
  opacity: number;
}

export const vectorTools = ["highlight", "underline", "strike", "pen", "rectangle", "rounded", "circle", "ellipse", "line", "arrow"] as const;
export function isVectorTool(tool: string): tool is VectorKind {
  return (vectorTools as readonly string[]).includes(tool);
}

export function defaultStyle(kind: VectorKind): VectorStyle {
  return kind === "highlight" ? { color: "#ffdc32", fill: "#ffdc32", thickness: 0, opacity: .37 } :
    { color: kind === "strike" ? "#b22b2b" : "#21634b", fill: null, thickness: 2, opacity: 1 };
}

const xy = (point: Point) => `${+point.x.toFixed(4)} ${+point.y.toFixed(4)}`;
export function strokePath(points: readonly Point[]) {
  if (!points.length) return "";
  if (points.length === 1) return `M ${xy(points[0])} l .01 .01`;
  let path = `M ${xy(points[0])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    path += ` Q ${xy(a)} ${xy({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })}`;
  }
  return path + ` L ${xy(points[points.length - 1])}`;
}

export function vectorPath(kind: VectorKind, { width: w, height: h }: Pick<Frame, "width" | "height">, points: readonly Point[], regions: readonly Frame[], strokeWidth: number) {
  if (kind === "pen") return strokePath(points.map(({x,y}) => ({ x:x*w, y:y*h })));
  if (kind === "line" || kind === "arrow") {
    const [a,b] = points.map(({x,y}) => ({ x:x*w, y:y*h }));
    if (!a || !b) return "";
    let path = `M ${xy(a)} L ${xy(b)}`;
    if (kind === "arrow") {
      const theta = Math.atan2(b.y - a.y, b.x - a.x);
      const length = Math.min(Math.hypot(b.x - a.x, b.y - a.y) * .4, 9 + strokeWidth * 2);
      const side = (turn: number) => ({ x: b.x - length * Math.cos(theta + turn), y: b.y - length * Math.sin(theta + turn) });
      path += ` M ${xy(side(.5))} L ${xy(b)} L ${xy(side(-.5))}`;
    }
    return path;
  }
  if (kind === "ellipse" || kind === "circle") return `M 0 ${h/2} A ${w/2} ${h/2} 0 1 1 ${w} ${h/2} A ${w/2} ${h/2} 0 1 1 0 ${h/2} Z`;
  if (kind === "rounded") {
    const r = Math.min(w, h, 25) * .3;
    return `M ${r} 0 H ${w-r} Q ${w} 0 ${w} ${r} V ${h-r} Q ${w} ${h} ${w-r} ${h} H ${r} Q 0 ${h} 0 ${h-r} V ${r} Q 0 0 ${r} 0 Z`;
  }
  if (kind === "highlight" || kind === "underline" || kind === "strike") {
    const boxes = regions.length ? regions : [{ x: 0, y: 0, width: 1, height: 1 }];
    return boxes.map((box) => {
      const x = box.x * w, y = box.y * h, width = box.width * w, height = box.height * h;
      if (kind === "highlight") return `M ${x} ${y} h ${width} v ${height} h ${-width} Z`;
      const line = y + height * (kind === "strike" ? .55 : .91);
      return `M ${x} ${line} h ${width}`;
    }).join(" ");
  }
  return `M 0 0 H ${w} V ${h} H 0 Z`;
}

