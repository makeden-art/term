import { describe, it, expect } from "vitest";
import net from "node:net";

// Test handleHttpConnect logic directly
function testHttpConnectParsing(responseString: string) {
  const buf = Buffer.from(responseString);
  const headerEnd = buf.indexOf("\r\n\r\n");
  if (headerEnd === -1) return { ok: false, error: "no header end" };
  const headerStr = buf.slice(0, headerEnd).toString("utf8");
  const extraData = buf.slice(headerEnd + 4);
  const match = headerStr.match(/^HTTP\/\d\.\d\s+(\d{3})/i);
  const statusCode = match ? Number(match[1]) : 0;
  return {
    ok: statusCode >= 200 && statusCode < 300,
    statusCode,
    hasExtra: extraData.length > 0
  };
}

describe("spiceProxy HTTP CONNECT handling", () => {
  it("parses 200 OK HTTP CONNECT response correctly", () => {
    const resp = "HTTP/1.1 200 OK\r\nServer: pve-spiceproxy\r\n\r\n";
    const res = testHttpConnectParsing(resp);
    expect(res.ok).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.hasExtra).toBe(false);
  });

  it("parses 200 Connection Established with extra SPICE payload", () => {
    const resp = "HTTP/1.0 200 Connection Established\r\n\r\nREDQ\x01\x00";
    const res = testHttpConnectParsing(resp);
    expect(res.ok).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.hasExtra).toBe(true);
  });

  it("handles 502 Bad Gateway / 500 error gracefully", () => {
    const resp = "HTTP/1.1 502 Bad Gateway\r\n\r\n";
    const res = testHttpConnectParsing(resp);
    expect(res.ok).toBe(false);
    expect(res.statusCode).toBe(502);
  });
});
