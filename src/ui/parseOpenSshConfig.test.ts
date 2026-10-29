import { describe, expect, it } from "vitest";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { parseOpenSshConfigForImport } = require("../../electron/parse-openssh-config.cjs");

describe("parseOpenSshConfigForImport", () => {
  it("parses Vladimir's example ssh config correctly", () => {
    const sample = `Host *
        ServerAliveInterval 60
        ServerAliveCountMax 3

Host    *
        AddKeysToAgent  yes
        ForwardAgent    yes

Host    gdc-hv-01
        HostName        172.16.3.2
        User            root

Host    pve
        HostName        192.168.88.100
        User            root

Host    pve2
        HostName        192.168.88.101
        User            root

Host    mags-hv-01.mags.local
        Hostname        92.241.7.41
        User            root
        ProxyJump       its-jump-wan

        #################Bastion_Pre-Prod##################
        #Host   bastion-pre-prod
        #HostName 10.30.5.111
        #User adminlocal
        #DynamicForward 3130

        ################Pre-Prod########################
Host    mlk-svb-n1
        Hostname 172.16.160.150
        User adminbrest
        DynamicForward 3121

Host    mlk-svb-n2
        Hostname 172.16.160.151
        User adminbrest
        DynamicForward 3122

Host    mlk-svb-n3
        Hostname 172.16.160.162
        User adminbrest
        DynamicForward 3123
`;

    const sessions = parseOpenSshConfigForImport(sample, "/home/user", "Pre-Prod");

    expect(sessions.length).toBe(7);

    // gdc-hv-01
    const gdc = sessions.find((s: any) => s.name === "gdc-hv-01");
    expect(gdc).toBeDefined();
    expect(gdc.host).toBe("172.16.3.2");
    expect(gdc.user).toBe("root");
    expect(gdc.port).toBe(22);
    expect(gdc.group).toBe("Pre-Prod");
    expect(gdc.forwardAgent).toBe(true);
    expect(gdc.serverAliveInterval).toBe(60);

    // pve
    const pve = sessions.find((s: any) => s.name === "pve");
    expect(pve).toBeDefined();
    expect(pve.host).toBe("192.168.88.100");
    expect(pve.user).toBe("root");

    // mags-hv-01 with proxyjump
    const mags = sessions.find((s: any) => s.name === "mags-hv-01.mags.local");
    expect(mags).toBeDefined();
    expect(mags.host).toBe("92.241.7.41");
    expect(mags.jumpProxy).toBe("its-jump-wan");
    expect(mags.jumpEnabled).toBe(true);
    expect(mags.jumpProxies).toEqual([
      { host: "its-jump-wan", port: 22, user: "", identityFile: "" }
    ]);

    // mlk-svb-n1 with DynamicForward
    const mlk1 = sessions.find((s: any) => s.name === "mlk-svb-n1");
    expect(mlk1).toBeDefined();
    expect(mlk1.host).toBe("172.16.160.150");
    expect(mlk1.user).toBe("adminbrest");
    expect(mlk1.dynamicForward).toBe("3121");
  });

  it("resolves Jump host definitions defined within the same file", () => {
    const sample = `
Host jump-box
    HostName 10.0.0.1
    User jumpuser
    Port 2222
    IdentityFile ~/.ssh/jump_key

Host internal-srv
    HostName 192.168.1.50
    User appuser
    ProxyJump jump-box
`;

    const sessions = parseOpenSshConfigForImport(sample, "/home/user", "Servers");
    expect(sessions.length).toBe(2);

    const internal = sessions.find((s: any) => s.name === "internal-srv");
    expect(internal).toBeDefined();
    expect(internal.jumpProxies).toEqual([
      {
        host: "10.0.0.1",
        port: 2222,
        user: "jumpuser",
        identityFile: path.join("/home/user", ".ssh/jump_key")
      }
    ]);
  });
});
