import { describe, it, expect } from "vitest";

function parseVirtViewerConfig(raw: string) {
  if (!raw || typeof raw !== "string") {
    return {
      type: "spice",
      host: "",
      title: "SPICE Session",
      raw: ""
    };
  }

  const lines = raw.split(/\r?\n/);
  const config: Record<string, string> = {};
  let currentKey: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      currentKey = null;
      continue;
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx !== -1) {
      const key = line.slice(0, eqIdx).trim().toLowerCase();
      const val = line.slice(eqIdx + 1).trim();
      config[key] = val;
      currentKey = key;
    } else if (currentKey === "ca") {
      config["ca"] = (config["ca"] ? config["ca"] + "\n" : "") + trimmed;
    }
  }

  let pveVmId: string | undefined = undefined;
  let pveNode: string | undefined = undefined;
  let pvePort: number | undefined = undefined;

  const rawHost = config["host"] || "";
  if (rawHost.startsWith("pvespiceproxy:")) {
    const parts = rawHost.split(":");
    if (parts.length >= 5) {
      pveVmId = parts[2] || undefined;
      pveNode = parts[3] || undefined;
      const parsedPort = Number(parts[4]);
      if (!Number.isNaN(parsedPort) && parsedPort > 0) {
        pvePort = parsedPort;
      }
    }
  }

  const explicitPort = config["port"] ? Number(config["port"]) : undefined;
  const explicitTlsPort = config["tls-port"] ? Number(config["tls-port"]) : undefined;

  const port = explicitPort || pvePort;
  const tlsPort = explicitTlsPort;

  return {
    type: config["type"] || "spice",
    host: rawHost,
    port,
    tlsPort,
    password: config["password"] || "",
    title: config["title"] || (pveVmId ? `CT/VM ${pveVmId} (${pveNode || "Proxmox"})` : "SPICE Session"),
    proxy: config["proxy"] || "",
    ca: config["ca"] || "",
    fullscreen: config["fullscreen"] === "1",
    deleteThisFile: config["delete-this-file"] === "1",
    hostSubject: config["host-subject"] || "",
    toggleFullscreen: config["toggle-fullscreen"] || "",
    releaseCursor: config["release-cursor"] || "",
    secureAttention: config["secure-attention"] || "",
    pveVmId,
    pveNode,
    pvePort,
    raw
  };
}

describe("spiceParser", () => {
  it("parses standard Proxmox .vv file correctly", () => {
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

  it("parses Proxmox CT 999 pvespiceproxy file correctly", () => {
    const pveSample = `[virt-viewer]
title=CT 999
host=pvespiceproxy:6af2b549:999:gdc-hv-01:61006::570c65b5939b2beab8ac740ae64689bf7dbad82a
password=c358d7333909399a95584d840562113ea4c7354d
host-subject=OU=PVE Cluster Node,O=Proxmox Virtual Environment,CN=gdc-hv-01.lan
toggle-fullscreen=Shift+F11
type=spice
ca=-----BEGIN CERTIFICATE-----\\nMIIFzTCCA7WgAwIBAgIUIOZk7nznN9+RMR5ZaZ03xEvzI+kwDQYJKoZIhvcNAQEL`;

    const res = parseVirtViewerConfig(pveSample);
    expect(res.type).toBe("spice");
    expect(res.title).toBe("CT 999");
    expect(res.pveVmId).toBe("999");
    expect(res.pveNode).toBe("gdc-hv-01");
    expect(res.pvePort).toBe(61006);
    expect(res.port).toBe(61006);
    expect(res.hostSubject).toBe("OU=PVE Cluster Node,O=Proxmox Virtual Environment,CN=gdc-hv-01.lan");
    expect(res.password).toBe("c358d7333909399a95584d840562113ea4c7354d");
    expect(res.toggleFullscreen).toBe("Shift+F11");
  });
});
