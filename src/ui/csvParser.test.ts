import { describe, it, expect } from "vitest";
import { parseSessionsFromCsv } from "./csvParser";

describe("parseSessionsFromCsv", () => {
  it("parses ticket #88 example with semicolon delimiter", () => {
    const csv = `Name;Host;ConnectionType
nmb2b-t-wbl2;nmb2b-t-wbl2;SSHShell
nmb2b-t-wbl1;nmb2b-t-wbl1;SSHShell
nmb2b-d-wbl1;192.168.0.2;SSHShell
nmb2b-d-wbl4;192.168.0.3;SSHShell`;

    const sessions = parseSessionsFromCsv(csv);
    expect(sessions).toHaveLength(4);
    expect(sessions[0]).toEqual({
      name: "nmb2b-t-wbl2",
      host: "nmb2b-t-wbl2",
      port: 22,
      user: "",
      connectionType: "SSHShell"
    });
    expect(sessions[2]).toEqual({
      name: "nmb2b-d-wbl1",
      host: "192.168.0.2",
      port: 22,
      user: "",
      connectionType: "SSHShell"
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
      connectionType: "SSHShell"
    });
    expect(sessions[1].port).toBe(22);
    expect(sessions[1].user).toBe("root");
  });

  it("handles empty or whitespace input safely", () => {
    expect(parseSessionsFromCsv("")).toEqual([]);
    expect(parseSessionsFromCsv("   \n\n  ")).toEqual([]);
  });
});
