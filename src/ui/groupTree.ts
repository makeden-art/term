import type { Session } from "./models";

export const EMPTY_GROUP = "Без группы";

/** Единый формат хранения: уровни через ` | ` (пробел—вертикальная черта—пробел).
 *  `\` и `/` трактуются как разделители; подряд идущие `|` схлопываются. */
export function normalizeGroupPath(raw: string): string {
  const segs = String(raw || "")
    .replace(/\\/g, "|")
    .replace(/\//g, "|")
    .split(/\s*\|\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  return segs.join(" | ");
}

/** Старое поле subgroup и «/» в пути сливаем в group через | */
export function mergeLegacyGroup(s: Session): string {
  const g = normalizeGroupPath(s.group || "");
  const sub = normalizeGroupPath(s.subgroup || "");
  if (!sub) return g;
  if (!g) return sub;
  return normalizeGroupPath(`${g}|${sub}`);
}

/** Ключ пути для дерева и DnD: «PROXMOX|DEV|DB» (без пробелов). или «Без группы» */
export function sessionPathKey(s: Session): string {
  const merged = mergeLegacyGroup(s);
  if (!merged) return EMPTY_GROUP;
  return pathSegments(merged).join("|");
}

export function pathSegments(pathKey: string): string[] {
  if (!pathKey || pathKey === EMPTY_GROUP) return [EMPTY_GROUP];
  const segs = String(pathKey)
    .split(/\s*\|\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (segs.length === 0) return [EMPTY_GROUP];
  return segs;
}

/** Показ в UI: PROXMOX|DEV|DB → PROXMOX / DEV / DB */
export function formatPathDisplay(pathKey: string): string {
  return pathSegments(pathKey).join(" / ");
}

/** Значение для поля session.group из ключа ветки */
export function pathKeyToStoredGroup(pathKey: string): string {
  if (!pathKey || pathKey === EMPTY_GROUP) return "";
  return normalizeGroupPath(pathKey);
}

export type GroupNode = {
  segment: string;
  pathKey: string;
  sessions: Session[];
  children: GroupNode[];
};

function sessionSort(a: Session, b: Session) {
  return (a.name || a.host).localeCompare(b.name || b.host, "ru");
}

function insert(root: GroupNode, parts: string[], session: Session, depth: number) {
  if (depth >= parts.length) return;
  const seg = parts[depth];
  const pathHere = parts.slice(0, depth + 1).join("|");
  let child = root.children.find((c) => c.segment === seg);
  if (!child) {
    child = { segment: seg, pathKey: pathHere, sessions: [], children: [] };
    root.children.push(child);
  }
  if (depth === parts.length - 1) {
    child.sessions.push(session);
  } else {
    insert(child, parts, session, depth + 1);
  }
}

/** Пустые ветки из списка групп конфига — чтобы в сайдбаре были цели для DnD без сессий в этой ветке. */
function ensurePathOnly(root: GroupNode, parts: string[]) {
  let node = root;
  for (let depth = 0; depth < parts.length; depth++) {
    const seg = parts[depth];
    const pathHere = parts.slice(0, depth + 1).join("|");
    let child = node.children.find((c) => c.segment === seg);
    if (!child) {
      child = { segment: seg, pathKey: pathHere, sessions: [], children: [] };
      node.children.push(child);
    }
    node = child;
  }
}

function sortTree(node: GroupNode, declaredGroupPaths?: string[]) {
  if (declaredGroupPaths && declaredGroupPaths.length > 0) {
    const orderMap = new Map<string, number>();
    declaredGroupPaths.forEach((p, idx) => {
      const gNorm = normalizeGroupPath(p);
      const parts = pathSegments(gNorm);
      const fullKey = parts.join("|");
      const topSeg = parts[0];
      if (fullKey && !orderMap.has(fullKey)) orderMap.set(fullKey, idx);
      if (topSeg && !orderMap.has(topSeg)) orderMap.set(topSeg, idx);
    });
    node.children.sort((a, b) => {
      if (a.segment === EMPTY_GROUP) return 1;
      if (b.segment === EMPTY_GROUP) return -1;
      const idxA = orderMap.has(a.pathKey)
        ? orderMap.get(a.pathKey)!
        : orderMap.has(a.segment)
        ? orderMap.get(a.segment)!
        : 9999;
      const idxB = orderMap.has(b.pathKey)
        ? orderMap.get(b.pathKey)!
        : orderMap.has(b.segment)
        ? orderMap.get(b.segment)!
        : 9999;
      if (idxA !== idxB) return idxA - idxB;
      return a.segment.localeCompare(b.segment, "ru");
    });
  } else {
    node.children.sort((a, b) => {
      if (a.segment === EMPTY_GROUP) return 1;
      if (b.segment === EMPTY_GROUP) return -1;
      return a.segment.localeCompare(b.segment, "ru");
    });
  }
  // Preserve user-defined session order from sessions array
  for (const c of node.children) sortTree(c, declaredGroupPaths);
}

/** Нужна ли строка из конфига `groups` для дерева: только если к ней привязана хотя бы одна сессия (или это префикс пути сессии). Иначе в сайдбаре появлялись пустые «папки» из опечаток и недопечатанных групп. */
function declaredPathUsedBySessions(sessionPathKeys: Set<string>, declaredPath: string): boolean {
  const gNorm = normalizeGroupPath(declaredPath);
  if (!gNorm) return false;
  const gKey = pathSegments(gNorm).join("|");
  if (!gKey || gKey === EMPTY_GROUP) return false;
  for (const pk of sessionPathKeys) {
    if (!pk || pk === EMPTY_GROUP) continue;
    if (pk === gKey || pk.startsWith(gKey + "|")) return true;
  }
  return false;
}

export function buildGroupForest(sessions: Session[], declaredGroupPaths: string[] = []): GroupNode[] {
  const root: GroupNode = { segment: "", pathKey: "", sessions: [], children: [] };
  for (const s of sessions) {
    if (s.isTemplate) continue;
    const pk = sessionPathKey(s);
    const parts = pathSegments(pk);
    insert(root, parts, s, 0);
  }
  const sessionKeys = new Set(sessions.map((s) => sessionPathKey(s)));
  for (const raw of declaredGroupPaths) {
    if (!declaredPathUsedBySessions(sessionKeys, String(raw || ""))) continue;
    const g = normalizeGroupPath(String(raw || ""));
    const parts = pathSegments(g);
    if (parts.length === 0) continue;
    if (parts[0] === EMPTY_GROUP) continue;
    ensurePathOnly(root, parts);
  }
  sortTree(root, declaredGroupPaths);
  
  const templates = sessions.filter((s) => s.isTemplate).sort(sessionSort);
  if (templates.length > 0) {
    root.children.push({
      segment: "Шаблоны (Templates)",
      pathKey: "__TEMPLATES__",
      sessions: templates,
      children: []
    });
  }
  
  return root.children;
}

export function collectIdsUnderNode(node: GroupNode): string[] {
  const out = node.sessions.map((s) => s.id);
  for (const c of node.children) out.push(...collectIdsUnderNode(c));
  return out;
}

export function sessionsInSubtree(all: Session[], prefixPathKey: string): Session[] {
  return all.filter((s) => {
    const k = sessionPathKey(s);
    return k === prefixPathKey || k.startsWith(prefixPathKey + "|");
  });
}

export function countSessionsUnderNode(node: GroupNode): number {
  let n = node.sessions.length;
  for (const c of node.children) n += countSessionsUnderNode(c);
  return n;
}

export function findNodeInForest(forest: GroupNode[], pathKey: string): GroupNode | null {
  for (const n of forest) {
    const hit = findNodeByPathKey(n, pathKey);
    if (hit) return hit;
  }
  return null;
}

function findNodeByPathKey(node: GroupNode, pathKey: string): GroupNode | null {
  if (node.pathKey === pathKey) return node;
  for (const c of node.children) {
    const h = findNodeByPathKey(c, pathKey);
    if (h) return h;
  }
  return null;
}

/**
 * Reorders a group branch (including all descendant sub-groups) before or after target branch.
 * Works seamlessly from bottom to top, top to bottom, or anywhere in between.
 */
export function reorderGroupBranch(
  declaredGroups: string[],
  visiblePaths: string[],
  draggedPathKey: string,
  targetPathKey: string,
  position: "before" | "after" = "before"
): string[] {
  if (!draggedPathKey || !targetPathKey || draggedPathKey === targetPathKey) return declaredGroups;
  const fromStored = normalizeGroupPath(pathKeyToStoredGroup(draggedPathKey));
  const toStored = normalizeGroupPath(pathKeyToStoredGroup(targetPathKey));
  if (!fromStored || !toStored || fromStored === toStored) return declaredGroups;

  // Combine declared groups and any visible tree paths
  const fullList = [...declaredGroups];
  for (const vp of visiblePaths) {
    const norm = normalizeGroupPath(vp);
    if (norm && !fullList.includes(norm)) fullList.push(norm);
  }
  if (!fullList.includes(fromStored)) fullList.push(fromStored);
  if (!fullList.includes(toStored)) fullList.push(toStored);

  // Collect the entire branch being moved (parent and all sub-branches)
  const isBranchMember = (p: string, root: string) => p === root || p.startsWith(root + " | ");
  const movedBranch = fullList.filter((p) => isBranchMember(p, fromStored));
  if (movedBranch.length === 0) return declaredGroups;

  // Remove moved branch from list
  const remaining = fullList.filter((p) => !isBranchMember(p, fromStored));

  if (position === "before") {
    const targetIdx = remaining.findIndex((p) => isBranchMember(p, toStored));
    const insertIdx = targetIdx >= 0 ? targetIdx : 0;
    remaining.splice(insertIdx, 0, ...movedBranch);
  } else {
    let lastTargetIdx = -1;
    for (let i = remaining.length - 1; i >= 0; i--) {
      if (isBranchMember(remaining[i], toStored)) {
        lastTargetIdx = i;
        break;
      }
    }
    const insertIdx = lastTargetIdx >= 0 ? lastTargetIdx + 1 : remaining.length;
    remaining.splice(insertIdx, 0, ...movedBranch);
  }

  // Deduplicate preserving order
  return [...new Set(remaining)];
}
