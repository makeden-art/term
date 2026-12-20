const crypto = require("crypto");
const fsSync = require("fs");
const os = require("os");
const path = require("path");

/**
 * Returns the directory where DMTerm stores TOFU trust databases.
 * Falls back to ~/.config/DMTerm when running outside Electron (e.g. Vitest).
 * @returns {string}
 */
function defaultTrustDir() {
  try {
    const { app } = require("electron");
    if (app && typeof app.getPath === "function") {
      return app.getPath("userData");
    }
  } catch {
    /* not inside Electron */
  }
  return path.join(os.homedir(), ".config", "DMTerm");
}

function readJsonMap(filePath) {
  try {
    if (!fsSync.existsSync(filePath)) return {};
    const parsed = JSON.parse(fsSync.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeJsonMap(filePath, data) {
  const dir = path.dirname(filePath);
  fsSync.mkdirSync(dir, { recursive: true });
  fsSync.writeFileSync(filePath, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
}

/**
 * Trust-On-First-Use (TOFU) verification for TLS peer certificates (RDP / SPICE).
 * @param {string} key Identifier such as "rdp:host:3389" or "spice:host:5900"
 * @param {{ raw?: Buffer | Uint8Array } | null | undefined} peerCert
 * @param {{ storePath?: string }} [opts]
 * @returns {{ ok: boolean; status: "trusted" | "trusted_new" | "mismatch" | "missing_cert"; fingerprint?: string; expected?: string; actual?: string }}
 */
function verifyTofuCert(key, peerCert, opts = {}) {
  if (!peerCert || !peerCert.raw) {
    return { ok: false, status: "missing_cert" };
  }
  const rawBuf = Buffer.isBuffer(peerCert.raw) ? peerCert.raw : Buffer.from(peerCert.raw);
  const fingerprint = crypto.createHash("sha256").update(rawBuf).digest("hex");
  const storePath = opts.storePath || path.join(defaultTrustDir(), "trusted_certs.json");
  const store = readJsonMap(storePath);
  const entryKey = String(key || "").trim();

  if (!Object.prototype.hasOwnProperty.call(store, entryKey)) {
    store[entryKey] = fingerprint;
    try {
      writeJsonMap(storePath, store);
    } catch {
      /* ignore write failures on read-only fs */
    }
    return { ok: true, status: "trusted_new", fingerprint };
  }

  const expected = String(store[entryKey] || "");
  if (expected === fingerprint) {
    return { ok: true, status: "trusted", fingerprint };
  }

  return { ok: false, status: "mismatch", expected, actual: fingerprint };
}

/**
 * Trust (or update) a TOFU TLS certificate fingerprint for a host key (e.g. "rdp:host:3389").
 * @param {string} key
 * @param {string} fingerprint
 * @param {{ storePath?: string }} [opts]
 * @returns {{ ok: boolean; key?: string; fingerprint?: string; error?: string }}
 */
function trustTofuCert(key, fingerprint, opts = {}) {
  const entryKey = String(key || "").trim();
  const fp = String(fingerprint || "").trim().toLowerCase();
  if (!entryKey || !fp) {
    return { ok: false, error: "Invalid key or fingerprint" };
  }
  const storePath = opts.storePath || path.join(defaultTrustDir(), "trusted_certs.json");
  const store = readJsonMap(storePath);
  store[entryKey] = fp;
  writeJsonMap(storePath, store);
  return { ok: true, key: entryKey, fingerprint: fp };
}

function extractSshKeyType(keyBuf) {
  try {
    const buf = Buffer.isBuffer(keyBuf) ? keyBuf : Buffer.from(keyBuf);
    if (buf.length < 4) return "unknown";
    const len = buf.readUInt32BE(0);
    if (len <= 0 || len > 128 || 4 + len > buf.length) return "unknown";
    return buf.subarray(4, 4 + len).toString("ascii");
  } catch {
    return "unknown";
  }
}

function hostMatchesKnownHostsField(hostsField, host, port) {
  const normHost = String(host || "").trim().toLowerCase();
  const portNum = Number(port) || 22;
  const bracketed = `[${normHost}]:${portNum}`;
  const tokens = String(hostsField || "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  for (const tok of tokens) {
    if (tok === bracketed) return true;
    if (portNum === 22 && tok === normHost) return true;
  }
  return false;
}

/**
 * Verifies an SSH server host key against ~/.ssh/known_hosts first, falling back to TOFU pinning.
 * Compatible with ssh2's synchronous `hostVerifier(keyBuf)` callback.
 * @param {string} host
 * @param {number} port
 * @param {Buffer | Uint8Array} keyBuf
 * @param {{ knownHostsPath?: string; storePath?: string }} [opts]
 * @returns {{ ok: boolean; status: string; fingerprint: string; expected?: string; actual?: string }}
 */
function verifySshHostKey(host, port, keyBuf, opts = {}) {
  const buf = Buffer.isBuffer(keyBuf) ? keyBuf : Buffer.from(keyBuf);
  const keyB64 = buf.toString("base64");
  const keyType = extractSshKeyType(buf);
  const fingerprint =
    "SHA256:" + crypto.createHash("sha256").update(buf).digest("base64").replace(/=+$/, "");

  const normHost = String(host || "").trim().toLowerCase();
  const portNum = Number(port) || 22;
  const knownHostsPath = opts.knownHostsPath ?? path.join(os.homedir(), ".ssh", "known_hosts");

  try {
    if (knownHostsPath && fsSync.existsSync(knownHostsPath)) {
      const content = fsSync.readFileSync(knownHostsPath, "utf8");
      const lines = content.split(/\r?\n/);
      let hasMatchingHostAlgoMismatch = false;

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#") || line.startsWith("|")) continue;

        const parts = line.split(/\s+/);
        let idx = 0;
        let marker = "";
        if (parts[0] && parts[0].startsWith("@")) {
          marker = parts[0];
          idx = 1;
        }
        if (parts.length < idx + 3) continue;

        const hostsField = parts[idx];
        const algo = parts[idx + 1];
        const b64 = parts[idx + 2];

        if (!hostMatchesKnownHostsField(hostsField, normHost, portNum)) continue;

        if (marker === "@revoked" && b64 === keyB64) {
          return { ok: false, status: "known_hosts_revoked", fingerprint };
        }
        if (b64 === keyB64 && marker !== "@revoked") {
          return { ok: true, status: "known_hosts_match", fingerprint };
        }
        if (algo === keyType && marker !== "@revoked") {
          hasMatchingHostAlgoMismatch = true;
        }
      }

      if (hasMatchingHostAlgoMismatch) {
        return { ok: false, status: "known_hosts_mismatch", fingerprint };
      }
    }
  } catch {
    /* ignore unreadable known_hosts and continue to TOFU */
  }

  const storePath = opts.storePath || path.join(defaultTrustDir(), "trusted_ssh_hosts.json");
  const store = readJsonMap(storePath);
  const tofuKey = `${normHost}:${portNum}:${keyType}`;

  if (!Object.prototype.hasOwnProperty.call(store, tofuKey)) {
    store[tofuKey] = fingerprint;
    try {
      writeJsonMap(storePath, store);
    } catch {
      /* ignore write failures on read-only fs */
    }
    return { ok: true, status: "tofu_new", fingerprint };
  }

  const expected = String(store[tofuKey] || "");
  if (expected === fingerprint) {
    return { ok: true, status: "tofu_match", fingerprint };
  }

  return { ok: false, status: "tofu_mismatch", expected, actual: fingerprint };
}

module.exports = {
  defaultTrustDir,
  verifyTofuCert,
  trustTofuCert,
  verifySshHostKey
};
