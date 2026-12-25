import type { Tab } from "./models";

export function isTabInFocusMode(
  tab: Pick<Tab, "panes"> | undefined | null,
  focusedPaneId: string | null
): boolean {
  return Boolean(focusedPaneId && tab?.panes?.some((p) => p.ptyId === focusedPaneId));
}

export function isEffectiveBroadcast(
  tab: Pick<Tab, "layout" | "broadcast" | "panes"> | undefined | null,
  focusedPaneId: string | null
): boolean {
  if (isTabInFocusMode(tab, focusedPaneId)) {
    return false;
  }
  return Boolean(tab?.broadcast ?? (tab?.layout === "mux"));
}

export function resolvePaneWriteTargets(
  tab: Pick<Tab, "layout" | "broadcast" | "panes"> | undefined | null,
  panePtyId: string,
  focusedPaneId: string | null
): string[] {
  if (!panePtyId) return [];
  if (isTabInFocusMode(tab, focusedPaneId)) {
    return [panePtyId];
  }
  if (!isEffectiveBroadcast(tab, focusedPaneId)) {
    return [panePtyId];
  }
  const pane = tab?.panes?.find((p) => p.ptyId === panePtyId);
  if (pane?.ignoreBroadcast) {
    return [panePtyId];
  }
  const targets = (tab?.panes || [])
    .filter((p) => !p.ignoreBroadcast)
    .map((p) => p.ptyId)
    .filter(Boolean);
  return targets.length > 0 ? targets : [panePtyId];
}

export function resolveCommandWriteTargets(
  tab: Pick<Tab, "layout" | "broadcast" | "panes"> | undefined | null,
  activePanePtyId: string | null | undefined,
  focusedPaneId: string | null
): string[] {
  if (!tab?.panes?.length) return [];
  if (isTabInFocusMode(tab, focusedPaneId) && focusedPaneId) {
    return [focusedPaneId];
  }
  const selectedId =
    activePanePtyId && tab.panes.some((p) => p.ptyId === activePanePtyId)
      ? activePanePtyId
      : tab.panes[0]?.ptyId || "";
  if (!selectedId) return [];
  return resolvePaneWriteTargets(tab, selectedId, focusedPaneId);
}
