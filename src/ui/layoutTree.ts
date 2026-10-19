import type { SplitNode, Tab, TabPane } from "./models";

export function getFlatTree(panes: TabPane[]): Tab["layoutTree"] {
  if (!panes || panes.length === 0) return undefined;
  let root: Tab["layoutTree"] = { type: "pane", ptyId: panes[0].ptyId };
  for (let i = 1; i < panes.length; i++) {
    root = {
      type: "split",
      direction: "horizontal",
      ratio: i / (i + 1),
      a: root,
      b: { type: "pane", ptyId: panes[i].ptyId }
    };
  }
  return root;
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
