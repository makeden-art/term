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
  if (t.startsWith("~/")) return path.join(homeDir, t.slice(2));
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
 * Парсит ~/.ssh/config в записи для импорта в DMTerm (Host / HostName / User / Port / IdentityFile / ProxyJump).
 * Секции Match пропускаются. Include не обрабатывается.
 *
 * @param {string} text
 * @param {string} homeDir
 * @returns {Record<string, any>[]}
 */
function parseOpenSshConfigForImport(text, homeDir) {
  const home = String(homeDir || "").trim() || process.env.HOME || process.env.USERPROFILE || "";
  const lines = String(text).split(/\r?\n/);
  /** @type {Record<string, any>[]} */
  const out = [];

  let inMatch = false;
  /** @type {{ patterns: string[]; hostName: string; user: string; port: number; identityFile: string; jumpProxy: string } | null} */
  let cur = null;

  const flush = () => {
    if (!cur) return;
    const patterns = cur.patterns || [];
    const literal = firstLiteralPattern(patterns);
    const host = String(cur.hostName || literal || "").trim();
    if (!host) {
      cur = null;
      return;
    }
    const name = String(literal || host).trim() || host;
    const idFile = expandUserMaybe(cur.identityFile, home);
    const jp = String(cur.jumpProxy || "").trim();
    out.push({
      name,
      host,
      port: typeof cur.port === "number" && cur.port > 0 ? cur.port : 22,
      user: String(cur.user || "").trim(),
      identityFile: idFile,
      jumpProxy: jp,
      jumpEnabled: !!jp,
      authType: idFile ? "privateKey" : "password",
      group: "OpenSSH"
    });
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
        port: 22,
        identityFile: "",
        jumpProxy: ""
      };
      continue;
    }

    if (inMatch || !cur) continue;

    const kv = line.match(/^([A-Za-z][A-Za-z0-9]*)\s+(.*)$/);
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
        cur.port = Number.isFinite(n) && n > 0 ? n : 22;
        break;
      }
      case "identityfile":
        cur.identityFile = val;
        break;
      case "proxyjump":
        cur.jumpProxy = val;
        break;
      default:
        break;
    }
  }

  flush();
  return out;
}

module.exports = { parseOpenSshConfigForImport };
