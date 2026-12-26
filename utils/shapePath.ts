export type ShapeTool = "line" | "rectangle" | "circle" | "arrow";
export function isShapeTool(tool: string): tool is ShapeTool {
  return ["line", "rectangle", "circle", "arrow"].includes(tool);
}
type XY = { x: number; y: number };
export function shapePath(tool: ShapeTool, a: XY, b: XY): string | null {
  if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return null;
  const dx = b.x - a.x, dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 3) return null;
  const line = `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
  if (tool === "line") return line;
  if (tool === "rectangle") return `M ${a.x} ${a.y} L ${b.x} ${a.y} L ${b.x} ${b.y} L ${a.x} ${b.y} Z`;
  if (tool === "circle") {
    const r = distance / 2, x = (a.x+b.x)/2, y = (a.y+b.y)/2;
    return `M ${x-r} ${y} A ${r} ${r} 0 1 0 ${x+r} ${y} A ${r} ${r} 0 1 0 ${x-r} ${y} Z`;
  }
  const head = Math.min(18, distance / 3);
  const theta = Math.atan2(dy, dx);
  const p = (angle: number) => `${b.x-head*Math.cos(theta+angle)} ${b.y-head*Math.sin(theta+angle)}`;
  return `${line} M ${p(Math.PI/6)} L ${b.x} ${b.y} L ${p(-Math.PI/6)}`;
}
