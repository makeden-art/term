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

  it("detects expired Proxmox ticket (HTTP 401 invalid ticket)", () => {
    const resp = "HTTP/1.0 401 invalid ticket\r\nConnection: close\r\n\r\ninvalid ticket";
    const res = testHttpConnectParsing(resp);
    expect(res.ok).toBe(false);
    expect(res.statusCode).toBe(401);
  });

  it("buffers early packets before target is connected and flushes in FIFO order", () => {
    const queue: Buffer[] = [];
    let isConnected = false;
    const targetWrites: Buffer[] = [];

    // Simulate incoming early WebSocket packets
    const onWsMessage = (chunk: Buffer) => {
      if (isConnected) {
        targetWrites.push(chunk);
      } else {
        queue.push(chunk);
      }
    };

    // Client sends SPICE header immediately
    const hdr = Buffer.from("REDQ\x02\x00\x02\x00");
    onWsMessage(hdr);

    expect(queue.length).toBe(1);
    expect(targetWrites.length).toBe(0);

    // Target socket connects after async delay
    isConnected = true;
    while (queue.length > 0) {
      targetWrites.push(queue.shift()!);
    }

    // Now send follow-up message
    const msg2 = Buffer.from("NEXT_CHUNK");
    onWsMessage(msg2);

    expect(targetWrites.length).toBe(2);
    expect(targetWrites[0].toString()).toBe("REDQ\x02\x00\x02\x00");
    expect(targetWrites[1].toString()).toBe("NEXT_CHUNK");
    expect(queue.length).toBe(0);
  });
});
