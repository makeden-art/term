import { describe, it, expect } from "vitest";
import { parseSessionsFromCsv } from "./csvParser";

describe("parseSessionsFromCsv", () => {
  it("parses CSV example with semicolon delimiter", () => {
    const csv = `Name;Host;ConnectionType
server1-prod;server1.example.com;SSHShell
server2-test;192.168.0.2;SSHShell
server3-dev;192.168.0.3;SSHShell
server4-stage;192.168.0.4;SSHShell`;

    const sessions = parseSessionsFromCsv(csv);
    expect(sessions).toHaveLength(4);
    expect(sessions[0]).toEqual({
      name: "server1-prod",
      host: "server1.example.com",
      port: 22,
      user: "",
      connectionType: "SSHShell",
      kind: "ssh"
    });
    expect(sessions[1]).toEqual({
      name: "server2-test",
      host: "192.168.0.2",
      port: 22,
      user: "",
      connectionType: "SSHShell",
      kind: "ssh"
    });
  });

  it("parses comma-separated CSV with port and user", () => {
    const csv = `Name,Host,Port,User
Server1,10.0.0.1,2222,admin
Server2,10.0.0.2,,root`;

    const sessions = parseSessionsFromCsv(csv);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toEqual({
      name: "Server1",
      host: "10.0.0.1",
      port: 2222,
      user: "admin",
      connectionType: "SSHShell",
      kind: "ssh"
    });
    expect(sessions[1].port).toBe(22);
    expect(sessions[1].user).toBe("root");
    expect(sessions[1].kind).toBe("ssh");
  });

  it("parses VNC sessions from CSV with port 5900 default", () => {
    const csv = `Name;Host;ConnectionType
VNC Desktop;192.168.1.50;VNC`;

    const sessions = parseSessionsFromCsv(csv);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toEqual({
      name: "VNC Desktop",
      host: "192.168.1.50",
      port: 5900,
      user: "",
      connectionType: "VNC",
      kind: "vnc"
    });
  });

  it("handles empty or whitespace input safely", () => {
    expect(parseSessionsFromCsv("")).toEqual([]);
    expect(parseSessionsFromCsv("   \n\n  ")).toEqual([]);
  });
});
