import { describe, it, expect } from "vitest";
import { parseRdpConfig } from "./rdpParser";

describe("parseRdpConfig", () => {
  it("parses standard Microsoft .rdp format correctly", () => {
    const raw = `
full address:s:192.168.1.150:3390
username:s:Administrator
domain:s:CORP
screen mode id:i:2
desktopwidth:i:1920
desktopheight:i:1080
prompt for credentials:i:1
`;
    const cfg = parseRdpConfig(raw);
    expect(cfg.host).toBe("192.168.1.150");
    expect(cfg.port).toBe(3390);
    expect(cfg.user).toBe("Administrator");
    expect(cfg.domain).toBe("CORP");
    expect(cfg.desktopWidth).toBe(1920);
    expect(cfg.desktopHeight).toBe(1080);
    expect(cfg.fullscreen).toBe(true);
    expect(cfg.title).toBe("Administrator@192.168.1.150:3390");
  });

  it("handles default RDP port (3389) and windowed mode", () => {
    const raw = `
full address:s:win-server.local
username:s:user1
screen mode id:i:1
`;
    const cfg = parseRdpConfig(raw);
    expect(cfg.host).toBe("win-server.local");
    expect(cfg.port).toBe(3389);
    expect(cfg.user).toBe("user1");
    expect(cfg.fullscreen).toBe(false);
  });

  it("handles key=value simple syntax fallback", () => {
    const raw = `
host=10.0.0.55
port=3399
user=root
password=secret
`;
    const cfg = parseRdpConfig(raw);
    expect(cfg.host).toBe("10.0.0.55");
    expect(cfg.port).toBe(3399);
    expect(cfg.user).toBe("root");
    expect(cfg.password).toBe("secret");
  });

  it("handles empty or invalid content gracefully", () => {
    const cfg = parseRdpConfig("");
    expect(cfg.host).toBe("127.0.0.1");
    expect(cfg.port).toBe(3389);
  });
});
