import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { verifyTofuCert, verifySshHostKey } from "../../electron/tlsTrust.cjs";
import { startRdpProxy, stopRdpProxy } from "../../electron/rdpProxy.cjs";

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
