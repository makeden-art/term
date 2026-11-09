const net = require("net");
const { WebSocketServer } = require("ws");
const crypto = require("crypto");

const proxies = new Map();

/**
 * Starts a local WebSocket server that forwards traffic to a remote TCP VNC server.
 * @param {{ host: string; port?: number }} req
 * @returns {Promise<{ proxyId: string; wsPort: number; token: string }>}
 */
function startVncProxy({ host, port = 5900 }) {
  const token = crypto.randomBytes(16).toString("hex");
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });

  return new Promise((resolve, reject) => {
    let resolved = false;

    wss.on("listening", () => {
      const address = wss.address();
      const wsPort = typeof address === "object" && address ? address.port : 0;
      const proxyId = crypto.randomUUID();

      wss.on("connection", (ws, req) => {
        try {
          const url = new URL(req.url, `http://127.0.0.1:${wsPort}`);
          if (url.searchParams.get("token") !== token) {
            ws.close(1008, "Unauthorized");
            return;
          }
        } catch {
          ws.close(1008, "Invalid Request");
          return;
        }

        const tcpSocket = net.connect({ host: host || "127.0.0.1", port: Number(port) || 5900 });

        tcpSocket.on("connect", () => {
          // Connected to target VNC server
        });

        tcpSocket.on("data", (data) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(data);
          }
        });

        ws.on("message", (msg) => {
          if (tcpSocket.writable) {
            tcpSocket.write(msg);
          }
        });

        const cleanup = () => {
          try { tcpSocket.destroy(); } catch {}
          try { ws.close(); } catch {}
        };

        tcpSocket.on("error", (_err) => cleanup());
        tcpSocket.on("close", cleanup);
        ws.on("error", (_err) => cleanup());
        ws.on("close", cleanup);
      });

      proxies.set(proxyId, { wss, token, wsPort });
      resolved = true;
      resolve({ proxyId, wsPort, token });
    });

    wss.on("error", (err) => {
      if (!resolved) {
        reject(err);
      }
    });
  });
}

/**
 * Stops and tears down the proxy instance.
 * @param {{ proxyId: string }} req
 */
function stopVncProxy({ proxyId }) {
  if (!proxyId) return { ok: false };
  const p = proxies.get(proxyId);
  if (p) {
    try {
      p.wss.close();
    } catch {}
    proxies.delete(proxyId);
  }
  return { ok: true };
}

module.exports = {
  startVncProxy,
  stopVncProxy,
};
