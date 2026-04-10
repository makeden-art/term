const fs = require('fs');

let content = fs.readFileSync('electron/main.cjs', 'utf-8');

const target = `      // Без этого на многих Linux-клиентах ssh долго «висит» на GSSAPI/Kerberos, хотя вход только по ключу/паролю.
      args.push("-o", "GSSAPIAuthentication=no");
      if (session.port) args.push("-p", String(session.port));
      if (session.identityFile) args.push("-i", session.identityFile);

      // --- NEW MULTI-JUMP LOGIC ---
      const jumpProxies = Array.isArray(session.jumpProxies) && session.jumpProxies.length > 0 
        ? session.jumpProxies 
        : (() => {
            // legacy fallback
            const jpStr = String(session.jumpProxy || "").trim();
            if (!jpStr) return [];
            const parts = jpStr.split(",").map(x => x.trim()).filter(Boolean);
            return parts.map(p => {
              const parsed = parseUserHostPort(p);
              return { host: parsed.host, port: parsed.port, user: (parsed.userHost.split("@")[0] || ""), identityFile: session.jumpIdentityFile };
            });
          })();

      if (jumpProxies.length > 0) {
        // Collect all jump connection strings for the -J argument
        const jList = jumpProxies.map(j => {
            const uh = j.user ? \`\${j.user}@\${j.host}\` : j.host;
            return \`\${uh}:\${j.port || 22}\`;
        }).join(",");
        
        // Collect all explicit identity files used by jumps and append as -i (OpenSSH will try them all)
        for (const j of jumpProxies) {
          if (j.identityFile) args.push("-i", j.identityFile);
        }

        // Apply jump routing
        if (process.platform === "win32" && jumpProxies.length === 1) {
          // Windows fails -J natively if ssh.exe is missing from PATH, so we attempt ProxyCommand for single hops
          const singleJ = jumpProxies[0];
          const s = sshWinProxyArg(path.normalize(sshExe));
          const uh = sshWinProxyArg(singleJ.user ? \`\${singleJ.user}@\${singleJ.host}\` : singleJ.host);
          let proxyCmd = \`\${s} \`;
          if (singleJ.identityFile) proxyCmd += \`-i \${sshWinProxyArg(path.normalize(singleJ.identityFile))} \`;
          proxyCmd += \`-p \${singleJ.port || 22} -W %h:%p \${uh}\`;
          args.push("-o", \`ProxyCommand=\${proxyCmd}\`);
        } else {
          args.push("-J", jList);
        }
      }
      // --- END MULTI-JUMP LOGIC ---

      const localForwards = Array.isArray(session.localForwardsList) && session.localForwardsList.length > 0
        ? session.localForwardsList.map(f => \`\${f.localPort}:\${f.remoteHost}:\${f.remotePort}\`)
        : String(session.localForwards || "").split(/[\\n,]+/).map((x) => x.trim()).filter(Boolean);
      
      for (const p of localForwards) args.push("-L", p);`;

const from = `      // Без этого на многих Linux-клиентах ssh долго «висит» на GSSAPI/Kerberos, хотя вход только по ключу/паролю.`;
const to = `      if (session.localForwards) {`;

const i1 = content.indexOf(from);
const i2 = content.indexOf(`      if (session.forwardX11) args.push("-X");`, i1);

if (i1 > 0 && i2 > i1) {
  content = content.substring(0, i1) + target + '\n' + content.substring(i2);
  fs.writeFileSync('electron/main.cjs', content);
  console.log("Patched PTY start");
} else {
  console.log("Offsets not found");
}
