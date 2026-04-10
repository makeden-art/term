const fs = require('fs');
const json = JSON.parse(fs.readFileSync('dmterm-export-2026-04-08.json', 'utf8'));

const EMPTY_GROUP = "Без группы";

function normalizeGroupPath(raw) {
  const segs = String(raw || "")
    .replace(/\\/g, "|")
    .replace(/\//g, "|")
    .split(/\s*\|\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  return segs.join(" | ");
}

function mergeLegacyGroup(s) {
  const g = normalizeGroupPath(s.group || "");
  const sub = normalizeGroupPath(s.subgroup || "");
  if (!sub) return g;
  if (!g) return sub;
  return normalizeGroupPath(`${g}|${sub}`);
}

function sessionPathKey(s) {
  const merged = mergeLegacyGroup(s);
  if (!merged) return EMPTY_GROUP;
  return pathSegments(merged).join("|");
}

function pathSegments(pathKey) {
  if (!pathKey || pathKey === EMPTY_GROUP) return [EMPTY_GROUP];
  const segs = String(pathKey)
    .split(/\s*\|\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (segs.length === 0) return [EMPTY_GROUP];
  return segs;
}

function insert(root, parts, session, depth) {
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

function sessionSort(a, b) {
  return String(a.name || a.host).localeCompare(String(b.name || b.host), "ru");
}

function sortTree(node) {
  node.children.sort((a, b) => {
    if (a.segment === EMPTY_GROUP) return 1;
    if (b.segment === EMPTY_GROUP) return -1;
    return a.segment.localeCompare(b.segment, "ru");
  });
  node.sessions.sort(sessionSort);
  for (const c of node.children) sortTree(c);
}

function buildGroupForest(sessions, declaredGroupPaths = []) {
  const root = { segment: "", pathKey: "", sessions: [], children: [] };
  for (const s of sessions) {
    const pk = sessionPathKey(s);
    const parts = pathSegments(pk);
    insert(root, parts, s, 0);
  }
  sortTree(root);
  return root.children;
}

const t = Date.now();
const forest = buildGroupForest(json.sessions);
console.log(Date.now() - t, "ms");
console.log(JSON.stringify(forest, null, 2));
