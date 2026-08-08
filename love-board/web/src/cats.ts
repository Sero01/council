// Minimal pixel-art cat sprites — one cat per person currently on the board.
// Each cat is a 7x7 grid rendered as crisp SVG pixels.

const CAT = [
  ".F...F.",
  "FFF.FFF",
  "FFFFFFF",
  "FEFFFEF",
  "FFFNFFF",
  "FFFFFFF",
  ".F...F.",
];

const EYE = "#2b2440";
const NOSE = "#ff8fb3";

// Pastel fur, cycled so each cat in the parade is a different color.
export const CAT_COLORS = ["#ff9ec7", "#7ec8e3", "#ffd479", "#a8e6a1", "#c9a7ff", "#ff8b6a"];

export function catSprite(furColor: string): string {
  let rects = "";
  CAT.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const color = ch === "F" ? furColor : ch === "E" ? EYE : ch === "N" ? NOSE : null;
      if (color) rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${color}"/>`;
    });
  });
  return `<svg class="cat" viewBox="0 0 7 7" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

// Up to 8 cats; always at least one (you).
export function catParade(count: number): string {
  const n = Math.max(1, Math.min(count, 8));
  let out = "";
  for (let i = 0; i < n; i++) out += catSprite(CAT_COLORS[i % CAT_COLORS.length]);
  return out;
}
