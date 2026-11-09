import { describe, it, expect } from "vitest";
import net from "node:net";
import { startVncProxy, stopVncProxy } from "../../electron/vncProxy.cjs";

describe("vncProxy", () => {
  it("starts and stops local WebSocket proxy cleanly", async () => {
    // Spin up a mock TCP server simulating a VNC server
    const mockVncServer = net.createServer((socket) => {
      socket.write("RFB 003.008\n");
    });

    await new Promise<void>((resolve) => {
      mockVncServer.listen(0, "127.0.0.1", () => resolve());
    });

    const addr = mockVncServer.address() as net.AddressInfo;
    const vncPort = addr.port;

    const proxy = await startVncProxy({ host: "127.0.0.1", port: vncPort });
    expect(proxy).toBeDefined();
    expect(proxy.wsPort).toBeGreaterThan(0);
    expect(proxy.token).toBeDefined();
    expect(proxy.proxyId).toBeDefined();

    // Stop proxy
    const stopRes = stopVncProxy({ proxyId: proxy.proxyId });
    expect(stopRes.ok).toBe(true);

    await new Promise<void>((resolve) => {
      mockVncServer.close(() => resolve());
    });
  });
});
