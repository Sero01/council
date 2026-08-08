export type DrawingTool = "pen" | "eraser" | "text";

export interface ToolbarBoard {
  setTool(tool: DrawingTool): void;
  setColor(color: string): void;
  setSize(size: number): void;
  undo(): void;
  clear(): void;
}

const COLORS = ["#17131f", "#ff5d8f", "#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6"];

export function mountToolbar(root: HTMLElement, board: ToolbarBoard): () => void {
  root.className = "toolbar";
  root.setAttribute("aria-label", "Drawing tools");
  root.innerHTML = `
    <div class="tool-group" role="group" aria-label="Tool">
      <button class="tool-button is-active" type="button" data-tool="pen" aria-pressed="true">Pen</button>
      <button class="tool-button" type="button" data-tool="eraser" aria-pressed="false">Erase</button>
      <button class="tool-button" type="button" data-tool="text" aria-pressed="false">Text</button>
    </div>
    <div class="palette" role="group" aria-label="Ink color">
      ${COLORS.map(
        (color, index) =>
          `<button type="button" class="swatch${index === 0 ? " is-active" : ""}" data-color="${color}" aria-label="Use ${color}" aria-pressed="${index === 0}"><span style="--swatch:${color}"></span></button>`,
      ).join("")}
    </div>
    <label class="size-control">Size
      <input data-size type="range" min="2" max="40" step="1" value="6" aria-label="Brush size">
    </label>
    <div class="history-actions">
      <button class="action-button" type="button" data-action="undo">Undo</button>
      <button class="action-button danger" type="button" data-action="clear">Clear</button>
    </div>
  `;

  const onClick = (event: Event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button");
    if (!button || !root.contains(button)) return;

    const tool = button.dataset.tool as DrawingTool | undefined;
    if (tool) {
      board.setTool(tool);
      setActive(root, "[data-tool]", button);
      return;
    }

    const color = button.dataset.color;
    if (color) {
      board.setColor(color);
      setActive(root, "[data-color]", button);
      return;
    }

    if (button.dataset.action === "undo") board.undo();
    if (button.dataset.action === "clear" && window.confirm("Clear the whole board for both of you?")) {
      board.clear();
    }
  };

  const onInput = (event: Event) => {
    const input = event.target as HTMLInputElement;
    if (!input.matches("[data-size]")) return;
    board.setSize(Number(input.value));
  };

  root.addEventListener("click", onClick);
  root.addEventListener("input", onInput);
  return () => {
    root.removeEventListener("click", onClick);
    root.removeEventListener("input", onInput);
  };
}

function setActive(root: HTMLElement, selector: string, active: HTMLButtonElement): void {
  root.querySelectorAll<HTMLButtonElement>(selector).forEach((button) => {
    const selected = button === active;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}
