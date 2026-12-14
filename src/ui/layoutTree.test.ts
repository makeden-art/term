import { describe, expect, it } from "vitest";
import {
  computeGridDimensions,
  detectLayoutMode,
  getFlatTree,
  getGridTree,
  updateSplitRatioByPath
} from "./layoutTree";
import type { Tab, TabPane } from "./models";

function makePanes(count: number): TabPane[] {
  return Array.from({ length: count }, (_, idx) => ({
    ptyId: `pty-${idx + 1}`,
    title: `Host ${idx + 1}`
  }));
}

function collectAreas(
  node: Tab["layoutTree"],
  left = 0,
  width = 100,
  top = 0,
  height = 100,
  out: Record<string, { left: number; width: number; top: number; height: number; area: number }> = {}
) {
  if (!node) return out;
  if (node.type === "pane") {
    out[node.ptyId] = { left, width, top, height, area: width * height };
    return out;
  }
  const r = node.ratio;
  if (node.direction === "horizontal") {
    collectAreas(node.a, left, width * r, top, height, out);
    collectAreas(node.b, left + width * r, width * (1 - r), top, height, out);
  } else {
    collectAreas(node.a, left, width, top, height * r, out);
    collectAreas(node.b, left, width, top + height * r, height * (1 - r), out);
  }
  return out;
}

describe("layoutTree", () => {
  it("getFlatTree handles empty, single, horizontal and vertical panes", () => {
    expect(getFlatTree([])).toBeUndefined();
    expect(getFlatTree([{ ptyId: "pty-1", title: "Term 1" }])).toEqual({
      type: "pane",
      ptyId: "pty-1"
    });

    const panes = makePanes(3);
    const hTree = getFlatTree(panes);
    expect(hTree?.type).toBe("split");
    if (hTree?.type === "split") {
      expect(hTree.direction).toBe("horizontal");
      expect(hTree.b).toEqual({ type: "pane", ptyId: "pty-3" });
    }

    const vTree = getFlatTree(panes, "vertical");
    expect(vTree?.type).toBe("split");
    if (vTree?.type === "split") {
      expect(vTree.direction).toBe("vertical");
    }
    expect(detectLayoutMode(vTree, 3)).toBe("vertical");
    expect(detectLayoutMode(hTree, 3)).toBe("horizontal");
  });

  it("computeGridDimensions picks optimal grid sizes and honors customCols", () => {
    expect(computeGridDimensions(1)).toEqual({ cols: 1, rows: 1 });
    expect(computeGridDimensions(2)).toEqual({ cols: 2, rows: 1 });
    expect(computeGridDimensions(3)).toEqual({ cols: 2, rows: 2 });
    expect(computeGridDimensions(4)).toEqual({ cols: 2, rows: 2 });
    expect(computeGridDimensions(6)).toEqual({ cols: 3, rows: 2 });
    expect(computeGridDimensions(8)).toEqual({ cols: 4, rows: 2 });
    expect(computeGridDimensions(9)).toEqual({ cols: 3, rows: 3 });
    expect(computeGridDimensions(12)).toEqual({ cols: 4, rows: 3 });
    expect(computeGridDimensions(16)).toEqual({ cols: 4, rows: 4 });
    expect(computeGridDimensions(16, 2)).toEqual({ cols: 2, rows: 8 });
  });

  it("getGridTree builds balanced grid for 4, 8 and 16 panes covering 100% area", () => {
    for (const count of [4, 8, 16]) {
      const panes = makePanes(count);
      const tree = getGridTree(panes);
      expect(tree?.type).toBe("split");
      if (tree?.type === "split") {
        expect(tree.direction).toBe("vertical");
      }
      expect(detectLayoutMode(tree, count)).toBe("grid");

      const areas = collectAreas(tree);
      expect(Object.keys(areas)).toHaveLength(count);
      let totalArea = 0;
      const expectedEach = 10000 / count;
      for (const p of panes) {
        expect(areas[p.ptyId]).toBeDefined();
        expect(areas[p.ptyId].area).toBeCloseTo(expectedEach, 5);
        totalArea += areas[p.ptyId].area;
      }
      expect(totalArea).toBeCloseTo(10000, 5);
    }
  });

  it("updateSplitRatioByPath updates ratio at specified node and clamps between 0.05 and 0.95", () => {
    const panes = makePanes(2);
    const tree = getFlatTree(panes);
    const updated = updateSplitRatioByPath(tree, "", 0.75);
    expect(updated?.type).toBe("split");
    if (updated?.type === "split") {
      expect(updated.ratio).toBe(0.75);
    }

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
