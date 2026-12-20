import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import tls from "node:tls";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import WebSocket from "ws";
import { verifyTofuCert, trustTofuCert, verifySshHostKey } from "../../electron/tlsTrust.cjs";
import {
  startRdpProxy,
  stopRdpProxy,
  buildTlsOptions,
  parseX224Negotiation,
  performRDPHandshake,
} from "../../electron/rdpProxy.cjs";

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dmterm-sec-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeSshKeyBuf(algo: string, fillByte: number) {
  const algoBuf = Buffer.from(algo, "ascii");
  const algoLen = Buffer.alloc(4);
  algoLen.writeUInt32BE(algoBuf.length, 0);
  const keyBody = Buffer.alloc(32, fillByte);
  const keyLen = Buffer.alloc(4);
  keyLen.writeUInt32BE(keyBody.length, 0);
  return Buffer.concat([algoLen, algoBuf, keyLen, keyBody]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }
});

describe("tlsTrust security checks", () => {
  it("verifyTofuCert trusts first cert, trusts matching cert, and rejects mismatched cert", () => {
    const dir = makeTempDir();
    const storePath = path.join(dir, "trusted_certs.json");
    const certA = { raw: Buffer.from("cert-bytes-A") };
    const certB = { raw: Buffer.from("cert-bytes-B") };

    const first = verifyTofuCert("rdp:host1:3389", certA, { storePath });
    expect(first.ok).toBe(true);
    expect(first.status).toBe("trusted_new");

    const second = verifyTofuCert("rdp:host1:3389", certA, { storePath });
    expect(second.ok).toBe(true);
    expect(second.status).toBe("trusted");

    const mismatch = verifyTofuCert("rdp:host1:3389", certB, { storePath });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.status).toBe("mismatch");

    const trusted = trustTofuCert("rdp:host1:3389", mismatch.actual!, { storePath });
    expect(trusted.ok).toBe(true);

    const afterTrust = verifyTofuCert("rdp:host1:3389", certB, { storePath });
    expect(afterTrust.ok).toBe(true);
    expect(afterTrust.status).toBe("trusted");
  });

  it("verifySshHostKey honors known_hosts and enforces TOFU for unknown hosts", () => {
    const dir = makeTempDir();
    const knownHostsPath = path.join(dir, "known_hosts");
    const storePath = path.join(dir, "trusted_ssh_hosts.json");

    const key1 = makeSshKeyBuf("ssh-ed25519", 0x11);
    const key2 = makeSshKeyBuf("ssh-ed25519", 0x22);
    fs.writeFileSync(
      knownHostsPath,
      `known.example.com ssh-ed25519 ${key1.toString("base64")}\n[custom.example.com]:2222 ssh-ed25519 ${key1.toString("base64")}\n`,
      "utf8"
    );

    expect(verifySshHostKey("known.example.com", 22, key1, { knownHostsPath, storePath }).status).toBe(
      "known_hosts_match"
    );
    expect(verifySshHostKey("known.example.com", 22, key2, { knownHostsPath, storePath }).ok).toBe(false);
    expect(verifySshHostKey("custom.example.com", 2222, key1, { knownHostsPath, storePath }).status).toBe(
      "known_hosts_match"
    );

    const tofuNew = verifySshHostKey("tofu.example.com", 22, key1, { knownHostsPath, storePath });
    expect(tofuNew.ok).toBe(true);
    expect(tofuNew.status).toBe("tofu_new");

    const tofuMatch = verifySshHostKey("tofu.example.com", 22, key1, { knownHostsPath, storePath });
    expect(tofuMatch.ok).toBe(true);
    expect(tofuMatch.status).toBe("tofu_match");

    const tofuMismatch = verifySshHostKey("tofu.example.com", 22, key2, { knownHostsPath, storePath });
    expect(tofuMismatch.ok).toBe(false);
    expect(tofuMismatch.status).toBe("tofu_mismatch");
  });
});

describe("rdpProxy token authentication", () => {
  it("rejects WebSocket connections without token (1008) and accepts valid token", async () => {
    const proxy = await startRdpProxy({});
    try {
      expect(proxy.ok).toBe(true);
      expect(proxy.token).toBeTruthy();
      expect(proxy.proxyUrl).toContain(`token=${proxy.token}`);

      // Unauthorized connection without token -> 1008
      const unauthCode = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${proxy.wsPort}`);
        ws.once("close", (code) => resolve(code));
        ws.once("error", reject);
      });
      expect(unauthCode).toBe(1008);

      // Authorized connection using proxyUrl -> opens cleanly
      const opened = await new Promise<boolean>((resolve, reject) => {
        const ws = new WebSocket(proxy.proxyUrl);
        ws.once("open", () => {
          ws.close();
          resolve(true);
        });
        ws.once("error", reject);
      });
      expect(opened).toBe(true);
    } finally {
      stopRdpProxy(proxy.proxyId);
    }
  });
});

function makeX224Confirm({ type = 0x02, flagsOrCode = 0x02 } = {}) {
  const buf = Buffer.alloc(19, 0);
  // TPKT header: version 3, reserved 0, length 19
  buf[0] = 0x03;
  buf[1] = 0x00;
  buf.writeUInt16BE(19, 2);
  // X.224 CC TPDU length 14, code 0xD0
  buf[4] = 14;
  buf[5] = 0xd0;
  // RDP_NEG_RSP (0x02) or RDP_NEG_FAILURE (0x03)
  buf[11] = type;
  buf.writeUInt16LE(8, 13);
  buf.writeUInt32LE(flagsOrCode, 15);
  return buf;
}

function findOpensslBinary(): string | null {
  const candidates = [
    "openssl",
    "C:\\Program Files\\Git\\usr\\bin\\openssl.exe",
    "C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe",
  ];
  for (const cmd of candidates) {
    try {
      execFileSync(cmd, ["version"], { stdio: "ignore" });
      return cmd;
    } catch {
      /* try next */
    }
  }
  return null;
}

describe("rdpProxy TLS compatibility & X.224 negotiation", () => {
  it("buildTlsOptions omits servername for IPs and applies compact TLS profiles", () => {
    const ipv4 = buildTlsOptions(undefined, "192.0.2.10", "tls12-compat");
    expect(ipv4.servername).toBeUndefined();
    expect(ipv4.rejectUnauthorized).toBe(false);
    expect(ipv4.minVersion).toBe("TLSv1");
    expect(ipv4.maxVersion).toBe("TLSv1.2");
    expect(ipv4.ciphers).toBe("ALL");
    expect(ipv4.ecdhCurve).toBe("X25519:P-256:P-384");
    expect(ipv4.secureOptions).toBe(crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT);

    const ipv6 = buildTlsOptions(undefined, "::1", "tls12-compat");
    expect(ipv6.servername).toBeUndefined();

    const rsaOnly = buildTlsOptions(undefined, "192.0.2.10", "tls12-rsa");
    expect(rsaOnly.servername).toBeUndefined();
    expect(rsaOnly.minVersion).toBe("TLSv1");
    expect(rsaOnly.maxVersion).toBe("TLSv1.2");
    expect(rsaOnly.ciphers).toBe("kRSA");
    expect(rsaOnly.secureOptions).toBe(crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT);

    const dnsClassic = buildTlsOptions(undefined, "rdp.example.local", "tls13-classic");
    expect(dnsClassic.servername).toBe("rdp.example.local");
    expect(dnsClassic.minVersion).toBe("TLSv1.2");
    expect(dnsClassic.maxVersion).toBe("TLSv1.3");
    expect(dnsClassic.ecdhCurve).toBe("X25519:P-256:P-384");
  });

  it("parseX224Negotiation handles CredSSP, TLS-only, Standard RDP rejection, and NEG_FAILURE", () => {
    const credSsp = parseX224Negotiation(makeX224Confirm({ type: 0x02, flagsOrCode: 0x02 }));
    expect(credSsp.ok).toBe(true);
    expect(credSsp.usedCredSsp).toBe(true);

    const tlsOnly = parseX224Negotiation(makeX224Confirm({ type: 0x02, flagsOrCode: 0x01 }));
    expect(tlsOnly.ok).toBe(true);
    expect(tlsOnly.usedCredSsp).toBe(false);

    const plainRdp = parseX224Negotiation(makeX224Confirm({ type: 0x02, flagsOrCode: 0x00 }));
    expect(plainRdp.ok).toBe(false);
    expect(plainRdp.code).toBe("PROTOCOL_RDP_UNSUPPORTED");

    const negFail = parseX224Negotiation(makeX224Confirm({ type: 0x03, flagsOrCode: 5 }));
    expect(negFail.ok).toBe(false);
    expect(negFail.code).toBe("X224_NEG_FAILURE");
    expect(negFail.reason).toContain("HYBRID_REQUIRED_BY_SERVER");
  });

  it("performRDPHandshake surfaces X.224 negotiation failure with clear rdpCode", async () => {
    const negFailPdu = makeX224Confirm({ type: 0x03, flagsOrCode: 5 });
    const srv = net.createServer((sock) => {
      sock.once("data", () => {
        sock.write(negFailPdu);
      });
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as net.AddressInfo).port;
    try {
      await expect(
        performRDPHandshake("127.0.0.1", port, Buffer.from([0x03, 0x00, 0x00, 0x0b]))
      ).rejects.toMatchObject({
        rdpPhase: "x224",
        rdpCode: "X224_NEG_FAILURE",
      });
    } finally {
      srv.close();
    }
  });

  it("performRDPHandshake automatically falls back from tls12-compat to tls13-classic when server requires TLS 1.3", async () => {
    const openssl = findOpensslBinary();
    if (!openssl) return;

    const dir = makeTempDir();
    const keyPath = path.join(dir, "key.pem");
    const certPath = path.join(dir, "cert.pem");
    const tofuPath = path.join(dir, "trusted_certs.json");
    execFileSync(
      openssl,
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-keyout",
        keyPath,
        "-out",
        certPath,
        "-days",
        "1",
        "-nodes",
        "-subj",
        "/CN=127.0.0.1",
      ],
      { stdio: "ignore" }
    );
    const key = fs.readFileSync(keyPath);
    const cert = fs.readFileSync(certPath);
    const confirmPdu = makeX224Confirm({ type: 0x02, flagsOrCode: 0x02 });

    const srv = net.createServer((sock) => {
      sock.once("data", () => {
        sock.write(confirmPdu, () => {
          const tlsSock = new tls.TLSSocket(sock, {
            isServer: true,
            key,
            cert,
            minVersion: "TLSv1.3",
            maxVersion: "TLSv1.3",
          });
          tlsSock.on("error", () => {});
        });
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as net.AddressInfo).port;
    try {
      const res = await performRDPHandshake(
        "127.0.0.1",
        port,
        Buffer.from([0x03, 0x00, 0x00, 0x0b]),
        undefined,
        { tofuStorePath: tofuPath }
      );
      expect(res.usedCredSsp).toBe(true);
      expect(res.certChain.length).toBeGreaterThanOrEqual(1);
      res.tlsSocket.destroy();
    } finally {
      srv.close();
    }
  });

  it("performRDPHandshake succeeds against keyEncipherment-only certificates via tls12-rsa", async () => {
    const openssl = findOpensslBinary();
    if (!openssl) return;

    const dir = makeTempDir();
    const cfgPath = path.join(dir, "ext.cnf");
    const keyPath = path.join(dir, "key.pem");
    const certPath = path.join(dir, "cert.pem");
    const tofuPath = path.join(dir, "trusted_certs.json");
    fs.writeFileSync(
      cfgPath,
      [
        "[req]",
        "distinguished_name = dn",
        "x509_extensions = v3_ext",
        "prompt = no",
        "[dn]",
        "CN = 127.0.0.1",
        "[v3_ext]",
        "keyUsage = critical, keyEncipherment",
        "extendedKeyUsage = serverAuth",
      ].join("\n"),
      "utf8"
    );
    execFileSync(
      openssl,
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-keyout",
        keyPath,
        "-out",
        certPath,
        "-days",
        "1",
        "-nodes",
        "-config",
        cfgPath,
      ],
      { stdio: "ignore" }
    );
    const key = fs.readFileSync(keyPath);
    const cert = fs.readFileSync(certPath);
    const confirmPdu = makeX224Confirm({ type: 0x02, flagsOrCode: 0x02 });

    const srv = net.createServer((sock) => {
      sock.once("data", () => {
        sock.write(confirmPdu, () => {
          const tlsSock = new tls.TLSSocket(sock, {
            isServer: true,
            key,
            cert,
            minVersion: "TLSv1.2",
            maxVersion: "TLSv1.2",
          });
          tlsSock.on("error", () => {});
        });
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as net.AddressInfo).port;
    try {
      const res = await performRDPHandshake(
        "127.0.0.1",
        port,
        Buffer.from([0x03, 0x00, 0x00, 0x0b]),
        undefined,
        { tofuStorePath: tofuPath }
      );
      expect(res.usedCredSsp).toBe(true);
      expect(res.certChain.length).toBeGreaterThanOrEqual(1);
      res.tlsSocket.destroy();
    } finally {
      srv.close();
    }
  });
});
