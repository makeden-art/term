import { describe, expect, it } from "vitest";
import {
  isEffectiveBroadcast,
  isTabInFocusMode,
  resolveCommandWriteTargets,
  resolvePaneWriteTargets
} from "./broadcastTargets";
import type { Tab } from "./models";

const makeTab = (overrides: Partial<Tab> = {}): Tab => ({
  id: "t1",
  title: "Test",
  layout: "mux",
  panes: [
    { ptyId: "p1", title: "srv1" },
    { ptyId: "p2", title: "srv2" },
    { ptyId: "p3", title: "srv3", ignoreBroadcast: true }
  ],
  ...overrides
});

describe("broadcastTargets", () => {
  it("defaults mux tab with broadcast undefined to ON when not in focus mode", () => {
    const tab = makeTab({ layout: "mux", broadcast: undefined });
    expect(isTabInFocusMode(tab, null)).toBe(false);
    expect(isEffectiveBroadcast(tab, null)).toBe(true);
    expect(resolvePaneWriteTargets(tab, "p1", null)).toEqual(["p1", "p2"]);
    expect(resolveCommandWriteTargets(tab, "p1", null)).toEqual(["p1", "p2"]);
  });

  it("forces broadcast OFF and single target in focus mode even if broadcast=true or layout=mux", () => {
    const muxTab = makeTab({ layout: "mux", broadcast: true });
    expect(isTabInFocusMode(muxTab, "p2")).toBe(true);
    expect(isEffectiveBroadcast(muxTab, "p2")).toBe(false);
    expect(resolvePaneWriteTargets(muxTab, "p2", "p2")).toEqual(["p2"]);
    expect(resolveCommandWriteTargets(muxTab, "p1", "p2")).toEqual(["p2"]);

    const muxImplicitTab = makeTab({ layout: "mux", broadcast: undefined });
    expect(isEffectiveBroadcast(muxImplicitTab, "p2")).toBe(false);
    expect(resolvePaneWriteTargets(muxImplicitTab, "p2", "p2")).toEqual(["p2"]);
    expect(resolveCommandWriteTargets(muxImplicitTab, "p1", "p2")).toEqual(["p2"]);

    const splitBroadcastTab = makeTab({ layout: "split", broadcast: true });
    expect(isEffectiveBroadcast(splitBroadcastTab, "p2")).toBe(false);
    expect(resolvePaneWriteTargets(splitBroadcastTab, "p2", "p2")).toEqual(["p2"]);
    expect(resolveCommandWriteTargets(splitBroadcastTab, "p1", "p2")).toEqual(["p2"]);
  });

  it("broadcasts keystrokes and saved commands on split tab with broadcast=true and respects ignoreBroadcast", () => {
    const tab = makeTab({ layout: "split", broadcast: true });
    expect(isEffectiveBroadcast(tab, null)).toBe(true);
    expect(resolvePaneWriteTargets(tab, "p1", null)).toEqual(["p1", "p2"]);
    expect(resolvePaneWriteTargets(tab, "p3", null)).toEqual(["p3"]);
    expect(resolveCommandWriteTargets(tab, "p2", null)).toEqual(["p1", "p2"]);
    expect(resolveCommandWriteTargets(tab, "p3", null)).toEqual(["p3"]);
  });

  it("sends keystrokes and commands only to active pane when broadcast=false even on mux tab", () => {
    const tab = makeTab({ layout: "mux", broadcast: false });
    expect(isEffectiveBroadcast(tab, null)).toBe(false);
    expect(resolvePaneWriteTargets(tab, "p2", null)).toEqual(["p2"]);
    expect(resolveCommandWriteTargets(tab, "p2", null)).toEqual(["p2"]);
    expect(resolveCommandWriteTargets(tab, "missing", null)).toEqual(["p1"]);
  });

  it("does not disable broadcast when focusedPaneId belongs to a different tab", () => {
    const tab = makeTab({ layout: "mux", broadcast: true });
    expect(isTabInFocusMode(tab, "other-tab-pane")).toBe(false);
    expect(isEffectiveBroadcast(tab, "other-tab-pane")).toBe(true);
    expect(resolvePaneWriteTargets(tab, "p1", "other-tab-pane")).toEqual(["p1", "p2"]);
    expect(resolveCommandWriteTargets(tab, "p1", "other-tab-pane")).toEqual(["p1", "p2"]);
  });
});
