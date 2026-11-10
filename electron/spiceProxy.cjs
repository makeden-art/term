const net = require("net");
const tls = require("tls");
const { WebSocketServer } = require("ws");
const crypto = require("crypto");

const proxies = new Map();

/**
 * Parses HTTP CONNECT response from proxy.
 * Reads until \r\n\r\n and verifies HTTP 200 status code.
 * @param {net.Socket} socket
 * @returns {Promise<{ ok: boolean; statusCode: number; extraData?: Buffer }>}
 */
function handleHttpConnect(socket, targetHost, targetPort) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);

    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const headerEnd = buf.indexOf("\r\n\r\n");
      if (headerEnd !== -1) {
        socket.removeListener("data", onData);
        socket.removeListener("error", onError);
        socket.removeListener("close", onClose);

        const headerStr = buf.slice(0, headerEnd).toString("utf8");
        const extraData = buf.slice(headerEnd + 4);
        const match = headerStr.match(/^HTTP\/\d\.\d\s+(\d{3})/i);
        const statusCode = match ? Number(match[1]) : 0;

        if (statusCode >= 200 && statusCode < 300) {
          resolve({ ok: true, statusCode, extraData: extraData.length > 0 ? extraData : undefined });
        } else {
          let errorMsg = `Proxy CONNECT failed with status: ${statusCode}\n${headerStr}`;
          if (statusCode === 401 || headerStr.toLowerCase().includes("invalid ticket")) {
            errorMsg = "Срок действия одноразового тикета Proxmox истёк (билет действителен только 30 секунд). Скачайте свежий SPICE-файл в Proxmox.";
          }
          reject(new Error(errorMsg));
        }
      }
    };

    const onError = (err) => {
      socket.removeListener("data", onData);
      reject(err);
    };

    const onClose = () => {
      socket.removeListener("data", onData);
      reject(new Error("Proxy closed connection prematurely during CONNECT handshake"));
    };

    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);

    const connectReq = `CONNECT ${targetHost}:${targetPort} HTTP/1.0\r\nHost: ${targetHost}:${targetPort}\r\nUser-Agent: DMTerm-SPICE\r\n\r\n`;
    socket.write(connectReq);
  });
}

/**
 * Creates an established TCP/TLS socket to the remote SPICE server (via proxy if configured).
 * @param {{
 *   host: string;
 *   port?: number;
 *   tlsPort?: number;
 *   proxy?: string;
 *   ca?: string;
 *   hostSubject?: string;
 * }} options
 * @returns {Promise<net.Socket>}
 */
async function createSpiceTargetSocket(options) {
  const { host, port, tlsPort, proxy, ca, hostSubject } = options;

  if (proxy) {
    let proxyHost = "127.0.0.1";
    let proxyPort = 3128;
    try {
      const u = new URL(proxy);
      proxyHost = u.hostname;
      proxyPort = Number(u.port) || 3128;
    } catch {
      const parts = proxy.replace(/^https?:\/\//i, "").split(":");
      proxyHost = parts[0] || "127.0.0.1";
      proxyPort = Number(parts[1]) || 3128;
    }

    const effectiveTargetPort = tlsPort || port || 61000;
    const rawSocket = net.connect({ host: proxyHost, port: proxyPort });

    await new Promise((resolve, reject) => {
      rawSocket.once("connect", resolve);
      rawSocket.once("error", reject);
    });

    const connectRes = await handleHttpConnect(rawSocket, host, effectiveTargetPort);

    // If there is TLS (e.g. tlsPort or ca is provided, typical in Proxmox)
    if (tlsPort || ca || host.startsWith("pvespiceproxy:")) {
      return new Promise((resolve, reject) => {
        const formattedCa = ca ? ca.replace(/\\n/g, "\n") : undefined;
        const tlsSocket = tls.connect({
          socket: rawSocket,
          rejectUnauthorized: false,
          checkServerIdentity: () => undefined,
          ca: formattedCa ? [formattedCa] : undefined
        });

        if (connectRes.extraData) {
          tlsSocket.unshift(connectRes.extraData);
        }

        tlsSocket.once("secureConnect", () => resolve(tlsSocket));
        tlsSocket.once("error", reject);
      });
    }

    if (connectRes.extraData) {
      rawSocket.unshift(connectRes.extraData);
    }
    return rawSocket;
  }

  // Direct connection without proxy
  if (tlsPort) {
    return new Promise((resolve, reject) => {
      const formattedCa = ca ? ca.replace(/\\n/g, "\n") : undefined;
      const tlsSocket = tls.connect({
        host: host || "127.0.0.1",
        port: Number(tlsPort),
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        ca: formattedCa ? [formattedCa] : undefined
      });
      tlsSocket.once("secureConnect", () => resolve(tlsSocket));
      tlsSocket.once("error", reject);
    });
  }

  const rawSocket = net.connect({ host: host || "127.0.0.1", port: Number(port) || 5900 });
  await new Promise((resolve, reject) => {
    rawSocket.once("connect", resolve);
    rawSocket.once("error", reject);
  });
  return rawSocket;
}

/**
 * Starts a local WebSocket-to-SPICE bridge.
 * @param {{
 *   host: string;
 *   port?: number;
 *   tlsPort?: number;
 *   proxy?: string;
 *   ca?: string;
 *   hostSubject?: string;
 * }} req
 * @returns {Promise<{ proxyId: string; wsPort: number; token: string }>}
 */
function startSpiceProxy(req) {
  const token = crypto.randomBytes(16).toString("hex");
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });

  return new Promise((resolve, reject) => {
    let resolved = false;

    wss.on("listening", () => {
      const address = wss.address();
      const wsPort = typeof address === "object" && address ? address.port : 0;
      const proxyId = crypto.randomUUID();

      wss.on("connection", async (ws, wsReq) => {
        try {
          const url = new URL(wsReq.url, `http://127.0.0.1:${wsPort}`);
          if (url.searchParams.get("token") !== token) {
            ws.close(1008, "Unauthorized");
            return;
          }
        } catch {
          ws.close(1008, "Invalid Request");
          return;
        }

        let targetSocket = null;
        try {
          targetSocket = await createSpiceTargetSocket(req);
        } catch (err) {
          console.error("[spiceProxy] Error connecting to remote target:", err);
          ws.close(1011, `Cannot connect to target: ${err?.message || err}`);
          return;
        }

        targetSocket.on("data", (data) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(data);
          }
        });

        ws.on("message", (msg) => {
          if (targetSocket.writable) {
            targetSocket.write(msg);
          }
        });

        const cleanup = () => {
          try { targetSocket.destroy(); } catch {}
          try { ws.close(); } catch {}
        };

        targetSocket.on("error", cleanup);
        targetSocket.on("close", cleanup);
        ws.on("error", cleanup);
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
function stopSpiceProxy({ proxyId }) {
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
  handleHttpConnect,
  createSpiceTargetSocket,
  startSpiceProxy,
  stopSpiceProxy,
};
