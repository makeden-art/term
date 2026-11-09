import { describe, it, expect } from "vitest";

function parseVirtViewerConfig(raw: string) {
  const lines = raw.split(/\r?\n/);
  const config: Record<string, string> = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx !== -1) {
      const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
      const val = trimmed.slice(eqIdx + 1).trim();
      config[key] = val;
    }
  }
  return {
    type: config["type"] || "spice",
    host: config["host"] || "",
    port: config["port"] ? Number(config["port"]) : undefined,
    tlsPort: config["tls-port"] ? Number(config["tls-port"]) : undefined,
    password: config["password"] || "",
    title: config["title"] || "SPICE Session",
    proxy: config["proxy"] || "",
    ca: config["ca"] || "",
    fullscreen: config["fullscreen"] === "1",
    deleteThisFile: config["delete-this-file"] === "1"
  };
}

describe("spiceParser", () => {
  it("parses Proxmox .vv file correctly", () => {
    const sampleVv = `[virt-viewer]
type=spice
host=192.168.88.5
port=3128
password=abc123xyz
tls-port=61000
fullscreen=0
title=VM 106 - debian-template - Proxmox
release-cursor=ctrl+alt
toggle-fullscreen=shift+f11
secure-attention=ctrl+alt+end
delete-this-file=1
proxy=http://192.168.88.5:3128`;

    const res = parseVirtViewerConfig(sampleVv);
    expect(res.type).toBe("spice");
    expect(res.host).toBe("192.168.88.5");
    expect(res.port).toBe(3128);
    expect(res.tlsPort).toBe(61000);
    expect(res.password).toBe("abc123xyz");
    expect(res.title).toBe("VM 106 - debian-template - Proxmox");
    expect(res.proxy).toBe("http://192.168.88.5:3128");
    expect(res.deleteThisFile).toBe(true);
  });
});
