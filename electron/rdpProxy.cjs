'use strict';

const tls = require('tls');
const net = require('net');
const { verifyTofuCert } = require('./tlsTrust.cjs');

// ── RDCleanPath ASN.1 DER Constants ──
const VERSION_1 = 3390; // 3389 + 1

// ASN.1 tag constants
const TAG_SEQUENCE = 0x30;
const TAG_INTEGER = 0x02;
const TAG_OCTET_STRING = 0x04;
const TAG_UTF8STRING = 0x0c;

// Context-specific EXPLICIT tags used by RDCleanPath
const TAG_CTX = (n) => 0xa0 + n;

// ────────────────────────────────────────────────────
// ASN.1 DER Low-Level Helpers
// ────────────────────────────────────────────────────

/**
 * Encode ASN.1 DER length bytes.
 */
function derEncodeLength(length) {
    if (length < 0x80) {
        return Buffer.from([length]);
    }
    const bytes = [];
    let temp = length;
    while (temp > 0) {
        bytes.unshift(temp & 0xff);
        temp >>= 8;
    }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
}

/**
 * Wrap content with a tag and proper DER length encoding.
 */
function derWrap(tag, content) {
    const len = derEncodeLength(content.length);
    return Buffer.concat([Buffer.from([tag]), len, content]);
}

/**
 * Encode an integer as ASN.1 DER INTEGER.
 */
function derEncodeInteger(value) {
    if (value === 0) {
        return derWrap(TAG_INTEGER, Buffer.from([0]));
    }
    const bytes = [];
    let temp = value;
    while (temp > 0) {
        bytes.unshift(temp & 0xff);
        temp >>= 8;
    }
    // Add leading zero if high bit set (to keep unsigned)
    if (bytes[0] & 0x80) {
        bytes.unshift(0);
    }
    return derWrap(TAG_INTEGER, Buffer.from(bytes));
}

/**
 * Encode a UTF-8 string as ASN.1 DER UTF8String.
 */
function derEncodeUtf8String(str) {
    return derWrap(TAG_UTF8STRING, Buffer.from(str, 'utf-8'));
}

/**
 * Encode raw bytes as ASN.1 DER OCTET STRING.
 */
function derEncodeOctetString(buf) {
    return derWrap(TAG_OCTET_STRING, buf);
}

/**
 * Wrap content in a context-specific EXPLICIT tag [n].
 */
function derWrapContext(tagNum, content) {
    return derWrap(TAG_CTX(tagNum), content);
}

/**
 * Decode DER length at offset. Returns { length, bytesRead }.
 */
function derDecodeLength(buf, offset) {
    const first = buf[offset];
    if (first < 0x80) {
        return { length: first, bytesRead: 1 };
    }
    const numBytes = first & 0x7f;
    let length = 0;
    for (let i = 0; i < numBytes; i++) {
        length = (length << 8) | buf[offset + 1 + i];
    }
    return { length, bytesRead: 1 + numBytes };
}

/**
 * Decode a DER TLV (Tag-Length-Value) at offset.
 * Returns { tag, value: Buffer, totalLength }.
 */
function derDecodeTLV(buf, offset) {
    const tag = buf[offset];
    const { length, bytesRead } = derDecodeLength(buf, offset + 1);
    const headerLen = 1 + bytesRead;
    const value = buf.slice(offset + headerLen, offset + headerLen + length);
    return { tag, value, totalLength: headerLen + length };
}

/**
 * Decode an ASN.1 DER INTEGER to a JS number.
 */
function derDecodeInteger(buf) {
    let val = 0;
    for (let i = 0; i < buf.length; i++) {
        val = (val << 8) | buf[i];
    }
    return val;
}

/**
 * Decode all TLV elements within a constructed value (SEQUENCE, context tags, etc.).
 * Returns an array of { tag, value, totalLength }.
 */
function derDecodeChildren(buf) {
    const children = [];
    let offset = 0;
    while (offset < buf.length) {
        const tlv = derDecodeTLV(buf, offset);
        children.push(tlv);
        offset += tlv.totalLength;
    }
    return children;
}

// ────────────────────────────────────────────────────
// RDCleanPath PDU Parsing & Encoding
// ────────────────────────────────────────────────────

/**
 * Parse an RDCleanPath Request PDU from DER-encoded bytes.
 *
 * Returns: { destination, proxyAuth, x224ConnectionRequest, preconnectionBlob? }
 */
function parseRDCleanPathRequest(data) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);

    // Outer SEQUENCE
    const outer = derDecodeTLV(buf, 0);
    if (outer.tag !== TAG_SEQUENCE) {
        throw new Error(`Expected SEQUENCE (0x30), got 0x${outer.tag.toString(16)}`);
    }

    const children = derDecodeChildren(outer.value);

    let version = null;
    let destination = null;
    let proxyAuth = null;
    let x224ConnectionRequest = null;
    let preconnectionBlob = null;

    for (const child of children) {
        const ctxTag = child.tag & 0x1f; // strip class bits to get tag number

        switch (ctxTag) {
            case 0: { // version
                const intTlv = derDecodeTLV(child.value, 0);
                version = derDecodeInteger(intTlv.value);
                break;
            }
            case 2: { // destination
                const strTlv = derDecodeTLV(child.value, 0);
                destination = strTlv.value.toString('utf-8');
                break;
            }
            case 3: { // proxy_auth
                const strTlv = derDecodeTLV(child.value, 0);
                proxyAuth = strTlv.value.toString('utf-8');
                break;
            }
            case 5: { // preconnection_blob
                const strTlv = derDecodeTLV(child.value, 0);
                preconnectionBlob = strTlv.value.toString('utf-8');
                break;
            }
            case 6: { // x224_connection_pdu
                const octTlv = derDecodeTLV(child.value, 0);
                x224ConnectionRequest = octTlv.value;
                break;
            }
        }
    }

    if (version !== VERSION_1) {
        throw new Error(`Unsupported RDCleanPath version: ${version} (expected ${VERSION_1})`);
    }
    if (!destination) {
        throw new Error('Missing destination in RDCleanPath request');
    }
    if (!x224ConnectionRequest) {
        throw new Error('Missing x224_connection_pdu in RDCleanPath request');
    }

    return { destination, proxyAuth, x224ConnectionRequest, preconnectionBlob };
}

/**
 * Build an RDCleanPath Response PDU as DER-encoded bytes.
 *
 * @param {string} serverAddr - Resolved server address (e.g. "192.168.2.31:3389")
 * @param {Buffer} x224Response - X.224 Connection Confirm bytes
 * @param {Buffer[]} certChain - Array of DER-encoded X.509 certificates
 * @returns {Buffer} DER-encoded RDCleanPath response
 */
function buildRDCleanPathResponse(serverAddr, x224Response, certChain) {
    const parts = [];

    // [0] version
    parts.push(derWrapContext(0, derEncodeInteger(VERSION_1)));

    // [6] x224_connection_pdu
    parts.push(derWrapContext(6, derEncodeOctetString(x224Response)));

    // [7] server_cert_chain — SEQUENCE OF OCTET STRING
    const certOctets = certChain.map((cert) => derEncodeOctetString(cert));
    const certSeq = derWrap(TAG_SEQUENCE, Buffer.concat(certOctets));
    parts.push(derWrapContext(7, certSeq));

    // [9] server_addr
    parts.push(derWrapContext(9, derEncodeUtf8String(serverAddr)));

    return derWrap(TAG_SEQUENCE, Buffer.concat(parts));
}

/**
 * Build an RDCleanPath Error PDU as DER-encoded bytes.
 *
 * @param {number} errorCode - 1=general, 2=negotiation
 * @param {number} [httpStatusCode] - optional HTTP status code
 * @returns {Buffer} DER-encoded RDCleanPath error response
 */
function buildRDCleanPathError(errorCode, httpStatusCode) {
    const errParts = [];

    // [0] error_code
    errParts.push(derWrapContext(0, derEncodeInteger(errorCode)));

    // [1] http_status_code (optional)
    if (httpStatusCode != null) {
        errParts.push(derWrapContext(1, derEncodeInteger(httpStatusCode)));
    }

    const errSeq = derWrap(TAG_SEQUENCE, Buffer.concat(errParts));

    const parts = [];
    // [0] version
    parts.push(derWrapContext(0, derEncodeInteger(VERSION_1)));
    // [1] error
    parts.push(derWrapContext(1, errSeq));

    return derWrap(TAG_SEQUENCE, Buffer.concat(parts));
}

// ────────────────────────────────────────────────────
// Network: Destination Parsing
// ────────────────────────────────────────────────────

/**
 * Parse a destination string into { host, port }.
 * Handles IPv6 "[::1]:3389" and regular "host:port" formats.
 * Default port is 3389.
 */
function parseDestination(destination) {
    let clean = String(destination || "").trim();
    if (clean.includes("@")) {
        clean = clean.slice(clean.lastIndexOf("@") + 1);
    }
    // IPv6: [host]:port
    if (clean.startsWith('[')) {
        const bracketEnd = clean.indexOf(']');
        if (bracketEnd === -1) throw new Error(`Invalid IPv6 destination: ${clean}`);
        const host = clean.slice(1, bracketEnd);
        const rest = clean.slice(bracketEnd + 1);
        const port = rest.startsWith(':') ? parseInt(rest.slice(1), 10) : 3389;
        return { host, port };
    }

    // Regular host:port
    const lastColon = clean.lastIndexOf(':');
    if (lastColon === -1) {
        return { host: clean, port: 3389 };
    }
    const host = clean.slice(0, lastColon);
    const port = parseInt(clean.slice(lastColon + 1), 10);
    if (isNaN(port)) {
        return { host: clean, port: 3389 };
    }
    return { host, port };
}

// ────────────────────────────────────────────────────
// Network: TCP + X.224 + TLS + Certificate Extraction
// ────────────────────────────────────────────────────

/**
 * Perform the RDCleanPath proxy handshake:
 * 1. TCP connect to RDP server
 * 2. Send X.224 Connection Request (raw TCP)
 * 3. Read X.224 Connection Confirm (raw TCP)
 * 4. TLS handshake (accept self-signed certs)
 * 5. Extract server certificates
 *
 * @param {string} host
 * @param {number} port
 * @param {Buffer} x224Request - X.224 Connection Request bytes
 * @returns {Promise<{ x224Response: Buffer, certChain: Buffer[], tlsSocket: tls.TLSSocket }>}
 */
function performRDPHandshake(host, port, x224Request, connectTcp) {
    return new Promise((resolve, reject) => {
        const logPrefix = `[${host}:${port}]`;
        let settled = false;
        let handshakeTimer = null;
        const fail = (err) => {
            if (settled) return;
            settled = true;
            if (handshakeTimer) clearTimeout(handshakeTimer);
            reject(err);
        };

        const onTcpConnected = (tcpSocket) => {
            try {
                tcpSocket.setNoDelay?.(true);
            } catch (_) {}
            console.log(`${logPrefix} ✓ TCP connection established`);

            tcpSocket.once('error', (err) => {
                fail(new Error(`TCP connection failed: ${err.message}`));
            });

            // Timeout for the whole handshake
            if (typeof tcpSocket.setTimeout === 'function') {
                tcpSocket.setTimeout(15000, () => {
                    try { tcpSocket.destroy(); } catch (_) {}
                    fail(new Error('Connection timed out'));
                });
            } else {
                handshakeTimer = setTimeout(() => {
                    try { tcpSocket.destroy(); } catch (_) {}
                    fail(new Error('Connection timed out'));
                }, 15000);
            }

            // Step 2: Send X.224 Connection Request over raw TCP
            tcpSocket.write(x224Request, () => {
                console.log(`${logPrefix} ✓ Sent X.224 Connection Request (${x224Request.length} bytes)`);
            });

            // Step 3: Read X.224 Connection Confirm
            tcpSocket.once('data', (x224Response) => {
                console.log(`${logPrefix} ✓ Received X.224 Connection Confirm (${x224Response.length} bytes)`);

                if (x224Response.length === 0) {
                    try { tcpSocket.destroy(); } catch (_) {}
                    fail(new Error('RDP server closed connection without X.224 response'));
                    return;
                }

                // Remove all listeners before upgrading to TLS
                tcpSocket.removeAllListeners('error');
                tcpSocket.removeAllListeners('data');

                // Step 4: TLS handshake (accept self-signed certs, as RDP servers typically use them)
                const tlsSocket = tls.connect(
                    {
                        socket: tcpSocket,
                        servername: host,
                        rejectUnauthorized: false, // RDP servers use self-signed certs
                    },
                    () => {
                        if (handshakeTimer) clearTimeout(handshakeTimer);
                        try { tlsSocket.setNoDelay?.(true); } catch (_) {}
                        console.log(`${logPrefix} ✓ TLS handshake completed`);

                        // Step 5: Extract server certificates and enforce TOFU pinning
                        const peerCert = tlsSocket.getPeerCertificate(true);
                        const trust = verifyTofuCert(`rdp:${host}:${port}`, peerCert);
                        if (!trust.ok && trust.status === 'mismatch') {
                            try { tlsSocket.destroy(); } catch (_) {}
                            fail(new Error(`RDP TLS certificate mismatch for ${host}:${port} (possible MITM). Expected ${trust.expected}, got ${trust.actual}`));
                            return;
                        }
                        const certChain = extractCertChain(peerCert);
                        console.log(`${logPrefix} ✓ Extracted ${certChain.length} certificate(s)`);

                        // Clear initial handshake timeout so idle connections don't drop after 15 seconds!
                        try {
                            tcpSocket.setTimeout?.(0);
                            tcpSocket.removeAllListeners('timeout');
                            tlsSocket.setTimeout?.(0);
                            tlsSocket.removeAllListeners('timeout');
                            tcpSocket.setKeepAlive?.(true, 5000);
                            tlsSocket.setKeepAlive?.(true, 5000);
                        } catch (_) {}

                        if (!settled) {
                            settled = true;
                            const usedCredSsp =
                                x224Response.length >= 19 &&
                                x224Response[11] === 0x02 &&
                                (x224Response.readUInt32LE(15) & 0x02) !== 0;
                            resolve({ x224Response: Buffer.from(x224Response), certChain, tlsSocket, usedCredSsp });
                        }
                    }
                );

                tlsSocket.once('error', (err) => {
                    fail(new Error(`TLS handshake failed: ${err.message}`));
                });
            });
        };

        // Step 1: TCP connect (direct or via SSH jump tunnel)
        if (typeof connectTcp === 'function') {
            Promise.resolve(connectTcp(host, port))
                .then(onTcpConnected)
                .catch((err) => fail(new Error(`Tunnel connection failed: ${err?.message || err}`)));
        } else {
            const tcpSocket = net.createConnection({ host, port }, () => onTcpConnected(tcpSocket));
            tcpSocket.once('error', (err) => {
                fail(new Error(`TCP connection failed: ${err.message}`));
            });
        }
    });
}

/**
 * Extract the full certificate chain from a Node.js peer certificate object.
 * Returns an array of DER-encoded certificate buffers.
 */
function extractCertChain(peerCert) {
    const certs = [];
    if (!peerCert || !peerCert.raw) return certs;

    const seen = new Set();
    let current = peerCert;
    while (current && current.raw) {
        const fingerprint = current.fingerprint256 || current.raw.toString('hex');
        if (seen.has(fingerprint)) break;
        seen.add(fingerprint);
        certs.push(Buffer.from(current.raw));

        // Follow issuerCertificate chain
        if (current.issuerCertificate && current.issuerCertificate !== current) {
            current = current.issuerCertificate;
        } else {
            break;
        }
    }
    return certs;
}

// ────────────────────────────────────────────────────
// Bidirectional Relay: WebSocket ↔ TLS
// ────────────────────────────────────────────────────

/**
 * Set up bidirectional relay between a WebSocket and a TLS socket.
 *
 * Browser (WASM) → WebSocket → Proxy → TLS → RDP Server
 * RDP Server → TLS → Proxy → WebSocket → Browser (WASM)
 *
 * @param {WebSocket} ws - The WebSocket connection to the browser
 * @param {tls.TLSSocket} tlsSocket - The TLS connection to the RDP server
 */
function setupRelay(ws, tlsSocket) {
    let wsBytesForwarded = 0;
    let tlsBytesForwarded = 0;

    const logPrefix = '[relay]';

    // Disable inactivity timeouts and enable keepalive
    tlsSocket.setTimeout(0);
    tlsSocket.removeAllListeners('timeout');
    tlsSocket.setKeepAlive(true, 5000);
    if (ws._socket) {
        ws._socket.setTimeout(0);
        ws._socket.removeAllListeners('timeout');
        ws._socket.setKeepAlive(true, 5000);
    }

    // TLS → WebSocket (RDP server → browser)
    tlsSocket.on('data', (data) => {
        tlsBytesForwarded += data.length;
        try {
            if (ws.readyState === 1 /* OPEN */) {
                ws.send(data);
            }
        } catch (err) {
            console.error(`${logPrefix} TLS→WS write error:`, err.message);
        }
    });

    // WebSocket → TLS (browser → RDP server)
    ws.on('message', (data) => {
        wsBytesForwarded += data.length;
        try {
            if (!tlsSocket.destroyed) {
                tlsSocket.write(data);
            }
        } catch (err) {
            console.error(`${logPrefix} WS→TLS write error:`, err.message);
        }
    });

    // Cleanup on close
    const cleanup = (source) => {
        console.log(`${logPrefix} ${source} closed — WS→TLS: ${wsBytesForwarded} bytes, TLS→WS: ${tlsBytesForwarded} bytes`);
        if (!tlsSocket.destroyed) tlsSocket.destroy();
        if (ws.readyState === 1) {
            try { ws.close(); } catch (_) {}
        }
    };

    tlsSocket.on('end', () => cleanup('TLS'));
    tlsSocket.on('error', (err) => {
        console.error(`${logPrefix} TLS error:`, err.message);
        cleanup('TLS (error)');
    });

    ws.on('close', () => cleanup('WebSocket'));
    ws.on('error', (err) => {
        console.error(`${logPrefix} WebSocket error:`, err.message);
        cleanup('WebSocket (error)');
    });
}

// ────────────────────────────────────────────────────
// Main Handler: Process a WebSocket connection
// ────────────────────────────────────────────────────

/**
 * Handle a new WebSocket connection from the browser's WASM RDP client.
 *
 * Protocol:
 * 1. Receive RDCleanPath Request (ASN.1 DER binary message)
 * 2. Parse destination, X.224 connection request
 * 3. TCP connect to RDP server, send X.224, receive X.224 confirm
 * 4. TLS handshake, extract server certificates
 * 5. Send RDCleanPath Response back to browser
 * 6. Bidirectional relay: WebSocket ↔ TLS
 *
 * @param {WebSocket} ws - The WebSocket connection
 */
function handleConnection(ws, options) {
    console.log('New WebSocket connection');

    // Wait for the first binary message: RDCleanPath Request
    ws.once('message', async (data) => {
        try {
            const requestData = Buffer.isBuffer(data) ? data : Buffer.from(data);
            console.log(`Received RDCleanPath request (${requestData.length} bytes)`);

            // Step 1: Parse RDCleanPath request
            const request = parseRDCleanPathRequest(requestData);
            console.log(`RDCleanPath Request → destination: ${request.destination}`);

            // Step 2: Parse destination
            const { host, port } = parseDestination(request.destination);
            console.log(`Connecting to RDP server at ${host}:${port}`);

            // Step 3-5: TCP + X.224 + TLS + Certs
            const { x224Response, certChain, tlsSocket, usedCredSsp } = await performRDPHandshake(
                host,
                port,
                request.x224ConnectionRequest,
                options?.connectTcp
            );
            try {
                options?.onNegotiated?.({ proxyId: options?.proxyId, usedCredSsp: Boolean(usedCredSsp) });
            } catch (_) {}

            // Step 6: Build and send RDCleanPath response
            const serverAddr = `${host}:${port}`;
            const responsePdu = buildRDCleanPathResponse(serverAddr, x224Response, certChain);
            console.log(`✓ Sending RDCleanPath response (${responsePdu.length} bytes) to browser`);
            ws.send(responsePdu);

            console.log('✓ RDCleanPath handshake complete — starting bidirectional relay');

            // Step 7: Bidirectional relay
            setupRelay(ws, tlsSocket);

        } catch (err) {
            console.error('RDCleanPath handshake error:', err.message);

            // Try to send error response to client
            try {
                const errorPdu = buildRDCleanPathError(1, 502);
                ws.send(errorPdu);
            } catch (_) {}

            try { ws.close(); } catch (_) {}
        }
    });

    ws.on('close', () => {
        try { options?.onConnectionClose?.(); } catch (_) {}
    });

    ws.on('error', (err) => {
        console.error('WebSocket error:', err.message);
    });
}

const { WebSocketServer } = require("ws");
const crypto = require("crypto");

const rdpProxies = new Map();

function startRdpProxy(options) {
    return new Promise((resolve, reject) => {
        let resolved = false;
        const token = crypto.randomBytes(16).toString('hex');
        const wss = new WebSocketServer({ port: 0, host: '127.0.0.1', perMessageDeflate: false });

        wss.on('listening', () => {
            const address = wss.address();
            const wsPort = typeof address === 'object' && address ? address.port : 0;
            const proxyId = crypto.randomUUID();

            wss.on('connection', (ws, req) => {
                try {
                    const reqUrl = new URL(req?.url || '/', `http://127.0.0.1:${wsPort}`);
                    if (reqUrl.searchParams.get('token') !== token) {
                        ws.close(1008, 'Unauthorized');
                        return;
                    }
                } catch {
                    ws.close(1008, 'Invalid Request');
                    return;
                }
                if (ws._socket) ws._socket.setNoDelay(true);
                handleConnection(ws, { ...(options || {}), proxyId });
            });

            rdpProxies.set(proxyId, { wss, onClose: options?.onClose });
            resolved = true;
            resolve({
                ok: true,
                proxyId,
                wsPort,
                token,
                proxyUrl: `ws://127.0.0.1:${wsPort}?token=${token}`
            });
        });

        wss.on('error', (err) => {
            if (!resolved) {
                resolved = true;
                reject(err);
            }
        });
    });
}

function stopRdpProxy(proxyId) {
    if (!proxyId) return { ok: true };
    const entry = rdpProxies.get(proxyId);
    if (entry) {
        try {
            entry.wss?.close();
        } catch (_) {}
        try {
            entry.onClose?.();
        } catch (_) {}
        rdpProxies.delete(proxyId);
    }
    return { ok: true };
}

module.exports = {
    handleConnection,
    parseRDCleanPathRequest,
    buildRDCleanPathResponse,
    buildRDCleanPathError,
    parseDestination,
    performRDPHandshake,
    setupRelay,
    startRdpProxy,
    stopRdpProxy,
};
