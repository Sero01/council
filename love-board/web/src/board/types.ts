// Shared shapes between the canvas engine and the Worker protocol.
// Board coordinates are always in the fixed logical space (see BOARD_W/H).

export type Tool = "pen" | "eraser";

export interface StrokeOp {
  id: string;
  author: string;
  kind: "stroke";
  tool: Tool;
  color: string;
  size: number;
  points: number[]; // flat [x0,y0,x1,y1,...]
}

export interface TextOp {
  id: string;
  author: string;
  kind: "text";
  x: number;
  y: number;
  text: string;
  color: string;
  size: number;
}

export type Op = StrokeOp | TextOp;

// server -> client
export type ServerMsg =
  | { t: "init"; w: number; h: number; ops: Op[] }
  | { t: "op"; op: Op }
  | { t: "removed"; id: string }
  | { t: "cleared" }
  | { t: "stroke_start"; id: string; tool: Tool; color: string; size: number }
  | { t: "stroke_points"; id: string; points: number[] }
  | { t: "cursor"; x: number; y: number | null }
  | { t: "presence"; count: number; names?: string[] };
