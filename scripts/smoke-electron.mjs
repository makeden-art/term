/**
 * Короткий запуск Electron (настоящий бинарник, не node cli.js), затем SIGTERM.
 * Linux + xvfb-run в PATH — виртуальный дисплей (удобно в CI и агенте).
 */
import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
/** Путь к исполняемому файлу Electron (не node-скрипт). */
const electronExe = require("electron");

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const timeoutMs = 12_000;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function hasXvfbRun() {
  try {
    execSync("command -v xvfb-run", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function smokeEnv() {
  const env = { ...process.env };
  // Глобальный ELECTRON_RUN_AS_NODE=1 (часто в CI/оболочке) заставляет бинарник
  // Electron вести себя как node: ipcMain/app отсутствуют, main.cjs падает.
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function runChild(args, cmd, { stdio = "ignore" } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: root,
      stdio,
      env: smokeEnv()
    });
    const t = setTimeout(() => {
      child.kill("SIGTERM");
    }, timeoutMs);
    let stderr = "";
    if (child.stderr) {
      child.stderr.on("data", (ch) => {
        stderr += String(ch);
      });
    }
    child.on("error", (err) => {
      clearTimeout(t);
      reject(err);
    });
    child.on("exit", (code, sig) => {
      clearTimeout(t);
      if (sig === "SIGTERM") resolve({ stderr });
      else if (code === 0) resolve({ stderr });
      else reject(new Error(`Electron exited with code ${code}${stderr ? `\n${stderr.slice(-800)}` : ""}`));
    });
  });
}

async function main() {
  const linux = process.platform === "linux";
  const preferXvfb = linux && hasXvfbRun() && process.env.ELECTRON_SMOKE_NO_XVFB !== "1";

  if (preferXvfb) {
    await runChild(["-a", electronExe, root], "xvfb-run", { stdio: "pipe" });
    await sleep(300);
    return;
  }

  try {
    await runChild([root], electronExe, { stdio: "pipe" });
  } catch (e) {
    if (linux && hasXvfbRun()) {
      console.warn("[smoke-electron] прямой запуск не удался, повтор через xvfb-run…");
      await runChild(["-a", electronExe, root], "xvfb-run", { stdio: "pipe" });
    } else throw e;
  }
  await sleep(300);
}

main().catch((e) => {
  console.error("[smoke-electron]", e.message || e);
  process.exit(1);
});
