import type { Tab, TabPane } from "./models";

export function buildEqualSplitTree(
  nodes: Array<NonNullable<Tab["layoutTree"]>>,
  direction: "horizontal" | "vertical" = "horizontal"
): Tab["layoutTree"] {
  if (!nodes || nodes.length === 0) return undefined;
  let root: Tab["layoutTree"] = nodes[0];
  for (let i = 1; i < nodes.length; i++) {
    root = {
      type: "split",
      direction,
      ratio: i / (i + 1),
      a: root,
      b: nodes[i]
    };
  }
  return root;
}

export function getFlatTree(
  panes: TabPane[],
  direction: "horizontal" | "vertical" = "horizontal"
): Tab["layoutTree"] {
  if (!panes || panes.length === 0) return undefined;
  return buildEqualSplitTree(
    panes.map((p) => ({ type: "pane" as const, ptyId: p.ptyId })),
    direction
  );
}

/**
 * Computes optimal grid dimensions (cols × rows) for N panes on widescreen displays.
 * Examples: 4 -> 2×2, 6 -> 3×2, 8 -> 4×2, 9 -> 3×3, 12 -> 4×3, 16 -> 4×4.
 */
export function computeGridDimensions(count: number, customCols?: number): { cols: number; rows: number } {
  if (!Number.isFinite(count) || count <= 0) return { cols: 0, rows: 0 };
  const n = Math.floor(count);
  if (n === 1) return { cols: 1, rows: 1 };
  if (typeof customCols === "number" && Number.isFinite(customCols) && customCols >= 1) {
    const cols = Math.min(n, Math.max(1, Math.floor(customCols)));
    return { cols, rows: Math.ceil(n / cols) };
  }
  if (n === 2) return { cols: 2, rows: 1 };
  if (n === 3) return { cols: 2, rows: 2 };
  const rows = Math.floor(Math.sqrt(n));
  const cols = Math.ceil(n / rows);
  return { cols, rows };
}

/**
 * Builds a two-level SplitNode grid (vertical stack of equal horizontal rows).
 */
export function getGridTree(panes: TabPane[], customCols?: number): Tab["layoutTree"] {
  if (!panes || panes.length === 0) return undefined;
  if (panes.length === 1) return { type: "pane", ptyId: panes[0].ptyId };
  const { cols } = computeGridDimensions(panes.length, customCols);
  const rowTrees: Array<NonNullable<Tab["layoutTree"]>> = [];
  for (let i = 0; i < panes.length; i += cols) {
    const rowPanes = panes.slice(i, i + cols);
    const rowTree = buildEqualSplitTree(
      rowPanes.map((p) => ({ type: "pane" as const, ptyId: p.ptyId })),
      "horizontal"
    );
    if (rowTree) rowTrees.push(rowTree);
  }
  return buildEqualSplitTree(rowTrees, "vertical");
}

function collectDirections(node: Tab["layoutTree"], out: Set<"horizontal" | "vertical">): void {
  if (!node || node.type === "pane") return;
  out.add(node.direction);
  collectDirections(node.a, out);
  collectDirections(node.b, out);
}

export function detectLayoutMode(
  tree: Tab["layoutTree"],
  panesCount: number
): "horizontal" | "vertical" | "grid" {
  if (panesCount < 2 || !tree || tree.type === "pane") return "horizontal";
  const dirs = new Set<"horizontal" | "vertical">();
  collectDirections(tree, dirs);
  if (dirs.has("horizontal") && dirs.has("vertical")) return "grid";
  return tree.direction;
}

export function updateSplitRatioByPath(
  root: Tab["layoutTree"],
  path: string,
  newRatio: number
): Tab["layoutTree"] {
  if (!root || root.type === "pane") return root;
  const clamped = Math.max(0.05, Math.min(0.95, newRatio));
  if (path === "") {
    return { ...root, ratio: clamped };
  }
  const nextChar = path[0];
  const rest = path.slice(1);
  if (nextChar === "a") {
    return { ...root, a: updateSplitRatioByPath(root.a, rest, clamped) as any };
  } else if (nextChar === "b") {
    return { ...root, b: updateSplitRatioByPath(root.b, rest, clamped) as any };
  }
  return root;
}
