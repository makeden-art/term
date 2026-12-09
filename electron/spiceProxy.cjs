const net = require("net");
const tls = require("tls");
const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const { verifyTofuCert } = require("./tlsTrust.cjs");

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

    const timer = setTimeout(() => {
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
      socket.removeListener("close", onClose);
      reject(new Error("Timeout waiting for proxy CONNECT response (10s)"));
    }, 10000);

    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const headerEnd = buf.indexOf("\r\n\r\n");
      if (headerEnd !== -1) {
        clearTimeout(timer);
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
      clearTimeout(timer);
      socket.removeListener("data", onData);
      socket.removeListener("close", onClose);
      reject(err);
    };

    const onClose = () => {
      clearTimeout(timer);
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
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
    try {
      rawSocket.setNoDelay(true);
      rawSocket.setKeepAlive(true, 10000);
    } catch {}

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        rawSocket.destroy();
        reject(new Error(`Timeout connecting to proxy ${proxyHost}:${proxyPort} (10s)`));
      }, 10000);
      rawSocket.once("connect", () => {
        clearTimeout(timer);
        resolve();
      });
      rawSocket.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const connectRes = await handleHttpConnect(rawSocket, host, effectiveTargetPort);

    // If there is TLS (e.g. tlsPort or ca is provided, typical in Proxmox)
    if (tlsPort || ca || (host && host.startsWith("pvespiceproxy:"))) {
      // Unshift extra data back into rawSocket BEFORE wrapping in TLSSocket
      // so that OpenSSL can consume the initial TLS record bytes
      if (connectRes.extraData && connectRes.extraData.length > 0) {
        rawSocket.unshift(connectRes.extraData);
      }

      return new Promise((resolve, reject) => {
        const formattedCa = ca ? ca.replace(/\\n/g, "\n") : undefined;
        const tlsOpts = formattedCa
          ? {
              socket: rawSocket,
              rejectUnauthorized: true,
              ca: [formattedCa],
              ...(hostSubject ? { checkServerIdentity: () => undefined } : {})
            }
          : {
              socket: rawSocket,
              rejectUnauthorized: false,
              checkServerIdentity: () => undefined
            };
        const tlsSocket = tls.connect(tlsOpts);

        const tlsTimer = setTimeout(() => {
          tlsSocket.destroy();
          reject(new Error("TLS handshake with SPICE server timed out (15s)"));
        }, 15000);

        tlsSocket.once("secureConnect", () => {
          clearTimeout(tlsTimer);
          if (!formattedCa) {
            const trust = verifyTofuCert(
              `spice:${host || "127.0.0.1"}:${effectiveTargetPort || 5900}`,
              tlsSocket.getPeerCertificate(true)
            );
            if (!trust.ok && trust.status === "mismatch") {
              try { tlsSocket.destroy(); } catch {}
              reject(new Error(`SPICE TLS certificate mismatch for ${host}:${effectiveTargetPort} (possible MITM)`));
              return;
            }
          }
          try {
            tlsSocket.setNoDelay(true);
            tlsSocket.setKeepAlive(true, 10000);
          } catch {}
          resolve(tlsSocket);
        });
        tlsSocket.once("error", (err) => {
          clearTimeout(tlsTimer);
          reject(err);
        });
      });
    }

    if (connectRes.extraData && connectRes.extraData.length > 0) {
      rawSocket.unshift(connectRes.extraData);
    }
    return rawSocket;
  }

  // Direct connection without proxy
  if (tlsPort) {
    return new Promise((resolve, reject) => {
      const formattedCa = ca ? ca.replace(/\\n/g, "\n") : undefined;
      const tlsOpts = formattedCa
        ? {
            host: host || "127.0.0.1",
            port: Number(tlsPort),
            rejectUnauthorized: true,
            ca: [formattedCa],
            ...(hostSubject ? { checkServerIdentity: () => undefined } : {})
          }
        : {
            host: host || "127.0.0.1",
            port: Number(tlsPort),
            rejectUnauthorized: false,
            checkServerIdentity: () => undefined
          };
      const tlsSocket = tls.connect(tlsOpts);
      const timer = setTimeout(() => {
        tlsSocket.destroy();
        reject(new Error(`Timeout connecting to ${host}:${tlsPort} (10s)`));
      }, 10000);
      tlsSocket.once("secureConnect", () => {
        clearTimeout(timer);
        if (!formattedCa) {
          const trust = verifyTofuCert(
            `spice:${host || "127.0.0.1"}:${Number(tlsPort)}`,
            tlsSocket.getPeerCertificate(true)
          );
          if (!trust.ok && trust.status === "mismatch") {
            try { tlsSocket.destroy(); } catch {}
            reject(new Error(`SPICE TLS certificate mismatch for ${host}:${tlsPort} (possible MITM)`));
            return;
          }
        }
        try {
          tlsSocket.setNoDelay(true);
          tlsSocket.setKeepAlive(true, 10000);
        } catch {}
        resolve(tlsSocket);
      });
      tlsSocket.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  const rawSocket = net.connect({ host: host || "127.0.0.1", port: Number(port) || 5900 });
  try {
    rawSocket.setNoDelay(true);
    rawSocket.setKeepAlive(true, 10000);
  } catch {}
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      rawSocket.destroy();
      reject(new Error(`Timeout connecting to ${host}:${port} (10s)`));
    }, 10000);
    rawSocket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    rawSocket.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return rawSocket;
}

function sendIpcError(win, proxyId, error) {
  if (!win) return;
  try {
    if (typeof win.send === "function" && !win.isDestroyed?.()) {
      win.send("spice:proxyError", { proxyId, error });
    } else if (win.webContents && !win.isDestroyed?.() && !win.webContents.isDestroyed?.()) {
      win.webContents.send("spice:proxyError", { proxyId, error });
    }
  } catch (err) {
    console.error("[spiceProxy] Error sending IPC error:", err);
  }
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
 * @param {import("electron").BrowserWindow | null} [win]
 * @returns {Promise<{ proxyId: string; wsPort: number; token: string }>}
 */
function startSpiceProxy(req, win) {
  const token = crypto.randomBytes(16).toString("hex");
  const wss = new WebSocketServer({
    port: 0,
    host: "127.0.0.1",
    perMessageDeflate: false
  });

  return new Promise((resolve, reject) => {
    let resolved = false;

    wss.on("listening", () => {
      const address = wss.address();
      const wsPort = typeof address === "object" && address ? address.port : 0;
      const proxyId = crypto.randomUUID();

      wss.on("connection", (ws, wsReq) => {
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

        if (ws._socket) {
          try {
            ws._socket.setNoDelay(true);
            ws._socket.setKeepAlive(true, 10000);
          } catch {}
        }

        const incomingQueue = [];
        let targetSocket = null;
        let isConnected = false;
        let isClosed = false;

        // CRITICAL: Attach message listener immediately to buffer all incoming chunks
        // (especially the initial SPICE send_hdr() packet) while createSpiceTargetSocket connects
        ws.on("message", (msg) => {
          if (isConnected && targetSocket && targetSocket.writable) {
            targetSocket.write(msg);
          } else {
            incomingQueue.push(msg);
          }
        });

        let drainTimer = null;
        const resumeIfDrained = () => {
          if (targetSocket && targetSocket.isPaused && targetSocket.isPaused() && ws.bufferedAmount < 128 * 1024) {
            try { targetSocket.resume(); } catch {}
          }
        };

        if (ws._socket) {
          ws._socket.on("drain", resumeIfDrained);
        }

        const cleanup = () => {
          if (isClosed) return;
          isClosed = true;
          incomingQueue.length = 0;
          if (drainTimer) {
            clearInterval(drainTimer);
            drainTimer = null;
          }
          if (targetSocket) {
            try { targetSocket.destroy(); } catch {}
            targetSocket = null;
          }
          try {
            if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
              ws.close();
            }
          } catch {}
        };

        ws.on("error", (err) => {
          console.error("[spiceProxy] WebSocket client error:", err?.message || err);
          cleanup();
        });

        ws.on("close", () => {
          cleanup();
        });

        createSpiceTargetSocket(req)
          .then((sock) => {
            if (isClosed) {
              try { sock.destroy(); } catch {}
              return;
            }
            targetSocket = sock;
            isConnected = true;

            try {
              targetSocket.setNoDelay(true);
            } catch {}

            targetSocket.on("data", (data) => {
              if (ws.readyState === ws.OPEN) {
                ws.send(data, { binary: true });
                // Backpressure: pause remote socket if local websocket buffer is filling up
                if (ws.bufferedAmount > 1024 * 1024) {
                  try { targetSocket.pause(); } catch {}
                  if (!drainTimer) {
                    drainTimer = setInterval(resumeIfDrained, 16);
                  }
                }
              }
            });

            targetSocket.on("error", (err) => {
              console.error("[spiceProxy] Target socket error:", err?.message || err);
              sendIpcError(win, proxyId, `Ошибка SPICE-сокета: ${err?.message || err}`);
              cleanup();
            });

            targetSocket.on("close", () => {
              cleanup();
            });

            // Flush all buffered packets (initial SPICE header REDQ, etc.)
            while (incomingQueue.length > 0) {
              const chunk = incomingQueue.shift();
              if (targetSocket.writable) {
                targetSocket.write(chunk);
              }
            }
          })
          .catch((err) => {
            const errorMsg = err?.message || String(err);
            console.error("[spiceProxy] Failed to connect to remote target:", errorMsg);
            sendIpcError(win, proxyId, errorMsg);
            try {
              ws.close(1011, errorMsg.slice(0, 100));
            } catch {}
            cleanup();
          });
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
