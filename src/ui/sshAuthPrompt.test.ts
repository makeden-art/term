import { describe, it, expect } from "vitest";

// Replicate the exact logic from electron/main.cjs for unit testing
function normalizeUserHost(user?: string, host?: string) {
  const u = String(user || "").trim().toLowerCase();
  const h = String(host || "").trim().toLowerCase();
  if (!u && !h) return "";
  if (!u) return h;
  if (!h) return u;
  return `${u}@${h}`;
}

function parseUserHostFromPasswordPrompt(buf: string) {
  const text = String(buf || "").trimEnd();
  const lines = text.split(/\r?\n/).map((l) => String(l || "").trim()).filter(Boolean);
  const ln = lines[lines.length - 1] || "";
  if (!ln.endsWith(":")) return "";
  const re = /(?:^|[\s(\[\],;!?:]|[^\x00-\x7F]+\.?)([a-zA-Z0-9_\-]+(?:[.\-][a-zA-Z0-9_\-]+)*(?:@[a-zA-Z0-9_\-\.]+)*)@([a-zA-Z0-9_\-\.]+)(?:'s|\))?\s+(?:password|passphrase|пароль)\s*:\s*$/i;
  const m = ln.match(re);
  if (m) {
    return normalizeUserHost(m[1], m[2]);
  }
  if (lines.length >= 2 && /(?:password|passphrase|пароль)\s*:\s*$/i.test(ln)) {
    const joined = `${lines[lines.length - 2]} ${ln}`;
    const m2 = joined.match(re);
    if (m2) {
      return normalizeUserHost(m2[1], m2[2]);
    }
  }
  return "";
}

function promptLineForSig(buf: string) {
  const text = String(buf || "").trimEnd();
  const lines = text.split(/\r?\n/);
  return lines[lines.length - 1]?.trim() || "";
}

describe("SSH Auto Password Security and Prompt Parsing", () => {
  it("matches standard OpenSSH password prompt", () => {
    expect(parseUserHostFromPasswordPrompt("root@192.168.1.5's password:")).toBe("root@192.168.1.5");
    expect(parseUserHostFromPasswordPrompt("admin@server.local's password: ")).toBe("admin@server.local");
    expect(parseUserHostFromPasswordPrompt("jumpuser@198.51.100.10's password:")).toBe("jumpuser@198.51.100.10");
  });

  it("matches ConPTY-wrapped 2-line SSH password prompt", () => {
    expect(parseUserHostFromPasswordPrompt("jumpuser@198.51.100.10's\npassword:")).toBe("jumpuser@198.51.100.10");
    expect(parseUserHostFromPasswordPrompt("jumpuser@198.51.100.10's\r\nPassword: ")).toBe("jumpuser@198.51.100.10");
  });

  it("matches OpenSSH prompt with parentheses", () => {
    expect(parseUserHostFromPasswordPrompt("(user@jump-host) Password:")).toBe("user@jump-host");
  });

  it("matches Russian OpenSSH password prompt", () => {
    expect(parseUserHostFromPasswordPrompt("root@monitoring's пароль:")).toBe("root@monitoring");
  });

  it("matches SSH prompt glued to Russian banner ending with dot", () => {
    expect(
      parseUserHostFromPasswordPrompt(
        "Внимание: доступ разрешён только авторизованным пользователям. Все действия логируются.t1-alesnikov@crocs-t-ias's password:"
      )
    ).toBe("t1-alesnikov@crocs-t-ias");
    expect(
      parseUserHostFromPasswordPrompt(
        "admin@aldpilot.ovbport.net@dc01.aldpilot.ovbport.net's password:"
      )
    ).toBe("admin@aldpilot.ovbport.net@dc01.aldpilot.ovbport.net");
  });

  it("NEVER matches when terminal is at bash prompt even if previous lines had password", () => {
    const multiLine = "root@monitoring's password:\r\nLinux monitoring 6.17.13\r\nLast login: Fri Nov 6\r\nroot@monitoring:~# ";
    expect(parseUserHostFromPasswordPrompt(multiLine)).toBe("");
  });

  it("NEVER matches bash command execution containing 'password'", () => {
    expect(parseUserHostFromPasswordPrompt("root@monitoring:~# cpassword_free_ssh")).toBe("");
    expect(parseUserHostFromPasswordPrompt("root@monitoring:~# cat /etc/passwd")).toBe("");
    expect(parseUserHostFromPasswordPrompt("root@monitoring:~# echo password:")).toBe("");
  });

  it("extracts active tail prompt line for signature, ignoring old buffer history", () => {
    const multiLine = "old line\r\nroot@host's password:\r\nroot@host:~# echo hi";
    expect(promptLineForSig(multiLine)).toBe("root@host:~# echo hi");
  });
});
