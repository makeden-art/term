import { describe, expect, it } from "vitest";
import { getFlatTree, updateSplitRatioByPath } from "./layoutTree";
import type { TabPane } from "./models";

describe("layoutTree", () => {
  it("getFlatTree handles empty and single pane", () => {
    expect(getFlatTree([])).toBeUndefined();
    expect(getFlatTree([{ ptyId: "pty-1", title: "Term 1" }])).toEqual({
      type: "pane",
      ptyId: "pty-1"
    });
  });

  it("getFlatTree builds split tree for multiple panes", () => {
    const panes: TabPane[] = [
      { ptyId: "1", title: "T1" },
      { ptyId: "2", title: "T2" },
      { ptyId: "3", title: "T3" }
    ];
    const tree = getFlatTree(panes);
    expect(tree).toBeDefined();
    expect(tree?.type).toBe("split");
    if (tree?.type === "split") {
      expect(tree.direction).toBe("horizontal");
      expect(tree.b).toEqual({ type: "pane", ptyId: "3" });
    }
  });

  it("updateSplitRatioByPath updates ratio at specified node", () => {
    const panes: TabPane[] = [
      { ptyId: "1", title: "T1" },
      { ptyId: "2", title: "T2" }
    ];
    const tree = getFlatTree(panes);
    const updated = updateSplitRatioByPath(tree, "", 0.75);
    expect(updated?.type).toBe("split");
    if (updated?.type === "split") {
      expect(updated.ratio).toBe(0.75);
    }
  });

  it("updateSplitRatioByPath clamps ratios between 0.05 and 0.95", () => {
    const panes: TabPane[] = [
      { ptyId: "1", title: "T1" },
      { ptyId: "2", title: "T2" }
    ];
    const tree = getFlatTree(panes);
    const clampedLow = updateSplitRatioByPath(tree, "", 0.01);
    if (clampedLow?.type === "split") {
      expect(clampedLow.ratio).toBe(0.05);
    }
    const clampedHigh = updateSplitRatioByPath(tree, "", 0.99);
    if (clampedHigh?.type === "split") {
      expect(clampedHigh.ratio).toBe(0.95);
    }
  });
});
