export const EMPTY_GROUP = "Без группы";

export function normalizeGroupPath(raw: string): string {
  const segs = String(raw || "")
    .replace(/\\/g, "|")
    .replace(/\//g, "|")
    .split(/\s*\|\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  return segs.join(" | ");
}

export function mergeLegacyGroup(s: any): string {
  const g = normalizeGroupPath(s.group || "");
  const sub = normalizeGroupPath(s.subgroup || "");
  if (!sub) return g;
  if (!g) return sub;
  return normalizeGroupPath(`${g}|${sub}`);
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

export function sessionPathKey(s: any): string {
  const merged = mergeLegacyGroup(s);
  if (!merged) return EMPTY_GROUP;
  return pathSegments(merged).join("|");
}

function sessionSort(a: any, b: any) {
  return (a.name || a.host).localeCompare(b.name || b.host, "ru");
}

function insert(root: any, parts: string[], session: any, depth: number) {
  if (depth >= parts.length) return;
  const seg = parts[depth];
  const pathHere = parts.slice(0, depth + 1).join("|");
  let child = root.children.find((c: any) => c.segment === seg);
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

function ensurePathOnly(root: any, parts: string[]) {
  let node = root;
  for (let depth = 0; depth < parts.length; depth++) {
    const seg = parts[depth];
    const pathHere = parts.slice(0, depth + 1).join("|");
    let child = node.children.find((c: any) => c.segment === seg);
    if (!child) {
      child = { segment: seg, pathKey: pathHere, sessions: [], children: [] };
      node.children.push(child);
    }
    node = child;
  }
}

function sortTree(node: any) {
  node.children.sort((a: any, b: any) => {
    if (a.segment === EMPTY_GROUP) return 1;
    if (b.segment === EMPTY_GROUP) return -1;
    return a.segment.localeCompare(b.segment, "ru");
  });
  node.sessions.sort(sessionSort);
  for (const c of node.children) sortTree(c);
}

export function buildGroupForest(sessions: any[], declaredGroupPaths: string[] = []): any[] {
  const root: any = { segment: "", pathKey: "", sessions: [], children: [] };
  for (const s of sessions) {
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
  sortTree(root);
  return root.children;
}
