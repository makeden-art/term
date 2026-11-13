export type RdpConfig = {
  host: string;
  port: number;
  user?: string;
  domain?: string;
  password?: string;
  title?: string;
  desktopWidth?: number;
  desktopHeight?: number;
  fullscreen?: boolean;
  sharedFolder?: string;
  rdpClientMode?: "auto" | "embedded" | "native";
  raw?: string;
};

/**
 * Parses Microsoft Remote Desktop Protocol (.rdp) configuration text.
 * Standard format: <key>:<type>:<value> where type is 's' (string), 'i' (int), 'b' (binary)
 * Also supports simple <key>=<value> format.
 */
export function parseRdpConfig(raw: string): RdpConfig {
  if (!raw || typeof raw !== "string") {
    return {
      host: "127.0.0.1",
      port: 3389,
      raw: ""
    };
  }

  const lines = raw.split(/\r?\n/);
  const map: Record<string, string> = {};

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;

    // Check standard format: key:type:value
    const firstColon = trimmed.indexOf(":");
    if (firstColon !== -1) {
      const secondColon = trimmed.indexOf(":", firstColon + 1);
      if (secondColon !== -1) {
        const key = trimmed.slice(0, firstColon).trim().toLowerCase();
        // type is trimmed.slice(firstColon + 1, secondColon).trim()
        const val = trimmed.slice(secondColon + 1).trim();
        map[key] = val;
        continue;
      }
    }

    // Fallback format: key=value
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx !== -1) {
      const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
      const val = trimmed.slice(eqIdx + 1).trim();
      map[key] = val;
    }
  }

  // Address parsing from 'full address' or 'server' or 'host'
  const rawAddr = map["full address"] || map["server"] || map["host"] || "";
  let host = rawAddr;
  let port = 3389;

  if (rawAddr.includes(":")) {
    const parts = rawAddr.split(":");
    host = parts[0].trim();
    const p = Number(parts[1]);
    if (!Number.isNaN(p) && p > 0) {
      port = p;
    }
  }

  if (!host) {
    host = "127.0.0.1";
  }

  // Specific port override
  if (map["server port"]) {
    const p = Number(map["server port"]);
    if (!Number.isNaN(p) && p > 0) port = p;
  } else if (map["port"]) {
    const p = Number(map["port"]);
    if (!Number.isNaN(p) && p > 0) port = p;
  }

  const user = map["username"] || map["user"] || undefined;
  const domain = map["domain"] || undefined;
  const password = map["password"] || undefined;

  let desktopWidth: number | undefined;
  if (map["desktopwidth"]) {
    const w = Number(map["desktopwidth"]);
    if (!Number.isNaN(w) && w > 0) desktopWidth = w;
  }

  let desktopHeight: number | undefined;
  if (map["desktopheight"]) {
    const h = Number(map["desktopheight"]);
    if (!Number.isNaN(h) && h > 0) desktopHeight = h;
  }

  // screen mode id: 2 = fullscreen, 1 = windowed
  const screenMode = Number(map["screen mode id"]);
  const fullscreen = screenMode === 2 || map["fullscreen"] === "1" || map["fullscreen"] === "true";

  const sharedFolder = map["shared folder"] || map["sharedfolder"] || map["drive"] || map["drivestoredirect"] || undefined;

  let title = map["title"] || map["alternate shell"] || "";
  if (!title) {
    title = user ? `${user}@${host}:${port}` : `${host}:${port}`;
  }

  return {
    host,
    port,
    user,
    domain,
    password,
    title,
    desktopWidth,
    desktopHeight,
    fullscreen,
    sharedFolder,
    raw
  };
}
