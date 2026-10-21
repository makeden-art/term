const path = require("path");

/**
 * Разворачивает ведущий ~ в пути (как в OpenSSH).
 * @param {string} p
 * @param {string} homeDir
 * @returns {string | undefined}
 */
function expandUserMaybe(p, homeDir) {
  if (!p || typeof p !== "string") return undefined;
  const t = p.trim();
  if (!t) return undefined;
  if (t.startsWith("~/") || t.startsWith("~\\")) return path.join(homeDir, t.slice(2));
  if (t === "~") return homeDir;
  return t;
}

/**
 * Первый «обычный» алиас из строки Host (без *, ?, !).
 * @param {string[]} patterns
 * @returns {string | ""}
 */
function firstLiteralPattern(patterns) {
  for (const p of patterns) {
    if (!p || /[*?!]/.test(p)) continue;
    return p.trim();
  }
  return "";
}

/**
 * Разбирает строку [user@]host[:port]
 * @param {string} str
 */
function parseUserHostPort(str) {
  let s = String(str || "").trim();
  let user = "";
  let port = 22;

  const atIdx = s.lastIndexOf("@");
  if (atIdx >= 0) {
    user = s.slice(0, atIdx);
    s = s.slice(atIdx + 1);
  }

  const colonIdx = s.lastIndexOf(":");
  if (colonIdx >= 0 && !s.includes("]")) {
    const pStr = s.slice(colonIdx + 1);
    const parsedP = parseInt(pStr, 10);
    if (Number.isFinite(parsedP) && parsedP > 0) {
      port = parsedP;
      s = s.slice(0, colonIdx);
    }
  }

  return { user, host: s, port };
}

/**
 * Парсит ~/.ssh/config в записи для импорта в DMTerm (Host / HostName / User / Port / IdentityFile / ProxyJump / DynamicForward / LocalForward).
 * Секции Match пропускаются.
 *
 * @param {string} text
 * @param {string} homeDir
 * @param {string} [defaultGroup="OpenSSH"]
 * @returns {Record<string, any>[]}
 */
function parseOpenSshConfigForImport(text, homeDir, defaultGroup = "OpenSSH") {
  const home = String(homeDir || "").trim() || process.env.HOME || process.env.USERPROFILE || "";
  const lines = String(text).split(/\r?\n/);
  /** @type {Record<string, any>[]} */
  const out = [];

  /** @type {Record<string, any>} */
  const globalDefaults = {
    user: "",
    port: 22,
    identityFile: "",
    forwardAgent: false,
    serverAliveInterval: undefined,
    serverAliveCountMax: undefined
  };

  let inMatch = false;
  /** @type {{ patterns: string[]; hostName: string; user: string; port: number | null; identityFile: string; jumpProxy: string; dynamicForwards: string[]; localForwards: string[]; forwardAgent: boolean | null; serverAliveInterval?: number; serverAliveCountMax?: number } | null} */
  let cur = null;

  const flush = () => {
    if (!cur) return;
    const patterns = cur.patterns || [];
    const literal = firstLiteralPattern(patterns);

    // Если это Host * или только паттерны с wildcards: обновляем глобальные дефолты
    const isOnlyWildcard = patterns.length > 0 && patterns.every((p) => /[*?!]/.test(p));
    if (isOnlyWildcard && !cur.hostName) {
      if (cur.user) globalDefaults.user = cur.user;
      if (cur.port) globalDefaults.port = cur.port;
      if (cur.identityFile) globalDefaults.identityFile = cur.identityFile;
      if (cur.forwardAgent !== null) globalDefaults.forwardAgent = cur.forwardAgent;
      if (cur.serverAliveInterval) globalDefaults.serverAliveInterval = cur.serverAliveInterval;
      if (cur.serverAliveCountMax) globalDefaults.serverAliveCountMax = cur.serverAliveCountMax;
      cur = null;
      return;
    }

    const host = String(cur.hostName || literal || "").trim();
    if (!host) {
      cur = null;
      return;
    }

    const name = String(literal || host).trim() || host;
    const idFile = expandUserMaybe(cur.identityFile || globalDefaults.identityFile, home);
    const jp = String(cur.jumpProxy || "").trim();
    const finalUser = String(cur.user || globalDefaults.user || "").trim();
    const finalPort = cur.port || globalDefaults.port || 22;
    const finalForwardAgent = cur.forwardAgent !== null ? cur.forwardAgent : globalDefaults.forwardAgent;

    const item = {
      name,
      host,
      port: finalPort,
      user: finalUser,
      identityFile: idFile || undefined,
      jumpProxy: jp,
      jumpEnabled: !!jp,
      authType: idFile ? "privateKey" : "password",
      group: defaultGroup || "OpenSSH"
    };

    if (cur.dynamicForwards.length > 0) {
      item.dynamicForward = cur.dynamicForwards.join(", ");
    }
    if (cur.localForwards.length > 0) {
      item.localForwards = cur.localForwards.join(", ");
    }
    if (finalForwardAgent) {
      item.forwardAgent = true;
    }
    const sai = cur.serverAliveInterval || globalDefaults.serverAliveInterval;
    if (sai) item.serverAliveInterval = sai;
    const sacm = cur.serverAliveCountMax || globalDefaults.serverAliveCountMax;
    if (sacm) item.serverAliveCountMax = sacm;

    out.push(item);
    cur = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;

    if (/^Match\s/i.test(line)) {
      flush();
      inMatch = true;
      cur = null;
      continue;
    }

    const hostM = line.match(/^Host\s+(.+)$/i);
    if (hostM) {
      flush();
      inMatch = false;
      const patterns = hostM[1]
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      cur = {
        patterns,
        hostName: "",
        user: "",
        port: null,
        identityFile: "",
        jumpProxy: "",
        dynamicForwards: [],
        localForwards: [],
        forwardAgent: null
      };
      continue;
    }

    if (inMatch || !cur) continue;

    const kv = line.match(/^([A-Za-z][A-Za-z0-9_]*)(?:\s*=\s*|\s+)(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    let val = kv[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }

    switch (key) {
      case "hostname":
        cur.hostName = val;
        break;
      case "user":
        cur.user = val;
        break;
      case "port": {
        const n = parseInt(val, 10);
        cur.port = Number.isFinite(n) && n > 0 ? n : null;
        break;
      }
      case "identityfile":
        cur.identityFile = val;
        break;
      case "proxyjump":
        cur.jumpProxy = val.toLowerCase() === "none" ? "" : val;
        break;
      case "dynamicforward":
        if (val) cur.dynamicForwards.push(val);
        break;
      case "localforward": {
        if (val) {
          const parts = val.trim().split(/\s+/);
          const lf = parts.length === 2 ? `${parts[0]}:${parts[1]}` : val.trim();
          cur.localForwards.push(lf);
        }
        break;
      }
      case "forwardagent":
        cur.forwardAgent = /^yes/i.test(val);
        break;
      case "serveraliveinterval": {
        const n = parseInt(val, 10);
        if (Number.isFinite(n) && n > 0) cur.serverAliveInterval = n;
        break;
      }
      case "serveralivecountmax": {
        const n = parseInt(val, 10);
        if (Number.isFinite(n) && n > 0) cur.serverAliveCountMax = n;
        break;
      }
      default:
        break;
    }
  }

  flush();

  // Second pass: Jump hosts resolution
  // If a session has jumpProxy referencing another Host defined in this config, resolve its details
  const hostMap = new Map();
  for (const s of out) {
    if (s.name) hostMap.set(s.name, s);
    if (s.host && !hostMap.has(s.host)) hostMap.set(s.host, s);
  }

  for (const s of out) {
    if (!s.jumpProxy) continue;
    const parts = s.jumpProxy.split(",").map((x) => x.trim()).filter(Boolean);
    const jumpList = [];
    for (const p of parts) {
      if (hostMap.has(p)) {
        const target = hostMap.get(p);
        jumpList.push({
          host: target.host,
          port: target.port || 22,
          user: target.user || "",
          identityFile: target.identityFile || ""
        });
      } else {
        const parsed = parseUserHostPort(p);
        jumpList.push({
          host: parsed.host,
          port: parsed.port || 22,
          user: parsed.user || "",
          identityFile: ""
        });
      }
    }
    if (jumpList.length > 0) {
      s.jumpProxies = jumpList;
      s.jumpEnabled = true;
    }
  }

  return out;
}

module.exports = { parseOpenSshConfigForImport };
