const fs = require('fs');
const data = JSON.parse(fs.readFileSync('dmterm-export-2026-04-08.json'));
let sessions = [ { id: "1", name: "demo", group: "" } ];
let groups = [ "oldgroup" ];
const makeId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const existingIds = new Set(sessions.map((s) => s.id));

function normalizeGroupPath(raw) {
  return String(raw || "")
    .replace(/\\/g, "|")
    .replace(/\//g, "|")
    .split(/\s*\|\s*/)
    .map((x) => x.trim())
    .filter(Boolean).join(" | ");
}

function mergeLegacyGroup(s) {
  const g = normalizeGroupPath(s.group || "");
  const sub = normalizeGroupPath(s.subgroup || "");
  if (!sub) return g;
  if (!g) return sub;
  return normalizeGroupPath(`${g}|${sub}`);
}

const mapImportedRawSession = (s, existingIds, makeId) => {
    const id = !s?.id || existingIds.has(String(s.id)) ? makeId() : String(s.id);
    existingIds.add(id);
    const mergedGroup = mergeLegacyGroup({
      id,
      name: "",
      host: "",
      group: typeof s?.group === "string" ? s.group : "",
      subgroup: typeof s?.subgroup === "string" ? s.subgroup : undefined
    });
    return {
      id,
      name: String(s?.name || ""),
      group: mergedGroup,
    };
};

const sessionList = data.sessions || [];
const groupFromData = data.groups || [];
const importedSessions = sessionList.map((s) => mapImportedRawSession(s, existingIds, makeId));
const nextSessions = [...sessions, ...importedSessions];
const nextGroups = [
  ...new Set([
    ...groups,
    ...groupFromData,
    ...importedSessions.map((s) => (s.group || "").trim()).filter(Boolean)
  ])
];

console.log("importedSessions", importedSessions.length);
console.log("nextSessions", nextSessions.length);
console.log("nextGroups", nextGroups.length);

console.log("Simulating sanitizeGroupList:");
const sanitizeGroupList = (arr) => [
  ...new Set(arr.map((x) => normalizeGroupPath(String(x))).filter(Boolean))
];
const cleanedGroups = sanitizeGroupList(nextGroups);
console.log("cleanedGroups", cleanedGroups.length);

