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

// One cat per person on the board, with their name below. Up to 8.
// Empty-string names render a nameless cat (used as a count-only fallback).
export function catParade(names: string[]): string {
  return dedupe(names)
    .slice(0, 8)
    .map(
      (name, i) =>
        `<span class="cat-cell">${catSprite(CAT_COLORS[i % CAT_COLORS.length])}` +
        `<span class="cat-name">${escapeHtml(name)}</span></span>`,
    )
    .join("");
}

// Collapse the same person's multiple tabs into one cat; keep unnamed entries.
function dedupe(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (key === "") {
      out.push(name);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
